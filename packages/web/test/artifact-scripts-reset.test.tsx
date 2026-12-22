/**
 * An html page that draws itself with inline scripts looks blank with scripts
 * off: both previews (Next features/next/panel/ArtifactView.tsx, Classic
 * features/conversation/Preview.tsx) say so, Next offers its Allow scripts,
 * and scripts turned on for one page are off for the next one.
 *
 *   bun test packages/web/test/artifact-scripts-reset.test.tsx
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { PreviewDoc } from '../src/features/conversation/state';

const APP: PreviewDoc = { key: 'a', lang: 'html', code: '<div id="app"></div><script>document.getElementById("app").textContent = "hi"</script>' };
const NEXT: PreviewDoc = { key: 'b', lang: 'html', code: '<div id="app"></div><script>alert(1)</script>' };
const CDN: PreviewDoc = { key: 'c', lang: 'html', code: '<script src="https://cdn.test/app.js"></script><div id="app"></div>' };
const PLAIN: PreviewDoc = { key: 'd', lang: 'html', code: '<p>hi</p>' };

const saved: Record<string, unknown> = {};
const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'matchMedia', 'IS_REACT_ACT_ENVIRONMENT', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'addEventListener', 'removeEventListener'];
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
  win.matchMedia = (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
  g.window = win;
  g.document = dom.document;
  g.navigator = win.navigator;
  g.HTMLElement = win.HTMLElement;
  g.Node = win.Node;
  g.matchMedia = win.matchMedia;
  g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.getComputedStyle = () => ({ getPropertyValue: () => '', lineHeight: '' });
  g.MutationObserver = Quiet;
  g.ResizeObserver = Quiet;
  g.IntersectionObserver = Quiet;
  g.addEventListener = () => {};
  g.removeEventListener = () => {};
  g.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await Bun.sleep(50);
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete g[k];
    else g[k] = saved[k];
  }
});

async function mount() {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const render = (el: React.ReactNode) => act(async () => root.render(el));
  const click = (el: Element) => act(async () => void el.dispatchEvent(new win.Event('click', { bubbles: true, cancelable: true })));
  const note = () => host.querySelector('[data-scripts-note]')?.textContent ?? null;
  const frame = () => host.querySelector('iframe')!;
  const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
  const done = async () => {
    await act(async () => root.unmount());
    host.remove();
  };
  return { render, click, note, frame, button, done };
}

describe('Next artifact view, html with inline scripts', () => {
  test('off: a note and Allow scripts; on: the sandbox; the next artifact starts off', async () => {
    const { ArtifactView } = await import('../src/features/next/panel/ArtifactView');
    const m = await mount();
    try {
      await m.render(<ArtifactView doc={APP} onClose={() => {}} />);
      expect(m.note()).toContain('This page uses scripts, which are off, so it may look blank.');
      expect(m.frame().getAttribute('sandbox')).toBe('');
      expect(m.frame().hasAttribute('src')).toBe(false);
      await m.click(m.button('Allow scripts')!);
      expect(m.frame().getAttribute('src')).toContain('sandbox.html');
      expect(m.note()).toBe('Scripts run in a sandbox with no network and no access to Conclave.');
      // one control at a time: the note's button goes once scripts are on
      expect(m.button('Allow scripts')).toBeUndefined();

      await m.render(<ArtifactView doc={NEXT} onClose={() => {}} />);
      expect(m.frame().getAttribute('sandbox')).toBe('');
      expect(m.frame().hasAttribute('src')).toBe(false);
      expect(m.note()).toContain('which are off');
      // and back: the first page is off again too
      await m.render(<ArtifactView doc={APP} onClose={() => {}} />);
      expect(m.frame().getAttribute('sandbox')).toBe('');
    } finally {
      await m.done();
    }
  });

  test('scripts from an address: no Allow scripts offered, a plain page: no note', async () => {
    const { ArtifactView } = await import('../src/features/next/panel/ArtifactView');
    const m = await mount();
    try {
      await m.render(<ArtifactView doc={CDN} onClose={() => {}} />);
      expect(m.note()).toContain('never load in a preview');
      expect(m.button('Allow scripts')).toBeUndefined();
      await m.render(<ArtifactView doc={PLAIN} onClose={() => {}} />);
      expect(m.note()).toBeNull();
    } finally {
      await m.done();
    }
  });
});

describe('Classic preview, html with inline scripts', () => {
  test('off: the note points at the header switch; on resets for the next block', async () => {
    const { ClassicPreviewBody } = await import('../src/features/conversation/Preview');
    const m = await mount();
    try {
      await m.render(<ClassicPreviewBody doc={APP} sheet={false} />);
      expect(m.note()).toBe('This page uses scripts, which are off, so it may look blank. Turn on Allow scripts to run them in the sandbox.');
      expect(m.frame().getAttribute('sandbox')).toBe('');
      // no second Allow scripts button: the header switch is the only one
      expect(m.button('Allow scripts')).toBeUndefined();
      await m.click(m.button('On')!);
      expect(m.frame().getAttribute('src')).toContain('sandbox.html');
      expect(m.note()).toBe('Scripts run in a sandbox with no network and no access to Conclave.');

      await m.render(<ClassicPreviewBody doc={NEXT} sheet={false} />);
      expect(m.frame().getAttribute('sandbox')).toBe('');
      expect(m.frame().hasAttribute('src')).toBe(false);
      expect(m.note()).toContain('which are off');

      await m.render(<ClassicPreviewBody doc={APP} sheet={false} />);
      expect(m.frame().getAttribute('sandbox')).toBe('');

      await m.render(<ClassicPreviewBody doc={CDN} sheet={false} />);
      expect(m.note()).not.toContain('Turn on Allow scripts');
      expect(m.note()).toContain('never load in a preview');
    } finally {
      await m.done();
    }
  });
});
