import { expect, test } from 'bun:test';
import { ConclaveClient } from '@conclave/core/client/index.ts';
import { startHub } from './helpers';

// No executable or credentials: authorization and validation stop before installation.
test('CPA updater routes are owner-only, including malformed input', async () => {
  const hub = startHub();
  try {
    const password = 'correct horse battery staple';
    await hub.api('/api/people', { method: 'POST', json: { name: 'updater-member', password } });
    const login = await hub.api('/api/login', { method: 'POST', token: null, json: { account: 'updater-member', password, name: 'test' } }).then((r) => r.json());
    for (const [method, path] of [
      ['GET', '/api/cliproxy/update'],
      ['POST', '/api/cliproxy/update'],
      ['POST', '/api/cliproxy/rollback'],
      ['PUT', '/api/cliproxy/update/channel'],
    ]) {
      expect((await hub.api(path, { method, token: null })).status).toBe(401);
      expect((await hub.api(path, { method, token: login.token, ...(method !== 'GET' ? { json: {} } : {}) })).status).toBe(403);
    }
    expect((await hub.api('/api/cliproxy/update')).status).toBe(200);
    for (const tag of ['../escape', 'v8.1.0/extra', 8, 'v8.1.0-beta']) {
      expect((await hub.api('/api/cliproxy/update', { method: 'POST', json: { tag } })).status).toBe(400);
    }
    for (const json of [{ channel: 'fast' }, { channel: 'stable', trust: 'yes' }, {}]) {
      expect((await hub.api('/api/cliproxy/update/channel', { method: 'PUT', json })).status).toBe(400);
    }
  } finally { await hub.stop(); }
});

test('shared client sends CPA updater contract', async () => {
  const calls: Array<[string, string, unknown]> = [];
  const client = new ConclaveClient({ baseUrl: 'http://test.invalid', fetch: (async (url: any, init: RequestInit) => {
    calls.push([init.method!, new URL(String(url)).pathname, init.body ? JSON.parse(String(init.body)) : undefined]);
    return Response.json({ channel: 'off', running: '8.0.64', phase: 'idle', badTags: [], trusted: false, canRollback: false });
  }) as typeof fetch });
  await client.cpaUpdate();
  await client.startCpaUpdate({ tag: 'v8.1.0' });
  await client.rollbackCpaUpdate();
  await client.setCpaUpdateChannel({ channel: 'stable', trust: true });
  expect(calls).toEqual([
    ['GET', '/api/cliproxy/update', undefined],
    ['POST', '/api/cliproxy/update', { tag: 'v8.1.0' }],
    ['POST', '/api/cliproxy/rollback', undefined],
    ['PUT', '/api/cliproxy/update/channel', { channel: 'stable', trust: true }],
  ]);
});
