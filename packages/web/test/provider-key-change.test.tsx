/**
 * Several keys for one provider (features/settings/providers.tsx
 * ProviderKeyList): Change on a key replaces that key, not key 1, and
 * Remove on a key removes only that key.
 *
 *   bun test packages/web/test/provider-key-change.test.tsx
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'matchMedia', 'IS_REACT_ACT_ENVIRONMENT', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'fetch'];
const saved: Record<string, unknown> = {};
const edits: Array<{ method: string; body: unknown }> = [];
const KEYS = [
  { label: 'personal', last4: 'aaaa', status: 'working' },
  { label: 'team', last4: 'bbbb', status: 'working' },
  { last4: 'cccc', status: 'credit' },
];
class Quiet {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

beforeAll(() => {
  const { parseHTML } = createRequire(join(import.meta.dir, '../../core/package.json'))('linkedom');
  const dom = parseHTML('<!doctype html><html><body></body></html>');
  const win = dom.window;
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) saved[k] = g[k];
  win.matchMedia = (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
  Object.assign(g, {
    window: win,
    document: dom.document,
    navigator: win.navigator,
    HTMLElement: win.HTMLElement,
    Node: win.Node,
    matchMedia: win.matchMedia,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    requestAnimationFrame: (f: () => void) => setTimeout(f, 0),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    MutationObserver: Quiet,
    ResizeObserver: Quiet,
    IntersectionObserver: Quiet,
    IS_REACT_ACT_ENVIRONMENT: true,
    fetch: async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url));
      if (u.pathname === '/api/providers/openai/keys') {
        if (init?.method && init.method !== 'GET') edits.push({ method: init.method, body: JSON.parse(String(init.body)) });
        return Response.json({ keys: KEYS });
      }
      return Response.json(u.pathname === '/api/config' ? { config: {}, secrets: { providers: [], values: [] } } : []);
    },
  });
});
afterAll(async () => {
  await Bun.sleep(50);
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete g[k];
    else g[k] = saved[k];
  }
});

// linkedom sends no events React hears: call the handlers React attached
type Props = Record<string, ((e: unknown) => void) | boolean | undefined>;
const props = (el: Element) => (el as unknown as Record<string, Props>)[Object.keys(el).find((k) => k.startsWith('__reactProps'))!]!;

test('Change on key 2 replaces key 2; Remove on key 3 removes only key 3', async () => {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { connectClient } = await import('../src/lib/api');
  const { ProviderKeyList } = await import('../src/features/settings/providers');
  await connectClient({ baseUrl: 'http://hub.test', token: 't' });

  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<ProviderKeyList id="openai" name="OpenAI" />));
  for (let i = 0; i < 50 && host.querySelectorAll('li').length < 3; i++) await act(async () => Bun.sleep(10));

  const rows = () => [...host.querySelectorAll('li')];
  const button = (el: Element, text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === text)!;
  const click = (el: Element) => act(async () => (props(el).onClick as (e: unknown) => void)({}));
  expect(rows().length).toBe(3);

  await click(button(rows()[1]!, 'Change'));
  const input = host.querySelector('input[aria-label="OpenAI another API key"]')!;
  expect(host.textContent).toContain('Change key 2');
  await act(async () => (props(input).onChange as (e: unknown) => void)({ target: { value: 'sk-new-team-key-9999' } }));
  await click(button(host, 'Save'));
  await Bun.sleep(20);
  expect(edits).toEqual([{ method: 'PUT', body: { key: 'sk-new-team-key-9999', index: 1 } }]);

  await click(button(rows()[2]!, 'Remove'));
  await Bun.sleep(20);
  expect(edits[1]).toEqual({ method: 'PUT', body: { key: null, index: 2 } });

  // Try again shows only on a key that is not working, and clears that key's mark
  expect(button(rows()[0]!, 'Try again')).toBeUndefined();
  await click(button(rows()[2]!, 'Try again'));
  await Bun.sleep(20);
  expect(edits[2]).toEqual({ method: 'PATCH', body: { index: 2, retry: true } });

  await act(async () => root.unmount());
});
