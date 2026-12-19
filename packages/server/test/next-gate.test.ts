/**
 * The Next look gate (scope.ts nextOn): only the owner on a hub with ui.next
 * gets /api/me next and preferences.next; a member never sees ui.next in
 * /api/config, and nobody else may save preferences.next.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, expect, test } from 'bun:test';
import { startHub, type TestHub } from './helpers';

const PW = 'a long enough password';
const hubs: TestHub[] = [];
afterAll(async () => {
  for (const h of hubs) await h.stop();
});

async function memberToken(hub: TestHub): Promise<string> {
  await hub.api('/api/auth/password', { method: 'PUT', json: { password: PW } });
  expect((await hub.api('/api/people', { method: 'POST', json: { name: 'bob', password: PW } })).status).toBe(200);
  return ((await (await hub.api('/api/login', { method: 'POST', token: null, json: { account: 'bob', password: PW, name: 'phone' } })).json()) as { token: string }).token;
}

test('an owner without ui.next: no next in /api/me, preferences.next refused', async () => {
  const hub = startHub();
  hubs.push(hub);
  const me = await (await hub.api('/api/me')).json();
  expect(me.next).toBeUndefined();
  expect(me.preferences.next).toBeUndefined();
  expect((await hub.api('/api/me', { method: 'PATCH', json: { next: { look: 'next' } } })).status).toBe(400);
});

test('the owner with ui.next reads and saves Next prefs; a member sees none of it', async () => {
  const hub = startHub({}, { ui: { theme: 'system', next: true } });
  hubs.push(hub);
  let me = await (await hub.api('/api/me')).json();
  expect(me.next).toBe(true);
  expect(me.preferences.next).toEqual({ look: 'classic', theme: 'magenta', adaptive: false, adaptiveUi: false, pet: 'on', petHidden: [], homePins: [] });
  expect((await hub.api('/api/me', { method: 'PATCH', json: { next: { look: 'next', theme: 'lichen', adaptive: true } } })).status).toBe(200);
  expect((await hub.api('/api/me', { method: 'PATCH', json: { next: { theme: 'neon' } } })).status).toBe(400);
  expect((await hub.api('/api/me', { method: 'PATCH', json: { next: { extra: 1 } } })).status).toBe(400);
  me = await (await hub.api('/api/me')).json();
  expect(me.preferences.next).toMatchObject({ look: 'next', theme: 'lichen', adaptive: true });
  // a pin saves only pinnedModels: the Next look stays
  expect((await hub.api('/api/me', { method: 'PATCH', json: { pinnedModels: ['anthropic/claude-opus-5-5'] } })).status).toBe(200);
  me = await (await hub.api('/api/me')).json();
  expect(me.next).toBe(true);
  expect(me.preferences.next).toMatchObject({ look: 'next', theme: 'lichen' });

  const bob = await memberToken(hub);
  const bobMe = await (await hub.api('/api/me', { token: bob })).json();
  expect(bobMe.next).toBeUndefined();
  expect(bobMe.preferences.next).toBeUndefined();
  const cfg = await (await hub.api('/api/config', { token: bob })).json();
  expect(JSON.stringify(cfg)).not.toContain('"next"');
  expect((await hub.api('/api/me', { method: 'PATCH', token: bob, json: { next: { look: 'next' } } })).status).toBe(400);
  expect((await hub.api('/api/chat-folders', { token: bob })).status).toBe(404);
  for (const p of ['/api/next/themes', '/api/next/themes/schema', '/api/next/themes/magenta', '/api/next/themes/magenta/files/theme.json']) expect((await hub.api(p, { token: bob })).status).toBe(404);
  expect((await hub.api('/api/next/themes/kai', { method: 'PUT', token: bob, json: { theme: { schema: 1, id: 'kai', name: 'K' } } })).status).toBe(404);
  for (const [m, p] of [['PATCH', '/api/next/themes/kai'], ['DELETE', '/api/next/themes/kai'], ['POST', '/api/next/themes/import'], ['POST', '/api/next/themes/validate'], ['GET', '/api/next/themes/reference'], ['GET', '/api/next/themes/magenta/export']])
    expect((await hub.api(p, { method: m, token: bob, json: m === 'GET' || m === 'DELETE' ? undefined : { theme: { schema: 1, id: 'kai', name: 'K' } } })).status).toBe(404);
});

test('a ui-next file in the hub home opens Next to the owner only', async () => {
  const hub = startHub();
  hubs.push(hub);
  writeFileSync(join(hub.engine.config.paths.home, 'ui-next'), '');
  expect((await (await hub.api('/api/me')).json()).next).toBe(true);
  expect((await hub.api('/api/chat-folders')).status).toBe(200);
  const bob = await memberToken(hub);
  expect((await (await hub.api('/api/me', { token: bob })).json()).next).toBeUndefined();
  expect((await hub.api('/api/chat-folders', { token: bob })).status).toBe(404);
});
