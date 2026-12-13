import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { CpaUpdateState } from '@conclave/core/client';
import { isNewer, majorOf, releaseUrl, updateResult, updateWarnings } from '../src/features/settings/cpa-updater';

const HOUR = 3_600_000;
const base: CpaUpdateState = { channel: 'off', trusted: false, running: 'v8.1.23', phase: 'idle', badTags: [], canRollback: true };

test('the Update dialog names unsigned releases, a young release and a major version', () => {
  const now = 100 * 24 * HOUR;
  const old = { ...base, candidate: { tag: 'v8.1.25', publishedAt: now - 30 * HOUR, notes: '' } };
  expect(updateWarnings(old, now)).toHaveLength(1);
  expect(updateWarnings(old, now)[0]).toContain('not signed');
  const young = updateWarnings({ ...old, candidate: { ...old.candidate, publishedAt: now - 5 * HOUR } }, now);
  expect(young).toHaveLength(2);
  expect(young[1]).toContain('less than 24 hours');
  const major = updateWarnings({ ...old, candidate: { tag: 'v9.0.0', publishedAt: now - 48 * HOUR, notes: '' } }, now);
  expect(major).toHaveLength(2);
  expect(major[1]).toContain('major version (8 to 9)');
  expect(majorOf('8.0.64')).toBe(8);
  expect(majorOf('nonsense')).toBeUndefined();
  expect(updateWarnings(base, now)).toHaveLength(1);
});

test('mock updater: Stable needs trust once, Update answers verifying or staged, rollback clears', async () => {
  const { registerSubscriptions } = await import('../src/mock/subscriptions');
  type Context = Parameters<typeof registerSubscriptions>[0];
  type Handler = Parameters<Context['on']>[2];
  const routes = new Map<string, Handler>();
  registerSubscriptions({
    on: (method, path, handler) => { routes.set(`${method} ${path}`, handler); },
    emit: () => {}, sleep: async () => {}, uid: () => 'test', FRESH: false,
    request: async () => Response.json([]),
    fail: (_status, message) => { throw new Error(message); },
  } as Context);
  const call = (key: string, body?: unknown) => routes.get(key)!({ params: [], query: new URLSearchParams(), body });
  const state = () => call('GET /api/cliproxy/update') as CpaUpdateState;
  expect(state().channel).toBe('off');
  expect(state().candidate?.tag).toBe('v8.1.25');
  expect(() => call('PUT /api/cliproxy/update/channel', { channel: 'stable' })).toThrow('not signed');
  expect((call('PUT /api/cliproxy/update/channel', { channel: 'stable', trust: true }) as CpaUpdateState).channel).toBe('stable');
  expect(state().trusted).toBe(true);
  // v8.1.25 is 30 h old in the mock, so it is staged at once
  expect((await call('POST /api/cliproxy/update') as CpaUpdateState).phase).toBe('staged');
  expect((call('POST /api/cliproxy/rollback') as CpaUpdateState).phase).toBe('rolledback');
  expect(state().canRollback).toBe(false);
  expect(() => call('POST /api/cliproxy/rollback')).toThrow('no earlier version');
  expect(routes.has('POST /api/subscriptions/update')).toBe(false);
});

const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'matchMedia', 'IS_REACT_ACT_ENVIRONMENT', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'fetch'];
const saved: Record<string, unknown> = {};
const calls: Array<{ path: string; method: string; body?: unknown }> = [];
let state: CpaUpdateState = { ...base, candidate: { tag: 'v9.0.0', publishedAt: Date.now() - 2 * HOUR, notes: '- one\n- two' }, lastCheck: Date.now() - 2 * HOUR, badTags: ['v8.1.24'] };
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
      calls.push({ path, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (path === '/api/cliproxy/update' && method === 'POST') state = { ...state, phase: 'verifying' };
      else if (path === '/api/cliproxy/update/channel') state = { ...state, channel: 'stable', trusted: true };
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
const button = (text: string, root: ParentNode = document) => [...root.querySelectorAll('button')].find((b) => b.textContent === text);

test('Update and Stable each wait for a confirm; verifying is explained', async () => {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { connectClient } = await import('../src/lib/api');
  const { CpaUpdater } = await import('../src/features/settings/cpa-updater');
  await connectClient({ baseUrl: 'http://hub.test', token: 'test' });
  const host = document.createElement('div'); document.body.appendChild(host);
  const root = createRoot(host);
  calls.length = 0;
  await act(async () => root.render(<CpaUpdater />));
  const text = host.textContent ?? '';
  for (const part of ['v8.1.23', 'Update to v9.0.0', 'Roll back', 'Stable', 'Off', 'Release notes for v9.0.0', '- one', 'v8.1.24']) expect(text).toContain(part);
  expect(calls.map((c) => c.method)).toEqual(['GET']);

  await act(async () => props(button('Update to v9.0.0', host)!).onClick!({}));
  expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  const dialog = document.body.textContent ?? '';
  expect(dialog).toContain('not signed');
  expect(dialog).toContain('less than 24 hours');
  expect(dialog).toContain('major version (8 to 9)');
  await act(async () => props(button('Update')!).onClick!({}));
  // the channel was Off and releases were not trusted: the dialog was the one-time trust, then the update
  expect(calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${(c.body as { channel?: string })?.channel ?? ''}`)).toEqual(['PUT off', 'POST ']);
  expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: '/api/cliproxy/update', body: { tag: 'v9.0.0' } });
  await act(async () => Bun.sleep(0));
  expect(host.textContent).toContain('Verifying');
  expect(host.textContent).toContain('10 minutes');
  expect(button('Update to v9.0.0', host)!.getAttribute('aria-disabled')).toBe('true');

  state = { ...state, phase: 'idle', trusted: false, channel: 'off' };
  await act(async () => root.render(<CpaUpdater key="again" />));
  calls.length = 0;
  const stable = [...host.querySelectorAll('label')].find((l) => l.textContent?.startsWith('Stable'))!.getAttribute('for')!;
  await act(async () => props(document.getElementById(stable)!).onChange!({}));
  expect(calls).toEqual([]);
  expect(document.body.textContent).toContain('not signed');
  await act(async () => props(button('Trust and turn on')!).onClick!({}));
  expect(calls.find((c) => c.method === 'PUT')).toMatchObject({ path: '/api/cliproxy/update/channel', body: { channel: 'stable', trust: true } });
  await act(async () => root.unmount()); host.remove();
});

test('a staged major version can be clicked; Roll back waits for verifying and swapping; notes link to GitHub', async () => {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { connectClient } = await import('../src/lib/api');
  const { CpaUpdater } = await import('../src/features/settings/cpa-updater');
  await connectClient({ baseUrl: 'http://hub.test', token: 'test' });
  const host = document.createElement('div'); document.body.appendChild(host);
  const root = createRoot(host);
  state = { ...base, candidate: { tag: 'v9.0.0', publishedAt: Date.now() - 48 * HOUR, notes: '' } };
  const off = (text: string) => button(text, host)!.getAttribute('aria-disabled') === 'true';
  await act(async () => root.render(<CpaUpdater />));
  for (const [phase, update, rollback] of [['staged', false, false], ['idle', false, false], ['failed', false, false], ['rolledback', false, false], ['watching', true, false], ['verifying', true, true], ['swapping', true, true]] as const) {
    state = { ...state, phase };
    await act(async () => root.render(<CpaUpdater key={phase} />));
    expect([phase, 'update', off('Update to v9.0.0')]).toEqual([phase, 'update', update]);
    expect([phase, 'rollback', off('Roll back')]).toEqual([phase, 'rollback', rollback]);
    if (phase === 'staged') {
      expect(host.textContent).toContain('02:00 to 06:00');
      expect(host.textContent).toContain('when you click Update');
    }
  }
  const links = [...host.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]);
  expect(links).toEqual([
    ['Release notes on GitHub', 'https://github.com/router-for-me/CLIProxyAPI/releases/tag/v9.0.0'],
    ['Release notes for the running version, v8.1.23', 'https://github.com/router-for-me/CLIProxyAPI/releases/tag/v8.1.23'],
  ]);
  // a tag with a slash stays inside the release page
  expect(releaseUrl('a/b?c')).toBe('https://github.com/router-for-me/CLIProxyAPI/releases/tag/a%2Fb%3Fc');
  // the candidate is hidden once it runs, and when it failed here
  state = { ...state, phase: 'idle', running: 'v9.0.0' };
  await act(async () => root.render(<CpaUpdater key="same" />));
  expect(button('Update to v9.0.0', host)).toBeUndefined();
  expect(host.textContent).not.toContain('Release notes for v9');
  state = { ...state, running: 'v8.1.23', badTags: ['v9.0.0'] };
  await act(async () => root.render(<CpaUpdater key="bad" />));
  expect(button('Update to v9.0.0', host)).toBeUndefined();
  await act(async () => root.unmount()); host.remove();
  state = base;
});

test('version compare', () => {
  const done = { ...base, running: 'v9.0.0' };
  expect(updateResult({ ...base, phase: 'staged' }, 'update').title).toBe('Update started.');
  expect(updateResult({ ...base, phase: 'failed', lastError: 'checksum changed' }, 'update')).toEqual({ title: 'Update failed. checksum changed', level: 'error' });
  expect(updateResult({ ...done, phase: 'idle', lastError: 'too young' }, 'update')).toEqual({ title: 'Nothing to install yet. too young', level: 'error' });
  expect(updateResult({ ...done, phase: 'idle' }, 'update').level).toBeUndefined();
  expect(updateResult({ ...done, phase: 'rolledback' }, 'rollback').title).toBe('Went back to the earlier version.');
  expect(isNewer('v8.1.25', 'v8.1.23')).toBe(true);
  expect(isNewer('8.2.0', 'v8.1.25')).toBe(true);
  expect(isNewer('8.1', '8.0.9')).toBe(true);
  for (const [a, b] of [['v8.1.23', '8.1.23'], ['v8.1.22', 'v8.1.23'], ['latest', 'v8'], ['', 'v8'], ['v8', ''], ['v9.0.0-rc1', 'v9.0.0']] as const) expect(isNewer(a, b)).toBe(false);
});

test('with no release known, Update stays visible and asks the hub to look; the dialog carries the trust', async () => {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { connectClient } = await import('../src/lib/api');
  const { CpaUpdater } = await import('../src/features/settings/cpa-updater');
  await connectClient({ baseUrl: 'http://hub.test', token: 'test' });
  const host = document.createElement('div'); document.body.appendChild(host);
  const root = createRoot(host);
  state = { ...base, canRollback: false };
  calls.length = 0;
  await act(async () => root.render(<CpaUpdater />));
  expect(host.textContent).toContain('Up to date');
  expect(button('Update to', host)).toBeUndefined();
  const update = button('Update', host)!;
  expect(update.getAttribute('aria-disabled')).not.toBe('true');
  await act(async () => props(update).onClick!({}));
  expect(document.body.textContent).toContain('Update CLIProxyAPI?');
  expect(document.body.textContent).toContain('not signed');
  expect(document.body.textContent).toContain('You trust CLIProxyAPI releases from now on');
  expect(document.body.textContent).toContain('Each signed-in provider gets a test request. It uses your plan quota.');
  expect(document.body.textContent).not.toContain('token');
  expect(calls.map((c) => c.method)).toEqual(['GET']);
  await act(async () => props([...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === 'Update')!).onClick!({}));
  expect(calls.filter((c) => c.method !== 'GET')).toMatchObject([
    { method: 'PUT', path: '/api/cliproxy/update/channel', body: { channel: 'off', trust: true } },
    { method: 'POST', path: '/api/cliproxy/update', body: {} },
  ]);
  await act(async () => root.unmount()); host.remove();
});
