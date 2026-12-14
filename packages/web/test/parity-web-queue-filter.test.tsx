/**
 * Web parity with the iPad (#465, #466, #488): Filter this list narrows the
 * sidebar in place (iPad Drawer.groups and Drawer.delegated); Edit on a
 * queued message, in a session (desktop log and phone) and in a Chat, takes
 * it off and puts its words and files back in that session's composer, even
 * one not on screen; the phone composer's Steer sends with whenBusy steer.
 *
 *   cd packages/web && bun test test/parity-web-queue-filter.test.tsx
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import type { QueuedMessage, Session } from '@conclave/core/types';
import { ApiError, type Attachment, type SendInput } from '@conclave/core/client';
import { api, connectClient } from '../src/lib/api';
import { delegatedRows, IMPORTED_LIMIT, sideGroups } from '../src/lib/sidebar';
import { applyEvent, removeQueued, sendQueued, stopLive, useHub } from '../src/store/store';
import { appendDraft } from '../src/features/chat/util';
import { putBack, useChatUi } from '../src/features/conversation/state';

const NOW = new Date(2026, 11, 14, 15, 0).getTime();

function s(id: string, p: Partial<Session> = {}): Session {
  return { id, title: id, agent: 'code', kind: 'session', model: 'm', mode: 'agent', permissionMode: 'default', cwd: '/home/kai/work/conclave', device: 'local', status: 'idle', tags: [], pinned: false, archived: false, createdAt: NOW - 1000, updatedAt: NOW - 1000, stats: { messages: 2, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 }, meta: { mode: 'code' }, ...p } as Session;
}

const ctx = { projects: {}, devices: { mac: { id: 'mac', name: 'MacBook' } } } as unknown as Parameters<typeof sideGroups>[0]['ctx'];
const ids = (query: string, sessions: Session[], by: 'time' | 'device' = 'time') => sideGroups({ sessions, mode: 'code', by, ctx, now: NOW, query }).flatMap((g) => g.rows.map((r) => r.id));

describe('Filter this list', () => {
  test('the filter keeps titles that have it, any case; for a session its agent or folder too', () => {
    const list = [s('Fix auth'), s('Write docs', { cwd: '/srv/website', agent: 'writer' })];
    expect(ids('AUTH', list)).toEqual(['Fix auth']);
    expect(ids('website', list)).toEqual(['Write docs']);
    expect(ids('writer', list)).toEqual(['Write docs']);
    expect(ids('  ', list).sort()).toEqual(['Fix auth', 'Write docs']);
    expect(ids('nothing', list)).toEqual([]);
  });

  test("a chat matches by its title only; a device's name finds its sessions, Today does not", () => {
    const chats = [s('Plan trip', { kind: 'chat', agent: 'chat', cwd: '~', meta: {} })];
    expect(sideGroups({ sessions: chats, mode: 'chat', by: 'time', ctx, now: NOW, query: 'chat' })).toEqual([]);
    const list = [s('a', { device: 'mac' }), s('b')];
    expect(ids('macbook', list, 'device')).toEqual(['a']);
    expect(ids('today', list)).toEqual([]);
  });

  test('the filter looks past the row limit', () => {
    const many = Array.from({ length: 90 }, (_, i) => s(`row ${i}`, { updatedAt: NOW - i * 1000 }));
    expect(ids('row 89', many)).toEqual(['row 89']);
  });

  test('Imported is filtered before its 30 rows, as the iPad Drawer: the 31st matches', () => {
    const imp = (i: number) => s(`old ${i}`, { kind: 'chat', agent: 'chat', archived: true, tags: ['imported', 'claude-ai'], meta: { import: { source: 'claude-ai', createdAt: NOW - (i + 1) * 86_400_000 } } });
    const list = Array.from({ length: IMPORTED_LIMIT + 1 }, (_, i) => imp(i));
    const rows = (query?: string) => sideGroups({ sessions: list, mode: 'chat', by: 'time', ctx, now: NOW, query }).find((g) => g.key === 'imported')?.rows.map((r) => r.id);
    expect(rows()?.length).toBe(IMPORTED_LIMIT);
    expect(rows()).not.toContain(`old ${IMPORTED_LIMIT}`);
    expect(rows(`old ${IMPORTED_LIMIT}`)).toEqual([`old ${IMPORTED_LIMIT}`]);
  });

  test('Delegated work keeps rows whose title, who and where, or origin has it', () => {
    const parent = s('Capstone', { kind: 'chat', agent: 'chat' });
    const job = s('Run tests', { parentId: parent.id, meta: { delegate: { to: 'code' } } });
    const rows = (query: string) => delegatedRows({ sessions: [parent, job], ctx, query }).map((r) => r.id);
    expect(rows('')).toEqual(['Run tests']);
    expect(rows('run')).toEqual(['Run tests']);
    expect(rows('capstone')).toEqual(['Run tests']);
    expect(rows('zzz')).toEqual([]);
  });
});

test('Edit puts the words alone in an empty box, else on a new line after them; no words leave the box as it was', () => {
  expect(appendDraft('', 'next')).toBe('next');
  expect(appendDraft('mine', 'next')).toBe('mine\nnext');
  expect(appendDraft('mine', '')).toBe('mine');
});

// ---------------------------------------------------------------------------
// In a DOM: both layouts, the Chat bubble, the composers
// ---------------------------------------------------------------------------

const saved: Record<string, unknown> = {};
const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'matchMedia', 'IS_REACT_ACT_ENVIRONMENT', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver'];
class Quiet {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let win: any;
/** The width the page reads: a phone (max-width 767px) or a computer. */
let phone = false;

beforeAll(async () => {
  const req = createRequire(join(import.meta.dir, '../../core/package.json'));
  const { parseHTML } = req('linkedom');
  const dom = parseHTML('<!doctype html><html><body></body></html>');
  win = dom.window;
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) saved[k] = g[k];
  const store = new Map<string, string>();
  win.matchMedia = (q: string) => ({ matches: phone && q.includes('max-width: 767px'), media: q, addEventListener() {}, removeEventListener() {} });
  win.location = { pathname: '/', search: '', hash: '' };
  g.window = win;
  g.document = dom.document;
  g.navigator = win.navigator;
  g.HTMLElement = win.HTMLElement;
  g.Node = win.Node;
  g.matchMedia = win.matchMedia;
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
  g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.getComputedStyle = () => ({ getPropertyValue: () => '', lineHeight: '20px', paddingTop: '0', paddingBottom: '0' });
  g.MutationObserver = Quiet;
  g.ResizeObserver = Quiet;
  g.IntersectionObserver = Quiet;
  g.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await Bun.sleep(300);
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete g[k];
    else g[k] = saved[k];
  }
});

let seq = 0;
const q = (id: string, p: Partial<QueuedMessage> = {}): QueuedMessage => ({ id, text: id, at: 1, whenBusy: 'queue', ...p });
const pic: Attachment = { mediaType: 'image/png', data: 'iVBORw0K', name: 'shot.png' };
/** What the fake hub was sent, and what it unqueued. */
let sent: Array<SendInput & { sessionId: string }> = [];
let unqueued: string[] = [];
let fail: Error | undefined;

beforeEach(async () => {
  stopLive();
  phone = false;
  sent = [];
  unqueued = [];
  fail = undefined;
  useChatUi.setState({ putBack: {} });
  await connectClient({ baseUrl: 'http://hub.test', token: 't' });
  Object.assign(api(), {
    unqueue: async (_s: string, id: string) => (fail ? Promise.reject(fail) : (unqueued.push(id), { ok: true })),
    send: async (sessionId: string, input: SendInput) => (sent.push({ ...input, sessionId }), { queued: true, pendingId: input.pendingId }),
    updateSession: async () => ({}),
    folderGit: async () => ({ git: false }),
    browse: async () => [],
    sessionLocation: async () => ({}),
    getSession: async () => undefined,
    participants: async () => [],
  });
});

const queue = (sessionId: string, items: QueuedMessage[]) => applyEvent({ type: 'session.queue', sessionId, queue: items, seq: ++seq, ts: 1 } as Parameters<typeof applyEvent>[0]);

async function mount(node: ReactNode) {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { Router } = await import('wouter');
  const { memoryLocation } = await import('wouter/memory-location');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const show = (n: ReactNode) => act(async () => root.render(<Router hook={memoryLocation({ path: '/' }).hook}>{n}</Router>));
  await show(node);
  const button = (name: string) => [...host.querySelectorAll('button')].filter((b) => (b.textContent ?? '').trim() === name);
  const box = () => host.querySelector<HTMLTextAreaElement>('[data-composer]');
  const type = async (text: string) => {
    const el = box()!;
    Object.assign(el, { attachEvent() {}, detachEvent() {} });
    await act(async () => el.dispatchEvent(new win.Event('focusin', { bubbles: true })));
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, text);
      el.dispatchEvent(new win.Event('input', { bubbles: true }));
      el.dispatchEvent(new win.Event('keyup', { bubbles: true }));
    });
  };
  const click = (b: HTMLElement) => act(async () => b.click());
  return { act, host, show, button, box, type, click, unmount: async () => (await act(async () => root.unmount()), host.remove()) };
}

describe('Edit on a queued message', () => {
  test('removeQueued says what happened, so Edit fills the box only when it came off', async () => {
    queue('s1', [q('a'), q('b'), q('c')]);
    expect(await removeQueued('s1', 'a')).toBe('removed');
    fail = new ApiError(409, 'That message has started.');
    expect(await removeQueued('s1', 'b')).toBe('started');
    fail = new ApiError(500, 'Could not reach the hub.');
    expect(await removeQueued('s1', 'c')).toBe('failed');
    expect(useHub.getState().queues.s1.map((x) => x.id)).toEqual(['c']);
  });

  for (const layout of ['desktop', 'phone'] as const)
    test(`${layout}: Edit takes it off and puts back its words and the files this app sent; another device's files hide Edit`, async () => {
      phone = layout === 'phone';
      const { PendingMessages, PhonePending } = await import('../src/features/chat/Pending');
      const session = s('ses_q', { status: 'running' });
      // sent from here with a picture: this app still has the file
      await sendQueued(session.id, { text: 'Then run the auth tests', attachments: [pic], whenBusy: 'queue' });
      const mine = sent[0].pendingId!;
      const items = [q(mine, { text: 'Then run the auth tests', attachments: [{ mediaType: 'image/png', name: 'shot.png' }] }), q('other', { text: 'From the phone', attachments: [{ mediaType: 'application/pdf', name: 'a.pdf' }] }), q('plain', { text: 'Just words' })];
      queue(session.id, items);
      const List = phone ? PhonePending : PendingMessages;
      const v = await mount(<List session={session} items={items} />);
      // the file from another device cannot come back: no Edit there
      expect(v.button('Edit')).toHaveLength(2);
      await v.click(v.button('Edit')[0]);
      expect(unqueued).toEqual([mine]);
      expect(useChatUi.getState().putBack[session.id]).toMatchObject({ text: 'Then run the auth tests', files: [{ ...pic, size: 6 }] });
      // an attachment-only message keeps its files too, with no words
      await v.click(v.button('Edit')[1]);
      expect(useChatUi.getState().putBack[session.id]?.text).toBe('Then run the auth tests\nJust words');
      await v.unmount();
    });

  test('one that already started stays, the box is left alone', async () => {
    const { editQueued } = await import('../src/features/chat/Pending');
    queue('s2', [q('x')]);
    fail = new ApiError(409, 'started');
    await editQueued('s2', q('x'));
    expect(useChatUi.getState().putBack.s2).toBeUndefined();
  });

  test('Chat: the queued bubble has Edit too', async () => {
    const { QueuedBubble } = await import('../src/features/conversation/UserMessage');
    queue('chat_1', [q('w', { text: 'Also the totals' })]);
    const v = await mount(<QueuedBubble item={q('w', { text: 'Also the totals' })} chatId="chat_1" />);
    await v.click(v.button('Edit')[0]);
    expect(useChatUi.getState().putBack.chat_1?.text).toBe('Also the totals');
    await v.unmount();
  });

  test('the session composer takes it after its words; one not on screen takes it when it opens', async () => {
    const { Composer } = await import('../src/features/chat/Composer');
    const a = s('ses_a', { status: 'running' });
    const v = await mount(<Composer session={a} />);
    await v.type('Keep the old cookie name');
    await v.act(async () => putBack(a.id, 'Then run the auth tests', [pic]));
    expect(v.box()!.value).toBe('Keep the old cookie name\nThen run the auth tests');
    // the picture is back in the strip, as its thumbnail
    expect(v.host.querySelector(`img[src="data:image/png;base64,${pic.data}"]`)).not.toBeNull();
    // switched away while the DELETE was on its way: the other session's composer gets it when it shows
    await v.act(async () => putBack('ses_b', 'For later', []));
    await v.show(<Composer session={s('ses_b')} />);
    expect(v.box()!.value).toBe('For later');
    expect(useChatUi.getState().putBack.ses_b).toBeUndefined();
    await v.unmount();
  });

  test('a Chat composer that opens later takes it too', async () => {
    const { ChatComposer } = await import('../src/features/conversation/ChatComposer');
    const chat = s('chat_2', { kind: 'chat', agent: 'chat', meta: {} });
    putBack(chat.id, 'Also the totals', []);
    const v = await mount(<ChatComposer session={chat} chatId={chat.id} />);
    expect(v.box()!.value).toBe('Also the totals');
    await v.unmount();
  });
});

describe('Steer on a phone (#466)', () => {
  test('shows while a turn runs and the box has words, and sends with whenBusy steer', async () => {
    phone = true;
    const { Composer } = await import('../src/features/chat/Composer');
    const v = await mount(<Composer session={s('ses_s', { status: 'running' })} />);
    expect(v.button('Steer')).toHaveLength(0);
    await v.type('Use the staging key');
    expect(v.button('Steer')).toHaveLength(1);
    await v.click(v.button('Steer')[0]);
    expect(sent.map((x) => [x.sessionId, x.text, x.whenBusy])).toEqual([['ses_s', 'Use the staging key', 'steer']]);
    await v.unmount();
    // idle: no Steer
    const w = await mount(<Composer session={s('ses_t')} />);
    await w.type('Hello');
    expect(w.button('Steer')).toHaveLength(0);
    await w.unmount();
  });
});

describe('Steer in a Chat', () => {
  const press = (v: Awaited<ReturnType<typeof mount>>, meta: boolean) =>
    v.act(async () => {
      const e = Object.assign(new win.Event('keydown', { bubbles: true, cancelable: true }), { key: 'Enter', metaKey: meta, ctrlKey: false, shiftKey: false, altKey: false, isComposing: false });
      v.box()!.dispatchEvent(e);
    });
  for (const layout of ['desktop', 'phone'] as const)
    test(`${layout}: Steer shows while a reply runs and the box has words, and sends with whenBusy steer`, async () => {
      phone = layout === 'phone';
      const { ChatComposer } = await import('../src/features/conversation/ChatComposer');
      const chat = s(`chat_st_${layout}`, { kind: 'chat', agent: 'chat', status: 'running', meta: {} });
      const v = await mount(<ChatComposer session={chat} chatId={chat.id} />);
      expect(v.button('Steer')).toHaveLength(0);
      await v.type('Use metric units');
      expect(v.button('Steer')).toHaveLength(1);
      await v.click(v.button('Steer')[0]);
      expect(sent.map((x) => [x.sessionId, x.text, x.whenBusy])).toEqual([[chat.id, 'Use metric units', 'steer']]);
      await v.unmount();
    });

  test('desktop: Cmd+Enter steers while a reply runs, Enter queues', async () => {
    const { ChatComposer } = await import('../src/features/conversation/ChatComposer');
    const chat = s('chat_st_keys', { kind: 'chat', agent: 'chat', status: 'running', meta: {} });
    const v = await mount(<ChatComposer session={chat} chatId={chat.id} />);
    await v.type('Shorter, please');
    await press(v, true);
    await v.type('And a table');
    await press(v, false);
    expect(sent.map((x) => [x.text, x.whenBusy])).toEqual([
      ['Shorter, please', 'steer'],
      ['And a table', 'queue'],
    ]);
    await v.unmount();
  });
});

test('phone Assistant: Filter beside its heading opens the field', async () => {
  phone = true;
  const { SideSessions } = await import('../src/components/Sidebar');
  useChatUi.setState({ sideFilter: undefined });
  const v = await mount(<SideSessions mode="assistant" phone />);
  await v.click(v.button('Filter')[0]);
  expect(useChatUi.getState().sideFilter).toBe('');
  expect(v.host.querySelector('input[aria-label="Filter this list"]')).not.toBeNull();
  await v.unmount();
  useChatUi.setState({ sideFilter: undefined });
});
