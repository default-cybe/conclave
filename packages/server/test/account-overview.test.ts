/**
 * Settings > Accounts in one answer (routes-accounts.ts, SPEC §8): the
 * overview's shape for the owner, a member's view of only their own plans,
 * and the daily health check being the owner's.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import type { AccountsOverview } from '@conclave/core/client/index.ts';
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
  expect((await hub.api('/api/people', { method: 'POST', json: { name: 'bob', password: PW } })).status).toBe(200);
  const login = (await (await hub.api('/api/login', { method: 'POST', token: null, json: { account: 'bob', password: PW, name: 'phone' } })).json()) as { token: string };
  const o = (await (await hub.api('/api/accounts/overview', { token: login.token })).json()) as AccountsOverview;
  expect(Object.keys(o).sort()).toEqual(['accounts', 'alerts', 'providerKeys', 'summary']);
  expect(o.providerKeys).toEqual([]);
  expect((await hub.api('/api/accounts/health', { method: 'POST', token: login.token })).status).toBe(403);
});
