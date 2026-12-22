/**
 * The review desk across projects (core review/notes.ts, routes-review.ts) on a real engine
 * and server in a temp home, with the owner and two members, alice and bob. Nothing here
 * reaches past loopback: the model provider is a local mock no test turn calls.
 *
 * - Only the caller's own Security sessions' finding notices are listed: not incognito, a
 *   friend's share, a session without Security, a plain notice or another account's.
 * - Pages of 100, newest first, stable when times tie, with an opaque cursor.
 * - PATCH saves a note and fix with a revision; a stale revision is 409.
 * - Bad input is 400; someone else's or a non-finding id is 404.
 * - Notes are kept across a restart and go with their message or session.
 *
 *   bun test packages/server/test/review-findings.test.ts
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEngine, type Engine } from '@conclave/core/engine/index.ts';
import { ChatParticipantStore } from '@conclave/core/people/shared-chats.ts';
import type { ReviewRow } from '@conclave/core/client/review.ts';
import { startServer, type RunningServer } from '../src/app';

const OWNER = 'owner-token-review-findings-0123456789';
const PASSWORD = 'correct horse battery staple';

let root: string;
let mock: ReturnType<typeof Bun.serve>;
let engine: Engine;
let running: RunningServer;
const people: Record<'alice' | 'bob', { token: string; id: string }> = {} as never;

async function call(token: string, method: string, path: string, json?: unknown, raw?: string): Promise<{ status: number; body: any }> {
  const res = await fetch(`${running.url}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(json !== undefined || raw !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(raw !== undefined ? { body: raw } : json !== undefined ? { body: JSON.stringify(json) } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : undefined };
}

async function boot(): Promise<void> {
  engine = await createEngine({
    home: join(root, 'home'),
    noBackground: true,
    version: 'test',
    overrides: {
      defaultModel: 'mock/claude-sonnet-5-5',
      smallModel: 'mock/claude-sonnet-5-5',
      providers: { mock: { type: 'anthropic', baseUrl: `http://127.0.0.1:${mock.port}`, apiKey: 'test', models: ['claude-sonnet-5-5'] } },
      permissions: { mode: 'default', allow: [], deny: [], ask: [], additionalDirectories: [] },
      memory: { enabled: false, autoExtract: false, autoInject: false, injectLimit: 0 },
      models: { tiers: { fast: 'mock/claude-sonnet-5-5', deep: 'mock/claude-sonnet-5-5' } },
    } as never,
  });
  engine.config.update({ server: { ...engine.config.get().server, token: OWNER } });
  running = startServer(engine, { host: '127.0.0.1', port: 0 });
}

async function stop(): Promise<void> {
  await running?.stop();
  await engine?.shutdown();
}

let n = 0;
async function security(accountId: string, extra: Record<string, unknown> = {}): Promise<string> {
  const cwd = join(root, `cwd-${++n}`);
  mkdirSync(cwd, { recursive: true });
  return (await engine.createSession({ title: `Hunt ${n}`, cwd, chat: { security: true }, ...extra } as never, accountId)).id;
}

/** A finding notice as workflows/run.ts lib.notice posts it. */
function finding(sessionId: string, i: number, state = 'partial'): string {
  return engine.addMessage(sessionId, {
    role: 'assistant',
    kind: 'notice',
    content: [{ type: 'text', text: `Finding ${i}` }],
    meta: { type: 'finding', level: 'info', n: i, title: `Bug ${i}`, state, where: `src/a.ts:${i}`, summary: `Summary ${i}`, workflowRunId: 'wfr_x' },
  }).id;
}

async function all(token: string, q = ''): Promise<ReviewRow[]> {
  const out: ReviewRow[] = [];
  let cursor: string | undefined;
  do {
    const r = await call(token, 'GET', `/api/review/findings?${q}${cursor ? `${q ? '&' : ''}cursor=${encodeURIComponent(cursor)}` : ''}`);
    expect(r.status).toBe(200);
    expect(r.body.items.length).toBeLessThanOrEqual(100);
    out.push(...r.body.items);
    cursor = r.body.next;
  } while (cursor);
  return out;
}

let aliceHunt: string;
let aliceIds: string[] = [];
let bobFinding: string;
let ownerFinding: string;
let plainNotice: string;
let notSecurityFinding: string;
let incognitoFinding: string;
let sharedFinding: string;

beforeAll(async () => {
  process.env.CONCLAVE_CATALOG_OFFLINE ??= '1';
  root = mkdtempSync(join(tmpdir(), 'conclave-review-findings-'));
  process.env.CLAUDE_CONFIG_DIR = join(root, 'claude');
  // never called: no test runs a model turn
  mock = Bun.serve({ port: 0, fetch: () => new Response('no', { status: 500 }) });
  await boot();
  for (const name of ['alice', 'bob'] as const) {
    const made = await call(OWNER, 'POST', '/api/people', { name, password: PASSWORD });
    expect(made.status).toBe(200);
    const login = await fetch(`${running.url}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ account: name, password: PASSWORD, name: `${name} laptop`, platform: 'web' }) }).then((r) => r.json());
    people[name] = { token: login.token, id: made.body.person.id };
  }
  const alice = people.alice.id;

  // alice: 205 findings in two hunts, so three pages; many share a millisecond
  aliceHunt = await security(alice);
  const other = await security(alice);
  for (let i = 0; i < 205; i++) aliceIds.push(finding(i % 2 ? other : aliceHunt, i, ['confirmed', 'partial', 'refuted'][i % 3]));
  // not hers to list: a plain notice, a session without Security, an incognito hunt, a friend's share
  plainNotice = engine.addMessage(aliceHunt, { role: 'assistant', kind: 'notice', content: [{ type: 'text', text: 'Hunt folder ready' }], meta: { level: 'info' } }).id;
  const plain = (await engine.createSession({ title: 'Plain', cwd: root } as never, alice)).id;
  notSecurityFinding = finding(plain, 900);
  incognitoFinding = finding(await security(alice, { incognito: true }), 901);
  const share = await security(alice);
  const s = engine.getSession(share)!;
  engine.repos.sessions.update({ ...s, meta: { ...s.meta, friendShare: { friendId: 'f1', name: 'Eve', fingerprint: 'fp', shareId: 'sh', revision: 1, role: 'fork' } } });
  finding(share, 902);

  // bob's own, and the owner's hunt that bob joins as a participant: neither is alice's, and only bob's is bob's
  bobFinding = finding(await security(people.bob.id), 1000);
  // only a chat takes participants
  const ownerHunt = await security('owner', { kind: 'chat' });
  ownerFinding = finding(ownerHunt, 1001);
  sharedFinding = ownerFinding;
  expect((await call(OWNER, 'POST', `/api/sessions/${ownerHunt}/participants`, { party: `account:${people.bob.id}` })).status).toBe(200);
  expect((await call(people.bob.token, 'POST', `/api/chats/invites/${ownerHunt}/accept`)).status).toBe(200);
  expect(new ChatParticipantStore(engine.repos.db).get(ownerHunt, people.bob.id)?.state).toBe('active');
}, 60_000);

afterAll(async () => {
  await stop();
  mock?.stop(true);
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('listing', () => {
  test('alice gets only her Security findings, newest first, in pages of 100', async () => {
    const first = await call(people.alice.token, 'GET', '/api/review/findings');
    expect(first.status).toBe(200);
    expect(first.body.items).toHaveLength(100);
    expect(typeof first.body.next).toBe('string');
    const rows = await all(people.alice.token);
    expect(rows).toHaveLength(205);
    expect(new Set(rows.map((r) => r.id))).toEqual(new Set(aliceIds));
    // newest first, ties by id, so the order is total and the same every time
    for (let i = 1; i < rows.length; i++) {
      const [a, b] = [rows[i - 1], rows[i]];
      expect(a.createdAt > b.createdAt || (a.createdAt === b.createdAt && a.id > b.id)).toBe(true);
    }
    expect((await all(people.alice.token)).map((r) => r.id)).toEqual(rows.map((r) => r.id));
    for (const leak of [plainNotice, notSecurityFinding, incognitoFinding, bobFinding, ownerFinding]) expect(rows.some((r) => r.id === leak)).toBe(false);
  });

  test('a row has the contract shape', async () => {
    const row = (await all(people.alice.token)).find((r) => r.id === aliceIds[3])!;
    const s = engine.getSession(row.sessionId)!;
    const m = engine.getMessages(row.sessionId).find((x) => x.id === row.id)!;
    expect(row).toEqual({
      id: aliceIds[3],
      sessionId: s.id,
      sessionTitle: s.title,
      device: s.device,
      cwd: s.cwd,
      createdAt: m.createdAt,
      title: 'Bug 3',
      state: 'confirmed',
      location: 'src/a.ts:3',
      summary: 'Summary 3',
      note: '',
      fix: '',
      revision: 0,
    });
    expect(typeof row.createdAt).toBe('number');
  });

  test('sessionId filters to that session only; someone else’s session is empty', async () => {
    const rows = await all(people.alice.token, `sessionId=${aliceHunt}`);
    expect(rows).toHaveLength(103);
    expect(rows.every((r) => r.sessionId === aliceHunt)).toBe(true);
    expect((await call(people.bob.token, 'GET', `/api/review/findings?sessionId=${aliceHunt}`)).body).toEqual({ items: [] });
  });

  test('bob sees his own only: not alice’s, nor the owner’s hunt he joined', async () => {
    const rows = await all(people.bob.token);
    expect(rows.map((r) => r.id)).toEqual([bobFinding]);
    expect(rows.some((r) => r.id === sharedFinding)).toBe(false);
    const owner = await all(OWNER);
    expect(owner.map((r) => r.id)).toEqual([ownerFinding]);
  });

  test('what a hunt recorded comes through, malformed values do not, and mapped entry points come only to their owner', async () => {
    const bob = people.bob;
    const hunt = await security(bob.id);
    const post = (meta: Record<string, unknown>) => engine.addMessage(hunt, { role: 'assistant', kind: 'notice', content: [{ type: 'text', text: 'x' }], meta: { level: 'info', ...meta } }).id;
    const good = post({ type: 'finding', title: 'A', state: 'partial', entry: 'GET /orders/{id}', cwe: 'CWE-639', huntClass: 'sibling-gap', severity: 'high', yields: 'read-other-tenant', needs: ['id-disclosure'] });
    const bad = post({ type: 'finding', title: 'B', state: 'partial', entry: 7, cwe: 'CWE-x', severity: 'urgent', needs: 'id-disclosure' });
    post({ type: 'surface', target: 'acme', entries: [{ entry: 'GET /orders', where: 'src/o.ts:1' }, { where: 'no entry' }, null] });
    const page = (await call(bob.token, 'GET', `/api/review/findings?sessionId=${hunt}`)).body;
    const at = (id: string) => page.items.find((r: ReviewRow) => r.id === id);
    expect(page.items).toHaveLength(2);
    expect(at(good)).toMatchObject({ entry: 'GET /orders/{id}', cwe: 'CWE-639', huntClass: 'sibling-gap', severity: 'high', yields: 'read-other-tenant', needs: ['id-disclosure'] });
    for (const k of ['entry', 'cwe', 'severity', 'needs']) expect(at(bad)).not.toHaveProperty(k);
    expect(page.surface).toMatchObject([{ sessionId: hunt, entries: [{ entry: 'GET /orders', where: 'src/o.ts:1' }] }]);
    expect((await call(people.alice.token, 'GET', '/api/review/findings')).body).not.toHaveProperty('surface');
    engine.repos.sessions.delete(hunt);
  });

  test('a bad cursor is 400', async () => {
    for (const c of ['nope', Buffer.from('1:../x').toString('base64url'), 'x'.repeat(300)]) expect((await call(people.alice.token, 'GET', `/api/review/findings?cursor=${c}`)).status).toBe(400);
  });
});

describe('notes', () => {
  test('save, then a stale revision is 409 and changes nothing', async () => {
    const id = aliceIds[10];
    const saved = await call(people.alice.token, 'PATCH', `/api/review/findings/${id}`, { note: 'Checked by hand', fix: 'Escape the path', revision: 0 });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ id, note: 'Checked by hand', fix: 'Escape the path', revision: 1, title: 'Bug 10' });
    const stale = await call(people.alice.token, 'PATCH', `/api/review/findings/${id}`, { note: 'lost', fix: '', revision: 0 });
    expect(stale.status).toBe(409);
    const again = await call(people.alice.token, 'PATCH', `/api/review/findings/${id}`, { note: 'Second', fix: '', revision: 1 });
    expect(again.body.revision).toBe(2);
    expect((await call(people.alice.token, 'PATCH', `/api/review/findings/${id}`, { note: 'ahead', fix: '', revision: 5 })).status).toBe(409);
    const row = (await all(people.alice.token)).find((r) => r.id === id)!;
    expect([row.note, row.fix, row.revision]).toEqual(['Second', '', 2]);
  });

  test('two saves at once on one revision: exactly one wins', async () => {
    const id = aliceIds[11];
    const res = await Promise.all([0, 1, 2].map((i) => call(people.alice.token, 'PATCH', `/api/review/findings/${id}`, { note: `w${i}`, fix: '', revision: 0 })));
    expect(res.map((r) => r.status).sort()).toEqual([200, 409, 409]);
  });

  test('invalid input is 400', async () => {
    const id = aliceIds[12];
    const bad: unknown[] = [
      {},
      { note: 'a', fix: 'b' },
      { note: 1, fix: '', revision: 0 },
      { note: '', fix: null, revision: 0 },
      { note: '', fix: '', revision: -1 },
      { note: '', fix: '', revision: 1.5 },
      { note: '', fix: '', revision: '0' },
      { note: 'x'.repeat(4001), fix: '', revision: 0 },
      { note: '', fix: 'x'.repeat(4001), revision: 0 },
    ];
    for (const b of bad) expect([b, (await call(people.alice.token, 'PATCH', `/api/review/findings/${id}`, b)).status]).toEqual([b, 400]);
    expect((await call(people.alice.token, 'PATCH', `/api/review/findings/${id}`, undefined, '{not json')).status).toBe(400);
    expect((await call(people.alice.token, 'PATCH', `/api/review/findings/${id}`, undefined, '[]')).status).toBe(400);
    // 4000 UTF-16 units is the limit, as every client counts (an emoji is two)
    expect((await call(people.alice.token, 'PATCH', `/api/review/findings/${id}`, { note: '🙂'.repeat(2001), fix: '', revision: 0 })).status).toBe(400);
    const ok = await call(people.alice.token, 'PATCH', `/api/review/findings/${id}`, { note: '🙂'.repeat(2000), fix: 'y'.repeat(4000), revision: 0 });
    expect(ok.status).toBe(200);
    expect(ok.body.revision).toBe(1);
  });

  test('someone else’s finding, a non-finding and an unknown id are 404 and save nothing', async () => {
    const body = { note: 'pwn', fix: '', revision: 0 };
    expect((await call(people.bob.token, 'PATCH', `/api/review/findings/${aliceIds[20]}`, body)).status).toBe(404);
    expect((await call(OWNER, 'PATCH', `/api/review/findings/${aliceIds[20]}`, body)).status).toBe(404);
    expect((await call(people.bob.token, 'PATCH', `/api/review/findings/${sharedFinding}`, body)).status).toBe(404);
    for (const id of [plainNotice, notSecurityFinding, incognitoFinding, 'msg_nope']) expect((await call(people.alice.token, 'PATCH', `/api/review/findings/${id}`, body)).status).toBe(404);
    expect(engine.repos.db.query("SELECT COUNT(*) AS n FROM review_notes WHERE note = 'pwn'").get()).toEqual({ n: 0 });
  });

  test('a note stays out of the transcript, the search index and the session', async () => {
    await call(people.alice.token, 'PATCH', `/api/review/findings/${aliceIds[30]}`, { note: 'ZQXSECRETNOTE', fix: 'ZQXSECRETFIX', revision: 0 });
    const s = engine.getSession(aliceHunt)!;
    expect(JSON.stringify(engine.getMessages(aliceHunt))).not.toContain('ZQXSECRET');
    expect(JSON.stringify(s)).not.toContain('ZQXSECRET');
    expect(engine.repos.db.query("SELECT COUNT(*) AS n FROM messages_fts WHERE messages_fts MATCH 'ZQXSECRETNOTE'").get()).toEqual({ n: 0 });
  });
});

describe('lifetime', () => {
  test('notes are kept across a restart', async () => {
    const id = aliceIds[40];
    await call(people.alice.token, 'PATCH', `/api/review/findings/${id}`, { note: 'Before restart', fix: 'Patch it', revision: 0 });
    await stop();
    await boot();
    const row = (await all(people.alice.token)).find((r) => r.id === id)!;
    expect([row.note, row.fix, row.revision]).toEqual(['Before restart', 'Patch it', 1]);
    expect((await call(people.alice.token, 'PATCH', `/api/review/findings/${id}`, { note: 'x', fix: '', revision: 0 })).status).toBe(409);
  });

  test('a note goes with its message and with its session', async () => {
    const db = engine.repos.db;
    const count = (sid: string) => (db.query('SELECT COUNT(*) AS n FROM review_notes WHERE session_id = ?').get(sid) as { n: number }).n;
    const sid = await security(people.alice.id);
    const a = finding(sid, 2000);
    const b = finding(sid, 2001);
    for (const id of [a, b]) expect((await call(people.alice.token, 'PATCH', `/api/review/findings/${id}`, { note: 'n', fix: '', revision: 0 })).status).toBe(200);
    expect(count(sid)).toBe(2);
    // rewind past b: its message goes, and its note with it
    engine.repos.messages.truncateAfter(sid, engine.getMessages(sid).find((m) => m.id === a)!.seq);
    expect(count(sid)).toBe(1);
    await engine.deleteSession(sid);
    expect(count(sid)).toBe(0);
  });
});
