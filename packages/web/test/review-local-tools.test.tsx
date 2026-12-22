/**
 * Local tools in the review desk (features/review/LocalTools.tsx): Convert
 * and Look up (their logic is in codec.test.ts), JSON formatter, time / Unix
 * converter and side-by-side diff. Pure helpers are checked for caps and
 * errors; the dialog is rendered into linkedom like
 * attached-image-viewer.test.tsx, with network, storage and clipboard watched.
 *
 *   bun test packages/web/test/review-local-tools.test.tsx
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { OPS } from '../src/features/review/codec';
import { DIFF_MAX_CHARS, DIFF_MAX_LINES, JSON_MAX_CHARS, TIME_MAX_CHARS, convertTime, formatJson, sideBySide } from '../src/features/review/LocalTools';

describe('formatJson', () => {
  test('formats and minifies', () => {
    expect(formatJson('{"a":[1,2],"b":null}')).toEqual({ ok: true, value: '{\n  "a": [\n    1,\n    2\n  ],\n  "b": null\n}' });
    expect(formatJson('{ "a" : 1 }', 0)).toEqual({ ok: true, value: '{"a":1}' });
  });
  test('empty, invalid and over the cap are errors, and nothing is executed', () => {
    expect(formatJson('  ').ok).toBe(false);
    const bad = formatJson('{a:1}');
    expect(bad.ok === false && bad.error.startsWith('Not valid JSON')).toBe(true);
    const g = globalThis as Record<string, unknown>;
    g.__ranLocalTools = false;
    expect(formatJson('globalThis.__ranLocalTools = true').ok).toBe(false);
    expect(g.__ranLocalTools).toBe(false);
    delete g.__ranLocalTools;
    const big = formatJson(`"${'x'.repeat(JSON_MAX_CHARS)}"`);
    expect(big.ok === false && big.error.startsWith('Too long')).toBe(true);
    expect(formatJson(`"${'x'.repeat(JSON_MAX_CHARS - 2)}"`).ok).toBe(true);
  });
});

describe('convertTime', () => {
  test('seconds, milliseconds and ISO dates', () => {
    const s = convertTime('1700000000');
    expect(s.ok && s.value.iso).toBe('2023-11-14T22:13:20.000Z');
    const ms = convertTime('1700000000123');
    expect(ms.ok && [ms.value.seconds, ms.value.millis]).toEqual([1700000000, 1700000000123]);
    const iso = convertTime(' 2026-01-31T12:00:00Z ');
    expect(iso.ok && iso.value.seconds).toBe(1769860800);
    expect(convertTime('0').ok && (convertTime('0') as { value: { iso: string } }).value.iso).toBe('1970-01-01T00:00:00.000Z');
  });
  test('garbage, out of range and over the cap are errors', () => {
    expect(convertTime('').ok).toBe(false);
    expect(convertTime('not a date').ok).toBe(false);
    expect(convertTime('99999999999999999999').ok).toBe(false);
    expect(convertTime('1'.repeat(TIME_MAX_CHARS + 1)).ok).toBe(false);
  });
});

describe('sideBySide', () => {
  test('pairs changed lines and keeps numbers per side', () => {
    const r = sideBySide('a\nb\nc', 'a\nB\nc\nd');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.map((x) => x.kind)).toEqual(['same', 'changed', 'same', 'added']);
    expect(r.value[1]).toEqual({ kind: 'changed', left: { no: 2, text: 'b' }, right: { no: 2, text: 'B' } });
    expect(r.value[3]).toEqual({ kind: 'added', left: undefined, right: { no: 4, text: 'd' } });
    const del = sideBySide('x\ny', 'x');
    expect(del.ok && del.value[1]).toEqual({ kind: 'removed', left: { no: 2, text: 'y' }, right: undefined });
  });
  test('identical text has no changes; text is never interpreted as HTML', () => {
    const same = sideBySide('<img src=x onerror=alert(1)>', '<img src=x onerror=alert(1)>');
    expect(same.ok && same.value.every((x) => x.kind === 'same')).toBe(true);
  });
  test('caps on characters and lines', () => {
    const chars = sideBySide('x'.repeat(DIFF_MAX_CHARS + 1), '');
    expect(chars.ok === false && chars.error.startsWith('Too long')).toBe(true);
    const lines = sideBySide('', Array(DIFF_MAX_LINES + 1).fill('l').join('\n'));
    expect(lines.ok === false && lines.error.startsWith('Too many lines')).toBe(true);
    expect(sideBySide(Array(DIFF_MAX_LINES).fill('a').join('\n'), Array(DIFF_MAX_LINES).fill('b').join('\n')).ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The dialog
// ---------------------------------------------------------------------------

const saved: Record<string, unknown> = {};
const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'matchMedia', 'IS_REACT_ACT_ENVIRONMENT', 'localStorage', 'sessionStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'];
class Quiet {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
// what the tools must never touch
const touched: string[] = [];
const trip = (name: string) =>
  function () {
    touched.push(name);
    throw new Error(`${name} used`);
  };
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
  g.navigator = Object.assign(win.navigator, { clipboard: { readText: trip('clipboard.readText'), read: trip('clipboard.read'), writeText: trip('clipboard.writeText') }, sendBeacon: trip('sendBeacon') });
  g.HTMLElement = win.HTMLElement;
  g.Node = win.Node;
  g.matchMedia = win.matchMedia;
  const store = { getItem: () => null, setItem: trip('storage.setItem'), removeItem() {} };
  g.localStorage = store;
  g.sessionStorage = store;
  g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.getComputedStyle = () => ({ getPropertyValue: () => '', lineHeight: '' });
  g.MutationObserver = Quiet;
  g.ResizeObserver = Quiet;
  g.IntersectionObserver = Quiet;
  g.fetch = trip('fetch');
  g.XMLHttpRequest = trip('XMLHttpRequest');
  g.WebSocket = trip('WebSocket');
  g.EventSource = trip('EventSource');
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

describe('the Local tools dialog', () => {
  test('opens from a labelled button, runs each tool, clears on close and on a new session, touches no network, storage or clipboard', async () => {
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const { LocalTools } = await import('../src/features/review/LocalTools');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const dialog = () => document.body.querySelector('[role="dialog"]');
    const buttons = (scope: ParentNode) => [...scope.querySelectorAll('button')];
    const byText = (t: string) => buttons(dialog()!).find((b) => b.textContent === t)!;
    const click = (el: Element) => act(async () => void el.dispatchEvent(new win.Event('click', { bubbles: true, cancelable: true })));
    const field = (label: string) => dialog()!.querySelector(`[aria-label="${label}"]`) as HTMLTextAreaElement;
    // under linkedom React can drop the first input after mount (meetings-panel-fixes.test.tsx): type a throwaway value first, then the real one
    const type = async (label: string, text: string) => {
      const el = field(label);
      Object.assign(el, { attachEvent() {}, detachEvent() {} });
      await act(async () => void el.dispatchEvent(new win.Event('focusin', { bubbles: true })));
      for (const v of [text + ' ', text])
        await act(async () => {
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, v);
          el.dispatchEvent(new win.Event('input', { bubbles: true }));
          el.dispatchEvent(new win.Event('keyup', { bubbles: true }));
        });
    };
    const render = (key: string) => act(async () => root.render(<LocalTools sessionKey={key} />));
    await render('s1');
    try {
      const opener = buttons(host).find((b) => b.textContent === 'Local tools')!;
      expect(opener).toBeDefined();
      expect(opener.querySelector('svg')).not.toBeNull();
      expect(dialog()).toBeNull();

      await click(opener);
      expect(dialog()!.getAttribute('aria-label')).toBe('Local tools');

      expect([...dialog()!.querySelectorAll('[role="radio"]')].map((b) => b.textContent)).toEqual(['Convert', 'Look up', 'JSON', 'Time', 'Diff']);

      // Convert: opens on automatic and keeps every manual operation
      const select = field('Operation') as unknown as HTMLSelectElement;
      const options = [...select.querySelectorAll('option')];
      expect(options.map((o) => o.textContent)).toEqual(['Detect automatically', ...OPS.map((o) => o.label)]);
      expect(options.filter((o) => o.selected || o.hasAttribute('selected')).map((o) => o.value)).toEqual(['auto']);
      const pick = (value: string) =>
        act(async () => {
          for (const o of options) {
            if (o.value === value) o.setAttribute('selected', '');
            else o.removeAttribute('selected');
          }
          select.dispatchEvent(new win.Event('change', { bubbles: true }));
        });
      // detection is async (decompression streams)
      const settle = (ms = 30) => act(async () => void (await Bun.sleep(ms)));
      const stepLine = () => dialog()!.querySelector('[aria-label="Decode steps"]');

      // runs as you type
      await type('Text to convert', '4pyTIG9r');
      await settle();
      expect(field('Converted text').textContent).toBe('✓ ok');
      expect(stepLine()!.textContent).toBe('Base64 decode');
      expect(byText('Copy')).toBeDefined();

      // several layers: each name is a button that shows that layer
      await type('Text to convert', encodeURIComponent(gzipSync('{"a":1}').toString('base64')));
      await settle();
      expect(stepLine()!.textContent).toBe('URL decode, Base64 decode, Gzip decompress, JSON');
      const pressed = () => buttons(stepLine()!).map((b) => b.getAttribute('aria-pressed'));
      expect(pressed()).toEqual(['false', 'false', 'false', 'true']);
      expect(field('Converted text').textContent).toBe('{\n  "a": 1\n}');
      await click(byText('Gzip decompress'));
      expect(pressed()).toEqual(['false', 'false', 'true', 'false']);
      expect(field('Converted text').textContent).toBe('{"a":1}');

      await type('Text to convert', 'password');
      await settle();
      expect(dialog()!.textContent).toContain('No encoding recognised. Pick one above to force it.');
      expect(stepLine()).toBeNull();
      expect(field('Converted text')).toBeNull();

      // a slow older result never replaces a newer one
      const Real = globalThis.DecompressionStream;
      let slow = 0;
      globalThis.DecompressionStream = class {
        readable: ReadableStream;
        writable: WritableStream;
        constructor(format: ConstructorParameters<typeof Real>[0]) {
          slow++;
          const real = new Real(format);
          this.writable = real.writable;
          this.readable = (real.readable as ReadableStream).pipeThrough(new TransformStream({ transform: async (c, out) => (await Bun.sleep(100), out.enqueue(c)) }));
        }
      } as unknown as typeof Real;
      try {
        await type('Text to convert', gzipSync('stale value').toString('base64'));
        await type('Text to convert', 'aGk=');
        await settle(300);
      } finally {
        globalThis.DecompressionStream = Real;
      }
      expect(slow).toBeGreaterThan(0);
      expect(field('Converted text').textContent).toBe('hi');
      expect(stepLine()!.textContent).toBe('Base64 decode');

      // a manual operation says why when it cannot
      await pick('base64-decode');
      await type('Text to convert', '***');
      expect(dialog()!.querySelector('[role="alert"]')!.textContent).toStartWith('Could not read it');
      expect(field('Converted text')).toBeNull();
      await type('Text to convert', 'aGk=');
      await pick('auto');

      // Look up: links only, each in a new tab with no referrer
      await click(byText('Look up'));
      await type('Value to look up', 'CVE-2021-44228');
      const found = dialog()!.querySelector('[aria-label="Lookup links"]')!;
      expect(found.querySelector('h3')!.textContent).toBe('CVE');
      expect(found.textContent).toContain('Opening a link sends that value to the site.');
      const links = [...dialog()!.querySelectorAll('a')];
      expect(links.map((a) => a.getAttribute('href'))).toContain('https://nvd.nist.gov/vuln/detail/CVE-2021-44228');
      for (const a of links) expect([a.getAttribute('target'), a.getAttribute('rel')]).toEqual(['_blank', 'noopener noreferrer']);
      for (const g of ['Tools and lists', 'Practice', 'Reports and write-ups']) expect(dialog()!.querySelector(`section[aria-label="${g}"] a`)).not.toBeNull();

      // JSON: an error, then a format
      await click(byText('JSON'));
      await type('JSON input', '{bad');
      await click(byText('Format'));
      expect(dialog()!.querySelector('[role="alert"]')!.textContent).toStartWith('Not valid JSON');
      await type('JSON input', '{"a":1}');
      await click(byText('Format'));
      expect(field('JSON output').textContent).toBe('{\n  "a": 1\n}');

      // Time
      await click(byText('Time'));
      await type('Time input', '1700000000');
      expect(dialog()!.querySelector('[aria-label="Converted time"]')!.textContent).toContain('2023-11-14T22:13:20.000Z');

      // Diff: markup stays text
      await click(byText('Diff'));
      await type('Original text', 'same\n<b>old</b>');
      await type('Changed text', 'same\nnew');
      await click(byText('Compare'));
      const table = dialog()!.querySelector('[aria-label="Differences"]')!;
      expect([...table.querySelectorAll('tr')].map((r) => r.getAttribute('data-kind'))).toEqual(['same', 'changed']);
      expect(table.textContent).toContain('<b>old</b>');
      expect(table.querySelector('b')).toBeNull();

      // closing drops everything
      await click(dialog()!.querySelector('[data-close]')!);
      await act(async () => void (await Bun.sleep(250)));
      expect(dialog()).toBeNull();
      await click(opener);
      expect(field('JSON input').value).toBe('');
      expect(dialog()!.querySelector('[aria-label="JSON output"]')).toBeNull();
      expect(field('Original text').value).toBe('');
      expect(field('Converted text')).toBeNull();
      expect(dialog()!.querySelector('[aria-label="Lookup links"]')).toBeNull();

      // a new session closes and clears too
      await type('JSON input', '[1]');
      await render('s2');
      await act(async () => void (await Bun.sleep(250)));
      expect(dialog()).toBeNull();
      await click(opener);
      expect(field('JSON input').value).toBe('');

      expect(touched).toEqual([]);
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
    expect(dialog()).toBeNull();
  });
});
