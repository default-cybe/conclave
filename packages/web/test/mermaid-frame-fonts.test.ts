/**
 * public/mermaid-frame.js on WebKitGTK: SVG text in a family that resolves to
 * no drawable font measures 0x0, and mermaid (which always measures
 * sans-serif) threw "svg element not in render tree". The frame now measures
 * such text in a family that draws and puts that family first.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';

const SRC = readFileSync(new URL('../public/mermaid-frame.js', import.meta.url), 'utf8');

/** A frame where only "Liberation Sans" draws, like a host whose sans-serif is broken for WebKit. */
function frame(fail?: Error & { hash?: unknown }) {
  const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'outside-only' });
  const w = dom.window as unknown as Window & typeof globalThis & { eval: (s: string) => void; mermaid: unknown };
  const fam = (el: Element) => (el as SVGElement).style.fontFamily || el.getAttribute('font-family') || '';
  w.SVGElement.prototype.getBBox = function (this: Element) {
    const width = /^"?Liberation Sans/.test(fam(this)) ? 10 : 0;
    return { x: 0, y: 0, width, height: width ? 12 : 0 } as DOMRect;
  };
  let config: { fontFamily?: string } = {};
  w.mermaid = {
    initialize: (c: typeof config) => (config = c),
    // mermaid's calculateTextDimensions: measure in sans-serif, throw on 0x0
    render: async () => {
      if (fail) throw fail;
      const ns = 'http://www.w3.org/2000/svg';
      const t = w.document.createElementNS(ns, 'text');
      t.setAttribute('font-family', 'sans-serif');
      t.textContent = 'Phone';
      w.document.body.appendChild(w.document.createElementNS(ns, 'svg')).appendChild(t);
      const b = (t as SVGTextElement).getBBox();
      if (b.width === 0 && b.height === 0) throw new Error('svg element not in render tree');
      return { svg: `<svg font="${config.fontFamily}"/>` };
    },
  };
  const replies: Array<Record<string, unknown>> = [];
  const parent = { postMessage: (r: Record<string, unknown>) => replies.push(r) };
  Object.defineProperty(w, 'parent', { value: parent });
  // jsdom's <text> is a plain SVGElement; in a browser getBBox sits on SVGGraphicsElement
  Object.defineProperty(w, 'SVGGraphicsElement', { value: w.SVGElement });
  w.eval(SRC);
  const draw = async (font: string) => {
    w.dispatchEvent(new w.MessageEvent('message', { data: { id: 1, src: 'flowchart LR\n A --> B', dark: true, font }, source: parent as unknown as Window }));
    await new Promise((r) => setTimeout(r, 10));
    return replies.at(-1);
  };
  return { draw, replies };
}

describe('mermaid frame fonts', () => {
  test('a diagram draws when the requested fonts measure 0x0, with a family that draws first', async () => {
    const f = frame();
    expect(f.replies[0]).toEqual({ ready: true });
    const r = await f.draw('Mona Sans Variable, system-ui, sans-serif');
    expect(r?.error).toBeUndefined();
    expect(String(r?.svg)).toContain('font="Liberation Sans, Mona Sans Variable, system-ui, sans-serif"');
  });

  test('a font stack that draws is left as it is', async () => {
    const r = await frame().draw('Liberation Sans, sans-serif');
    expect(String(r?.svg)).toContain('font="Liberation Sans, sans-serif"');
  });

  test('a failure answers with a code only: mermaid quotes the fence in its parse errors', async () => {
    const parse = Object.assign(new Error('Parse error on line 2:\n...Owner secret -->\n----^\nExpecting NODE_STRING'), { hash: { line: 1 } });
    const r = await frame(parse).draw('sans-serif');
    expect(r).toEqual({ id: 1, error: 'parse' });
    expect(await frame(new Error('svg element not in render tree Owner secret')).draw('sans-serif')).toEqual({ id: 1, error: 'layout' });
  });
});
