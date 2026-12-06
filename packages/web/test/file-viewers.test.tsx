/**
 * Updates from Jash: a viewer per file type (components/ui/FileView.tsx),
 * PDFs that open (the CSP's frame-src), the Wrap button on code and text
 * blocks (lib/wrap.ts, components/ui/Code.tsx), and Canvas leaving the app
 * sidebar alone with a block-library toggle of its own.
 *
 *   bun test packages/web/test/file-viewers.test.tsx
 */
import { beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { FileView, parseCsv, prettyJson, viewerFor } from '../src/components/ui/FileView';
import { mediaKind } from '../src/components/ui/ImageViewer';
import { CodeBlock } from '../src/components/ui/Code';
import { htmlLines } from '../src/lib/highlight';
import { setWrap, useWrapChoice, wrapKind, wraps } from '../src/lib/wrap';
import { CSP } from '../../server/src/static';

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage ??= { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };

const src = (p: string) => readFileSync(join(import.meta.dir, '../src', p), 'utf8');

describe('a viewer per file type', () => {
  test('by type, then by name', () => {
    expect(viewerFor('application/pdf', 'r.pdf')).toBe('pdf');
    expect(viewerFor('application/octet-stream', 'report.pdf')).toBe('pdf');
    expect(viewerFor('text/markdown', 'notes')).toBe('markdown');
    expect(viewerFor('text/plain', 'README.md')).toBe('markdown');
    expect(viewerFor('application/json', 'a')).toBe('json');
    expect(viewerFor('application/octet-stream', 'data.json')).toBe('json');
    expect(viewerFor('text/csv', 'a.csv')).toBe('csv');
    expect(viewerFor('text/plain', 'rows.tsv')).toBe('csv');
    expect(viewerFor('application/octet-stream', 'main.py')).toBe('code');
    expect(viewerFor('text/plain', 'notes.txt')).toBe('code');
    expect(viewerFor('image/png', 'a.png')).toBe('image');
    expect(viewerFor('video/mp4', 'a.mp4')).toBe('video');
    expect(viewerFor('application/zip', 'a.zip')).toBe('other');
  });

  test('the media viewer keeps pictures, video, audio and PDF, and sends the rest to the file view', () => {
    expect(mediaKind('image/png', 'a.png')).toBe('image');
    expect(mediaKind('application/octet-stream', 'report.pdf')).toBe('pdf');
    expect(mediaKind('text/csv', 'a.csv')).toBe('text');
    expect(mediaKind('text/markdown', 'a.md')).toBe('text');
    expect(mediaKind('application/zip', 'a.zip')).toBe('other');
  });

  test('markdown opens rendered with a Source toggle', () => {
    const html = renderToStaticMarkup(<FileView text={'# Plan\n\n- one'} name="plan.md" mediaType="text/markdown" />);
    expect(html).toContain('data-markdown-view');
    expect(html).toContain('<h1>Plan</h1>');
    expect(html).toContain('Rendered');
    expect(html).toContain('Source');
  });

  test('JSON is pretty, CSV a table, code numbered and highlighted', () => {
    expect(prettyJson('{"a":[1,2]}')).toBe('{\n  "a": [\n    1,\n    2\n  ]\n}');
    expect(prettyJson('{oops')).toBe('{oops');
    expect(parseCsv('a,b\n"x, y","say ""hi"""\r\n1,2')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['1', '2'],
    ]);
    const table = renderToStaticMarkup(<FileView text={'name,size\nalpha,1'} name="a.csv" mediaType="text/csv" />);
    expect(table).toContain('data-csv-table');
    expect(table).toContain('<th');
    expect(table).toContain('alpha');
    const code = renderToStaticMarkup(<FileView text={'const a = 1;\nconst b = 2;'} name="a.ts" mediaType="text/plain" />);
    expect(code).toContain('hljs');
    expect(code).toContain('Wrap lines');
    expect(code).toContain('>2</span>');
  });

  test('file text is never HTML, highlighted or not', () => {
    const evil = '<img src=x onerror=alert(1)>';
    for (const name of ['a.ts', 'a.unknownext']) expect(renderToStaticMarkup(<FileView text={evil} name={name} mediaType="text/plain" />)).not.toContain('<img');
  });

  test('a span over several lines is closed and reopened per line', () => {
    expect(htmlLines('<span class="c">/* a\nb */</span> x')).toEqual(['<span class="c">/* a</span>', '<span class="c">b */</span> x']);
  });
});

describe('PDFs open', () => {
  test('the app page lets a blob: PDF load in the viewer frame', () => {
    expect(CSP).toContain("frame-src 'self' blob:");
    expect(CSP).toContain("object-src 'none'");
  });
});

describe('wrap', () => {
  beforeEach(() => {
    localStorage.removeItem('conclave.wrap');
    useWrapChoice.setState({ prose: undefined, code: undefined });
  });

  test('prose wraps by default, code does not', () => {
    for (const l of [undefined, 'text', 'markdown', 'md', 'email', 'letter']) expect(wraps({}, wrapKind(l))).toBe(true);
    for (const l of ['ts', 'python', 'bash', 'json']) expect(wraps({}, wrapKind(l))).toBe(false);
  });

  test('the choice is kept per kind in localStorage', () => {
    setWrap('code', true);
    expect(JSON.parse(localStorage.getItem('conclave.wrap')!)).toEqual({ code: true });
    expect(wraps(useWrapChoice.getState(), 'code')).toBe(true);
    expect(wraps(useWrapChoice.getState(), 'prose')).toBe(true);
    setWrap('prose', false);
    expect(wraps(useWrapChoice.getState(), 'prose')).toBe(false);
  });

  test('blocks show Wrap next to Copy and break long strings when wrapped', () => {
    const prose = renderToStaticMarkup(<CodeBlock code={'x'.repeat(300)} title="text" />);
    expect(prose).toContain('aria-label="Wrap lines"');
    expect(prose).toContain('aria-pressed="true"');
    expect(prose).toContain('[overflow-wrap:anywhere]');
    const ts = renderToStaticMarkup(<CodeBlock code="const a = 1;" lang="ts" />);
    expect(ts).toContain('aria-pressed="false"');
    expect(ts).not.toContain('[overflow-wrap:anywhere]');
  });
});

describe('Canvas and the sidebar', () => {
  test('opening a file never folds the app sidebar', () => {
    const page = src('features/canvas/CanvasPage.tsx');
    expect(page).not.toContain('railOpen');
    expect(page).not.toContain('PanelLeft');
  });

  test('the block library has its own icon and words', () => {
    const page = src('features/canvas/CanvasPage.tsx');
    expect(page).toContain('<Blocks ');
    expect(page).toContain("'Hide blocks' : 'Show blocks'");
  });
});
