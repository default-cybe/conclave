/**
 * Replies and the composer on a phone (docs/design/CHAT-AND-MOTION.md 2.5,
 * 2.6 and 2.8): a long press selects text and opens nothing; every finished
 * reply ends with Copy, Retry and "..." in view (quieter under earlier
 * ones), with a slot for one more action; your own message opens its
 * actions on a tap. Attachments sit in one row that scrolls sideways at a
 * fixed height, 15 at most, and the pickers take zips.
 *
 * The phone cases render into a DOM (linkedom, from core's dependencies)
 * with the phone's media queries on, and press like a finger does.
 *
 *   bun test packages/web/test/reply-actions.test.tsx
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Message, Session } from '@conclave/core/types';
import { takeFiles } from '@conclave/core/attachments/limits';
import { ReplyIcons } from '../src/features/conversation/ReplyIcons';
import { AttachmentStrip, PlusMenu } from '../src/features/conversation/ComposerParts';
import { PhoneBox, PHONE_FIELD } from '../src/features/conversation/PhoneBox';
import { Attachments, chipsOf } from '../src/features/conversation/UserMessage';

const NOW = 1_800_000_000_000;
const session: Session = {
  id: 'c1',
  title: 'Caddy',
  kind: 'chat',
  agent: 'chat',
  model: 'anthropic/claude-sonnet-5-5',
  mode: 'agent',
  permissionMode: 'default',
  cwd: '~',
  device: 'local',
  status: 'idle',
  tags: [],
  pinned: false,
  archived: false,
  chat: { webSearch: true, memory: true },
  createdAt: NOW - 60_000,
  updatedAt: NOW,
  stats: { messages: 4, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 },
} as Session;

const msg = (id: string, seq: number, role: Message['role'], text: string): Message => ({ id, sessionId: 'c1', seq, role, kind: 'normal', content: [{ type: 'text', text }], createdAt: NOW - 50_000 + seq, ...(role === 'assistant' ? { stopReason: 'end_turn', model: session.model } : {}) }) as Message;

describe('the action row', () => {
  test('Copy, Retry, the extra slot and More, fg-3 under the last reply and quieter under earlier ones', () => {
    const last = renderToStaticMarkup(<ReplyIcons text="An answer" onRetry={() => {}} onMore={() => {}} moreOpen={false} extra={<button type="button">Try the next model</button>} />);
    const labels = [...last.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]);
    expect(labels).toEqual(['Copy', 'Retry', 'More actions']);
    // the slot sits after Retry and before More
    expect(last.indexOf('Try the next model')).toBeGreaterThan(last.indexOf('aria-label="Retry"'));
    expect(last.indexOf('Try the next model')).toBeLessThan(last.indexOf('aria-label="More actions"'));
    expect(last).toContain('text-fg-3');
    expect(last).not.toContain('text-fg-4');
    const earlier = renderToStaticMarkup(<ReplyIcons text="An answer" onMore={() => {}} moreOpen={false} quiet />);
    expect(earlier).toContain('text-fg-4');
    expect(earlier).not.toContain('aria-label="Retry"');
    // nothing to copy: no Copy
    expect(renderToStaticMarkup(<ReplyIcons text="  " onMore={() => {}} moreOpen={false} />)).not.toContain('aria-label="Copy"');
  });

  test('no message view listens for a long press any more', () => {
    const src = (p: string) => readFileSync(join(import.meta.dir, '../src', p), 'utf8');
    for (const p of ['features/conversation/Reply.tsx', 'features/conversation/UserMessage.tsx', 'features/chat/PhoneTranscript.tsx', 'features/conversation/ReplyIcons.tsx']) {
      expect(src(p)).not.toContain('useLongPress');
      expect(src(p)).not.toContain('onContextMenu');
    }
  });
});

describe('the composer', () => {
  const files = Array.from({ length: 10 }, (_, i) => (i % 3 === 0 ? { name: `shot-${i}.png`, size: 20_000, mediaType: 'image/png', preview: 'data:image/png;base64,AAAA' } : { name: `notes-${i}.md`, size: 1_200, mediaType: 'text/markdown' }));

  test('ten files are one row that scrolls sideways at a fixed height, above the field', () => {
    const html = renderToStaticMarkup(
      <PhoneBox rim="idle" attachments={<AttachmentStrip phone files={[...files, { name: 'src.zip', size: 90_000, mediaType: 'application/zip' }]} onRemove={() => {}} />} field={<textarea data-composer className={PHONE_FIELD} />} add={null} send={null} />,
    );
    const ul = /<ul[^>]*aria-label="Attachments"[^>]*>/.exec(html)![0];
    for (const cls of ['flex-nowrap', 'overflow-x-auto', 'overflow-y-hidden', 'h-[60px]']) expect(ul).toContain(cls);
    expect(ul).not.toContain('flex-col');
    expect((html.match(/<li /g) ?? []).length).toBe(11);
    expect((html.match(/aria-label="Remove /g) ?? []).length).toBe(11);
    // the row comes before the field, and the field is still there
    expect(html.indexOf('aria-label="Attachments"')).toBeLessThan(html.indexOf('data-composer'));
    expect(html).toContain('src.zip');
    const desk = renderToStaticMarkup(<AttachmentStrip files={files} onRemove={() => {}} />);
    expect(desk).toContain('h-[52px]');
  });

  test('the pickers take any file, and any number of them', () => {
    const src = (p: string) => readFileSync(join(import.meta.dir, '../src', p), 'utf8');
    for (const p of ['features/conversation/ChatComposer.tsx', 'features/chat/Composer.tsx']) {
      expect(src(p)).not.toContain('accept={');
      expect(src(p)).not.toContain('MAX_ATTACHMENTS');
    }
    // the Files input of the phone's + has no accept list either (its Photos and Camera inputs ask for pictures)
    const add = renderToStaticMarkup(<PlusMenu items={[]} onFiles={() => {}} />);
    expect(add).not.toContain('accept=');
    const forty = Array.from({ length: 40 }, () => ({ size: 10 }));
    expect(takeFiles([], forty).take.length).toBe(40);
  });

  test("a message's file chips say sent or saved, and many fold behind one chip", () => {
    const receipts = [
      { name: 'a.txt', state: 'prepared' as const, parts: ['text' as const], included: true },
      { name: 'b.apk', state: 'prepared' as const, parts: ['text' as const], saved: '~/x/uploads/b.apk', savedOn: 'session' as const },
      { name: 'c.png', state: 'prepared' as const, parts: ['image' as const], included: true },
    ];
    expect(chipsOf(receipts, [])).toEqual([{ name: 'a.txt', word: 'sent' }, { name: 'b.apk', word: 'saved to uploads/' }]);
    const twenty = Array.from({ length: 20 }, (_, i) => ({ name: `f${i}`, word: 'sent' }));
    const html = renderToStaticMarkup(<Attachments images={[]} files={twenty} />);
    expect(html.match(/data-file-chip=/g)?.length).toBe(5);
    expect(html).toContain('15 more files');
    expect(renderToStaticMarkup(<Attachments images={[]} files={twenty.slice(0, 6)} />)).not.toContain('more files');
  });
});

// ---------------------------------------------------------------------------
// On a phone, in a DOM
// ---------------------------------------------------------------------------

const saved: Record<string, unknown> = {};
const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'matchMedia', 'IS_REACT_ACT_ENVIRONMENT', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver'];
/** Observers that watch nothing: the DOM here has no layout. */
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
  const dom = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  win = dom.window;
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) saved[k] = g[k];
  const store = new Map<string, string>();
  // linkedom's textarea has no selection API; the edit box puts the caret at the end
  win.HTMLElement.prototype.setSelectionRange ??= () => {};
  win.matchMedia = (q: string) => ({ matches: q.includes('max-width: 767px') || q.includes('pointer: coarse'), media: q, addEventListener() {}, removeEventListener() {} });
  g.window = win;
  g.document = dom.document;
  g.navigator = win.navigator;
  g.HTMLElement = win.HTMLElement;
  g.Node = win.Node;
  g.matchMedia = win.matchMedia;
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
  g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.getComputedStyle = () => ({ getPropertyValue: () => '' });
  g.MutationObserver = Quiet;
  g.ResizeObserver = Quiet;
  g.IntersectionObserver = Quiet;
  g.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  // what React and the sheets scheduled runs out first, while there is still a window
  await Bun.sleep(400);
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete g[k];
    else g[k] = saved[k];
  }
});

/** A finger on `el`: down, held `ms`, up, as a touch pointer. */
async function press(el: Element, ms: number) {
  const fire = (type: string) => {
    const e = new win.Event(type, { bubbles: true, cancelable: true });
    Object.assign(e, { pointerType: 'touch', clientX: 10, clientY: 10, button: 0, isPrimary: true, pointerId: 1 });
    el.dispatchEvent(e);
  };
  fire('pointerdown');
  await Bun.sleep(ms);
  fire('pointerup');
}

async function mount(node: React.ReactNode) {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { Router } = await import('wouter');
  const { memoryLocation } = await import('wouter/memory-location');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<Router hook={memoryLocation({ path: '/chat/c1' }).hook}>{node}</Router>));
  return {
    host,
    act,
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

const menuOpen = () => !!document.querySelector('[role="menu"]') || !!document.querySelector('[role="dialog"]');

describe('a reply on a phone', () => {
  test('a long press opens no menu; the row under it does', async () => {
    const { Reply } = await import('../src/features/conversation/Reply');
    const user1 = msg('u1', 1, 'user', 'First question');
    const r1 = msg('a1', 2, 'assistant', 'The first answer, to select part of.');
    const user2 = msg('u2', 3, 'user', 'Second question');
    const r2 = msg('a2', 4, 'assistant', 'The second answer.');
    const common = { session, live: false, phase: 'between' as const, startedAt: 0, streaming: {}, tools: {}, results: {}, after: 0 };
    const view = await mount(
      <>
        <Reply {...common} reply={{ kind: 'reply', key: 'a1', messages: [r1], user: user1 }} isLast={false} after={1} />
        <Reply {...common} reply={{ kind: 'reply', key: 'a2', messages: [r2], user: user2 }} isLast extraAction={<button type="button">Try the next model</button>} />
      </>,
    );
    try {
      // both replies end with the row, always there; the earlier one quieter
      const rows = view.host.querySelectorAll('[data-reply-actions]');
      expect(rows.length).toBe(2);
      expect(rows[0].innerHTML).toContain('text-fg-4');
      expect(rows[1].innerHTML).toContain('text-fg-3');
      expect(rows[1].textContent).toContain('Try the next model');
      expect(rows[0].textContent).not.toContain('Try the next model');

      // a long press on the text: nothing opens, so the phone selects the text
      const para = [...view.host.querySelectorAll('p')].find((p) => p.textContent?.includes('first answer'))!;
      expect(para).toBeDefined();
      await view.act(async () => press(para, 700));
      expect(menuOpen()).toBe(false);

      // "..." opens the rest
      const more = rows[0].querySelector('[aria-label="More actions"]') as HTMLElement;
      await view.act(async () => {
        more.dispatchEvent(new win.Event('click', { bubbles: true, cancelable: true }));
      });
      expect(menuOpen()).toBe(true);
      expect(document.body.textContent).toContain('Ask another model');
      expect(document.body.textContent).toContain('Branch');
      expect(document.body.textContent).toContain('Continue as a session');
      expect(document.body.textContent).toContain('Send to friend');
    } finally {
      await view.unmount();
    }
  });

  test('your message: a long press opens nothing, a tap opens Copy and Edit', async () => {
    const { UserMessage } = await import('../src/features/conversation/UserMessage');
    const view = await mount(<UserMessage message={msg('u9', 9, 'user', 'Select part of this, please')} session={session} after={0} />);
    try {
      const bubble = [...view.host.querySelectorAll('div')].find((d) => d.textContent === 'Select part of this, please' && d.className.includes('rounded'))!;
      expect(bubble).toBeDefined();
      await view.act(async () => press(bubble, 700));
      expect(menuOpen()).toBe(false);
      await view.act(async () => {
        bubble.dispatchEvent(new win.Event('click', { bubbles: true, cancelable: true }));
      });
      expect(menuOpen()).toBe(true);
      expect(document.body.textContent).toContain('Edit');
    } finally {
      await view.unmount();
    }
  });
});

// ---------------------------------------------------------------------------
// Edit and Retry never rewind before the files and the model are ready
// ---------------------------------------------------------------------------

describe('Retry and Edit keep history until they can resend', () => {
  const IMG = 'iVBORw0KGgo=';
  // a transcript page cut the picture's data (core session/trim.ts): meta.trimmed lists it
  const trimmedUser = { ...msg('u5', 5, 'user', 'What is in this picture?'), content: [{ type: 'text', text: 'What is in this picture?' }, { type: 'image', mediaType: 'image/png' }], meta: { trimmed: [{ index: 1, bytes: 200_000 }] } } as unknown as Message;

  async function hub(over: Record<string, unknown>) {
    const { api, connectClient } = await import('../src/lib/api');
    const { useHub } = await import('../src/store/store');
    await connectClient({ baseUrl: 'http://hub.test', token: 't' });
    const calls: string[] = [];
    const sent: Array<{ text: string; attachments?: Array<{ data?: string }> }> = [];
    useHub.setState((s) => ({ messages: { ...s.messages, c1: [trimmedUser, msg('a6', 6, 'assistant', 'A cat.')] } }));
    Object.assign(api(), {
      rewind: async () => (calls.push('rewind'), session),
      send: async (_id: string, input: { text: string; attachments?: Array<{ data?: string }> }) => (calls.push('send'), sent.push(input), { queued: false }),
      updateSession: async (_id: string, p: { model?: string }) => (calls.push('model'), { ...session, ...p, updatedAt: NOW + 1 }),
      messageBlock: async () => (calls.push('block'), { type: 'image', mediaType: 'image/png', data: IMG }),
      messages: async () => [],
      todos: async () => [],
      queue: async () => [],
      listSessions: async () => [],
      ...over,
    });
    return { calls, sent };
  }

  test('a trimmed picture whose block cannot be read: nothing is rewound', async () => {
    const { retryFrom } = await import('../src/features/conversation/actions');
    const { calls } = await hub({ messageBlock: async () => Promise.reject(new Error('offline')) });
    expect(await retryFrom(session, trimmedUser)).toBe(false);
    expect(calls).not.toContain('rewind');
    expect(calls).not.toContain('send');
  });

  test('a trimmed picture is read in full and sent again', async () => {
    const { retryFrom } = await import('../src/features/conversation/actions');
    const { calls, sent } = await hub({});
    expect(await retryFrom(session, trimmedUser)).toBe(true);
    expect(calls).toEqual(['block', 'rewind', 'send']);
    expect(sent[0].attachments?.[0].data).toBe(IMG);
  });

  test('Retry with a model the hub refused: nothing is rewound', async () => {
    const { retryFrom } = await import('../src/features/conversation/actions');
    const { calls } = await hub({ updateSession: async () => Promise.reject(new Error('Unknown model')) });
    expect(await retryFrom(session, trimmedUser, 'openai/gpt-6')).toBe(false);
    expect(calls).not.toContain('rewind');
    // a hub that answered but kept the old model is no better
    const again = await hub({ updateSession: async () => session });
    expect(await retryFrom(session, trimmedUser, 'openai/gpt-6')).toBe(false);
    expect(again.calls).not.toContain('rewind');
  });

  test('a send that fails after the rewind puts the words and the files back in the composer', async () => {
    const { replaceFrom } = await import('../src/features/conversation/actions');
    const { useChatUi } = await import('../src/features/conversation/state');
    await hub({ send: async () => Promise.reject(new Error('The hub is busy.')) });
    const files = [{ mediaType: 'image/png', data: IMG, name: 'image' }];
    expect(await replaceFrom(session, trimmedUser, { text: 'Edited words', attachments: files })).toBe(false);
    const back = useChatUi.getState().putBack.c1;
    expect(back?.text).toBe('Edited words');
    expect(back?.files.map((f) => f.data)).toEqual([IMG]);
  });

  test('a block the hub sends back without its file: nothing is rewound, and the page keeps the trim mark', async () => {
    const { retryFrom } = await import('../src/features/conversation/actions');
    const { fillTrimmed, useHub } = await import('../src/store/store');
    const { calls } = await hub({ messageBlock: async () => (calls.push('block'), { type: 'image', mediaType: 'image/png' }) });
    expect(await retryFrom(session, trimmedUser)).toBe(false);
    expect(calls).toContain('block');
    expect(calls).not.toContain('rewind');
    await fillTrimmed('c1', ['u5']);
    expect(useHub.getState().messages.c1?.[0].meta?.trimmed).toEqual([{ index: 1, bytes: 200_000 }]);
  });

  test('a rewind whose answer was lost: when the hub dropped the message, the words and files come back', async () => {
    const { replaceFrom } = await import('../src/features/conversation/actions');
    const { useChatUi } = await import('../src/features/conversation/state');
    const files = [{ mediaType: 'image/png', data: IMG, name: 'image' }];
    useChatUi.setState({ putBack: {} });
    // refused, and the message is still at the hub: nothing goes to the composer
    await hub({ rewind: async () => Promise.reject(new Error('Refused')), messages: async () => [trimmedUser, msg('a6', 6, 'assistant', 'A cat.')] });
    expect(await replaceFrom(session, trimmedUser, { text: 'Edited words', attachments: files })).toBe(false);
    expect(useChatUi.getState().putBack.c1).toBeUndefined();
    // the hub rewound, then the answer was lost
    await hub({ rewind: async () => Promise.reject(new Error('Network error')), messages: async () => [] });
    expect(await replaceFrom(session, trimmedUser, { text: 'Edited words', attachments: files })).toBe(false);
    expect(useChatUi.getState().putBack.c1?.text).toBe('Edited words');
    expect(useChatUi.getState().putBack.c1?.files.map((f) => f.data)).toEqual([IMG]);
  });

  test('Edit of a long message opens with its whole text, and Send keeps the end', async () => {
    const { UserMessage } = await import('../src/features/conversation/UserMessage');
    const { setEditing } = await import('../src/features/conversation/state');
    const { useHub } = await import('../src/store/store');
    const whole = 'Start of a long prompt. The end that a page cut off.';
    const long = { ...msg('u7', 7, 'user', 'Start of a long prompt.'), meta: { trimmed: [{ index: 0, bytes: 200_000 }] } } as unknown as Message;
    const { sent } = await hub({ messageBlock: async () => ({ type: 'text', text: whole }) });
    useHub.setState((s) => ({ messages: { ...s.messages, c1: [long] } }));
    setEditing('c1', 'u7');
    const view = await mount(<UserMessage message={long} session={session} after={0} />);
    try {
      await view.act(async () => Bun.sleep(20));
      expect((view.host.querySelector('textarea') as HTMLTextAreaElement).value).toBe(whole);
      const send = [...view.host.querySelectorAll('button')].find((b) => b.textContent === 'Send')!;
      await view.act(async () => {
        send.dispatchEvent(new win.Event('click', { bubbles: true, cancelable: true }));
        await Bun.sleep(300);
      });
      expect(sent[0]?.text).toBe(whole);
    } finally {
      await view.unmount();
    }
  });

  test('Branch then Edit: when the branch fails, nothing is rewound', async () => {
    const { UserMessage } = await import('../src/features/conversation/UserMessage');
    const { setEditing } = await import('../src/features/conversation/state');
    const plain = msg('u5', 5, 'user', 'What is in this picture?');
    const { calls } = await hub({ forkSession: async () => (calls.push('fork'), Promise.reject(new Error('Disk full'))) });
    setEditing('c1', 'u5');
    const view = await mount(<UserMessage message={plain} session={session} after={3} />);
    const click = async (label: string) => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent === label)!;
      expect(b).toBeDefined();
      await view.act(async () => {
        b.dispatchEvent(new win.Event('click', { bubbles: true, cancelable: true }));
        await Bun.sleep(300);
      });
    };
    try {
      await click('Send');
      await click('Branch');
      expect(calls).toContain('fork');
      expect(calls).not.toContain('rewind');
      expect(calls).not.toContain('send');
    } finally {
      await view.unmount();
    }
  });
});
