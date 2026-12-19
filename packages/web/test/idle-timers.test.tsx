/**
 * An idle app does no display work: the offline banner runs no clock while
 * online, and the shared clock (lib/hooks.ts useNow) and the live rate timer
 * (features/home/live.ts) stop while the page is hidden and catch up at once
 * when it shows again. Counted as React commits.
 *
 *   bun test packages/web/test/idle-timers.test.tsx
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { Profiler, type ReactNode } from 'react';
import { JSDOM } from 'jsdom';

const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Element', 'matchMedia', 'IS_REACT_ACT_ENVIRONMENT', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'ResizeObserver', 'IntersectionObserver'];
const saved: Record<string, unknown> = {};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let win: any;

beforeAll(() => {
  win = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true }).window;
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) saved[k] = g[k];
  class Quiet {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  win.matchMedia = (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
  g.window = win;
  g.document = win.document;
  g.navigator = win.navigator;
  g.HTMLElement = win.HTMLElement;
  g.Node = win.Node;
  g.Element = win.Element;
  g.matchMedia = win.matchMedia;
  g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.getComputedStyle = win.getComputedStyle.bind(win);
  g.ResizeObserver = Quiet;
  g.IntersectionObserver = Quiet;
  g.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(() => {
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete g[k];
    else g[k] = saved[k];
  }
});

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'visibilityState', { value: hidden ? 'hidden' : 'visible', configurable: true });
  document.dispatchEvent(new win.Event('visibilitychange'));
}

/** Mount [node] and count its commits. */
async function mount(node: ReactNode) {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const c = { commits: 0, host };
  await act(async () =>
    root.render(
      <Profiler id="p" onRender={() => void c.commits++}>
        {node}
      </Profiler>,
    ),
  );
  return { c, act, done: () => act(async () => root.unmount()) };
}

const wait = (act: (f: () => Promise<void>) => Promise<void>, ms: number) => act(async () => void (await Bun.sleep(ms)));

test('the offline banner runs no clock while online, and counts down while offline', async () => {
  const { useReach } = await import('../src/lib/reach');
  const { OfflineBanner } = await import('../src/features/connect/OfflineBanner');
  useReach.setState({ offline: undefined });
  const online = await mount(<OfflineBanner />);
  await wait(online.act, 1200);
  expect(online.c.commits).toBe(1);
  await online.done();

  useReach.setState({ offline: { label: 'hub', nextAt: Date.now() + 30_000 } });
  const off = await mount(<OfflineBanner />);
  await wait(off.act, 1200);
  expect(off.c.commits).toBeGreaterThan(1);
  expect(off.c.host.textContent).toContain('Next try in');
  await off.done();
  useReach.setState({ offline: undefined });
});

test('the shared clock stops while hidden and catches up when shown', async () => {
  const { useNow } = await import('../src/lib/hooks');
  const Clock = () => <span>{useNow(100)}</span>;
  const m = await mount(<Clock />);
  await wait(m.act, 350);
  expect(m.c.commits).toBeGreaterThan(1);
  await m.act(async () => setHidden(true));
  const hiddenAt = m.c.commits;
  await wait(m.act, 450);
  expect(m.c.commits).toBe(hiddenAt);
  await m.act(async () => setHidden(false));
  expect(m.c.commits).toBe(hiddenAt + 1);
  await wait(m.act, 250);
  expect(m.c.commits).toBeGreaterThan(hiddenAt + 1);
  await m.done();
});

test('the live rate stops while hidden and is worked out again when shown', async () => {
  const { useHub } = await import('../src/store/store');
  const { useLiveRates } = await import('../src/features/home/live');
  const Rate = () => <span>{Math.round(useLiveRates().total)}</span>;
  const m = await mount(<Rate />);
  await m.act(async () => setHidden(true));
  const msg = (text: string) => ({ id: 'm1', sessionId: 's1', role: 'assistant', content: [{ type: 'text', text }], createdAt: 0 });
  useHub.setState({ streaming: { m1: true }, messages: { s1: [msg('')] } } as never);
  useHub.setState({ messages: { s1: [msg('x'.repeat(400))] } } as never);
  const hiddenAt = m.c.commits;
  await wait(m.act, 1300);
  expect(m.c.commits).toBe(hiddenAt);
  await m.act(async () => setHidden(false));
  expect(m.c.commits).toBe(hiddenAt + 1);
  expect(Number(m.c.host.textContent)).toBeGreaterThan(0);
  await m.done();
  useHub.setState({ streaming: {}, messages: {} } as never);
});
