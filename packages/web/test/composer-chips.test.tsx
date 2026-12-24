/**
 * The composer's chips (design PR #292): one Options chip (design review #6)
 * holds the style (the session mode, with Jury, Debate, Loop and Ultra under
 * "More styles", design review #4), the agent and memory, after the model;
 * the folder and device are one chip; Bypass and the Security lane stay in
 * view. "+" keeps files and add-ons only, and there is no status line under
 * the box. Options sets the same session fields the old chips set, and every
 * row the old "+" had is still reachable. Mounted on linkedom: the chat composer, the session composer
 * and the Code start.
 *
 *   cd packages/web && bun test test/composer-chips.test.tsx
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { ReactNode } from 'react';
import type { Session } from '@conclave/core/types';
import { api, connectClient } from '../src/lib/api';
import { useHub } from '../src/store/store';
import { memoryModeOf, memoryPatch, optionsChanges, optionsWords } from '../src/features/conversation/ComposerParts';
import { DEFAULT_JURY, modePatch } from '../src/features/chat/pickers';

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

beforeAll(async () => {
  const req = createRequire(join(import.meta.dir, '../../core/package.json'));
  const { parseHTML } = req('linkedom');
  const dom = parseHTML('<!doctype html><html><body></body></html>');
  win = dom.window;
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) saved[k] = g[k];
  const store = new Map<string, string>();
  win.matchMedia = (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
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
  await connectClient({ baseUrl: 'http://hub.test', token: 't' });
  useHub.setState({
    agents: [
      { name: 'coder', description: 'Default coding agent', source: 'builtin' },
      { name: 'reviewer', description: 'Reviews diffs', source: 'user' },
    ],
    devices: {
      local: { id: 'local', name: 'madx', online: true },
      mac: { id: 'mac', name: 'MacBook', online: true, info: { platform: 'darwin' } },
    },
    hub: { defaultModel: 'anthropic/claude-sonnet-5-5' },
    config: {},
    sessions: {},
    messages: {},
  } as never);
});

afterAll(async () => {
  await Bun.sleep(300);
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete g[k];
    else g[k] = saved[k];
  }
});

/** Every PATCH /api/sessions/:id the composer sends. */
function patches() {
  const sent: Array<Record<string, unknown>> = [];
  Object.assign(api(), {
    updateSession: async (id: string, p: Record<string, unknown>) => (sent.push(p), { ...base(), id, ...p }),
    folderGit: async () => ({ git: false }),
    browse: async () => [],
    sessionLocation: async () => ({}),
    getSession: async () => undefined,
  });
  return sent;
}

function base(over: Partial<Session> = {}): Session {
  return {
    id: 'ses_1',
    kind: 'agent',
    agent: 'coder',
    model: 'anthropic/claude-sonnet-5-5',
    device: 'local',
    cwd: '~/code/conclave',
    mode: 'agent',
    permissionMode: 'acceptEdits',
    status: 'idle',
    title: 'A session',
    createdAt: 1,
    updatedAt: 1,
    stats: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0, turns: 0 },
    meta: { mode: 'code' },
    ...over,
  } as unknown as Session;
}

async function mount(node: ReactNode) {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { Router } = await import('wouter');
  const { memoryLocation } = await import('wouter/memory-location');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<Router hook={memoryLocation({ path: '/' }).hook}>{node}</Router>));
  const chip = (name: string) => host.querySelector<HTMLButtonElement>(`[data-chip="${name}"]`);
  /** Open a chip or "+" (its menu is named by the button's label word) and its rows. */
  const open = async (button: HTMLElement | null) => {
    expect(button).not.toBeNull();
    if (button!.getAttribute('aria-expanded') !== 'true') await act(async () => button!.click());
    const name = button!.getAttribute('aria-label')!.split(',')[0];
    const menus = [...document.querySelectorAll(`[role=menu][aria-label="${name}"]`)];
    return [...(menus.at(-1)?.querySelectorAll('[role=menuitem],[role=menuitemcheckbox]') ?? [])];
  };
  const rowLabels = (rows: Element[]) => rows.map((r) => (r.querySelector('span.block')?.textContent ?? r.textContent ?? '').trim());
  const pick = async (rows: Element[], label: string) => {
    const row = rows.find((r) => (r.textContent ?? '').trim().startsWith(label));
    expect(row).toBeDefined();
    await act(async () => (row as HTMLElement).click());
  };
  const close = async (button: HTMLElement | null) => {
    if (button?.getAttribute('aria-expanded') === 'true') await act(async () => button.click());
  };
  const plus = () => host.querySelector<HTMLButtonElement>('button[aria-label="Add files and more"]');
  return { act, host, chip, open, rowLabels, pick, close, plus, unmount: async () => (await act(async () => root.unmount()), host.remove()) };
}

describe('memory chip words and patches', () => {
  test('Use and save, Use only, Off read from the chat switches and go back as the hub takes them', () => {
    expect(memoryModeOf(undefined)).toBe('save');
    expect(memoryModeOf({ memory: true, memorySave: false })).toBe('use');
    expect(memoryModeOf({ memory: false })).toBe('off');
    expect(memoryPatch('save')).toEqual({ memory: true, memorySave: true });
    expect(memoryPatch('use')).toEqual({ memory: true, memorySave: false });
    expect(memoryPatch('off')).toEqual({ memory: false, memorySave: true });
  });

  test('a mode picked fills that mode defaults, as "+" did', () => {
    expect(modePatch('jury')).toEqual({ mode: 'jury', modeConfig: { jury: DEFAULT_JURY } });
    expect(modePatch('plan', { loop: { untilCommand: 'x', maxIterations: 1 } })).toEqual({ mode: 'plan', modeConfig: { loop: { untilCommand: 'x', maxIterations: 1 } } });
  });
});

describe('the Options chip words', () => {
  test('"Options" at the defaults, else the first change and how many more, memory first', () => {
    const agents = [{ name: 'coder' }, { name: 'reviewer' }];
    expect(optionsWords(optionsChanges({ style: { mode: 'agent' }, agent: { value: 'coder', agents }, memory: 'save' }))).toBe('Options');
    expect(optionsWords(optionsChanges({ style: { mode: 'plan' } }))).toBe('Plan');
    const many = optionsChanges({ style: { mode: 'jury', ultra: true, onUltra: () => {} }, agent: { value: 'reviewer', agents }, memory: 'off' });
    expect(many).toEqual(['No memory', 'Jury', 'Ultra', 'reviewer']);
    expect(optionsWords(many)).toBe('No memory +3');
    // Ultra is only named where the session takes it
    expect(optionsChanges({ style: { mode: 'agent', ultra: true } })).toEqual([]);
    // web search off is a change; on is the default
    expect(optionsWords(optionsChanges({ web: { on: false } }))).toBe('No web');
    expect(optionsChanges({ web: { on: true } })).toEqual([]);
  });
});

describe('the session composer', () => {
  test('a session in an expert style says it on Options, and its menu opens on More styles', async () => {
    patches();
    const { Composer } = await import('../src/features/chat/Composer');
    const v = await mount(<Composer session={base({ mode: 'debate' })} />);
    expect(v.chip('options')?.textContent).toBe('Debate');
    const rows = await v.open(v.chip('options'));
    expect(v.rowLabels(rows).slice(0, 8)).toEqual(['Agent', 'Chat', 'Plan', 'Ultra', 'More styles', 'Jury', 'Debate', 'Loop']);
    expect(rows.find((r) => r.textContent?.startsWith('Debate'))?.getAttribute('aria-checked')).toBe('true');
    // the fold still closes by hand
    await v.pick(rows, 'More styles');
    expect(v.rowLabels(await v.open(v.chip('options'))).slice(0, 6)).toEqual(['Agent', 'Chat', 'Plan', 'Ultra', 'More styles', 'coder']);
    await v.close(v.chip('options'));
    await v.unmount();
  });

  test('one Options chip sets the fields the agent, style and memory chips set; "+" is the files and design direction; one place chip', async () => {
    const sent = patches();
    const { Composer } = await import('../src/features/chat/Composer');
    const v = await mount(<Composer session={base()} />);
    expect(v.host.querySelector('[data-status-line]')).toBeNull();
    expect(v.chip('model')).not.toBeNull();
    for (const gone of ['mode', 'style', 'agent', 'memory']) expect(v.chip(gone)).toBeNull();
    expect(v.chip('options')?.textContent).toBe('Options');
    expect(v.chip('options')?.getAttribute('aria-label')).toBe('Options, all at their defaults');

    // "+": files, and a Code session's design direction (hidden-features 2.13)
    expect(v.rowLabels(await v.open(v.plus()))).toEqual(['Attach files and images', 'Design direction…']);
    await v.close(v.plus());

    // Options: Working style, then the agents, then memory, then this conversation's switches (design review #7)
    const rows = await v.open(v.chip('options'));
    const menu = document.querySelector('[role=menu][aria-label="Options"]')?.textContent ?? '';
    for (const heading of ['Working style', 'Agent', 'Memory', 'This conversation']) expect(menu).toContain(heading);
    expect(v.rowLabels(rows)).toEqual(['Agent', 'Chat', 'Plan', 'Ultra', 'More styles', 'coder', 'reviewer', 'Use and save', 'Use only', 'Off', 'Same model for all work', 'Security']);
    await v.pick(rows, 'reviewer');
    expect(sent.at(-1)).toEqual({ agent: 'reviewer' });

    await v.pick(await v.open(v.chip('options')), 'More styles');
    const folded = await v.open(v.chip('options'));
    expect(v.rowLabels(folded).slice(0, 8)).toEqual(['Agent', 'Chat', 'Plan', 'Ultra', 'More styles', 'Jury', 'Debate', 'Loop']);
    await v.pick(folded, 'Jury');
    expect(sent.at(-1)).toEqual({ mode: 'jury', modeConfig: { jury: DEFAULT_JURY } });
    // a fold opened by hand shuts again with the menu
    const again = await v.open(v.chip('options'));
    expect(v.rowLabels(again).slice(0, 6)).toEqual(['Agent', 'Chat', 'Plan', 'Ultra', 'More styles', 'coder']);
    expect(again.find((r) => r.textContent === 'More styles')?.getAttribute('aria-expanded')).toBe('false');
    // Ultra is in view without the fold (hidden-features 2.11)
    await v.pick(again, 'Ultra');
    expect(sent.at(-1)).toEqual({ ultra: true });

    await v.pick(await v.open(v.chip('options')), 'Use only');
    expect(sent.at(-1)).toEqual({ chat: { memory: true, memorySave: false } });
    await v.close(v.chip('options'));

    // folder and device are one chip at the left; no device chip of its own
    const place = v.host.querySelector('[data-picker="folder"]');
    expect(place?.textContent).toContain('~/code/conclave');
    expect(place?.textContent).toContain('madx (hub)');
    expect(v.host.querySelector('[data-picker="device"]')).toBeNull();
    await v.unmount();
  });

  test('a changed session says it on Options: No memory first', async () => {
    patches();
    const { Composer } = await import('../src/features/chat/Composer');
    const v = await mount(<Composer session={base({ mode: 'plan', chat: { memory: false } } as Partial<Session>)} />);
    expect(v.chip('options')?.textContent).toBe('No memory +1');
    expect(v.chip('options')?.getAttribute('aria-label')).toBe('Options, No memory, Plan');
    await v.unmount();
  });

  test('Bypass stays a red chip, also in the Chat style', async () => {
    patches();
    const { Composer } = await import('../src/features/chat/Composer');
    const v = await mount(<Composer session={base({ mode: 'chat', permissionMode: 'bypass' })} />);
    const bypass = [...v.host.querySelectorAll('button')].find((b) => b.textContent?.includes('Bypass'));
    expect(bypass).toBeDefined();
    expect(bypass!.className).toContain('text-fault');
    await v.unmount();
    // Chat style with an ordinary permission mode: none to show
    const w = await mount(<Composer session={base({ mode: 'chat' })} />);
    expect([...w.host.querySelectorAll('button')].some((b) => b.textContent?.includes('Accept edits'))).toBe(false);
    await w.unmount();
  });

  test('the Security lane stays its own chip beside the permission mode', async () => {
    patches();
    const { Composer } = await import('../src/features/chat/Composer');
    const v = await mount(<Composer session={base({ chat: { security: true }, meta: { mode: 'code', lane: { lane: 'web', detected: ['web'] } } } as Partial<Session>)} />);
    const text = v.host.textContent ?? '';
    expect(text).toContain('Lane');
    expect(text).toContain('Accept edits');
    await v.unmount();
  });
});

describe('the chat composer', () => {
  test('memory and web search are in Options, "+" is the files, no status line', async () => {
    const sent = patches();
    const { ChatComposer } = await import('../src/features/conversation/ChatComposer');
    const chat = base({ id: 'ses_chat', kind: 'chat', mode: 'chat', meta: {}, chat: { webSearch: true, memory: true } } as Partial<Session>);
    useHub.setState({ sessions: { [chat.id]: chat } } as never);
    const v = await mount(<ChatComposer session={chat} chatId={chat.id} />);
    expect(v.host.querySelector('[data-status-line]')).toBeNull();
    expect(v.chip('agent')).toBeNull();
    expect(v.chip('memory')).toBeNull();
    expect(v.rowLabels(await v.open(v.plus()))).toEqual(['Attach files and images']);
    await v.close(v.plus());
    // the model, then Options, then the ring
    const order = [...v.host.querySelectorAll('[data-chip]')].map((el) => el.getAttribute('data-chip'));
    expect(order.indexOf('model')).toBeLessThan(order.indexOf('options'));
    const mem = await v.open(v.chip('options'));
    expect(v.rowLabels(mem)).toEqual(['Search the web', 'Use and save', 'Use only', 'Off', 'Same model for all work']);
    await v.pick(mem, 'Off');
    expect(sent.at(-1)).toEqual({ chat: { memory: false, memorySave: true } });
    // web search off says "No web" on the chip (hidden-features 2.3)
    await v.pick(await v.open(v.chip('options')), 'Search the web');
    expect(sent.at(-1)).toEqual({ chat: { webSearch: false } });
    await v.unmount();
  });
});

describe('the model chip', () => {
  test('Effort sits on top of the picker, above the search and the list, as before #298', async () => {
    const { claudeEffort } = await import('@conclave/core/providers/effort');
    const { ModelEffort } = await import('../src/features/conversation/ComposerParts');
    const before = useHub.getState().models;
    const opus = { id: 'claude-opus-5-5', ref: 'anthropic/claude-opus-5-5', provider: 'anthropic', name: 'Claude Opus 5.5', effort: claudeEffort('claude-opus-5-5') };
    useHub.setState({ models: [{ provider: 'anthropic', name: 'Anthropic', type: 'anthropic', configured: true, enabled: true, models: [opus] }] } as never);
    const v = await mount(<ModelEffort model={opus.ref} value={undefined} onModel={() => {}} onEffort={() => {}} />);
    try {
      await v.act(async () => v.chip('model')!.click());
      // document order: Effort, then the search, then the list
      const parts = [...document.querySelectorAll('[data-part="effort"], input[aria-label="Search models"], [role="listbox"][aria-label="Models"]')];
      expect(parts.map((el) => (el.getAttribute('data-part') ? 'effort' : el.tagName === 'INPUT' ? 'search' : 'list'))).toEqual(['effort', 'search', 'list']);
    } finally {
      await v.unmount();
      useHub.setState({ models: before } as never);
    }
  });

  test('Effort is one compact row; the picker has no Settings drawer at its foot (design review #7)', async () => {
    const { claudeEffort } = await import('@conclave/core/providers/effort');
    const { ModelEffort } = await import('../src/features/conversation/ComposerParts');
    const before = useHub.getState().models;
    const opus = { id: 'claude-opus-5-5', ref: 'anthropic/claude-opus-5-5', provider: 'anthropic', name: 'Claude Opus 5.5', effort: claudeEffort('claude-opus-5-5') };
    useHub.setState({ models: [{ provider: 'anthropic', name: 'Anthropic', type: 'anthropic', configured: true, enabled: true, models: [opus] }] } as never);
    const picked: Array<string | undefined> = [];
    const v = await mount(<ModelEffort model={opus.ref} value="high" follow={{ value: 'medium', label: 'the coder agent' }} onModel={() => {}} onEffort={(e) => picked.push(e)} sameModel />);
    try {
      await v.act(async () => v.chip('model')!.click());
      const effort = document.querySelector('[data-part="effort"]')!;
      // the word, the levels and Reset on one line: no line of its own for the label or the default
      expect(effort.className).toContain('flex');
      expect(effort.querySelector('[role="radiogroup"]')).not.toBeNull();
      const reset = [...effort.querySelectorAll('button')].find((b) => b.textContent === 'Reset')!;
      expect(reset.getAttribute('aria-label')).toBe("Use the coder agent's");
      await v.act(async () => reset.click());
      expect(picked).toEqual([undefined]);
      expect(document.querySelector('[data-part="picker-settings"]')).toBeNull();
      expect(effort.closest('[role=dialog]')?.textContent ?? '').not.toContain('Same model for all work');
      // Same model still marks the chip
      expect(v.chip('model')!.querySelector('[data-same-model]')).not.toBeNull();
    } finally {
      await v.unmount();
      useHub.setState({ models: before } as never);
    }
  });

  test("an open chat's picker has \"Use this model for all subagents\" under Effort: On PATCHes chat.sameModel, and the chip gets its dot", async () => {
    const { ChatComposer } = await import('../src/features/conversation/ChatComposer');
    const sent = patches();
    const chat = base({ kind: 'chat', model: 'anthropic/claude-sonnet-5-5', chat: { webSearch: true, memory: true } } as never);
    const v = await mount(<ChatComposer session={chat} chatId={chat.id} />);
    try {
      expect(v.chip('model')!.querySelector('[data-same-model]')).toBeNull();
      await v.act(async () => v.chip('model')!.click());
      const row = document.querySelector('[data-part="same-model"]')!;
      expect(row.textContent).toContain('Use this model for all subagents');
      expect(row.textContent).toContain('Same model for all work');
      const on = [...row.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent === 'On')!;
      expect(on.getAttribute('aria-checked')).toBe('false');
      await v.act(async () => (on.click(), Bun.sleep(10)));
      expect(sent).toContainEqual({ chat: { sameModel: true } });
    } finally {
      await v.unmount();
    }
    const pinned = await mount(<ChatComposer session={{ ...chat, chat: { webSearch: true, memory: true, sameModel: true } }} chatId={chat.id} />);
    try {
      expect(pinned.chip('model')!.querySelector('[data-same-model]')).not.toBeNull();
      expect(pinned.chip('model')!.getAttribute('aria-label')).toContain('same model for all work');
    } finally {
      await pinned.unmount();
      // the PATCH replies went into the store: the Code start must not take them as the last session
      useHub.setState({ sessions: {} } as never);
    }
  });

  test("a member whose account may not use the model gets the switch off, with the hub's reason", async () => {
    const { ModelEffort } = await import('../src/features/conversation/ComposerParts');
    const before = useHub.getState();
    const opus = { id: 'claude-opus-5-5', ref: 'anthropic/claude-opus-5-5', provider: 'anthropic', name: 'Claude Opus 5.5', unavailable: 'Not allowed for you on this hub.' };
    useHub.setState({ me: { role: 'member' }, models: [{ provider: 'anthropic', name: 'Anthropic', type: 'anthropic', configured: true, enabled: true, models: [opus] }] } as never);
    const v = await mount(<ModelEffort model={opus.ref} value={undefined} onModel={() => {}} onEffort={() => {}} onSameModel={() => {}} />);
    try {
      await v.act(async () => v.chip('model')!.click());
      const row = document.querySelector('[data-part="same-model"]')!;
      expect(row.textContent).toContain('Same model for all work needs a model your account may use; Opus 5.5 is not one.');
      expect([...row.querySelectorAll<HTMLButtonElement>('[role="radio"]')].every((b) => b.disabled)).toBe(true);
    } finally {
      await v.unmount();
      useHub.setState({ me: before.me, models: before.models } as never);
    }
  });
});

describe('Options holds the switches that left the model picker (design review #7)', () => {
  test('Same model for all work and Security are rows of Options; Security on is never folded into "+1"', async () => {
    const { OptionsChip } = await import('../src/features/conversation/ComposerParts');
    const calls: string[] = [];
    const turn = { model: 'anthropic/claude-opus-5-5', sameModel: true, onSameModel: (on: boolean) => calls.push(`same ${on}`), security: true, onSecurity: (on: boolean) => calls.push(`security ${on}`) };
    const v = await mount(<OptionsChip memory={{ value: 'off', onChange: () => {} }} turn={turn} />);
    try {
      // No memory and Security both named, the rest counted
      expect(v.chip('options')!.textContent).toBe('No memory, Security +1');
      const menu = await v.open(v.chip('options'));
      const labels = v.rowLabels(menu);
      expect(labels).toContain('Same model for all work');
      expect(labels).toContain('Security');
      await v.pick(menu, 'Same model for all work');
      expect(calls).toEqual(['same false']);
    } finally {
      await v.unmount();
    }
  });

  test('Auto-approve unlisted hosts is a row while Security is on, named on the chip when it is on', async () => {
    const { OptionsChip, optionsChanges } = await import('../src/features/conversation/ComposerParts');
    const calls: boolean[] = [];
    const turn = { model: 'anthropic/claude-opus-5-5', security: true, onSecurity: () => {}, onAutoApprove: (on: boolean) => calls.push(on) };
    const v = await mount(<OptionsChip turn={turn} />);
    try {
      expect(v.chip('options')!.textContent).toBe('Security');
      const menu = await v.open(v.chip('options'));
      const labels = v.rowLabels(menu);
      expect(labels.indexOf('Auto-approve unlisted hosts')).toBe(labels.indexOf('Security') + 1);
      await v.pick(menu, 'Auto-approve unlisted hosts');
      expect(calls).toEqual([true]);
    } finally {
      await v.unmount();
    }
    const off = await mount(<OptionsChip turn={{ ...turn, security: false }} />);
    try {
      expect(off.rowLabels(await off.open(off.chip('options')))).not.toContain('Auto-approve unlisted hosts');
    } finally {
      await off.unmount();
    }
    expect(optionsChanges({ turn: { ...turn, autoApprove: true } })).toEqual(['Security', 'Auto-approve']);
  });

  test('Hunt in chat is a row while Security is on, also on the start screen, which has no Security switch', async () => {
    const { OptionsChip, optionsChanges } = await import('../src/features/conversation/ComposerParts');
    const calls: boolean[] = [];
    const turn = { model: 'anthropic/claude-opus-5-5', onSameModel: () => {}, security: true, onHuntInChat: (on: boolean) => calls.push(on) };
    const v = await mount(<OptionsChip turn={turn} />);
    try {
      const menu = await v.open(v.chip('options'));
      await v.pick(menu, 'Hunt in chat');
      expect(calls).toEqual([true]);
    } finally {
      await v.unmount();
    }
    const off = await mount(<OptionsChip turn={{ ...turn, security: false }} />);
    try {
      expect(off.rowLabels(await off.open(off.chip('options')))).not.toContain('Hunt in chat');
    } finally {
      await off.unmount();
    }
    expect(optionsChanges({ turn: { ...turn, huntInChat: true } })).toEqual(['Hunt in chat']);
  });

  test('Cyber access shows only where the model takes a program', async () => {
    const { OptionsChip, optionsChanges, optionsWords } = await import('../src/features/conversation/ComposerParts');
    const before = useHub.getState().models;
    const gpt = { id: 'gpt-6', ref: 'cliproxy/gpt-6', provider: 'cliproxy', name: 'GPT-6', cyber: ['daybreak_blue'] };
    useHub.setState({ models: [{ provider: 'cliproxy', name: 'CLIProxyAPI', type: 'openai', configured: true, enabled: true, models: [gpt] }] } as never);
    const picked: unknown[] = [];
    const v = await mount(<OptionsChip turn={{ model: gpt.ref, onCyber: (c) => picked.push(c) }} />);
    try {
      const menu = await v.open(v.chip('options'));
      expect(v.rowLabels(menu)).toEqual(['Default', 'Daybreak Blue']);
      await v.pick(menu, 'Daybreak Blue');
      expect(picked).toEqual(['daybreak_blue']);
    } finally {
      await v.unmount();
      useHub.setState({ models: before } as never);
    }
    // a model with no program: nothing to offer, no chip words for it
    expect(optionsWords(optionsChanges({ turn: { cyber: 'daybreak_blue' } }))).toBe('Options');
  });
});

describe('the Code start', () => {
  test('Options holds the agent, style, Ultra and memory; "+" keeps Work in, worktree and design direction', async () => {
    patches();
    const { ChatComposer } = await import('../src/features/conversation/ChatComposer');
    const { useSessionTarget } = await import('../src/features/home/SessionStart');
    function Start() {
      return <ChatComposer chatId="start" target={useSessionTarget('code')} />;
    }
    const v = await mount(<Start />);
    for (const gone of ['agent', 'style', 'memory']) expect(v.chip(gone)).toBeNull();
    expect(v.chip('options')?.textContent).toBe('Options');
    const opts = v.rowLabels(await v.open(v.chip('options')));
    expect(opts).toContain('coder');
    expect(opts).toContain('Use and save');
    expect(opts).toContain('Ultra');
    await v.close(v.chip('options'));
    const plus = v.rowLabels(await v.open(v.plus()));
    expect(plus[0]).toBe('Attach files and images');
    expect(plus).toContain('A folder');
    expect(plus).toContain('A GitHub repository');
    expect(plus).toContain('Minimal');
    for (const gone of ['coder, the default', 'Ultra', 'Use and save', 'madx (hub)', 'MacBook']) expect(plus).not.toContain(gone);
    await v.close(v.plus());
    // Ultra is a row of its own, on and off without the fold
    await v.pick(await v.open(v.chip('options')), 'Ultra');
    expect(v.chip('options')?.textContent).toBe('Ultra');
    await v.pick(await v.open(v.chip('options')), 'Ultra');
    expect(v.chip('options')?.textContent).toBe('Options');
    expect(v.rowLabels(await v.open(v.chip('options')))).toContain('Ultra');
    await v.close(v.chip('options'));
    // the folder and the device are one chip
    expect(v.host.querySelector('[data-picker="folder"]')?.textContent).toContain('Choose folder');
    expect(v.host.querySelector('[data-picker="device"]')).toBeNull();
    await v.unmount();
  });
});
