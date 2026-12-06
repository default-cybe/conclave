/**
 * Route gates (limits/routes.ts, #419): AIMD limits learned per route from
 * rate errors and headers, persistence, the retry budget and fair dispatch.
 * Fake clock; no provider calls.
 */
import { describe, expect, test } from 'bun:test';
import { classOf, priorityWeight, ROUTE_TUNING, RouteGates, routeKey, ROUTES_KV, waitWords, type RouteSlot } from '../../src/limits/routes';

function kv() {
  const m = new Map<string, unknown>();
  return { map: m, get: <T>(k: string, f: T): T => (m.has(k) ? (m.get(k) as T) : f), set: (k: string, v: unknown) => void m.set(k, structuredClone(v)) };
}

function gates(o: { perProvider?: number; store?: ReturnType<typeof kv>; now?: { t: number } } = {}) {
  const clock = o.now ?? { t: 1_000_000 };
  const g = new RouteGates({ perProvider: () => o.perProvider ?? 32, now: () => clock.t, random: () => 0, ...(o.store ? { kv: o.store } : {}) });
  return { g, clock };
}

const req = (fairKey = 'run1', cls: 0 | 1 | 2 | 3 = 2, extra: Record<string, unknown> = {}) => ({ cls, fairKey, ...extra });

describe('route keys and classes', () => {
  test('plan pool per vendor, API key provider alone, a member own route', () => {
    expect(routeKey({ provider: 'cliproxy', gateway: 'cliproxy', vendor: 'anthropic' })).toBe('cliproxy:anthropic');
    expect(routeKey({ provider: 'zai', gateway: 'cliproxy', vendor: 'zai' })).toBe('zai');
    expect(routeKey({ provider: 'openai', gateway: 'cliproxy', vendor: 'openai', paidBy: 'own', accountId: 'acc_7' })).toBe('own:acc_7:openai');
    expect(classOf({ workflow: false, unattended: false, child: false })).toBe(0);
    expect(classOf({ workflow: false, unattended: false, child: true })).toBe(1);
    expect(classOf({ workflow: true, unattended: false, child: true })).toBe(2);
    expect(classOf({ workflow: true, unattended: true, child: true })).toBe(3);
    expect([priorityWeight('low'), priorityWeight(undefined), priorityWeight('high')]).toEqual([0.5, 1, 2]);
  });
});

describe('AIMD', () => {
  test('starts at 4 per ready plan, ceiling perProvider x plans, and follows ready', () => {
    const { g } = gates({ perProvider: 32 });
    const claude = g.route('cliproxy:anthropic', 5);
    expect([claude.limit, claude.ceiling]).toEqual([20, 160]);
    const zai = g.route('zai', 1);
    expect([zai.limit, zai.ceiling]).toEqual([4, 32]);
    // two plans hit their limit (noteLimit): the ceiling drops, the limit follows
    const small = gates({ perProvider: 3 }).g.route('cliproxy:openai', 3);
    expect([small.limit, small.ceiling]).toEqual([9, 9]);
    small.setReady(1);
    expect([small.limit, small.ceiling]).toEqual([3, 3]);
  });

  test('grows by one only after a busy minute with no rate error; idle never grows', async () => {
    const { g, clock } = gates();
    const r = g.route('zai', 1);
    const slots: RouteSlot[] = [];
    for (let i = 0; i < 4; i++) slots.push(await r.acquire(req()));
    clock.t += ROUTE_TUNING.windowMs;
    slots.pop()!.release(1000);
    expect(r.limit).toBe(5);
    // the next minute is idle (peak 3 of 5 is under 80 %): no growth
    clock.t += ROUTE_TUNING.windowMs;
    r.snapshot();
    expect(r.limit).toBe(5);
    for (const s of slots) s.release();
  });

  test('a rate error halves once per 10 s burst and pauses; an overload takes a quarter; floor 1', async () => {
    const { g, clock } = gates();
    const r = g.route('cliproxy:anthropic', 5);
    r.note('rate');
    r.note('rate');
    expect(r.limit).toBe(10);
    expect(r.pauseUntil).toBe(clock.t + ROUTE_TUNING.jitterMinMs);
    clock.t += ROUTE_TUNING.shrinkDebounceMs;
    r.note('overload', { retryAfterMs: 120_000 });
    expect(r.limit).toBe(7);
    expect(r.pauseUntil).toBe(clock.t + ROUTE_TUNING.maxPauseMs);
    for (let i = 0; i < 10; i++) {
      clock.t += ROUTE_TUNING.shrinkDebounceMs;
      r.note('rate');
    }
    expect(r.limit).toBe(1);
    // a minute with a rate error never grows, even when busy
    clock.t += ROUTE_TUNING.maxPauseMs;
    const s = await r.acquire(req());
    r.note('rate');
    clock.t += ROUTE_TUNING.windowMs;
    s.release();
    expect(r.limit).toBe(1);
  });

  test('a rate error that fails over to the next plan shrinks the route but never pauses it', () => {
    const { g, clock } = gates();
    const r = g.route('cliproxy:anthropic', 2);
    r.note('rate', { pause: false });
    expect(r.limit).toBe(4);
    expect(r.pauseUntil).toBeLessThanOrEqual(clock.t);
    expect(r.state()).not.toBe('backing_off');
  });

  test('quota leaves the limit alone; the route cools only with no plan left', () => {
    const { g, clock } = gates();
    const r = g.route('cliproxy:anthropic', 2);
    r.note('quota', { resetAt: clock.t + 3600_000 });
    expect([r.limit, r.state()]).toEqual([8, 'learning']);
    r.setReady(0);
    r.note('quota', { resetAt: clock.t + 3600_000 });
    expect(r.state()).toBe('cooling');
    expect(r.snapshot().until).toBe(clock.t + 3600_000);
    // no reset known: the blind block
    const z = g.route('zai', 0);
    z.note('quota');
    expect(z.coolingUntil).toBe(clock.t + ROUTE_TUNING.blindBlockMs);
    // a plan back: not cooling any more
    r.setReady(1);
    expect(r.state()).not.toBe('cooling');
  });

  test('headers: remaining requests at in flight holds the limit; 0 left holds dispatch or cools', async () => {
    const { g, clock } = gates();
    const r = g.route('openai', 1);
    const a = await r.acquire(req());
    const b = await r.acquire(req());
    r.observe([{ name: 'requests', kind: 'rate', usedPercent: 99, remaining: 2, resetsAt: clock.t + 30_000 }], 0);
    expect(r.limit).toBe(2);
    r.observe([{ name: 'requests', kind: 'rate', usedPercent: 100, remaining: 0, resetsAt: clock.t + 30_000 }], 0);
    expect(r.pauseUntil).toBe(clock.t + 30_000);
    r.observe([{ name: 'requests', kind: 'rate', usedPercent: 100, remaining: 0, resetsAt: clock.t + 600_000 }], 0);
    expect(r.state()).toBe('cooling');
    // tokens: what is left under the average request times in flight
    const t = g.route('anthropic', 1);
    const s1 = await t.acquire(req());
    const s2 = await t.acquire(req());
    const s3 = await t.acquire(req());
    t.observe([{ name: 'tokens', kind: 'rate', usedPercent: 90, remaining: 20_000, resetsAt: clock.t + 60_000 }], 10_000);
    expect(t.limit).toBe(3);
    for (const s of [a, b, s1, s2, s3]) s.release();
  });

  test('retry budget: 10 % of the last five minutes, at least 3', async () => {
    const { g, clock } = gates();
    const r = g.route('zai', 1);
    expect([r.allowRetry(), r.allowRetry(), r.allowRetry(), r.allowRetry()]).toEqual([true, true, true, false]);
    clock.t += ROUTE_TUNING.retryWindowMs + 1;
    for (let i = 0; i < 50; i++) (await r.acquire(req())).release();
    expect(r.retryBudget).toBe(5);
  });

  test('persists the learned limit and restarts at half, an old entry at the start, a future cooling kept', () => {
    const store = kv();
    const { g, clock } = gates({ store });
    const r = g.route('cliproxy:anthropic', 2);
    r.limit = 30;
    g.route('zai', 0).note('quota', { resetAt: clock.t + 3600_000 });
    g.flush();
    const saved = store.map.get(ROUTES_KV) as Record<string, { limit: number; coolingUntil?: number }>;
    expect(saved['cliproxy:anthropic'].limit).toBe(30);
    expect(saved.zai.coolingUntil).toBe(clock.t + 3600_000);
    const again = gates({ store, now: clock }).g;
    expect(again.route('cliproxy:anthropic', 2).limit).toBe(15);
    expect(again.route('zai', 0).state()).toBe('cooling');
    // seven hours later: back at the start
    const old = gates({ store, now: { t: clock.t + 7 * 3600_000 } }).g;
    expect(old.route('cliproxy:anthropic', 2).limit).toBe(8);
    // dirty() writes at most once every 10 s, dispose writes what is left
    const store2 = kv();
    const d = gates({ store: store2 }).g;
    d.route('zai', 1).note('rate');
    expect(store2.map.has(ROUTES_KV)).toBe(false);
    d.dispose();
    expect(store2.map.has(ROUTES_KV)).toBe(true);
  });

  test('perProvider change moves every ceiling (refresh) and reset goes back to the start', () => {
    let per = 32;
    const g = new RouteGates({ perProvider: () => per, now: () => 1 });
    const r = g.route('zai', 1);
    r.limit = 30;
    per = 8;
    g.refresh();
    expect([r.ceiling, r.limit]).toEqual([8, 8]);
    r.note('rate');
    g.reset('zai');
    expect([r.limit, r.pauseUntil, r.state()]).toEqual([4, 0, 'learning']);
    g.dispose();
  });

  test('wait words', () => {
    expect(waitWords({ route: 'cliproxy:anthropic', label: 'x', ahead: 6, limit: 9, ceiling: 32, inFlight: 9, pauseMs: 40_000 })).toBe('waiting on cliproxy:anthropic (limit 9/32, 6 queued, backing off 40 s)');
  });
});

describe('fair dispatch', () => {
  async function fill(r: ReturnType<RouteGates['route']>, n: number, key = 'fill', cls: 0 | 1 | 2 | 3 = 2) {
    const s: RouteSlot[] = [];
    for (let i = 0; i < n; i++) s.push(await r.acquire(req(key, cls)));
    return s;
  }

  test('an owner turn goes before 50 queued workflow requests', async () => {
    const { g } = gates();
    const r = g.route('zai', 1);
    const held = await fill(r, 4);
    const order: string[] = [];
    const waits = Array.from({ length: 50 }, (_, i) => r.acquire(req(`run${i % 3}`)).then((s) => (order.push('wf'), s)));
    const owner = r.acquire(req('chat', 0)).then((s) => (order.push('owner'), s));
    held[0].release();
    (await owner).release();
    expect(order[0]).toBe('owner');
    for (const s of held.slice(1)) s.release();
    for (const w of waits) (await w).release();
    expect(r.inFlight).toBe(0);
  });

  test('workflow classes leave a quarter free while a chat used the route lately', async () => {
    const { g, clock } = gates();
    const r = g.route('cliproxy:anthropic', 2); // limit 8, reserve 2
    (await r.acquire(req('chat', 0))).release();
    const wf = await fill(r, 6);
    let got = false;
    const seventh = r.acquire(req()).then((s) => ((got = true), s));
    await Bun.sleep(0);
    expect(got).toBe(false);
    // a chat gets a reserved slot at once
    (await r.acquire(req('chat', 0))).release();
    // two minutes on, no chat: the reserve frees
    clock.t += ROUTE_TUNING.reserveRecentMs + 1;
    r.drain();
    (await seventh).release();
    expect(got).toBe(true);
    for (const s of wf) s.release();
    g.dispose();
  });

  test('weights 1:2 share slots 1:2, and the key with the fewest in flight goes next', async () => {
    const { g } = gates();
    const r = g.route('zai', 1);
    r.limit = 3;
    const held = await fill(r, 3, 'x');
    const got: Array<{ key: string; slot: RouteSlot; done?: boolean }> = [];
    const w: Promise<void>[] = [];
    for (const key of ['low', 'high']) for (let i = 0; i < 6; i++) w.push(r.acquire(req(key, 2, { weight: key === 'high' ? 2 : 1 })).then((slot) => void got.push({ key, slot })));
    for (const s of held) s.release();
    await Bun.sleep(0);
    // three free slots: low (0/1, first in), high (0/2), high (1/2 beats 1/1)
    expect(got.map((x) => x.key).sort()).toEqual(['high', 'high', 'low']);
    while (got.length < 12) {
      for (const x of got.filter((x) => !x.done)) {
        x.done = true;
        x.slot.release();
      }
      await Bun.sleep(0);
    }
    for (const x of got) x.slot.release();
    await Promise.all(w);
    expect(r.inFlight).toBe(0);
  });

  test('an aborted waiter leaves the queue and never holds a slot', async () => {
    const { g } = gates();
    const r = g.route('zai', 1);
    const held = await fill(r, 4);
    const ac = new AbortController();
    const waited: string[] = [];
    const p = r.acquire(req('a', 2, { signal: ac.signal, onWait: () => waited.push('wait') }));
    expect(r.queued).toBe(1);
    expect(waited).toEqual(['wait']);
    ac.abort();
    await expect(p).rejects.toThrow('aborted');
    expect(r.queued).toBe(0);
    held[0].release();
    expect(r.inFlight).toBe(3);
    held[0].release(); // twice is safe
    expect(r.inFlight).toBe(3);
    for (const s of held.slice(1)) s.release();
    expect(r.inFlight).toBe(0);
  });

  test('a pause holds dispatch until it ends', async () => {
    const { g, clock } = gates();
    const r = g.route('zai', 1);
    r.note('rate', { retryAfterMs: 5000 });
    let got = false;
    const p = r.acquire(req()).then((s) => ((got = true), s));
    await Bun.sleep(0);
    expect([got, r.state()]).toEqual([false, 'backing_off']);
    clock.t += 5000;
    r.drain();
    (await p).release();
    expect(got).toBe(true);
    g.dispose();
  });
});
