import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { SubscriptionModelExtra } from '@conclave/core/client';
import { manualModelErrors } from '../src/features/settings/manual-models';

const templates = [
  { id: 'base', vendor: 'codex', name: 'Base', contextWindow: 400_000, vision: false, reasoning: true, tools: false },
  { id: 'other', vendor: 'claude', name: 'Other', contextWindow: 200_000, vision: true, tools: false },
];
const state = { extras: [] as SubscriptionModelExtra[], templates, existingIds: ['base', 'other', 'plan-only', 'upstream-only'] };
const input = { id: 'new-model', vendor: 'codex', like: 'base' };

test('manual validation requires an id, catalog route and same-route template', () => {
  expect(manualModelErrors(input, templates, [], [])).toEqual({});
  for (const id of ['moonshotai/kimi-k2.5', 'prefix/model', 'org/team/model:v1', 'a'.repeat(126) + '/b']) expect(manualModelErrors({ ...input, id }, templates, [], [])).toEqual({});
  for (const id of ['', 'bad id', 'x'.repeat(129), '/model', 'model/', 'org//model', '.', '..', 'org/./model', 'org/../model', '../model', 'org/..', 'org/.hidden']) expect(manualModelErrors({ ...input, id }, templates, [], []).id).toBeDefined();
  for (const name of [' ', 'x'.repeat(129), 'bad\u0000name']) expect(manualModelErrors({ ...input, name }, templates, [], []).name).toBeDefined();
  expect(manualModelErrors({ ...input, vendor: 'unknown' }, templates, [], []).vendor).toBeDefined();
  expect(manualModelErrors({ ...input, like: '' }, templates, [], []).like).toBeDefined();
  expect(manualModelErrors({ ...input, like: 'other' }, templates, [], []).like).toBeDefined();
  expect(manualModelErrors({ ...input, id: 'base' }, templates, [], []).id).toContain('already');
  expect(manualModelErrors(input, templates, [input], []).id).toContain('already');
});

test('duplicate ids are global across provider templates, manual entries, plan and upstream models', () => {
  expect(manualModelErrors({ ...input, id: 'other' }, templates, [], []).id).toContain('already');
  expect(manualModelErrors(input, templates, [{ ...input, vendor: 'claude', like: 'other' }], []).id).toContain('already');
  for (const id of ['plan-only', 'upstream-only']) {
    expect(manualModelErrors({ ...input, id }, templates, [], state.existingIds).id).toContain('already');
  }
});

test('mock Save checks once, keeps failures out, and rejects global duplicates', async () => {
  const { registerSubscriptions } = await import('../src/mock/subscriptions');
  type Context = Parameters<typeof registerSubscriptions>[0];
  type Handler = Parameters<Context['on']>[2];
  const routes = new Map<string, Handler>();
  let checks = 0;
  registerSubscriptions({
    on: (method, path, handler) => { routes.set(`${method} ${path}`, handler); },
    emit: () => {}, sleep: async () => { checks++; }, uid: () => 'test', FRESH: false,
    request: async () => Response.json([]),
    fail: (_status, message) => { throw new Error(message); },
  } as Context);
  const get = () => routes.get('GET /api/subscriptions/models/extra')!({ params: [], query: new URLSearchParams(), body: undefined }) as typeof state;
  const save = (id: string) => routes.get('POST /api/subscriptions/models/extra')!({ params: [], query: new URLSearchParams(), body: { id, vendor: 'codex-pro', like: 'gpt-6-astra' } });
  expect(routes.has('POST /api/subscriptions/models/extra/probe')).toBe(false);
  for (const id of ['missing-model', 'unsupported-model']) {
    await expect(save(id)).rejects.toThrow('not available on your plan');
    expect(get().extras.some((m) => m.id === id)).toBe(false);
  }
  checks = 0;
  await save('new-model');
  expect(checks).toBe(1);
  expect(get().extras.filter((m) => m.id === 'new-model')).toHaveLength(1);
  expect(get().existingIds).toContain('new-model');
  await routes.get('POST /api/models/refresh')!({ params: [], query: new URLSearchParams(), body: undefined });
  for (const id of ['claude-opus-5-5', 'grok-4.7', 'gpt-6.3-astra', 'gpt-6.2-nova']) {
    expect(get().existingIds).toContain(id);
    await expect(save(id)).rejects.toThrow('already exists');
  }
});

test('capabilities and context may only be restricted', () => {
  expect(manualModelErrors({ ...input, reasoning: true, contextWindow: 100_000 }, templates, [], [])).toEqual({});
  expect(manualModelErrors({ ...input, vision: true }, templates, [], []).flags).toBeDefined();
  for (const contextWindow of [0, -1, 1.5, NaN, 400_001, Infinity]) expect(manualModelErrors({ ...input, contextWindow }, templates, [], []).contextWindow).toBeDefined();
  expect(manualModelErrors({ ...input, contextWindow: 1 }, [{ id: 'base', vendor: 'codex' }], [], []).contextWindow).toContain('Leave it empty');
});

const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'matchMedia', 'IS_REACT_ACT_ENVIRONMENT', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'fetch'];
const saved: Record<string, unknown> = {};
const calls: Array<{ path: string; method: string; body?: SubscriptionModelExtra }> = [];
let rejectSave = false;
let finishSave: (() => void) | undefined;
class Quiet { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } }

beforeAll(() => {
  const { parseHTML } = createRequire(join(import.meta.dir, '../../core/package.json'))('linkedom');
  const { window: win, document } = parseHTML('<!doctype html><html><body></body></html>');
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) saved[k] = g[k];
  win.matchMedia = (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
  win.innerWidth = 1440; win.innerHeight = 900;
  Object.assign(g, {
    window: win, document, navigator: win.navigator, HTMLElement: win.HTMLElement, Node: win.Node, matchMedia: win.matchMedia,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    requestAnimationFrame: (f: () => void) => setTimeout(f, 0), cancelAnimationFrame: (id: number) => clearTimeout(id),
    getComputedStyle: () => ({ getPropertyValue: () => '' }), MutationObserver: Quiet, ResizeObserver: Quiet, IntersectionObserver: Quiet,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async (url: string, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      const method = init?.method ?? 'GET';
      if (path.includes('/subscriptions/models/extra')) calls.push({ path, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (method === 'POST' && path === '/api/subscriptions/models/extra') {
        await new Promise<void>((resolve) => { finishSave = resolve; });
        return rejectSave ? Response.json({ error: 'Not on your plan' }, { status: 400 }) : Response.json(state);
      }
      if (method === 'DELETE') return Response.json({ ...state, extras: [] });
      return Response.json(state);
    },
  });
});
afterAll(async () => {
  await Bun.sleep(50);
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) { if (saved[k] === undefined) delete g[k]; else g[k] = saved[k]; }
});

type Props = { onClick?: (e: unknown) => void; onChange?: (e: unknown) => void };
const props = (el: Element) => (el as unknown as Record<string, Props>)[Object.keys(el).find((k) => k.startsWith('__reactProps'))!]!;
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === text)!;
const off = (el: Element) => el.getAttribute('aria-disabled') === 'true' || el.hasAttribute('disabled');

test('only builtin owner sees hand-model controls; members make no extras request', async () => {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { connectClient } = await import('../src/lib/api');
  const { useHub } = await import('../src/store/store');
  const { ManualModels } = await import('../src/features/settings/manual-models');
  await connectClient({ baseUrl: 'http://hub.test', token: 'test' });
  const host = document.createElement('div'); document.body.appendChild(host);
  const root = createRoot(host);
  const oldMe = useHub.getState().me;
  calls.length = 0;
  useHub.setState({ me: { ...oldMe, id: 'member', name: 'member', role: 'member' } as typeof oldMe });
  await act(async () => root.render(<ManualModels mode="builtin" onChange={() => {}} />));
  expect(host.textContent).toBe(''); expect(calls).toEqual([]);
  await act(async () => useHub.setState({ me: undefined }));
  expect(host.textContent).toContain('Add model by hand');
  expect(calls.filter((c) => c.method === 'GET')).toHaveLength(1);
  for (const mode of ['external', 'off'] as const) {
    await act(async () => root.render(<ManualModels mode={mode} onChange={() => {}} />));
    expect(host.textContent).toBe('');
  }
  await act(async () => root.unmount()); host.remove(); useHub.setState({ me: oldMe });
});

test('removing a hand entry requires confirmation and refreshes the list', async () => {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { ManualModels } = await import('../src/features/settings/manual-models');
  state.extras = [input];
  const host = document.createElement('div'); document.body.appendChild(host);
  const root = createRoot(host);
  let refreshed = 0;
  calls.length = 0;
  await act(async () => root.render(<ManualModels mode="builtin" onChange={() => refreshed++} />));
  const remove = host.querySelector('button[aria-label="Remove new-model"]')!;
  await act(async () => props(remove).onClick!({}));
  expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
  expect(document.body.textContent).toContain('Only the hand-added entry');
  const confirm = [...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === 'Remove')!;
  await act(async () => props(confirm).onClick!({}));
  expect(calls.find((c) => c.method === 'DELETE')?.path).toBe('/api/subscriptions/models/extra/codex/new-model');
  expect(refreshed).toBe(1);
  expect(host.querySelector('button[aria-label="Remove new-model"]')).toBeNull();
  await act(async () => root.unmount()); host.remove(); state.extras = [];
});

test('one Save checks and saves; failure keeps dialog open; restrictions survive save', async () => {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { ManualModelForm } = await import('../src/features/settings/manual-models');
  const host = document.createElement('div'); document.body.appendChild(host);
  const root = createRoot(host);
  let savedState: unknown;
  let closed = false;
  calls.length = 0;
  await act(async () => root.render(<ManualModelForm state={state} onClose={() => { closed = true; }} onSaved={(s) => { savedState = s; }} />));
  expect(off(button('Save'))).toBe(true);
  const changeText = async (label: string, value: string) => {
    const l = [...document.querySelectorAll('label')].find((x) => x.textContent?.startsWith(label))!;
    const el = document.getElementById(l.getAttribute('for')!)!;
    await act(async () => props(el).onChange!({ target: { value } }));
  };
  const click = async (text: string) => act(async () => props(button(text)).onClick!({ preventDefault() {} }));
  await changeText('Model id', 'moonshotai/kimi-k2.5');
  await click('Choose a catalog section'); await click('codex');
  await click('Choose a model');
  const option = [...document.querySelectorAll('button[role="menuitemcheckbox"]')].find((b) => b.textContent?.includes('Base'))!;
  await act(async () => props(option).onClick!({}));
  const checks = () => [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  expect(checks()[0].hasAttribute('disabled')).toBe(true);
  expect(checks()[1].checked).toBe(true);
  expect(checks()).toHaveLength(2);
  expect(document.body.textContent).not.toContain('Tool use');
  expect(document.body.textContent).toContain('Tool support follows the template.');
  expect(button('Probe')).toBeUndefined();
  expect(document.body.textContent).toContain('Save checks the model before saving.');
  expect(off(button('Save'))).toBe(false);
  for (const id of ['other', 'plan-only', 'upstream-only']) {
    await changeText('Model id', id);
    expect(off(button('Save'))).toBe(true);
    expect(document.body.textContent).toContain('already exists');
  }
  await changeText('Model id', 'moonshotai/kimi-k2.5');
  rejectSave = true; await click('Save');
  const saving = document.querySelector('button[aria-busy="true"]')!;
  expect(saving.textContent).toContain('Checking and saving');
  expect(off(saving)).toBe(true);
  await act(async () => props(saving).onClick!({ preventDefault() {} }));
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  expect(calls.at(-1)?.path).toBe('/api/subscriptions/models/extra');
  await act(async () => finishSave!());
  expect(document.body.textContent).toContain('Not on your plan');
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(closed).toBe(false); expect(savedState).toBeUndefined();
  expect(off(button('Save'))).toBe(false);
  rejectSave = false;
  await changeText('Display name', 'New model'); expect(off(button('Save'))).toBe(false);
  await changeText('Context size', '500000'); expect(off(button('Save'))).toBe(true);
  expect(document.body.textContent).toContain('400,000');
  await changeText('Context size', '100000');
  await act(async () => props(checks()[1]).onChange!({ target: { checked: false } }));
  calls.length = 0;
  await click('Save');
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  expect(calls.at(-1)?.path).toBe('/api/subscriptions/models/extra');
  await act(async () => finishSave!());
  expect(savedState).toEqual(state);
  expect(calls.at(-1)?.body).toEqual({ id: 'moonshotai/kimi-k2.5', vendor: 'codex', like: 'base', name: 'New model', contextWindow: 100000, vision: false, reasoning: false });
  await act(async () => root.unmount()); host.remove();
});
