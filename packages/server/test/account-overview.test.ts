/**
 * Settings > Accounts in one answer (routes-accounts.ts, SPEC §8): the
 * overview's shape for the owner, a member's view of only their own plans,
 * and the daily health check being the owner's.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import type { AccountsOverview } from '@conclave/core/client/index.ts';
import { KV_HEALTH } from '@conclave/core/accounts/health.ts';
import { startHub, type TestHub } from './helpers';

const PW = 'a long enough password';
const KEY = 'sk-hub-openai-test-0123456789wxyz';
let hub: TestHub;

beforeAll(() => {
  hub = startHub();
  // a key saved in Settings (secrets), as the key pool reads it
  hub.engine.config.setSecret('providers', 'openai', KEY);
});
afterAll(() => hub.stop());

test('the owner gets the summary, accounts, CLIProxyAPI, keys as last 4 only, model API keys and alerts', async () => {
  const r = await hub.api('/api/accounts/overview');
  expect(r.status).toBe(200);
  const text = await r.text();
  // a key never leaves the hub whole
  expect(text).not.toContain(KEY);
  const o = JSON.parse(text) as AccountsOverview;
  expect(Object.keys(o).sort()).toEqual(['accounts', 'alerts', 'apiKeys', 'cliproxy', 'providerKeys', 'summary']);
  expect(o.summary).toEqual({ ready: expect.any(Number), limited: expect.any(Number), attention: expect.any(Number) });
  expect(Array.isArray(o.accounts.accounts)).toBe(true);
  expect(o.cliproxy).toMatchObject({ mode: expect.any(String), state: expect.any(String), plugins: [] });
  const openai = o.providerKeys.find((p) => p.provider === 'openai');
  expect(openai?.keys).toEqual([{ last4: 'wxyz', status: 'working' }]);
  expect(o.apiKeys).toEqual([]);
  expect(o.alerts).toEqual([]);
});

test('the daily check says why nothing ran while CLIProxyAPI is off', async () => {
  const r = await hub.api('/api/accounts/health', { method: 'POST' });
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ checked: [], skipped: 0, note: 'CLIProxyAPI is not running, so no plan was checked.' });
});

test("a member sees their own plans only, and cannot run the hub's check", async () => {
  await hub.api('/api/auth/password', { method: 'PUT', json: { password: PW } });
  const made = await hub.api('/api/people', { method: 'POST', json: { name: 'bob', password: PW } });
  expect(made.status).toBe(200);
  const bob = ((await made.json()) as { person: { id: string } }).person.id;
  // distinct plans: the owner's ready one, an open owner alert, and bob's own limited one
  const ctx = hub.running.conclave.ctx;
  const cred = (name: string, over: object = {}) => ({ name, provider: 'codex', email: `${name}@example.test`, disabled: false, windows: [], cooldowns: [], models: [{ id: 'gpt-5' }], authIndex: name, ...over });
  ctx.cliproxy.accountService.setCliproxy({ provider: 'cliproxy', management: true, refreshedAt: Date.now(), credentials: [cred('owner-plan.json')] });
  hub.engine.repos.kv.set(KV_HEALTH, { 'x:signin': { key: 'x:signin', account: 'x', reason: 'signin', title: 'owner plan: sign-in expired', since: 1, scope: 'plans', told: true } });
  (ctx.cliproxy as unknown as { updater: object }).updater ??= {};
  const mine = ctx.memberPlans.accounts(bob);
  mine.setCliproxy({ provider: 'cliproxy', management: true, refreshedAt: Date.now(), credentials: [cred('bob-plan.json', { cooldowns: [{ reason: 'quota', until: Date.now() + 3_600_000 }] })] });
  const ids = (s: { accounts: Array<{ id: string }> }) => s.accounts.map((a) => a.id);
  const owner = (await (await hub.api('/api/accounts/overview')).json()) as AccountsOverview;
  expect(owner.alerts.map((a) => a.key)).toEqual(['x:signin']);
  const login = (await (await hub.api('/api/login', { method: 'POST', token: null, json: { account: 'bob', password: PW, name: 'phone' } })).json()) as { token: string };
  const o = (await (await hub.api('/api/accounts/overview', { token: login.token })).json()) as AccountsOverview;
  expect(Object.keys(o).sort()).toEqual(['accounts', 'alerts', 'providerKeys', 'summary']);
  expect(ids(o.accounts)).toEqual(ids(mine.status()));
  expect(ids(o.accounts).some((id) => ids(owner.accounts).includes(id))).toBe(false);
  expect(o.accounts.accounts.map((a) => a.credential)).toEqual(['bob-plan.json']);
  expect(o.summary).toEqual({ ready: 0, limited: 1, attention: 0 });
  expect(o.alerts).toEqual([]);
  expect(o.providerKeys).toEqual([]);
  expect((await hub.api('/api/accounts/health', { method: 'POST', token: login.token })).status).toBe(403);
});
