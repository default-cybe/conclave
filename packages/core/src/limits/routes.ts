/**
 * Route gates (#419, docs/WORKFLOWS.md "Budgets and concurrency"). Conclave
 * throttles model requests in flight per route, not live agents. A route is
 * one pool a provider counts against: a vendor's plans behind CLIProxyAPI
 * (cliproxy:anthropic), one API key provider (zai), or a member's own plan
 * or key (own:acc_7:openai).
 *
 * Each route learns its limit (AIMD): it starts at 4 per ready plan, grows
 * by one after a busy minute with no rate error, halves on a rate limit,
 * drops to 3/4 on an overload, and holds when rate headers say it is out.
 * A quota error leaves the limit alone: the plan is blocked by the accounts
 * service, and with no plan left the route is cooling until the reset.
 *
 * Slots go out fairly: owner chat turns first (class 0), then their Task and
 * Delegate children (1), workflow agents (2), routines and unattended runs
 * (3). Workflow classes keep a quarter of the route free while a chat used it
 * in the last two minutes. Inside a class the run or chat with the fewest
 * requests in flight for its weight goes next.
 *
 * Learned limits survive a restart (kv limits.routes.v1), halved.
 */
import type { LimitWindow } from '../types';
import { logger } from '../util/log';

const log = logger('routes');

/** Every tuning number in one place (spec 11.6): tune from the routes endpoint's metrics. */
export const ROUTE_TUNING = {
  /** Start: this many requests per ready plan, at least minStart. */
  startPerPlan: 4,
  minStart: 2,
  windowMs: 60_000,
  /** A window grows the limit only when its peak reached this share of it. */
  growAt: 0.8,
  shrinkDebounceMs: 10_000,
  rateFactor: 0.5,
  overloadFactor: 0.75,
  maxPauseMs: 60_000,
  jitterMinMs: 2000,
  jitterMaxMs: 8000,
  /** A quota block with no reset time cools the route this long. */
  blindBlockMs: 60_000,
  /** remaining 0 with a reset within this: hold dispatch; later: cooling. */
  holdMaxMs: 120_000,
  retryShare: 0.1,
  retryMin: 3,
  retryWindowMs: 5 * 60_000,
  p50DefaultMs: 20_000,
  samples: 50,
  /** Workflow classes leave the reserve free while a chat used the route within this. */
  reserveRecentMs: 120_000,
  persistMs: 10_000,
  restoreMaxAgeMs: 6 * 3600_000,
  /** A waiter older than this while its route has a free slot is a bug: logged. */
  watchdogMs: 120_000,
  hourMs: 3600_000,
};

export const ROUTES_KV = 'limits.routes.v1';

/** 0 owner or member chat turn, 1 its Task and Delegate children, 2 workflow agents, 3 routines and unattended runs. */
export type RouteClass = 0 | 1 | 2 | 3;
export type RouteState = 'learning' | 'ok' | 'full' | 'backing_off' | 'cooling';
/** How a request ended, for AIMD. */
export type RouteOutcome = 'rate' | 'overload' | 'quota';

export interface RouteRequest {
  cls: RouteClass;
  /** The workflow run id, else the root session id. */
  fairKey: string;
  /** Run priority: low 0.5, normal 1, high 2. */
  weight?: number;
  signal?: AbortSignal;
  /** Runs once when the request has to wait. */
  onWait?: (w: RouteWait) => void;
  /** Names the waiter for ahead() (a workflow call: runId#seq). */
  tag?: string;
}

export interface RouteWait {
  route: string;
  label: string;
  /** Requests ahead of this one. */
  ahead: number;
  limit: number;
  ceiling: number;
  inFlight: number;
  /** Dispatch is paused (backing off) for this long. */
  pauseMs: number;
}

export interface RouteSlot {
  /** Give the slot back. `ms`: the request succeeded and took this long (the wait estimate learns from it). Safe to call twice. */
  release(ms?: number): void;
}

export interface RouteSnapshot {
  key: string;
  label: string;
  limit: number;
  ceiling: number;
  ready: number;
  inFlight: number;
  queued: number;
  p50Ms: number;
  p95Ms: number;
  /** Estimated wait for a new request: queued / limit x p50. */
  waitMs: number;
  state: RouteState;
  /** backing_off or cooling: until when. */
  until?: number;
  reason?: string;
  rateLimitsHour: number;
  overflowsHour: number;
  retries: number;
  retryBudget: number;
}

interface Saved {
  limit: number;
  coolingUntil?: number;
  reason?: string;
  updatedAt: number;
}

interface Waiter {
  seq: number;
  cls: RouteClass;
  fairKey: string;
  weight: number;
  at: number;
  tag?: string;
  grant: () => void;
}

interface KvLike {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
}

export interface RouteGatesOptions {
  kv?: KvLike;
  /** Most requests per plan or key (workflows.perProvider). */
  perProvider: () => number;
  now?: () => number;
  /** Something a client shows changed (at most once a second). */
  onChange?: () => void;
  /** Jitter source, tests pin it. */
  random?: () => number;
}

function prune(list: number[], since: number): void {
  let i = 0;
  while (i < list.length && list[i] < since) i++;
  if (i) list.splice(0, i);
}

function quantile(samples: number[], q: number, fallback: number): number {
  if (!samples.length) return fallback;
  const s = [...samples].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

export class RouteLimiter {
  limit: number;
  ceiling = 1;
  ready = 0;
  label: string;
  inFlight = 0;
  /** In flight of classes 2 and 3. */
  private lowInFlight = 0;
  private byKey = new Map<string, number>();
  readonly waiters: Waiter[] = [];
  private seq = 0;
  private windowStart: number;
  private peak = 0;
  private rateInWindow = false;
  private grownOnce = false;
  private lastShrink = Number.NEGATIVE_INFINITY;
  pauseUntil = 0;
  coolingUntil = 0;
  reason?: string;
  private frozenUntil = 0;
  private lastInteractive = Number.NEGATIVE_INFINITY;
  private samples: number[] = [];
  private requests: number[] = [];
  private retries: number[] = [];
  private rateHits: number[] = [];
  private overflows: number[] = [];
  private avgTokens = 0;
  private avgOutput = 0;
  private wake?: ReturnType<typeof setTimeout>;
  private wakeTime = 0;
  private watchdogAt = 0;

  constructor(
    readonly key: string,
    private readonly gates: RouteGates,
    ready: number,
    saved?: Saved,
  ) {
    this.label = key;
    const now = gates.now();
    this.windowStart = now;
    this.limit = 1;
    this.setReady(ready);
    this.limit = this.start;
    if (saved) {
      // a fresh entry restarts at half what it learned, never below the start; an old one at the start
      if (now - saved.updatedAt < ROUTE_TUNING.restoreMaxAgeMs) this.limit = Math.min(this.ceiling, Math.max(this.start, Math.floor(saved.limit / 2)));
      if (saved.coolingUntil && saved.coolingUntil > now) {
        this.coolingUntil = saved.coolingUntil;
        this.reason = saved.reason;
      }
    }
  }

  get start(): number {
    return Math.min(this.ceiling, Math.max(ROUTE_TUNING.minStart, ROUTE_TUNING.startPerPlan * this.ready));
  }

  /** The plans or keys that can take a request now; the ceiling follows (sign out, cooldown, noteLimit). */
  setReady(ready: number): void {
    this.ready = Math.max(0, ready);
    this.ceiling = Math.max(1, this.gates.perProvider()) * Math.max(1, this.ready);
    if (this.limit > this.ceiling) this.limit = this.ceiling;
    if (this.ready > 0 && this.coolingUntil && this.reason === 'quota') this.coolingUntil = 0;
  }

  get queued(): number {
    return this.waiters.length;
  }

  get p50(): number {
    return quantile(this.samples, 0.5, ROUTE_TUNING.p50DefaultMs);
  }

  waitMs(): number {
    const now = this.gates.now();
    const pause = Math.max(0, this.pauseUntil - now);
    return pause + Math.round((this.waiters.length / Math.max(1, this.limit)) * this.p50);
  }

  state(now = this.gates.now()): RouteState {
    if (this.coolingUntil > now) return 'cooling';
    if (this.pauseUntil > now) return 'backing_off';
    if (this.inFlight >= this.limit && this.waiters.length) return 'full';
    if (!this.grownOnce && this.samples.length < 5 && this.lastShrink === Number.NEGATIVE_INFINITY) return 'learning';
    return 'ok';
  }

  get free(): number {
    return Math.max(0, this.limit - this.inFlight);
  }

  /** The end of a 60 s window: +1 when it was busy and clean. Idle routes never grow. */
  private tick(now: number): void {
    if (now - this.windowStart < ROUTE_TUNING.windowMs) return;
    if (!this.rateInWindow && this.peak >= ROUTE_TUNING.growAt * this.limit && now >= this.frozenUntil && this.limit < this.ceiling) {
      this.limit++;
      this.grownOnce = true;
      this.gates.dirty();
    }
    this.windowStart = now;
    this.peak = this.inFlight;
    this.rateInWindow = false;
  }

  acquire(req: RouteRequest): Promise<RouteSlot> {
    if (req.signal?.aborted) return Promise.reject(new Error('aborted'));
    const now = this.gates.now();
    this.tick(now);
    if (req.cls <= 1) this.lastInteractive = now;
    const w: Waiter = { seq: this.seq++, cls: req.cls, fairKey: req.fairKey, weight: req.weight && req.weight > 0 ? req.weight : 1, at: now, ...(req.tag ? { tag: req.tag } : {}), grant: () => undefined };
    return new Promise<RouteSlot>((resolve, reject) => {
      const onAbort = () => {
        const i = this.waiters.indexOf(w);
        if (i === -1) return; // already granted: the caller holds the slot and releases it
        this.waiters.splice(i, 1);
        this.gates.changed();
        reject(new Error('aborted'));
      };
      w.grant = () => {
        req.signal?.removeEventListener('abort', onAbort);
        resolve(this.take(w));
      };
      this.waiters.push(w);
      req.signal?.addEventListener('abort', onAbort, { once: true });
      this.drain();
      if (this.waiters.includes(w)) {
        this.gates.changed();
        try {
          req.onWait?.({ route: this.key, label: this.label, ahead: this.waiters.indexOf(w), limit: this.limit, ceiling: this.ceiling, inFlight: this.inFlight, pauseMs: Math.max(0, this.pauseUntil - now) });
        } catch {
          /* a listener's error is not the request's */
        }
      }
    });
  }

  private take(w: Waiter): RouteSlot {
    this.inFlight++;
    if (w.cls >= 2) this.lowInFlight++;
    this.byKey.set(w.fairKey, (this.byKey.get(w.fairKey) ?? 0) + 1);
    this.peak = Math.max(this.peak, this.inFlight);
    const now = this.gates.now();
    this.requests.push(now);
    prune(this.requests, now - ROUTE_TUNING.retryWindowMs);
    this.gates.changed();
    let done = false;
    return {
      release: (ms?: number) => {
        if (done) return;
        done = true;
        this.inFlight--;
        if (w.cls >= 2) this.lowInFlight--;
        const n = (this.byKey.get(w.fairKey) ?? 1) - 1;
        if (n > 0) this.byKey.set(w.fairKey, n);
        else this.byKey.delete(w.fairKey);
        if (ms !== undefined && Number.isFinite(ms) && ms >= 0) {
          this.samples.push(ms);
          if (this.samples.length > ROUTE_TUNING.samples) this.samples.shift();
        }
        this.tick(this.gates.now());
        this.drain();
        this.gates.changed();
      },
    };
  }

  /** Requests ahead of the waiter with this tag (a lower class, or the same class and earlier), or undefined when it is not waiting. */
  ahead(tag: string): number | undefined {
    const me = this.waiters.find((w) => w.tag === tag);
    if (!me) return undefined;
    return this.waiters.filter((w) => w !== me && (w.cls < me.cls || (w.cls === me.cls && w.seq < me.seq))).length;
  }

  /** True while classes 2-3 must leave the reserve free. */
  private reserveHeld(now: number): boolean {
    if (this.limit < 2 || now - this.lastInteractive >= ROUTE_TUNING.reserveRecentMs) return false;
    return this.lowInFlight >= this.limit - Math.max(1, Math.ceil(this.limit / 4));
  }

  /** The next waiter to serve, or undefined: lowest class, then the fair key with the fewest in flight for its weight, then FIFO. */
  private pick(now: number): Waiter | undefined {
    if (!this.waiters.length || this.inFlight >= this.limit || now < this.pauseUntil) return undefined;
    let cls = 3;
    for (const w of this.waiters) if (w.cls < cls) cls = w.cls;
    if (cls >= 2 && this.reserveHeld(now)) return undefined;
    let best: Waiter | undefined;
    let bestShare = Infinity;
    for (const w of this.waiters) {
      if (w.cls !== cls) continue;
      const share = (this.byKey.get(w.fairKey) ?? 0) / w.weight;
      if (share < bestShare || (share === bestShare && best && w.seq < best.seq)) {
        best = w;
        bestShare = share;
      }
    }
    return best;
  }

  drain(): void {
    const now = this.gates.now();
    for (;;) {
      const w = this.pick(now);
      if (!w) break;
      this.waiters.splice(this.waiters.indexOf(w), 1);
      w.grant();
    }
    if (!this.waiters.length) return;
    if (now < this.pauseUntil) this.wakeAt(this.pauseUntil);
    // workflow waiters held by the reserve: look again when the last chat request ages out
    else if (this.inFlight < this.limit && this.reserveHeld(now)) this.wakeAt(this.lastInteractive + ROUTE_TUNING.reserveRecentMs);
    // watchdog: a free slot, no pause and no reserve hold, yet someone waits long
    if (this.inFlight < this.limit && now >= this.pauseUntil && now - this.waiters[0].at > ROUTE_TUNING.watchdogMs && now - this.watchdogAt > ROUTE_TUNING.watchdogMs && !this.reserveHeld(now)) {
      this.watchdogAt = now;
      log.error(`${this.key}: a request waited ${Math.round((now - this.waiters[0].at) / 1000)}s with ${this.limit - this.inFlight} free slots`);
    }
  }

  private wakeAt(at: number): void {
    if (this.wake && this.wakeTime <= at) return;
    if (this.wake) clearTimeout(this.wake);
    this.wakeTime = at;
    this.wake = setTimeout(() => {
      this.wake = undefined;
      this.drain();
      this.gates.changed();
    }, Math.max(0, at - this.gates.now()) + 5);
    (this.wake as { unref?: () => void }).unref?.();
  }

  private pause(now: number, retryAfterMs?: number): void {
    const ms = retryAfterMs !== undefined && retryAfterMs > 0 ? Math.min(ROUTE_TUNING.maxPauseMs, retryAfterMs) : ROUTE_TUNING.jitterMinMs + Math.floor(this.gates.random() * (ROUTE_TUNING.jitterMaxMs - ROUTE_TUNING.jitterMinMs));
    this.pauseUntil = Math.max(this.pauseUntil, now + ms);
    if (this.waiters.length) this.wakeAt(this.pauseUntil);
  }

  /** A request ended with a rate limit, an overload or a quota error. */
  /** `pause: false`: shrink without pausing (the request fails over to another plan instead of trying again). */
  note(outcome: RouteOutcome, info: { retryAfterMs?: number; resetAt?: number; pause?: boolean } = {}): void {
    const now = this.gates.now();
    if (outcome === 'quota') {
      // the accounts block the plan; only with none left is the whole route cooling
      if (this.ready === 0) {
        this.coolingUntil = Math.max(this.coolingUntil, info.resetAt && info.resetAt > now ? info.resetAt : now + ROUTE_TUNING.blindBlockMs);
        this.reason = 'quota';
      }
      this.gates.dirty();
      return;
    }
    this.rateHits.push(now);
    prune(this.rateHits, now - ROUTE_TUNING.hourMs);
    this.rateInWindow = true;
    if (now - this.lastShrink >= ROUTE_TUNING.shrinkDebounceMs) {
      // a burst of errors from requests sent together counts once
      this.limit = Math.max(1, Math.floor(this.limit * (outcome === 'rate' ? ROUTE_TUNING.rateFactor : ROUTE_TUNING.overloadFactor)));
      this.lastShrink = now;
    }
    if (info.pause !== false) this.pause(now, info.retryAfterMs);
    this.gates.dirty();
  }

  /** Rate headers from a response: hold at what is left, or pause until a near reset. `tokens` is a call's input (cache writes in), `outputTokens` its output. */
  observe(windows: LimitWindow[], tokens: number, outputTokens = 0): void {
    const now = this.gates.now();
    if (tokens > 0) this.avgTokens = this.avgTokens ? this.avgTokens * 0.9 + tokens * 0.1 : tokens;
    if (outputTokens > 0) this.avgOutput = this.avgOutput ? this.avgOutput * 0.9 + outputTokens * 0.1 : outputTokens;
    for (const w of windows) {
      if (w.remaining === undefined) continue;
      const kind = `${w.kind ?? ''} ${w.name}`.toLowerCase();
      const reqs = kind.includes('request');
      const toks = kind.includes('token');
      if (!reqs && !toks) continue;
      if (reqs && w.remaining === 0 && w.resetsAt) {
        if (w.resetsAt - now <= ROUTE_TUNING.holdMaxMs) this.pauseUntil = Math.max(this.pauseUntil, w.resetsAt);
        else {
          this.coolingUntil = Math.max(this.coolingUntil, w.resetsAt);
          this.reason = 'headers';
        }
        this.gates.dirty();
        continue;
      }
      // an input or output window against that side's average; a combined one against both
      const avg = kind.includes('output') ? this.avgOutput : kind.includes('input') ? this.avgTokens : this.avgTokens + this.avgOutput;
      const low = reqs ? w.remaining <= this.inFlight : avg > 0 && w.remaining < avg * this.inFlight;
      if (low) {
        this.limit = Math.max(1, Math.min(this.limit, this.inFlight));
        this.frozenUntil = Math.max(this.frozenUntil, w.resetsAt ?? now + ROUTE_TUNING.windowMs);
        this.gates.dirty();
      }
    }
  }

  /** May this request retry after a rate error? 10 % of the last five minutes' requests, at least 3. */
  allowRetry(): boolean {
    const now = this.gates.now();
    prune(this.retries, now - ROUTE_TUNING.retryWindowMs);
    prune(this.requests, now - ROUTE_TUNING.retryWindowMs);
    if (this.retries.length >= this.retryBudget) return false;
    this.retries.push(now);
    return true;
  }

  get retryBudget(): number {
    return Math.max(ROUTE_TUNING.retryMin, Math.floor(ROUTE_TUNING.retryShare * this.requests.length));
  }

  noteOverflow(): void {
    const now = this.gates.now();
    this.overflows.push(now);
    prune(this.overflows, now - ROUTE_TUNING.hourMs);
    this.gates.changed();
  }

  /** Settings > Workflows Reset: back to the start, not cooling, not paused. */
  reset(): void {
    this.limit = this.start;
    this.coolingUntil = 0;
    this.pauseUntil = 0;
    this.frozenUntil = 0;
    this.reason = undefined;
    this.lastShrink = Number.NEGATIVE_INFINITY;
    this.grownOnce = false;
    this.gates.dirty();
    this.drain();
  }

  saved(): Saved {
    const now = this.gates.now();
    return { limit: this.limit, ...(this.coolingUntil > now ? { coolingUntil: this.coolingUntil, ...(this.reason ? { reason: this.reason } : {}) } : {}), updatedAt: now };
  }

  snapshot(): RouteSnapshot {
    const now = this.gates.now();
    this.tick(now);
    prune(this.rateHits, now - ROUTE_TUNING.hourMs);
    prune(this.overflows, now - ROUTE_TUNING.hourMs);
    prune(this.retries, now - ROUTE_TUNING.retryWindowMs);
    const state = this.state(now);
    return {
      key: this.key,
      label: this.label,
      limit: this.limit,
      ceiling: this.ceiling,
      ready: this.ready,
      inFlight: this.inFlight,
      queued: this.waiters.length,
      p50Ms: this.p50,
      p95Ms: quantile(this.samples, 0.95, ROUTE_TUNING.p50DefaultMs),
      waitMs: this.waitMs(),
      state,
      ...(state === 'cooling' ? { until: this.coolingUntil } : state === 'backing_off' ? { until: this.pauseUntil } : {}),
      ...(this.reason && state === 'cooling' ? { reason: this.reason } : {}),
      rateLimitsHour: this.rateHits.length,
      overflowsHour: this.overflows.length,
      retries: this.retries.length,
      retryBudget: this.retryBudget,
    };
  }

  dispose(): void {
    if (this.wake) clearTimeout(this.wake);
    this.wake = undefined;
  }
}

/** Every route's limiter, the persistence and the change signal. One per engine (limits/attached.ts). */
export class RouteGates {
  private routes = new Map<string, RouteLimiter>();
  private restored: Record<string, Saved>;
  private saveTimer?: ReturnType<typeof setTimeout>;
  private changeTimer?: ReturnType<typeof setTimeout>;
  private lastChange = 0;
  readonly now: () => number;
  readonly random: () => number;
  readonly perProvider: () => number;
  /** A workflow run's priority weight by its fair key (WorkflowService sets it). */
  weightOf: (fairKey: string) => number = () => 1;

  constructor(private readonly opts: RouteGatesOptions) {
    this.now = opts.now ?? Date.now;
    this.random = opts.random ?? Math.random;
    this.perProvider = opts.perProvider;
    let raw: unknown = {};
    try {
      raw = opts.kv?.get<Record<string, Saved>>(ROUTES_KV, {}) ?? {};
    } catch {
      raw = {};
    }
    this.restored = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, Saved>) : {};
  }

  /** The route's limiter, made on first use; `ready` updates its ceiling. */
  route(key: string, ready?: number, label?: string): RouteLimiter {
    let r = this.routes.get(key);
    if (!r) {
      const saved = this.restored[key];
      r = new RouteLimiter(key, this, ready ?? 1, saved && typeof saved.limit === 'number' && typeof saved.updatedAt === 'number' ? saved : undefined);
      this.routes.set(key, r);
    } else if (ready !== undefined && ready !== r.ready) {
      r.setReady(ready);
      r.drain();
    }
    if (label) r.label = label;
    return r;
  }

  /** The route if it exists, without making one. */
  peek(key: string): RouteLimiter | undefined {
    return this.routes.get(key);
  }

  acquire(key: string, ready: number, req: RouteRequest, label?: string): Promise<RouteSlot> {
    return this.route(key, ready, label).acquire({ ...req, weight: req.weight ?? this.weightOf(req.fairKey) });
  }

  /** perProvider changed: every ceiling follows. */
  refresh(): void {
    for (const r of this.routes.values()) {
      r.setReady(r.ready);
      r.drain();
    }
    this.changed();
  }

  reset(key: string): boolean {
    const r = this.routes.get(key);
    if (!r) return false;
    r.reset();
    this.changed();
    return true;
  }

  snapshot(): RouteSnapshot[] {
    return [...this.routes.values()].map((r) => r.snapshot()).sort((a, b) => a.key.localeCompare(b.key));
  }

  /** Something the routes table shows changed: onChange at most once a second. */
  changed(): void {
    if (!this.opts.onChange || this.changeTimer) return;
    const wait = Math.max(0, 1000 - (this.now() - this.lastChange));
    this.changeTimer = setTimeout(() => {
      this.changeTimer = undefined;
      this.lastChange = this.now();
      try {
        this.opts.onChange?.();
      } catch (err) {
        log.warn('routes change listener failed', err);
      }
    }, wait);
    (this.changeTimer as { unref?: () => void }).unref?.();
  }

  /** A learned value changed: written at most once every 10 s. */
  dirty(): void {
    this.changed();
    if (!this.opts.kv || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      this.flush();
    }, ROUTE_TUNING.persistMs);
    (this.saveTimer as { unref?: () => void }).unref?.();
  }

  flush(): void {
    if (!this.opts.kv) return;
    const out: Record<string, Saved> = { ...this.restored };
    for (const [k, r] of this.routes) out[k] = r.saved();
    // entries too old to restore leave the store
    const now = this.now();
    for (const [k, v] of Object.entries(out)) if (!v || now - v.updatedAt > ROUTE_TUNING.restoreMaxAgeMs) delete out[k];
    try {
      this.opts.kv.set(ROUTES_KV, out);
    } catch (err) {
      log.warn('could not save route limits', err);
    }
  }

  dispose(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
      this.flush();
    }
    if (this.changeTimer) clearTimeout(this.changeTimer);
    this.changeTimer = undefined;
    for (const r of this.routes.values()) r.dispose();
  }
}

/**
 * The route a request counts against (spec 2.1): a member's own plan or key
 * is its own route; a CLIProxyAPI model is its vendor's plan pool; an API key
 * provider is one route.
 */
export function routeKey(o: { provider: string; gateway?: string; vendor?: string; paidBy?: 'hub' | 'own'; accountId?: string }): string {
  if (o.paidBy === 'own') return `own:${o.accountId ?? 'member'}:${o.vendor ?? o.provider}`;
  if (o.gateway && o.provider === o.gateway) return `${o.provider}:${o.vendor ?? 'other'}`;
  return o.provider;
}

/** The fairness class of a request's session (spec 2.4). */
export function classOf(o: { workflow: boolean; unattended: boolean; child: boolean }): RouteClass {
  if (o.unattended) return 3;
  if (o.workflow) return 2;
  return o.child ? 1 : 0;
}

/** Run priority word to weight. */
export function priorityWeight(p: unknown): number {
  return p === 'low' ? 0.5 : p === 'high' ? 2 : 1;
}

/** "waiting on cliproxy:anthropic (limit 9/32, 6 queued, backing off 40 s)". */
export function waitWords(w: RouteWait): string {
  const parts = [`limit ${w.limit}/${w.ceiling}`, `${w.ahead} queued`];
  if (w.pauseMs > 0) parts.push(`backing off ${Math.ceil(w.pauseMs / 1000)} s`);
  return `waiting on ${w.route} (${parts.join(', ')})`;
}
