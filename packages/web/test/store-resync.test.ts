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
import type { ApprovalRequest, Message } from '@conclave/core/types';
import { connectClient } from '../src/lib/api';
import { applyEvent, fillTrimmed, loadAll, loadMessages, useHub } from '../src/store/store';

const realFetch = globalThis.fetch;
const paths: string[] = [];
/** Per path: an answer, or a promise the test resolves. */
let answers: Record<string, () => Response | Promise<Response>> = {};
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = (async (url: string | URL | Request) => {
  const path = new URL(String(url)).pathname;
  paths.push(path);
  return answers[path]?.() ?? json([]);
}) as typeof fetch;
afterAll(() => {
  globalThis.fetch = realFetch;
});
beforeEach(() => {
  answers = {};
  paths.length = 0;
});

const transcriptCalls = () => paths.filter((p) => /\/api\/sessions\/[^/]+\/(messages|todos)$/.test(p));

async function until(ok: () => boolean) {
  for (let i = 0; i < 100 && !ok(); i++) await Bun.sleep(5);
}

const approval = (id: string) => ({ id, sessionId: 'ses_a', toolUseId: `tu_${id}`, toolName: 'Bash', input: {}, createdAt: 1 }) as unknown as ApprovalRequest;

test('config.updated reloads state but no transcripts; a resync reloads them', async () => {
  await connectClient({ baseUrl: 'http://hub.test', token: 't' });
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
  release();
  await done;
  expect(useHub.getState().memories.mem_1).toBeDefined();
});

const msg = (id: string, seq: number, meta?: Message['meta']) => ({ id, sessionId: 'ses_t', seq, role: 'assistant', content: [{ type: 'text', text: 'x' }], createdAt: seq, meta }) as unknown as Message;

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
