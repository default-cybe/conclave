/**
 * The public /cb endpoint (routes-callback.ts) and GET /api/security/projects/:id/callbacks on a
 * real engine and server in a temp home: nothing tells a known token from an unknown one, and the
 * path opens nothing else.
 *
 *   bun test packages/server/test/callback-route.test.ts
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEngine, type Engine } from '@conclave/core/engine/index.ts';
import { ConclaveClient } from '@conclave/core/client';
import { callbacksOf, type SessionCallbacks } from '@conclave/core/security/callback-desk.ts';
import { CALLBACK_MAX } from '@conclave/core/security/callbacks.ts';
import { SecurityProjects } from '@conclave/core/security/projects.ts';
import { startServer, type RunningServer } from '../src/app';

const OWNER = 'owner-token-callbacks-0123456789abcdef';
const PASSWORD = 'correct horse battery staple';
const UNKNOWN = '0'.repeat(40);

let root: string;
let engine: Engine;
let running: RunningServer;
let alice: string;
let hunt: SessionCallbacks;
let projectId: string;
let seq = 0;

/** Each call comes from its own address behind a proxy, so the rate limit only counts where a test wants it. */
const cb = (path: string, init: RequestInit = {}, ip = `203.0.113.${++seq}`) => fetch(`${running.url}/cb${path}`, { ...init, headers: { 'x-forwarded-for': ip, ...(init.headers as Record<string, string>) } });
const plant = async () => (await hunt.plant('webhook url', 'POST /webhooks url=', new AbortController().signal)).id;
const seen = async (r: Response) => {
  const headers = Object.fromEntries(r.headers);
  delete headers.date;
  return { status: r.status, headers, body: await r.text() };
};

beforeAll(async () => {
  process.env.CONCLAVE_CATALOG_OFFLINE ??= '1';
  root = mkdtempSync(join(tmpdir(), 'conclave-callbacks-'));
  process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
  engine = await createEngine({
    home: join(root, 'home'),
    noBackground: true,
    version: 'test',
    overrides: { memory: { enabled: false, autoExtract: false, autoInject: false, injectLimit: 0 } } as never,
  });
  engine.config.update({ server: { ...engine.config.get().server, token: OWNER } });
  running = startServer(engine, { host: '127.0.0.1', port: 0 });
  const json = { 'content-type': 'application/json' };
  await fetch(`${running.url}/api/people`, { method: 'POST', headers: { ...json, authorization: `Bearer ${OWNER}` }, body: JSON.stringify({ name: 'alice', password: PASSWORD }) });
  alice = ((await (await fetch(`${running.url}/api/login`, { method: 'POST', headers: json, body: JSON.stringify({ account: 'alice', password: PASSWORD, name: 'laptop', platform: 'web' }) })).json()) as { token: string }).token;
  const s = await engine.createSession({ title: 'acme', cwd: join(root, 'acme'), chat: { security: true } } as never);
  hunt = callbacksOf(engine)!.forSession(s) as SessionCallbacks;
  projectId = new SecurityProjects(engine.repos.db, 'owner').list()[0].id;
}, 60_000);

afterAll(async () => {
  await running?.stop();
  await engine?.shutdown();
  if (root) rmSync(root, { recursive: true, force: true });
});

test('a known, an unknown and a malformed token get the same answer, for every method', async () => {
  const id = await plant();
  for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PROPFIND']) {
    const known = await seen(await cb(`/${id}/x?q=<script>1</script>`, { method }));
    expect(known).toMatchObject({ status: 200, body: method === 'HEAD' ? '' : 'ok\n', headers: { 'content-type': expect.stringMatching(/^text\/plain/i), 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' } });
    expect(known.headers['set-cookie']).toBeUndefined();
    expect(known.headers['access-control-allow-origin']).toBeUndefined();
    for (const other of [`/${UNKNOWN}/x?q=<script>1</script>`, `/${id.slice(1)}`, `/${id}0`, '/', '']) expect(await seen(await cb(other, { method })), `${method} ${other}`).toEqual(known);
  }
  expect(hunt.hits(id).map((h) => h.method).reverse()).toEqual(['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PROPFIND']);
});

test('a hit keeps the path, source, safe headers and the start of the body, never a credential', async () => {
  const id = await plant();
  const res = await cb(`/${id}/a/b?c=1`, { method: 'POST', headers: { cookie: 'sid=s3cret', authorization: 'Bearer s3cret', 'user-agent': 'target/1' }, body: 'x'.repeat(200_000) }, '203.0.113.200');
  expect(res.status).toBe(200);
  const [h] = hunt.hits(id);
  expect(h).toMatchObject({ kind: 'http', method: 'POST', path: '/a/b?c=1', source: '203.0.113.200', local: false, headers: { 'user-agent': 'target/1' } });
  expect(h.body).toHaveLength(CALLBACK_MAX.body);
  expect(h.headerNames).toEqual(expect.arrayContaining(['cookie', 'authorization']));
  expect(JSON.stringify(h)).not.toContain('s3cret');
  // straight from this machine: the hub itself, not a target
  await fetch(`${running.url}/cb/${id}`);
  expect(hunt.hits(id)[0].local).toBe(true);
});

/** One request with the path as written: fetch would tidy it first. */
const raw = (path: string) =>
  new Promise<string>((resolve, reject) => {
    let out = '';
    const s = connect(Number(new URL(running.url).port), '127.0.0.1', () => s.write(`GET ${path} HTTP/1.1\r\nHost: hub\r\nX-Forwarded-For: 203.0.113.${++seq}\r\nConnection: close\r\n\r\n`));
    s.on('data', (d) => (out += d));
    s.on('end', () => resolve(out));
    s.on('error', reject);
    s.setTimeout(5_000, () => s.destroy(new Error('no answer')));
  });

test('odd paths reach nothing that needs a sign-in', async () => {
  for (const path of ['/cb/../api/sessions', '/cb/%2e%2e/api/sessions', '/cb/x/../../api/sessions', '/cb/..%2fapi/sessions', '/cb/..\\api\\sessions', '/cb//api/sessions', '//cb/../api/sessions', '/cb/;/../api/sessions']) {
    const answer = await raw(path);
    // either the endpoint's own reply, or the normal refusal of the route the path really names
    expect(answer, path).toMatch(/^HTTP\/1\.1 (200 OK[\s\S]*\r\n\r\n(3\r\n)?ok\n|401 |404 )/);
  }
  expect((await fetch(`${running.url}/cbx/${UNKNOWN}`)).status).toBe(404);
});

test('its own rate limit answers the same for a known and an unknown token, and stops the writes', async () => {
  const id = await plant();
  const ip = '198.51.100.9';
  const codes: number[] = [];
  for (let i = 0; i < 125; i++) codes.push((await cb(`/${UNKNOWN}`, {}, ip)).status);
  expect([codes.filter((c) => c === 200).length, codes.at(-1)]).toEqual([120, 429]);
  const known = await seen(await cb(`/${id}`, {}, ip));
  expect(known).toMatchObject({ status: 429, body: 'ok\n' });
  expect(await seen(await cb(`/${UNKNOWN}`, {}, ip))).toEqual(known);
  expect(hunt.hits(id)).toEqual([]);
  expect((await cb(`/${id}`)).status).toBe(200);
});

test('Auto-approve unlisted hosts: the owner sets it over the API, a member or nobody does not', async () => {
  const s = await engine.createSession({ title: 'switch', cwd: join(root, 'switch'), chat: { security: true } } as never);
  const hers = await engine.createSession({ kind: 'chat' } as never, engine.people.list().find((p) => p.name === 'alice')!.id);
  const patch = (id: string, token?: string) => fetch(`${running.url}/api/sessions/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ chat: { security: true, autoApproveUnlisted: true } }) });
  expect((await patch(s.id)).status).toBe(401);
  expect((await patch(s.id, alice)).status).toBe(404);
  expect((await patch(hers.id, alice)).status).toBe(403);
  expect(engine.getSession(s.id)!.chat?.autoApproveUnlisted).toBeUndefined();
  expect((await patch(s.id, OWNER)).status).toBe(200);
  expect(engine.getSession(s.id)!.chat?.autoApproveUnlisted).toBe(true);
});

test("the project route is the owner's own, needs a sign-in and only reads", async () => {
  const id = await plant();
  await cb(`/${id}/late`);
  const list = await new ConclaveClient({ baseUrl: running.url, token: OWNER }).securityCallbacks(projectId);
  expect(list.tokens[0]).toMatchObject({ id, label: 'webhook url', plantedFor: 'POST /webhooks url=', hits: 1 });
  expect(list.hits[0]).toMatchObject({ callbackId: id, path: '/late' });
  const at = `${running.url}/api/security/projects/${projectId}/callbacks`;
  expect((await fetch(at)).status).toBe(401);
  const other = await fetch(at, { headers: { authorization: `Bearer ${alice}` } });
  expect([other.status, await other.json()]).toEqual([404, { error: 'No such project' }]);
  expect((await fetch(at, { method: 'POST', headers: { authorization: `Bearer ${OWNER}` } })).status).toBe(404);
});
