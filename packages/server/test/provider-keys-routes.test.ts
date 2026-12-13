/**
 * Several API keys per provider (core providers/pooled.ts):
 * GET/PUT/PATCH /api/providers/:provider/keys are the owner's; a member gets
 * 403 and the hub's keys stay. A reply has labels, last 4 characters and
 * states, never a key.
 *
 *   bun test packages/server/test/provider-keys-routes.test.ts
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEngine, type Engine } from '@conclave/core/engine/index.ts';
import { startServer, type RunningServer } from '../src/app';

const OWNER = 'owner-token-provider-keys-0123456789';
const PASSWORD = 'correct horse battery staple';
const K1 = 'sk-acme-FIRST-secret-value-1111';
const K2 = 'sk-acme-SECOND-secret-value-2222';
const K3 = 'sk-acme-THIRD-secret-value-3333';

let root: string;
let engine: Engine;
let running: RunningServer;
let member: string;

async function call(token: string, method: string, path: string, json?: unknown): Promise<{ status: number; text: string; body: any }> {
  const headers: Record<string, string> = { authorization: `Bearer ${token}` };
  if (json !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(running.url + path, { method, headers, ...(json !== undefined ? { body: JSON.stringify(json) } : {}) });
  const text = await res.text();
  let body: any;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {}
  return { status: res.status, text, body };
}

const noKeys = (text: string) => {
  for (const k of [K1, K2, K3]) expect(text).not.toContain(k);
  expect(text).not.toContain('secret-value');
};

beforeAll(async () => {
  process.env.CONCLAVE_CATALOG_OFFLINE ??= '1';
  root = mkdtempSync(join(tmpdir(), 'conclave-provider-keys-routes-'));
  engine = await createEngine({ home: join(root, 'home'), noBackground: true, version: 'test' });
  engine.config.update({ server: { ...engine.config.get().server, token: OWNER }, providers: { acme: { type: 'openai', baseUrl: 'https://api.acme.test/v1', models: ['m1'] } } as any });
  running = startServer(engine, { host: '127.0.0.1', port: 0 });
  expect((await call(OWNER, 'POST', '/api/people', { name: 'alice', password: PASSWORD })).status).toBe(200);
  const login = await fetch(running.url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ account: 'alice', password: PASSWORD, name: 'alice laptop', platform: 'web' }) }).then((r) => r.json());
  member = login.token;
}, 60_000);

afterAll(async () => {
  await running?.stop();
  await engine?.shutdown();
  if (root) rmSync(root, { recursive: true, force: true });
});

const path = '/api/providers/acme/keys';

describe('the owner', () => {
  test('adds, labels, replaces one, reorders and removes one; only last 4 characters come back', async () => {
    for (const [key, label] of [[K1, 'personal'], [K2, 'team'], [K3, undefined]] as const) {
      const r = await call(OWNER, 'PUT', path, { key, add: true, ...(label ? { label } : {}) });
      expect(r.status).toBe(200);
      noKeys(r.text);
    }
    let r = await call(OWNER, 'GET', path);
    expect(r.status).toBe(200);
    noKeys(r.text);
    expect(r.body.keys).toEqual([
      { label: 'personal', last4: '1111', status: 'working' },
      { label: 'team', last4: '2222', status: 'working' },
      { last4: '3333', status: 'working' },
    ]);
    expect(engine.config.storedKey('acme#2')).toBe(K2);

    // replace key 2 only; its label stays
    r = await call(OWNER, 'PUT', path, { key: 'sk-acme-NEW-secret-value-4444', index: 1 });
    expect(r.body.keys.map((k: any) => k.last4)).toEqual(['1111', '4444', '3333']);
    expect(r.body.keys[1].label).toBe('team');
    expect(r.text).not.toContain('NEW-secret');

    r = await call(OWNER, 'PATCH', path, { order: [2, 0, 1] });
    expect(r.body.keys.map((k: any) => k.last4)).toEqual(['3333', '1111', '4444']);
    r = await call(OWNER, 'PATCH', path, { index: 0, label: 'card 2' });
    expect(r.body.keys[0].label).toBe('card 2');

    // remove one: the others stay in order
    r = await call(OWNER, 'PUT', path, { key: null, index: 1 });
    expect(r.body.keys.map((k: any) => k.last4)).toEqual(['3333', '4444']);
    expect(engine.config.storedKey('acme#3')).toBeUndefined();
  });

  test('bad input is 400; an unknown provider is 404', async () => {
    expect((await call(OWNER, 'PUT', path, { key: 'has a space', add: true })).status).toBe(400);
    expect((await call(OWNER, 'PUT', path, { key: null, index: 9 })).status).toBe(400);
    expect((await call(OWNER, 'PATCH', path, { order: [0, 0] })).status).toBe(400);
    expect((await call(OWNER, 'GET', '/api/providers/nope/keys')).status).toBe(404);
  });
});

describe('the old single-key route (CLI, Android, onboarding)', () => {
  test('removing key 1 through PUT /api/secrets moves the others up', async () => {
    await call(OWNER, 'PUT', path, { key: null });
    for (const key of [K1, K2, K3]) await call(OWNER, 'PUT', path, { key, add: true });
    expect((await call(OWNER, 'PUT', '/api/secrets', { kind: 'providers', key: 'acme', value: null })).status).toBe(200);
    expect((await call(OWNER, 'GET', path)).body.keys.map((k: any) => k.last4)).toEqual(['2222', '3333']);
    expect(engine.config.storedKey('acme')).toBe(K2);
    expect(engine.config.storedKey('acme#3')).toBeUndefined();
    // the last one goes as before
    await call(OWNER, 'PUT', '/api/secrets', { kind: 'providers', key: 'acme', value: null });
    await call(OWNER, 'PUT', '/api/secrets', { kind: 'providers', key: 'acme', value: null });
    expect((await call(OWNER, 'GET', path)).body.keys).toEqual([]);
  });

  test('Try again clears a key mark', async () => {
    for (const key of [K1, K2]) await call(OWNER, 'PUT', path, { key, add: true });
    engine.providersFor(undefined).keyPool().mark('acme', K2, { status: 'rejected', until: Date.now() + 60_000, at: Date.now() });
    expect((await call(OWNER, 'GET', path)).body.keys[1].status).toBe('rejected');
    const r = await call(OWNER, 'PATCH', path, { index: 1, retry: true });
    expect(r.body.keys[1].status).toBe('working');
  });
});

describe('a member', () => {
  test('gets 403 on list, add, reorder and remove; the hub keys stay', async () => {
    const before = (await call(OWNER, 'GET', path)).body.keys;
    const list = await call(member, 'GET', path);
    expect(list.status).toBe(403);
    noKeys(list.text);
    expect((await call(member, 'PUT', path, { key: 'sk-member-own-key-5555', add: true })).status).toBe(403);
    expect((await call(member, 'PUT', path, { key: null })).status).toBe(403);
    expect((await call(member, 'PATCH', path, { order: [1, 0] })).status).toBe(403);
    expect((await call(OWNER, 'GET', path)).body.keys).toEqual(before);
  });
});
