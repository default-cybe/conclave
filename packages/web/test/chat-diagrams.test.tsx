/**
 * Diagrams in chat (features/conversation/Diagram.tsx, lib/diagram.ts): a
 * closed ```mermaid fence draws as a picture, one mermaid cannot read stays
 * code with "Could not draw this diagram", an open fence stays code while it
 * streams, and an ```svg fence is drawn only after DOMPurify's SVG profile.
 * jsdom, since DOMPurify cannot sanitise in linkedom; mermaid itself is a
 * stand-in, as jsdom has no layout for it to measure text with.
 *
 *   bun test packages/web/test/chat-diagrams.test.tsx
 */
import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test';
import { JSDOM } from 'jsdom';

const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Element', 'DocumentFragment', 'matchMedia', 'IS_REACT_ACT_ENVIRONMENT', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver'];
const saved: Record<string, unknown> = {};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let win: any;

const FLOW_SVG = '<svg xmlns="http://www.w3.org/2000/svg" id="cv-diagram-1" viewBox="0 0 100 40"><style>#cv-diagram-1 .node{fill:#333}</style><g class="node"><rect width="40" height="20"/><text>Phone</text></g></svg>';
const rendered: string[] = [];

// the sandboxed frame (lib/mermaidFrame.ts) needs a real browser: tests/e2e-free stand-in with its contract
mock.module('../src/lib/mermaidFrame', () => ({
  async drawInFrame(src: string) {
    rendered.push(src);
    // the frame's answer for a parse error: a code, never the message (which quotes the fence)
    if (src.trim().endsWith('-->')) throw new Error('Could not draw this diagram', { cause: 'parse' });
    return FLOW_SVG;
  },
}));

beforeAll(() => {
  win = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true }).window;
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) saved[k] = g[k];
  class Quiet {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  win.matchMedia = (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
  g.window = win;
  g.document = win.document;
  g.navigator = win.navigator;
  g.HTMLElement = win.HTMLElement;
  g.Node = win.Node;
  g.Element = win.Element;
  g.DocumentFragment = win.DocumentFragment;
  g.matchMedia = win.matchMedia;
  g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.getComputedStyle = win.getComputedStyle.bind(win);
  g.MutationObserver = Quiet;
  g.ResizeObserver = Quiet;
  g.IntersectionObserver = Quiet;
  g.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await Bun.sleep(100);
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete g[k];
    else g[k] = saved[k];
  }
});

/** The SVG inside a drawn <img>'s data: URL. */
const imgSvg = (img: Element | null) => new TextDecoder().decode(Uint8Array.from(atob(img!.getAttribute('src')!.split(',')[1]!), (c) => c.charCodeAt(0)));

async function mount(text: string, streaming = false) {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { ChatMarkdown } = await import('../src/features/conversation/ChatMarkdown');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<ChatMarkdown text={text} streaming={streaming} id={`t${Math.random()}`} />));
  // the lazy chunk and the render are promises: let them settle
  for (let i = 0; i < 5; i++) await act(async () => void (await Bun.sleep(10)));
  return { host, done: () => act(async () => root.unmount()).then(() => host.remove()) };
}

describe('mermaid fences in a reply', () => {
  test('a closed fence draws as a picture with Code and Copy, and opens in the viewer', async () => {
    const { host, done } = await mount('Here:\n\n```mermaid\nflowchart LR\n  A[Phone] --> B{Hub}\n```\n');
    try {
      const fig = host.querySelector('[data-diagram="mermaid"]')!;
      expect(fig).not.toBeNull();
      // an <img>, never inline: the SVG's <style> and ids stay out of the page
      expect(fig.querySelector('[data-media] svg, style')).toBeNull();
      expect(imgSvg(fig.querySelector('img[alt="Diagram"]'))).toContain('<text>Phone</text>');
      expect((fig.querySelector('img') as HTMLImageElement).style.maxWidth).toBe('100px');
      expect(fig.querySelector('button[aria-pressed]')!.textContent).toBe('Code');
      expect(fig.querySelector('button[aria-label="Copy code"]')).not.toBeNull();
      expect(fig.querySelector('button[data-media][aria-label="Open diagram full size"]')).not.toBeNull();
      expect(host.querySelector('pre')).toBeNull();
    } finally {
      await done();
    }
  });

  test('bad syntax falls back to the code and one quiet line, and logs only a code', async () => {
    const { _clientLogState, _resetClientLog } = await import('../src/lib/clientLog');
    _resetClientLog();
    const { host, done } = await mount('```mermaid\nflowchart LR\n  Secret[Owner note] -->\n```\n');
    try {
      const q = _clientLogState().queue;
      expect(q.map((e) => [e.event, e.fields])).toEqual([['diagram.failed', { kind: 'mermaid', code: 'parse' }]]);
      expect(JSON.stringify(q)).not.toContain('Secret');
      const box = host.querySelector('[data-diagram="failed"]')!;
      expect(box).not.toBeNull();
      expect(box.querySelector('pre')!.textContent).toContain('Secret[Owner note] -->');
      expect(box.textContent).toContain('Could not draw this diagram');
      expect(box.querySelector('[data-media]')).toBeNull();
    } finally {
      await done();
    }
  });

  test('a fence still streaming stays code and is not drawn', async () => {
    const before = rendered.length;
    const { host, done } = await mount('```mermaid\nflowchart LR\n  X --> Y', true);
    try {
      expect(host.querySelector('[data-diagram]')).toBeNull();
      expect(host.querySelector('pre')!.textContent).toContain('X --> Y');
      expect(rendered.length).toBe(before);
    } finally {
      await done();
    }
  });

  test('with Draw diagrams in chat off it stays code', async () => {
    const { useUi } = await import('../src/store/ui');
    useUi.getState().set({ diagrams: false });
    const { host, done } = await mount('```mermaid\nflowchart LR\n  P --> Q\n```\n');
    try {
      expect(host.querySelector('[data-diagram]')).toBeNull();
      expect(host.querySelector('pre')!.textContent).toContain('P --> Q');
    } finally {
      useUi.getState().set({ diagrams: true });
      await done();
    }
  });
});

describe('diagramKind', () => {
  test('xml draws only when its first element is <svg>, after a declaration and comments', async () => {
    const { diagramKind } = await import('../src/features/conversation/Diagram');
    expect(diagramKind('xml', '<?xml version="1.0"?>\n<!-- a --><!-- b -->\n<svg viewBox="0 0 1 1"/>')).toBe('svg');
    expect(diagramKind('xml', '<root><svg/></root>')).toBeUndefined();
    expect(diagramKind('xml', '<!-- open <svg>')).toBeUndefined();
    expect(diagramKind('xml', '<!--' + '--><!--'.repeat(50_000))).toBeUndefined();
    expect(diagramKind('mermaid', '')).toBe('mermaid');
    expect(diagramKind('js', '<svg/>')).toBeUndefined();
  });

  test('an image gets the SVG namespace it needs', async () => {
    const { dataUrl, naturalWidth } = await import('../src/features/conversation/Diagram');
    expect(imgSvg({ getAttribute: () => dataUrl('<svg viewBox="0 0 8 4"><rect/></svg>') } as unknown as Element)).toStartWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox');
    expect(imgSvg({ getAttribute: () => dataUrl(FLOW_SVG) } as unknown as Element)).toBe(FLOW_SVG);
    expect(naturalWidth('<svg viewBox="0, 0, 640.5, 90" width="100%">')).toBe(640.5);
    expect(naturalWidth('<svg width="10">')).toBeUndefined();
  });
});

describe('svg fences in a reply', () => {
  const EVIL =
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10" onload="alert(1)"><script>alert(2)</script><style>@import url(https://evil.test/a.css);</style><foreignObject><div>x</div></foreignObject><image href="https://evil.test/p.png"/><a href="javascript:alert(3)"><rect id="r" width="5" height="5" fill="url(#g)" onclick="alert(4)" style="fill:url(https://evil.test/f)"/></a><use href="#r"/></svg>';

  test('cleanSvg keeps the drawing and strips script, handlers, foreignObject and outside URLs', async () => {
    const { cleanSvg } = await import('../src/lib/diagram');
    const out = cleanSvg(EVIL, win)!;
    expect(out).toStartWith('<svg');
    expect(out).toContain('<rect');
    expect(out).toContain('fill="url(#g)"');
    expect(out).toContain('href="#r"');
    for (const bad of ['<script', 'onload', 'onclick', 'foreignObject', 'evil.test', 'javascript:', '@import']) expect(out).not.toContain(bad);
    expect(cleanSvg('<b>not an svg</b>', win)).toBeNull();
  });

  test('an svg fence draws only its sanitised copy', async () => {
    const { host, done } = await mount('```svg\n' + EVIL + '\n```\n');
    try {
      const fig = host.querySelector('[data-diagram="svg"]')!;
      expect(fig).not.toBeNull();
      expect(fig.querySelector('[data-media] svg, style')).toBeNull();
      const svg = imgSvg(fig.querySelector('img[alt="Picture"]'));
      expect(svg).toContain('<rect');
      for (const bad of ['<script', 'foreignObject', 'evil.test', 'onload', 'onclick']) expect(svg).not.toContain(bad);
    } finally {
      await done();
    }
  });
});
