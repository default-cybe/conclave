/**
 * /api/security/projects (core security/project-desk.ts, routes-review.ts) on a real engine and
 * server in a temp home, with the owner and a member: each reaches only their own projects.
 *
 *   bun test packages/server/test/security-projects.test.ts
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEngine, type Engine } from '@conclave/core/engine/index.ts';
import { ConclaveClient } from '@conclave/core/client';
import { SecurityProjects } from '@conclave/core/security/projects.ts';
import { startServer, type RunningServer } from '../src/app';

const OWNER = 'owner-token-projects-0123456789abcdef';
const PASSWORD = 'correct horse battery staple';

let root: string;
let mock: ReturnType<typeof Bun.serve>;
let engine: Engine;
let running: RunningServer;
let alice: { token: string; id: string };

const call = (token: string | undefined, method: string, path: string, json?: unknown) =>
  fetch(`${running.url}${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' }, ...(json !== undefined ? { body: JSON.stringify(json) } : {}) });
const client = (token: string) => new ConclaveClient({ baseUrl: running.url, token });

beforeAll(async () => {
  process.env.CONCLAVE_CATALOG_OFFLINE ??= '1';
  root = mkdtempSync(join(tmpdir(), 'conclave-projects-'));
  process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
  mock = Bun.serve({ port: 0, fetch: () => new Response('no', { status: 500 }) });
  engine = await createEngine({
    home: join(root, 'home'),
    noBackground: true,
    version: 'test',
    overrides: {
      defaultModel: 'mock/claude-sonnet-5-5',
      smallModel: 'mock/claude-sonnet-5-5',
      providers: { mock: { type: 'anthropic', baseUrl: `http://127.0.0.1:${mock.port}`, apiKey: 'test', models: ['claude-sonnet-5-5'] } },
      memory: { enabled: false, autoExtract: false, autoInject: false, injectLimit: 0 },
    } as never,
  });
  engine.config.update({ server: { ...engine.config.get().server, token: OWNER } });
  running = startServer(engine, { host: '127.0.0.1', port: 0 });
  const made = (await (await call(OWNER, 'POST', '/api/people', { name: 'alice', password: PASSWORD })).json()) as { person: { id: string } };
  const login = (await (await call(undefined, 'POST', '/api/login', { account: 'alice', password: PASSWORD, name: 'alice laptop', platform: 'web' })).json()) as { token: string };
  alice = { token: login.token, id: made.person.id };
}, 60_000);

afterAll(async () => {
  await running?.stop();
  await engine?.shutdown();
  mock?.stop(true);
  if (root) rmSync(root, { recursive: true, force: true });
});

test('the owner makes, reads and archives one; another account gets 404 like an unknown id', async () => {
  const api = client(OWNER);
  const cwd = join(root, 'acme');
  const p = await api.createSecurityProject({ name: 'Acme', device: 'local', cwd, inScope: ['app.acme.example'] });
  expect(p).toMatchObject({ name: 'Acme', device: 'local', cwd, brief: '', archived: false });
  expect((await api.securityProjects()).items.map((x) => x.id)).toEqual([p.id]);
  expect(await api.securityProject(p.id)).toMatchObject({ project: { id: p.id }, scope: { state: 'ok', inScope: ['app.acme.example'] }, sessions: [], findings: [], more: false, surface: [], sweeps: [], bugs: [] });

  const again = await call(OWNER, 'POST', '/api/security/projects', { name: 'B', device: 'local', cwd: `${cwd}/` });
  expect(again.status).toBe(409);
  expect(((await again.json()) as { error: string }).error).toContain(p.id);
  expect((await call(OWNER, 'POST', '/api/security/projects', { name: 'B', device: 'local', cwd: join(root, 'b'), inScope: ['10.0.0.0/8'] })).status).toBe(400);

  expect((await client(alice.token).securityProjects()).items).toEqual([]);
  for (const id of [p.id, 'spr_none']) {
    const get = await call(alice.token, 'GET', `/api/security/projects/${id}`);
    const patch = await call(alice.token, 'PATCH', `/api/security/projects/${id}`, { name: 'mine' });
    expect([get.status, patch.status]).toEqual([404, 404]);
    expect(await get.json()).toEqual({ error: 'No such project' });
  }
  expect((await api.updateSecurityProject(p.id, { archived: true, brief: 'done' }))).toMatchObject({ name: 'Acme', brief: 'done', archived: true });
  expect((await call(OWNER, 'PATCH', `/api/security/projects/${p.id}`, { device: 'x' })).status).toBe(400);
  expect((await call(OWNER, 'DELETE', `/api/security/projects/${p.id}`)).status).toBe(404);
  expect((await call(undefined, 'GET', '/api/security/projects')).status).toBe(401);
});

test('a member cannot use the hub or the owner\'s device, and an offline device reads as offline', async () => {
  expect((await call(alice.token, 'POST', '/api/security/projects', { name: 'A', device: 'local', cwd: join(root, 'alice') })).status).toBe(400);
  engine.repos.devices.insert({ id: 'lab', name: 'Lab', tokenHash: 'test', roots: [] });
  expect((await call(alice.token, 'POST', '/api/security/projects', { name: 'A', device: 'lab', cwd: '/x' })).status).toBe(404);
  const p = new SecurityProjects(engine.repos.db, 'owner').create({ name: 'Lab', device: 'lab', cwd: '/x', brief: '' });
  const started = Date.now();
  expect((await client(OWNER).securityProject(p.id)).scope.state).toBe('offline');
  expect(Date.now() - started).toBeLessThan(4000);
  expect((await call(OWNER, 'POST', '/api/security/projects', { name: 'A', device: 'lab', cwd: '/y' })).status).toBe(409);
});
