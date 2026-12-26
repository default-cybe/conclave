/**
 * Plans people on one hub lend each other (people/access.ts): who may, both
 * directions, and that the lender's rule is read on every call. Each side is
 * a path on the harness's mock server, so a request says whose plan took it.
 *
 *   bun test packages/core/test/people/plan-sharing.test.ts
 */
import { afterAll, beforeAll, beforeEach, expect, spyOn, test } from 'bun:test';
import { accountsOf } from '../../src/accounts/attached';
import { modelPin } from '../../src/session/model-pin';
import { isShared, SharedPlanProvider, type LentPlan, type MemberPlanEntry, type MemberPlans } from '../../src/people/plans';
import { tierCandidates } from '../../src/limits/overflow';
import { ProviderError } from '../../src/providers/types';
import { handleLimit, nextAccount, switchBack } from '../../src/session/limits';
import { startTestEngine, type TestEngine } from '../engine/harness';

let t: TestEngine;
let nihir = '';
let carol = '';
let entry: MemberPlanEntry;
/** What each side lends, by borrower. */
let ownerLends: Record<string, LentPlan[]> = {};
let nihirLends: Record<string, LentPlan[]> = {};
/** His own plans with room now. */
let ready: unknown[] = [];
let reset: number | undefined;
const MODEL = 'claude-sonnet-5-5';
const lent = (prefix: string, open = true): LentPlan => ({ account: `acc-${prefix}`, label: prefix, prefix, models: [`${prefix}/${MODEL}`], open, why: '' });
const plans: MemberPlans = {
  entry: (id) => (id === nihir ? entry : undefined),
  count: (id) => (id === nihir ? 1 : 0),
  onChange: () => () => {},
  readyAccounts: () => ready as never,
  nextReset: () => reset,
  lentTo: (lender, borrower) => (lender === nihir ? (nihirLends[borrower] ?? []) : []),
};
const circle = (names: string[] | null) => t.engine.config.update({ models: { planSharing: names } } as never);
/** The list of lenders is kept a second. */
const settle = () => (t.engine.access as unknown as { lentCache: Map<string, unknown> }).lentCache.clear();

beforeAll(async () => {
  t = await startTestEngine({ script: [[{ text: 'ok' }]], extraProviders: { cliproxy: [MODEL, `mine/${MODEL}`, `cvp/${MODEL}`], 'shared-ollama': [MODEL] } });
  t.engine.config.setRuntime({ providers: { cliproxy: { enabled: true } } } as never, 'cliproxy');
  nihir = t.engine.people.create({ name: 'nihir' }).id;
  carol = t.engine.people.create({ name: 'carol' }).id;
  entry = { config: { type: 'anthropic', baseUrl: `${t.engine.config.get().providers.mock.baseUrl}/p/nihir-own`, models: [MODEL, `his/${MODEL}`] }, apiKey: 'cpk-nihir' } as MemberPlanEntry;
  t.engine.access.setPlans(plans);
  t.engine.access.setOwnerLending((b) => ownerLends[b] ?? []);
});
afterAll(async () => {
  t.engine.access.setPlans(undefined);
  await t.close();
});
beforeEach(() => {
  ownerLends = { [nihir]: [lent('mine')], [carol]: [lent('mine')] };
  nihirLends = { owner: [lent('his')] };
  circle([nihir]);
  ready = [];
  reset = undefined;
  settle();
});

/** One turn: the sides that took it, and what the chat says. */
async function turn(accountId: string, model: string) {
  const before = t.requestProviders.length;
  const s = await t.engine.createSession({ agent: 'coder', model } as never, accountId);
  await t.run(s.id, 'hello').catch(() => undefined);
  const rows = t.engine.repos.db.query("SELECT paid_by, cost_usd, api_value_usd FROM usage WHERE session_id = ? AND purpose = 'turn'").all(s.id) as Array<{ paid_by: string; cost_usd: number; api_value_usd: number }>;
  return { sides: [...new Set(t.requestProviders.slice(before))], text: JSON.stringify(t.engine.getMessages(s.id)), rows };
}
const listed = async (accountId: string) => (await t.engine.listModels(accountId)).filter((g) => isShared(g.provider)).flatMap((g) => g.models.map((m) => m.ref));

test("his call runs on the owner's lent plan, and hers on his: no money, no budget", async () => {
  const his = await turn(nihir, `shared-owner/mine/${MODEL}`);
  expect(his.sides).toEqual(['cliproxy']);
  expect(his.rows.map((r) => r.paid_by)).toEqual(['own']);
  expect(t.engine.access.spent(nihir, 'cliproxy')).toBe(0);
  const back = await turn('owner', `shared-${nihir}/his/${MODEL}`);
  expect(back.sides).toEqual(['nihir-own']);
  expect(back.rows).toHaveLength(1);
});

test('a closed plan takes no call, from the next one on, and leaves the list', async () => {
  expect(await listed(nihir)).toEqual([`shared-owner/mine/${MODEL}`]);
  ownerLends = { [nihir]: [lent('mine', false)] };
  // the kept list still has it: the call reads the rule itself
  const r = await turn(nihir, `shared-owner/mine/${MODEL}`);
  expect(r.sides).toEqual([]);
  expect(r.text).toContain('not shared right now');
  settle();
  expect(await listed(nihir)).toEqual([]);
});

test('only the plan that is lent: another plan of the lender, or the bare id, is refused', async () => {
  for (const ref of [`shared-owner/cvp/${MODEL}`, `shared-owner/${MODEL}`]) expect([ref, (await turn(nihir, ref)).sides]).toEqual([ref, []]);
});

test('his own plan at its limit: the chat goes on on the lent plan, and back once his has room', async () => {
  const s = await t.engine.createSession({ agent: 'coder', model: `cliproxy/his/${MODEL}` } as never, nihir);
  const next = nextAccount(t.engine, s.id, `cliproxy/his/${MODEL}`);
  expect(next).toMatchObject({ ref: `shared-owner/mine/${MODEL}` });
  // a refusal never goes to someone else's plan
  expect(nextAccount(t.engine, s.id, `cliproxy/his/${MODEL}`, { exact: true })).toBeUndefined();
  t.engine.updateSession(s.id, { model: next!.ref });
  t.engine.patchMeta(s.id, { limitSwitch: { from: `cliproxy/his/${MODEL}`, to: next!.ref, at: Date.now() - 60_000, until: Date.now() - 1 } });
  expect(switchBack(t.engine, s.id)).toBeUndefined();
  ready = [{ id: 'his', kind: 'subscription', prefix: 'his' }];
  expect(switchBack(t.engine, s.id)).toBe(`cliproxy/his/${MODEL}`);
  expect(t.engine.getSession(s.id)!.model).toBe(`cliproxy/his/${MODEL}`);
  // closed: nothing to move to
  ownerLends = { [nihir]: [lent('mine', false)] };
  ready = [];
  expect(nextAccount(t.engine, s.id, `cliproxy/his/${MODEL}`)).toBeUndefined();
});

const quota = () => new ProviderError('quota', 'limit', { provider: 'shared-owner' });
const closedError = () => new ProviderError('quota', 'not shared right now', { provider: 'shared-owner', code: 'plan_closed' });
const limitHit = (id: string, model: string, err: ProviderError, tried: string[]) => handleLimit(t.engine, { id } as never, model, err, tried);

test('two lent plans that are both full: each is tried once, then the turn stops', async () => {
  t.engine.config.setRuntime({ providers: { cliproxy: { enabled: true, models: [MODEL, `mine/${MODEL}`, `cvp/${MODEL}`, `two/${MODEL}`] } } } as never, 'cliproxy');
  ownerLends = { [nihir]: [lent('mine'), lent('two')] };
  settle();
  const from = `cliproxy/his/${MODEL}`;
  const s = await t.engine.createSession({ agent: 'coder', model: from } as never, nihir);
  const tried = [from];
  for (let model = from; ; ) {
    const out = await limitHit(s.id, model, quota(), tried);
    if (!out.fallback) break;
    model = out.fallback;
    tried.push(model);
    expect(tried.length).toBeLessThan(5);
  }
  expect(tried).toEqual([from, `shared-owner/mine/${MODEL}`, `shared-owner/two/${MODEL}`]);
});

test('a model whose own week is full is not lent, the others of the plan are', async () => {
  const mine = { ...lent('mine'), models: [`mine/${MODEL}`, 'mine/claude-opus-5-5'], limited: ['mine/claude-opus-5-5'] };
  ownerLends = { [nihir]: [mine] };
  settle();
  expect(t.engine.access.lentRefs(nihir, 'claude-opus-5-5')).toEqual([]);
  expect(t.engine.access.lentRefs(nihir, MODEL)).toHaveLength(1);
  expect(t.engine.access.lentPlan(nihir, 'shared-owner', 'mine/claude-opus-5-5')?.open).toBe(false);
});

test('the lent plan closed: his own plan at once when it has room, else parked until its reset as it is now, not one that passed', async () => {
  const on = `shared-owner/mine/${MODEL}`;
  const start = async () => {
    const s = await t.engine.createSession({ agent: 'coder', model: on } as never, nihir);
    t.engine.patchMeta(s.id, { limitSwitch: { from: `cliproxy/his/${MODEL}`, to: on, at: Date.now() - 60_000, until: Date.now() - 1000 } });
    return s.id;
  };
  const a = await start();
  ready = [{ id: 'his', kind: 'subscription', prefix: 'his' }];
  ownerLends = {};
  expect(await limitHit(a, on, closedError(), [on])).toEqual({ fallback: `cliproxy/his/${MODEL}` });
  // one put there by hand goes back the same way, at the start of its next turn
  ownerLends = { [nihir]: [lent('mine')] };
  settle();
  const b = (await t.engine.createSession({ agent: 'coder', model: on } as never, nihir)).id;
  expect(switchBack(t.engine, b)).toBeUndefined();
  ownerLends = { [nihir]: [lent('mine', false)] };
  expect(switchBack(t.engine, b)).toBe(`cliproxy/his/${MODEL}`);
  // his week is full too
  ownerLends = { [nihir]: [lent('mine')] };
  ready = [];
  settle();
  const c = await start();
  ownerLends = { [nihir]: [lent('mine', false)] };
  reset = Date.now() + 3_600_000;
  expect(await limitHit(c, on, closedError(), [on])).toEqual({ parked: true });
  expect(t.engine.getSession(c)!.resumeAt).toBe(reset);
  reset = undefined;
  ownerLends = { [nihir]: [lent('mine')] };
  settle();
  const d = await start();
  ownerLends = { [nihir]: [lent('mine', false)] };
  expect(await limitHit(d, on, closedError(), [on])).toEqual({});
});

test('a lent plan that is shut: Same model for all work keeps its model, and a one-turn pick goes to his own plan without moving the chat', async () => {
  const on = `shared-owner/mine/${MODEL}`;
  const pinned = await t.engine.createSession({ agent: 'coder', model: on, chat: { sameModel: true } } as never, nihir);
  const other = await t.engine.createSession({ agent: 'coder', model: `cliproxy/${MODEL}` } as never, nihir);
  ownerLends = { [nihir]: [lent('mine', false)] };
  settle();
  expect(modelPin(t.engine, t.engine.getSession(pinned.id)!)).toBe(on);
  ready = [{ id: 'his', kind: 'subscription', prefix: 'his' }];
  expect(await limitHit(other.id, on, closedError(), [on])).toEqual({ fallback: `cliproxy/his/${MODEL}` });
  expect(t.engine.getSession(other.id)!.model).toBe(`cliproxy/${MODEL}`);
});

test("the owner's chat never leaves a lent plan for an API key", async () => {
  const on = `shared-${nihir}/his/${MODEL}`;
  const s = await t.engine.createSession({ agent: 'coder', model: on } as never);
  const accounts = accountsOf(t.engine)!;
  const plan = spyOn(accounts, 'readyAccounts').mockReturnValue([{ id: 'plain', kind: 'subscription' }] as never);
  // the saved order sends the bare id to the key
  const order = spyOn(accounts, 'providersFor').mockReturnValue(['mock', 'cliproxy']);
  try {
    nihirLends = { owner: [lent('his', false)] };
    settle();
    expect(t.engine.registryFor(t.engine.getSession(s.id)!).resolve(`cliproxy/${MODEL}`).provider).toBe('mock');
    expect(await limitHit(s.id, on, closedError(), [on])).toEqual({});
    order.mockReturnValue(['cliproxy', 'mock']);
    expect(await limitHit(s.id, on, closedError(), [on])).toEqual({ fallback: `cliproxy/${MODEL}` });
  } finally {
    plan.mockRestore();
    order.mockRestore();
  }
});

test('two plans of his own that both say 429 while they read as ready are tried once each', async () => {
  const keep = entry;
  entry = { ...entry, config: { ...entry.config, models: [MODEL, `his/${MODEL}`, `hers/${MODEL}`] } } as MemberPlanEntry;
  ownerLends = {};
  ready = [{ id: 'his', kind: 'subscription', prefix: 'his' }, { id: 'hers', kind: 'subscription', prefix: 'hers' }];
  settle();
  const from = `cliproxy/his/${MODEL}`;
  const s = await t.engine.createSession({ agent: 'coder', model: from } as never, nihir);
  expect(nextAccount(t.engine, s.id, from, { tried: [from] })?.ref).toBe(`cliproxy/hers/${MODEL}`);
  expect(nextAccount(t.engine, s.id, `cliproxy/hers/${MODEL}`, { tried: [from, `cliproxy/hers/${MODEL}`] })).toBeUndefined();
  entry = keep;
});

test('a tier word never picks a lent plan, and a provider the owner named shared-... is just a provider', async () => {
  const s = await t.engine.createSession({ agent: 'coder', model: `mock/${MODEL}` } as never);
  for (const tier of ['fast', 'smart', 'deep']) expect((await tierCandidates(t.engine, s.id, tier)).filter(isShared)).toEqual([]);
  expect((await turn('owner', `shared-ollama/${MODEL}`)).sides).toEqual(['shared-ollama']);
});

test("a call on a lent plan never runs on the lender's Daybreak approval", () => {
  const asked: unknown[] = [];
  const side = { stream: (r: { accessPrograms?: unknown }) => (asked.push(r.accessPrograms), []) } as never;
  const p = new SharedPlanProvider('shared-owner', () => side, () => side, () => []);
  for (const model of ['mine/gpt-6-sol', `mine/${MODEL}`]) p.stream({ model, accessPrograms: { cyber: 'daybreak_blue' } } as never);
  // no program named would let ChatGPT pick Daybreak
  expect(asked).toEqual([{ cyber: 'standard' }, undefined]);
});

test('a member who takes a listed name does not get in', () => {
  circle(['nihir', nihir]);
  t.engine.people.update(nihir, { name: 'nihir2' });
  t.engine.people.update(carol, { name: 'nihir' });
  try {
    expect(t.engine.access.sharesWith('owner').map((p) => p.id)).toEqual([nihir]);
    expect(t.engine.access.sharesWith(carol)).toEqual([]);
  } finally {
    t.engine.people.update(carol, { name: 'carol' });
    t.engine.people.update(nihir, { name: 'nihir' });
  }
});

test('someone not named has nothing of it, also with a rule that names them; without the setting nobody has', async () => {
  expect(await listed(carol)).toEqual([]);
  expect((await turn(carol, `shared-owner/mine/${MODEL}`)).sides).toEqual([]);
  expect(t.engine.access.sharesWith(carol)).toEqual([]);
  expect(t.engine.access.sharesWith(nihir).map((p) => p.id)).toEqual(['owner']);
  expect(t.engine.access.sharesWith('owner').map((p) => p.id)).toEqual([nihir]);
  circle(null);
  settle();
  expect([t.engine.access.sharesWith('owner'), await listed(nihir), await listed('owner')]).toEqual([[], [], []]);
  expect((await turn(nihir, `shared-owner/mine/${MODEL}`)).sides).toEqual([]);
});
