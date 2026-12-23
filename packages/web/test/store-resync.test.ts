/**
 * A config change refetches the hub's state, not the transcripts of every
 * chat opened in the tab; a resync (events the hub could not replay) does.
 * An ask that arrives while the lists load stays, a failed list keeps the
 * last one, the app opens before the secondary lists, a failed transcript
 * read keeps its rows, and cut blocks load only when asked for.
 *
 *   bun test packages/web/test/store-resync.test.ts
 */
import { afterAll, beforeEach, expect, test } from 'bun:test';
import type { ApprovalRequest, Message, Session } from '@conclave/core/types';
import { connectClient } from '../src/lib/api';
import { applyEvent, fillTrimmed, loadAll, loadMessages, startLive, stopLive, updateConfig, useHub } from '../src/store/store';
import { retryFrom } from '../src/features/conversation/actions';
import { buildUnits } from '../src/features/chat/MessageList';
import { resultMessages, shownIds } from '../src/features/chat/window';

const realFetch = globalThis.fetch;
const paths: string[] = [];
/** Every request: method, path with its query, body. */
const calls: Array<{ method: string; url: string; body?: string }> = [];
/** Per path: an answer, or a promise the test resolves. */
let answers: Record<string, (u: URL) => Response | Promise<Response>> = {};
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const u = new URL(String(url));
  paths.push(u.pathname);
  calls.push({ method: init?.method ?? 'GET', url: u.pathname + u.search, body: typeof init?.body === 'string' ? init.body : undefined });
  return answers[u.pathname]?.(u) ?? json([]);
}) as typeof fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
});
beforeEach(async () => {
  // each test alone: a fresh store and client
  stopLive();
  await connectClient({ baseUrl: 'http://hub.test', token: 't' });
  answers = {};
  paths.length = 0;
  calls.length = 0;
});

const transcriptCalls = () => paths.filter((p) => /\/api\/sessions\/[^/]+\/(messages|todos)$/.test(p));

async function until(ok: () => boolean) {
  for (let i = 0; i < 100 && !ok(); i++) await Bun.sleep(5);
}

const approval = (id: string) => ({ id, sessionId: 'ses_a', toolUseId: `tu_${id}`, toolName: 'Bash', input: {}, createdAt: 1 }) as unknown as ApprovalRequest;

test('config.updated reloads state but no transcripts; a resync reloads them', async () => {
  useHub.setState({ messagesLoaded: { ses_a: true, ses_b: true } });
  const v = useHub.getState().configVersion;
  applyEvent({ type: 'config.updated', seq: 1, ts: 1 });
  await until(() => useHub.getState().configVersion > v);
  await Bun.sleep(20);
  expect(paths).toContain('/api/config');
  expect(transcriptCalls()).toEqual([]);

  await loadAll({ transcripts: true });
  await until(() => transcriptCalls().length >= 4);
  expect(transcriptCalls().sort()).toEqual(['/api/sessions/ses_a/messages', '/api/sessions/ses_a/todos', '/api/sessions/ses_b/messages', '/api/sessions/ses_b/todos']);
  useHub.setState({ messagesLoaded: {}, messages: {} });
});

test('an approval asked while the boot lists load is there after them', async () => {
  useHub.setState({ approvals: {} });
  let answer!: (r: Response) => void;
  answers['/api/approvals'] = () => new Promise((r) => (answer = r));
  const done = loadAll();
  await until(() => !!answer);
  // the socket brings it after the hub read its list
  applyEvent({ type: 'approval.requested', seq: 2, ts: 2, approval: approval('apr_live') } as never);
  answer(json([approval('apr_old')]));
  await done;
  expect(Object.keys(useHub.getState().approvals).sort()).toEqual(['apr_live', 'apr_old']);
});

test('a failed approvals or questions read keeps the last lists', async () => {
  useHub.setState({ approvals: { apr_1: approval('apr_1') }, questions: { q_1: { id: 'q_1' } as never } });
  answers['/api/approvals'] = () => json({ error: 'down' }, 500);
  answers['/api/questions'] = () => json({ error: 'down' }, 500);
  await loadAll();
  expect(Object.keys(useHub.getState().approvals)).toEqual(['apr_1']);
  expect(Object.keys(useHub.getState().questions)).toEqual(['q_1']);
});

test('the app is ready before the secondary lists answer', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  answers['/api/memory'] = () => gate.then(() => json([{ id: 'mem_1' }]));
  let ready = false;
  const done = loadAll({ ready: () => (ready = true) });
  await until(() => ready);
  expect(ready).toBe(true);
  expect(useHub.getState().memories.mem_1).toBeUndefined();
  // a page that tells a missing task or an empty list from one still loading waits for these lists
  expect(useHub.getState().booted).toBe(false);
  release();
  await done;
  expect(useHub.getState().memories.mem_1).toBeDefined();
  expect(useHub.getState().booted).toBe(true);
});

const ses = (id: string, status: Session['status']) => ({ id, title: id, status, updatedAt: 1, stats: { messages: 0 } }) as unknown as Session;

test('a chat changed or deleted by the socket after ready stays as the socket left it', async () => {
  answers['/api/sessions'] = (u) => json(u.searchParams.get('archived') === 'false' && u.searchParams.get('parentId') === 'none' ? [ses('ses_x', 'idle'), ses('ses_y', 'idle')] : []);
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  answers['/api/memory'] = () => gate.then(() => json([]));
  let ready = false;
  const done = loadAll({ ready: () => (ready = true) });
  await until(() => ready);
  expect(useHub.getState().sessions.ses_x.status).toBe('idle');
  applyEvent({ type: 'session.updated', seq: 3, ts: 3, session: { ...ses('ses_x', 'running'), updatedAt: 2 } } as never);
  applyEvent({ type: 'session.deleted', seq: 4, ts: 4, sessionId: 'ses_y' } as never);
  release();
  await done;
  expect(useHub.getState().sessions.ses_x.status).toBe('running');
  expect(useHub.getState().sessions.ses_y).toBeUndefined();
});

const configOf = () => useHub.getState().config as unknown;

test('a config save made while the chat list still loads is not undone by that load', async () => {
  let hub = { x: 1 };
  let list!: (r: Response) => void;
  answers['/api/config'] = () => json({ config: hub, secrets: {} });
  answers['/api/sessions'] = () => new Promise((r) => (list = r));
  const load = loadAll();
  await until(() => !!list && paths.includes('/api/config'));
  await Bun.sleep(10);
  hub = { x: 2 };
  await updateConfig({ x: 2 });
  delete answers['/api/sessions'];
  list(json([]));
  await load;
  expect(configOf()).toEqual({ x: 2 });
  // the load's read, the save, and the read that makes up for the dropped one
  await until(() => paths.filter((p) => p === '/api/config').length === 3);
  expect(paths.filter((p) => p === '/api/config')).toHaveLength(3);
});

test('a failed save takes back only its own change, not another one still on its way', async () => {
  answers['/api/config'] = () => json({ config: { deny: ['a'] }, secrets: {} });
  await loadAll();
  const pending: Array<(r: Response) => void> = [];
  answers['/api/config'] = () => new Promise((r) => pending.push(r));
  const first = updateConfig({ x: 1 }).catch(() => 'failed');
  const second = updateConfig({ deny: ['a', 'b'] });
  await until(() => pending.length === 2);
  pending[0](json({ error: 'no' }, 400));
  expect(await first).toBe('failed');
  expect(configOf()).toEqual({ deny: ['a', 'b'] });
  answers['/api/config'] = () => json({ config: { deny: ['a', 'b'] }, secrets: {} });
  pending[1](json({ ok: true }));
  await second;
  expect(configOf()).toEqual({ deny: ['a', 'b'] });
});

test('a failed save keeps the order of the others, also when a later one finished first', async () => {
  answers['/api/config'] = () => json({ config: {}, secrets: {} });
  await loadAll();
  const pending: Array<(r: Response) => void> = [];
  answers['/api/config'] = () => new Promise((r) => pending.push(r));
  const a = updateConfig({ x: 1 });
  const b = updateConfig({ x: 2 });
  const c = updateConfig({ y: 1 }).catch(() => 'failed');
  await until(() => pending.length === 3);
  pending[1](json({ ok: true }));
  await b;
  pending[2](json({ error: 'no' }, 400));
  expect(await c).toBe('failed');
  expect(configOf()).toEqual({ x: 2 });
  answers['/api/config'] = () => json({ config: { x: 2 }, secrets: {} });
  pending[0](json({ ok: true }));
  await a;
  expect(configOf()).toEqual({ x: 2 });
});

test('of two loads the later one wins, also when the earlier one is slower', async () => {
  let hub = { x: 1 };
  const lists: Array<(r: Response) => void> = [];
  answers['/api/config'] = () => json({ config: hub, secrets: {} });
  answers['/api/sessions'] = () => new Promise((r) => lists.push(r));
  const slow = loadAll();
  await until(() => lists.length === 1 && paths.includes('/api/config'));
  await Bun.sleep(10);
  // another device saved, and the event for it loads again
  hub = { x: 2 };
  delete answers['/api/sessions'];
  await loadAll();
  expect(configOf()).toEqual({ x: 2 });
  lists[0](json([]));
  await slow;
  expect(configOf()).toEqual({ x: 2 });
});

test('a save that hangs on one hub does not hold back the config of the next, nor put its own back', async () => {
  let hung!: (r: Response) => void;
  answers['/api/config'] = () => new Promise((r) => (hung = r));
  const save = updateConfig({ x: 1 }).catch(() => 'failed');
  await until(() => !!hung);
  stopLive();
  await connectClient({ baseUrl: 'http://other.test', token: 't' });
  answers['/api/config'] = () => json({ config: { x: 9 }, secrets: {} });
  await loadAll();
  expect(configOf()).toEqual({ x: 9 });
  hung(json({ error: 'gone' }, 500));
  expect(await save).toBe('failed');
  expect(configOf()).toEqual({ x: 9 });
});

test('answers read before stopLive (another account) land nowhere', async () => {
  let answer!: (r: Response) => void;
  answers['/api/approvals'] = () => new Promise((r) => (answer = r));
  let ready = false;
  const done = loadAll({ ready: () => (ready = true) });
  await until(() => !!answer);
  stopLive();
  await connectClient({ baseUrl: 'http://hub.test', token: 'other' });
  answer(json([approval('apr_a')]));
  await done;
  expect(ready).toBe(false);
  expect(useHub.getState().approvals).toEqual({});
  expect(useHub.getState().booted).toBe(false);
});

test('a socket that opens after the boot stopped waiting refetches the approvals and questions', async () => {
  class FakeWs {
    static last: FakeWs;
    readyState = 0;
    onopen?: () => void;
    onclose?: () => void;
    onmessage?: unknown;
    onerror?: unknown;
    constructor() {
      FakeWs.last = this;
    }
    send() {}
    close() {
      this.readyState = 3;
    }
  }
  const g = globalThis as Record<string, unknown>;
  const saved = { WebSocket: g.WebSocket, document: g.document, window: g.window };
  const events = { addEventListener() {}, removeEventListener() {} };
  Object.assign(g, { WebSocket: FakeWs, document: { ...events, visibilityState: 'visible', hasFocus: () => true }, window: events });
  try {
    await startLive(10);
    const asks = () => paths.filter((p) => p === '/api/approvals' || p === '/api/questions');
    expect(asks()).toEqual([]);
    FakeWs.last.readyState = 1;
    FakeWs.last.onopen?.();
    await until(() => asks().length >= 2);
    expect(asks().sort()).toEqual(['/api/approvals', '/api/questions']);
  } finally {
    stopLive();
    Object.assign(g, saved);
  }
});

const msg = (id: string, seq: number, meta?: Message['meta']) => ({ id, sessionId: 'ses_t', seq, role: 'assistant', content: [{ type: 'text', text: 'x' }], createdAt: seq, meta }) as unknown as Message;

test('a resync of a chat whose last full read failed reads the newest page, not forward from the kept rows', async () => {
  useHub.setState({ messages: { ses_t: [msg('m50', 50)] } });
  answers['/api/sessions/ses_t/messages'] = () => json({ error: 'down' }, 500);
  await loadMessages('ses_t', true);
  expect(useHub.getState().messagesFailed.ses_t).toBe(true);
  answers['/api/sessions/ses_t/messages'] = () => json([msg('m49', 49), msg('m50', 50)]);
  calls.length = 0;
  await loadMessages('ses_t', true, msg('m50', 50));
  const read = calls.find((c) => c.url.startsWith('/api/sessions/ses_t/messages'))!;
  expect(read.url).not.toContain('afterSeq');
  expect(useHub.getState().messages.ses_t.map((m) => m.id)).toEqual(['m49', 'm50']);
  expect(useHub.getState().messagesFailed.ses_t).toBeUndefined();
});

test('a failed full transcript read keeps the rows and marks the chat failed', async () => {
  useHub.setState({ messages: { ses_t: [msg('m1', 1)] }, messagesLoaded: { ses_t: true }, messagesFailed: {} });
  answers['/api/sessions/ses_t/messages'] = () => json({ error: 'down' }, 500);
  await loadMessages('ses_t', true);
  expect(useHub.getState().messages.ses_t.map((m) => m.id)).toEqual(['m1']);
  expect(useHub.getState().messagesFailed.ses_t).toBe(true);
  // Try again that works clears the mark
  answers['/api/sessions/ses_t/messages'] = () => json([msg('m1', 1), msg('m2', 2)]);
  await loadMessages('ses_t', true);
  expect(useHub.getState().messages.ses_t.map((m) => m.id)).toEqual(['m1', 'm2']);
  expect(useHub.getState().messagesFailed.ses_t).toBeUndefined();
});

test('a page load fetches no cut block; fillTrimmed fetches only the asked messages, once each', async () => {
  const cut = { trimmed: [{ index: 0, bytes: 200_000 }] };
  answers['/api/sessions/ses_t/messages'] = () => json([msg('m1', 1, cut), msg('m2', 2, cut)]);
  await loadMessages('ses_t', true);
  await Bun.sleep(20);
  const blocks = () => paths.filter((p) => p.includes('/blocks/'));
  expect(blocks()).toEqual([]);
  answers['/api/sessions/ses_t/messages/m2/blocks/0'] = () => json({ type: 'text', text: 'whole' });
  await Promise.all([fillTrimmed('ses_t', ['m2']), fillTrimmed('ses_t', ['m2'])]);
  expect(blocks()).toEqual(['/api/sessions/ses_t/messages/m2/blocks/0']);
  const [m1, m2] = useHub.getState().messages.ses_t;
  expect(m2.content[0]).toEqual({ type: 'text', text: 'whole' });
  expect(m2.meta?.trimmed).toBeUndefined();
  expect(m1.meta?.trimmed).toEqual(cut.trimmed);
});

test('two fills of one message fetch each cut block once, however their answers interleave', async () => {
  const two = { trimmed: [{ index: 0, bytes: 200_000 }, { index: 1, bytes: 200_000 }] };
  useHub.setState({ messages: { ses_t: [{ ...msg('m1', 1, two), content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] } as Message] } });
  answers['/api/sessions/ses_t/messages/m1/blocks/0'] = () => Bun.sleep(30).then(() => json({ type: 'text', text: 'A' }));
  answers['/api/sessions/ses_t/messages/m1/blocks/1'] = () => json({ type: 'text', text: 'B' });
  await Promise.all([fillTrimmed('ses_t', ['m1']), fillTrimmed('ses_t', ['m1'])]);
  expect(paths.filter((p) => p.includes('/blocks/'))).toEqual(['/api/sessions/ses_t/messages/m1/blocks/0', '/api/sessions/ses_t/messages/m1/blocks/1']);
  expect(useHub.getState().messages.ses_t[0].content).toEqual([{ type: 'text', text: 'A' }, { type: 'text', text: 'B' }]);
});

test('Retry loads a file cut from the prompt before the rewind, and stops before it when the file does not load', async () => {
  const user = { id: 'u1', sessionId: 'ses_t', seq: 1, role: 'user', createdAt: 1, content: [{ type: 'text', text: 'look' }, { type: 'image', mediaType: 'image/png' }], meta: { trimmed: [{ index: 1, bytes: 300_000 }] } } as unknown as Message;
  useHub.setState({ messages: { ses_t: [user, msg('r1', 2)] }, messagesLoaded: { ses_t: true } });
  const session = ses('ses_t', 'idle');
  answers['/api/sessions/ses_t/messages/u1/blocks/1'] = () => json({ error: 'down' }, 500);
  expect(await retryFrom(session, user)).toBe(false);
  expect(paths).not.toContain('/api/sessions/ses_t/rewind');

  answers['/api/sessions/ses_t/messages/u1/blocks/1'] = () => json({ type: 'image', mediaType: 'image/png', data: 'QUJD' });
  answers['/api/sessions/ses_t/rewind'] = () => json(session);
  answers['/api/sessions/ses_t/messages'] = (u) => (u.search ? json([]) : json({ messageId: 'u2' }));
  await retryFrom(session, user);
  const sent = calls.find((c) => c.method === 'POST' && c.url === '/api/sessions/ses_t/messages');
  expect(paths).toContain('/api/sessions/ses_t/rewind');
  expect(JSON.parse(sent!.body!).attachments).toEqual([{ mediaType: 'image/png', data: 'QUJD', name: 'image' }]);
});

test('a Classic or phone turn piece names the result messages of its tool calls, so their cut screenshots load with it', () => {
  const call = { id: 'a1', sessionId: 'ses_t', seq: 1, role: 'assistant', createdAt: 1, content: [{ type: 'tool_use', id: 'tu_1', name: 'Screenshot', input: {} }] } as unknown as Message;
  const result = { id: 'r1', sessionId: 'ses_t', seq: 2, role: 'user', createdAt: 2, content: [{ type: 'tool_result', toolUseId: 'tu_1', content: [{ type: 'image', mediaType: 'image/png' }] }], meta: { trimmed: [{ index: 0, bytes: 300_000 }] } } as unknown as Message;
  const list = [call, result];
  const turn = buildUnits(list, ses('ses_t', 'idle')).find((u) => u.kind === 'turn')!;
  expect(shownIds(turn, resultMessages(list)).split(' ')).toEqual(['a1', 'r1']);
});

test('a resync reads forward light: its cut blocks load on screen, like a page', async () => {
  useHub.setState({ messages: { ses_t: [msg('m1', 1)] }, messagesLoaded: { ses_t: true } });
  answers['/api/sessions/ses_t/messages'] = () => json([msg('m1', 1), msg('m2', 2)]);
  await loadMessages('ses_t', true, msg('m1', 1));
  const read = calls.find((c) => c.url.startsWith('/api/sessions/ses_t/messages'))!;
  expect(read.url).toContain('afterSeq=0');
  expect(read.url).toContain('trim=true');
});

test('secondary lists of the account before stopLive do not land in the next one', async () => {
  answers['/api/sessions'] = (u) => json(u.searchParams.get('archived') === 'true' && !u.searchParams.get('tag') ? [ses('ses_old', 'idle')] : []);
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  answers['/api/memory'] = () => gate.then(() => json([{ id: 'mem_a' }]));
  let ready = false;
  const done = loadAll({ ready: () => (ready = true) });
  await until(() => ready);
  stopLive();
  await connectClient({ baseUrl: 'http://hub.test', token: 'other' });
  release();
  await done;
  expect(useHub.getState().memories).toEqual({});
  expect(useHub.getState().sessions).toEqual({});
});
