/**
 * GET /api/bugs (core review/bugs.ts, routes-review.ts) on a real engine and server in a
 * temp home, with the owner and two members: each sees only their own bugs, newest updated
 * first, and nothing writes over HTTP. The model provider is a local mock no test calls.
 *
 *   bun test packages/server/test/bugs.test.ts
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEngine, type Engine } from '@conclave/core/engine/index.ts';
import { ConclaveClient } from '@conclave/core/client';
import { BugStore } from '@conclave/core/review/bugs.ts';
import { startServer, type RunningServer } from '../src/app';

const OWNER = 'owner-token-bugs-0123456789abcdef';
const PASSWORD = 'correct horse battery staple';

let root: string;
let mock: ReturnType<typeof Bun.serve>;
let engine: Engine;
let running: RunningServer;
const people: Record<'alice' | 'bob', { token: string; id: string }> = {} as never;

const call = (token: string | undefined, method: string, path: string, json?: unknown) =>
  fetch(`${running.url}${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' }, ...(json !== undefined ? { body: JSON.stringify(json) } : {}) });
const titles = async (token: string) => ((await (await call(token, 'GET', '/api/bugs')).json()) as { items: Array<{ title: string }> }).items.map((b) => b.title);

beforeAll(async () => {
  process.env.CONCLAVE_CATALOG_OFFLINE ??= '1';
  root = mkdtempSync(join(tmpdir(), 'conclave-bugs-'));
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
  for (const name of ['alice', 'bob'] as const) {
    const made = (await (await call(OWNER, 'POST', '/api/people', { name, password: PASSWORD })).json()) as { person: { id: string } };
    const login = (await (await call(undefined, 'POST', '/api/login', { account: name, password: PASSWORD, name: `${name} laptop`, platform: 'web' })).json()) as { token: string };
    people[name] = { token: login.token, id: made.person.id };
  }
  const db = engine.repos.db;
  new BugStore(db, 'owner').save([{ title: 'Owner bug', target: 'Acme', status: 'reported' }]);
  const alice = new BugStore(db, people.alice.id);
  const [first] = alice.save([{ title: 'Alice one', target: 'Acme', status: 'to-report' }], 1000);
  alice.save([{ title: 'Alice two', target: 'Acme', status: 'fixed' }], 2000);
  alice.save([{ id: first.id, status: 'reported' }], 3000);
}, 60_000);

afterAll(async () => {
  await running?.stop();
  await engine?.shutdown();
  mock?.stop(true);
  if (root) rmSync(root, { recursive: true, force: true });
});

test('each account reads only its own bugs, newest updated first', async () => {
  expect(await titles(people.alice.token)).toEqual(['Alice one', 'Alice two']);
  expect(await titles(people.bob.token)).toEqual([]);
  expect(await titles(OWNER)).toEqual(['Owner bug']);
});

test('the client method returns whole rows', async () => {
  const { items } = await new ConclaveClient({ baseUrl: running.url, token: people.alice.token }).bugs();
  expect(items[0]).toEqual({ id: items[0].id, title: 'Alice one', target: 'Acme', vendor: '', status: 'reported', severity: 'unknown', cvss: null, cvssVector: '', cwe: '', ref: '', url: '', foundAt: '', reportedAt: '', reward: '', note: '', createdAt: 1000, updatedAt: 3000 });
});

test('no token is 401, and there is no write route', async () => {
  expect((await call(undefined, 'GET', '/api/bugs')).status).toBe(401);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) expect((await call(OWNER, method, '/api/bugs', {})).status).toBeGreaterThanOrEqual(400);
  expect(await titles(OWNER)).toEqual(['Owner bug']);
});
