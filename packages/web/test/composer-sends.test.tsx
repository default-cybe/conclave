/**
 * What the chat composer's Send does in three edge cases (audit u19):
 * Just talk in a shared chat never calls the AI, so "/btw", a command or a
 * skill goes to everyone as typed; a new chat whose first message (files or
 * a skill) did not go says so and its words come back in that chat's box;
 * a chat with history switches its model as Code does (the price step when
 * the hub asks for it), an empty one takes it at once, and the next chat's
 * default follows only a switch that went through.
 *
 *   cd packages/web && bun test test/composer-sends.test.tsx
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import type { Session } from '@conclave/core/types';
import type { SendInput } from '@conclave/core/client';
import { api, connectClient } from '../src/lib/api';
import { stopLive, useHub } from '../src/store/store';
import { readDefaults, useChatUi } from '../src/features/conversation/state';
import { startChat } from '../src/features/conversation/actions';
import { useIncognito } from '../src/features/conversation/incognito';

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

beforeAll(() => {
  const req = createRequire(join(import.meta.dir, '../../core/package.json'));
  const { parseHTML } = req('linkedom');
  const dom = parseHTML('<!doctype html><html><body></body></html>');
  win = dom.window;
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) saved[k] = g[k];
  const store = new Map<string, string>();
  win.matchMedia = (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
  win.location = { pathname: '/chat', search: '', hash: '' };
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

const NOW = Date.now();
function chat(id: string, p: Partial<Session> = {}): Session {
  return { id, title: id, agent: 'chat', kind: 'chat', model: 'anthropic/opus', mode: 'agent', permissionMode: 'default', cwd: '~', device: 'local', status: 'idle', tags: [], pinned: false, archived: false, createdAt: NOW, updatedAt: NOW, stats: { messages: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 }, meta: {}, ...p } as Session;
}

/** What the fake hub was asked. */
let calls: Array<[string, ...unknown[]]> = [];
let people: Array<{ accountId: string; state: string }> = [];
let commandFails = false;
let commandOutput: string | undefined;
let confirm = false;
/** Holds the estimate until the test lets it go (a slow hub). */
let estimateGate: Promise<void> | undefined;
/** The chat switches the handoff answers with. */
let handoffChat: Session['chat'];

beforeEach(async () => {
  stopLive();
  calls = [];
  people = [];
  commandFails = false;
  commandOutput = undefined;
  confirm = false;
  estimateGate = undefined;
  handoffChat = undefined;
  win.location.pathname = '/chat';
  localStorage.removeItem('conclave.chat.defaults');
  useChatUi.setState({ restore: {} });
  useHub.setState({ skills: [{ name: 'deploy', description: 'Ship it', source: 'user' }], messages: {} } as never);
  await connectClient({ baseUrl: 'http://hub.test', token: 't' });
  Object.assign(api(), {
    chatParticipants: async () => people,
    getSession: async () => undefined,
    send: async (sessionId: string, input: SendInput) => (calls.push(['send', sessionId, input]), {}),
    btw: async (sessionId: string, text: string) => (calls.push(['btw', sessionId, text]), { answer: 'x' }),
    command: async (sessionId: string, line: string) => {
      calls.push(['command', sessionId, line]);
      if (commandFails) throw new Error('The hub is restarting.');
      return { ok: true, output: commandOutput };
    },
    createSession: async () => (calls.push(['create']), chat('ses_new')),
    updateSession: async (id: string, p: unknown) => (calls.push(['update', id, p]), chat(id)),
    switchEstimate: async (id: string, model: string) => (calls.push(['estimate', id, model]), await estimateGate, { from: 'anthropic/opus', to: model, tokens: 90_000, threshold: 50_000, ttl: '1h', full: { onceUsd: 0.4, paybackReplies: 9 }, askUsd: 0.04, confirm, suggestBrief: false, priced: true }),
    handoff: async (id: string, model: string) => (calls.push(['handoff', id, model]), chat(id, { model, updatedAt: NOW + 1, chat: handoffChat })),
    secondOpinion: async (id: string) => (calls.push(['ask', id]), {}),
  });
});

async function mount(node: ReactNode) {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { Router } = await import('wouter');
  const { memoryLocation } = await import('wouter/memory-location');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<Router hook={memoryLocation({ path: '/chat' }).hook}>{node}</Router>));
  // the participants fetch lands
  await act(async () => Bun.sleep(5));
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
  const { SEND_EVENT } = await import('../src/features/conversation/ChatComposer');
  const send = () => act(async () => (window.dispatchEvent(new win.Event(SEND_EVENT)), await Bun.sleep(5)));
  const rerender = (next: ReactNode) => act(async () => root.render(<Router hook={memoryLocation({ path: '/chat' }).hook}>{next}</Router>));
  return { act, host, button, box, type, send, rerender, unmount: async () => (await act(async () => root.unmount()), host.remove()) };
}

describe('Just talk never calls the AI', () => {
  for (const text of ['/btw hi', '/compact', '/deploy now'])
    test(`"${text}" goes to everyone as typed, with justTalk`, async () => {
      people = [{ accountId: 'friend', state: 'active' }];
      const { ChatComposer } = await import('../src/features/conversation/ChatComposer');
      const s = chat('ses_shared');
      const v = await mount(<ChatComposer session={s} chatId={s.id} />);
      await v.act(async () => v.button('Just talk')[0].click());
      await v.type(text);
      await v.send();
      expect(calls).toEqual([['send', s.id, { text, justTalk: true }]]);
      await v.unmount();
    });

  test('off, "/btw hi" is still the side question', async () => {
    people = [{ accountId: 'friend', state: 'active' }];
    const { ChatComposer } = await import('../src/features/conversation/ChatComposer');
    const s = chat('ses_shared2');
    const v = await mount(<ChatComposer session={s} chatId={s.id} />);
    await v.type('/btw hi');
    await v.send();
    expect(calls).toEqual([['btw', s.id, 'hi']]);
    await v.unmount();
  });
});

describe('a new chat whose first message did not go', () => {
  test('files: startChat says it failed and names the chat it made', async () => {
    Object.assign(api(), { send: async () => Promise.reject(new Error('Too large.')) });
    let back: string | undefined;
    const ok = await startChat({ text: 'see this', attachments: [{ mediaType: 'application/pdf', data: 'JVBERi0=', name: 'a.pdf' }] }, { chat: {}, onUndelivered: (id) => (back = id) }, () => undefined);
    expect(ok).toBe(false);
    expect(back).toBe('ses_new');
  });

  test('a skill: the words come back in the new chat, not the empty page', async () => {
    commandFails = true;
    const { ChatComposer } = await import('../src/features/conversation/ChatComposer');
    const v = await mount(<ChatComposer chatId="new" />);
    await v.type('/deploy now');
    await v.send();
    expect(calls.map((c) => c[0])).toEqual(['create', 'command']);
    expect(useChatUi.getState().restore.ses_new).toBe('/deploy now');
    await v.unmount();
  });

  test('an open chat: a refused skill puts its words back', async () => {
    commandFails = true;
    const { ChatComposer } = await import('../src/features/conversation/ChatComposer');
    const s = chat('ses_skill');
    const v = await mount(<ChatComposer session={s} chatId={s.id} />);
    await v.type('/deploy now');
    await v.send();
    expect(calls).toEqual([['command', s.id, '/deploy now']]);
    await v.act(async () => Bun.sleep(5));
    expect(v.box()!.value).toBe('/deploy now');
    await v.unmount();
  });

  test('the hub says why a skill did not run (an output, no turn): the words come back, open chat and new', async () => {
    commandOutput = 'Could not load the skill deploy.';
    const { ChatComposer } = await import('../src/features/conversation/ChatComposer');
    const s = chat('ses_refused');
    const v = await mount(<ChatComposer session={s} chatId={s.id} />);
    await v.type('/deploy now');
    await v.send();
    await v.act(async () => Bun.sleep(5));
    expect(v.box()!.value).toBe('/deploy now');
    await v.unmount();
    let back: string | undefined;
    const ok = await startChat({ text: '/deploy now', attachments: [] }, { chat: {}, command: true, onUndelivered: (id) => (back = id) }, () => undefined);
    expect(ok).toBe(false);
    expect(back).toBe('ses_new');
  });

  test('a chat was made but its first message did not go: the one-shot Incognito is used up all the same', async () => {
    commandFails = true;
    useIncognito.setState({ incognito: true, memory: 'off', sending: false });
    const { ChatComposer } = await import('../src/features/conversation/ChatComposer');
    const v = await mount(<ChatComposer chatId="new" />);
    await v.type('/deploy now');
    await v.send();
    expect(calls.map((c) => c[0])).toEqual(['create', 'command']);
    expect(useIncognito.getState().incognito).toBe(false);
    await v.unmount();
  });
});

describe('Just talk never steers', () => {
  test('a running reply shows no Steer with Just talk on', async () => {
    people = [{ accountId: 'friend', state: 'active' }];
    const { ChatComposer } = await import('../src/features/conversation/ChatComposer');
    const s = chat('ses_steer', { status: 'running' });
    const v = await mount(<ChatComposer session={s} chatId={s.id} />);
    await v.type('hello');
    expect(v.button('Steer').length).toBe(1);
    await v.act(async () => v.button('Just talk')[0].click());
    expect(v.button('Steer').length).toBe(0);
    await v.unmount();
  });
});

describe('a Chat switches its model as Code does', () => {
  const said = { id: 'm1', seq: 1, role: 'user', content: [{ type: 'text', text: 'hi' }] };

  test('an empty chat takes "/model" at once and keeps it as the default', async () => {
    const { ChatComposer } = await import('../src/features/conversation/ChatComposer');
    const s = chat('ses_empty');
    const v = await mount(<ChatComposer session={s} chatId={s.id} />);
    await v.type('/model anthropic/sonnet');
    await v.send();
    expect(calls).toEqual([['update', s.id, { model: 'anthropic/sonnet' }]]);
    expect(readDefaults().model).toBe('anthropic/sonnet');
    await v.unmount();
  });

  test('a chat with history: a small one switches through the handover; the default follows the switch', async () => {
    const { ChatComposer } = await import('../src/features/conversation/ChatComposer');
    const s = chat('ses_full');
    useHub.setState({ messages: { [s.id]: [said] } } as never);
    const v = await mount(<ChatComposer session={s} chatId={s.id} />);
    await v.type('/model anthropic/sonnet');
    await v.send();
    expect(calls).toEqual([
      ['estimate', s.id, 'anthropic/sonnet'],
      ['handoff', s.id, 'anthropic/sonnet'],
    ]);
    expect(readDefaults().model).toBe('anthropic/sonnet');
    await v.unmount();
  });

  test('a big chat shows the price step first; nothing switches and no default is saved until Switch', async () => {
    confirm = true;
    const { ChatComposer } = await import('../src/features/conversation/ChatComposer');
    const s = chat('ses_big');
    useHub.setState({ messages: { [s.id]: [said] } } as never);
    const v = await mount(<ChatComposer session={s} chatId={s.id} />);
    await v.type('/model anthropic/sonnet');
    await v.send();
    expect(calls).toEqual([['estimate', s.id, 'anthropic/sonnet']]);
    expect(readDefaults().model).toBeUndefined();
    const go = [...document.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === 'Switch');
    expect(go).toBeDefined();
    await v.act(async () => (go!.click(), await Bun.sleep(5)));
    expect(calls.at(-1)).toEqual(['handoff', s.id, 'anthropic/sonnet']);
    expect(readDefaults().model).toBe('anthropic/sonnet');
    await v.unmount();
  });

  test("history not loaded yet: the hub's count says the chat is not empty, so the estimate comes first", async () => {
    const { ChatComposer } = await import('../src/features/conversation/ChatComposer');
    const s = chat('ses_unloaded', { stats: { messages: 12, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 } } as Partial<Session>);
    const v = await mount(<ChatComposer session={s} chatId={s.id} />);
    await v.type('/model anthropic/sonnet');
    await v.send();
    expect(calls.map((c) => c[0])).toEqual(['estimate', 'handoff']);
    await v.unmount();
  });

  test('a slow estimate for one chat never opens its price step over the next one', async () => {
    confirm = true;
    let release!: () => void;
    estimateGate = new Promise((r) => (release = r));
    const { ChatComposer } = await import('../src/features/conversation/ChatComposer');
    const a = chat('ses_a');
    const b = chat('ses_b');
    useHub.setState({ messages: { [a.id]: [said], [b.id]: [said] } } as never);
    const v = await mount(<ChatComposer session={a} chatId={a.id} />);
    await v.type('/model anthropic/sonnet');
    await v.send();
    await v.rerender(<ChatComposer session={b} chatId={b.id} />);
    await v.act(async () => (release(), await Bun.sleep(5)));
    const buttons = [...document.querySelectorAll('button')].map((x) => (x.textContent ?? '').trim());
    expect(buttons).not.toContain('Switch');
    expect(buttons).not.toContain('Ask once');
    expect(calls).toEqual([['estimate', a.id, 'anthropic/sonnet']]);
    await v.unmount();
  });

  test("a switch to a model without the chat's Effort level moves the chat and the default to its nearest level", async () => {
    const before = useHub.getState().models;
    useHub.setState({ models: [{ provider: 'anthropic', name: 'Anthropic', type: 'anthropic', configured: true, enabled: true, models: [{ id: 'sonnet', ref: 'anthropic/sonnet', provider: 'anthropic', name: 'Sonnet', effort: { levels: ['low', 'medium', 'high'] } }] }] } as never);
    handoffChat = { thinking: 'max' } as Session['chat'];
    try {
      const { ChatComposer } = await import('../src/features/conversation/ChatComposer');
      const s = chat('ses_effort', { chat: { thinking: 'max' } } as Partial<Session>);
      useHub.setState({ messages: { [s.id]: [said] } } as never);
      const v = await mount(<ChatComposer session={s} chatId={s.id} />);
      await v.type('/model anthropic/sonnet');
      await v.send();
      expect(calls).toEqual([
        ['estimate', s.id, 'anthropic/sonnet'],
        ['handoff', s.id, 'anthropic/sonnet'],
        ['update', s.id, { chat: { thinking: 'high' } }],
      ]);
      expect(readDefaults()).toMatchObject({ model: 'anthropic/sonnet', thinking: 'high' });
      await v.unmount();
    } finally {
      useHub.setState({ models: before } as never);
    }
  });

  test('a slow estimate from the picker never opens its price step over the next chat', async () => {
    confirm = true;
    let release!: () => void;
    estimateGate = new Promise((r) => (release = r));
    const before = useHub.getState().models;
    const row = (id: string, name: string) => ({ id, ref: `anthropic/${id}`, provider: 'anthropic', name });
    useHub.setState({ models: [{ provider: 'anthropic', name: 'Anthropic', type: 'anthropic', configured: true, enabled: true, models: [row('opus', 'Opus'), row('sonnet', 'Sonnet')] }] } as never);
    try {
      const { ChatComposer } = await import('../src/features/conversation/ChatComposer');
      const a = chat('ses_pa');
      const b = chat('ses_pb');
      useHub.setState({ messages: { [a.id]: [said], [b.id]: [said] } } as never);
      const v = await mount(<ChatComposer session={a} chatId={a.id} />);
      await v.act(async () => v.host.querySelector<HTMLButtonElement>('[data-chip="model"]')!.click());
      const sonnet = [...document.querySelectorAll<HTMLElement>('[data-idx]')].find((el) => (el.textContent ?? '').includes('Sonnet'));
      expect(sonnet).toBeDefined();
      await v.act(async () => sonnet!.click());
      expect(calls).toEqual([['estimate', a.id, 'anthropic/sonnet']]);
      await v.rerender(<ChatComposer session={b} chatId={b.id} />);
      await v.act(async () => (release(), await Bun.sleep(5)));
      const buttons = [...document.querySelectorAll('button')].map((x) => (x.textContent ?? '').trim());
      expect(buttons).not.toContain('Switch');
      await v.unmount();
    } finally {
      useHub.setState({ models: before } as never);
    }
  });
});
