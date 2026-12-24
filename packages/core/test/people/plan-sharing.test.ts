/**
 * Plans people on one hub lend each other (people/access.ts): who may, both
 * directions, and that the lender's rule is read on every call. Each side is
 * a path on the harness's mock server, so a request says whose plan took it.
 *
 *   bun test packages/core/test/people/plan-sharing.test.ts
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import type { LentPlan, MemberPlanEntry, MemberPlans } from '../../src/people/plans';
import { nextAccount, switchBack } from '../../src/session/limits';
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
const MODEL = 'claude-sonnet-5-5';
const lent = (prefix: string, open = true): LentPlan => ({ account: `acc-${prefix}`, label: prefix, prefix, models: [`${prefix}/${MODEL}`], open, why: '' });
const plans: MemberPlans = {
  entry: (id) => (id === nihir ? entry : undefined),
  count: (id) => (id === nihir ? 1 : 0),
  onChange: () => () => {},
  readyAccounts: () => ready as never,
  lentTo: (lender, borrower) => (lender === nihir ? (nihirLends[borrower] ?? []) : []),
};
const circle = (names: string[] | null) => t.engine.config.update({ models: { planSharing: names } } as never);
/** The list of lenders is kept a second. */
const settle = () => (t.engine.access as unknown as { lentCache: Map<string, unknown> }).lentCache.clear();

beforeAll(async () => {
  t = await startTestEngine({ script: [[{ text: 'ok' }]], extraProviders: { cliproxy: [MODEL, `mine/${MODEL}`, `cvp/${MODEL}`] } });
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
  circle(['Nihir']);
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
const listed = async (accountId: string) => (await t.engine.listModels(accountId)).filter((g) => g.provider.startsWith('shared-')).flatMap((g) => g.models.map((m) => m.ref));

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
