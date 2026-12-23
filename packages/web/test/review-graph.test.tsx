/**
 * The attack map (features/review/EvidenceGraph.tsx, graphModel.ts): the path
 * tree, endpoints with no finding, weaknesses, chains only where two findings
 * record the same word, no merged unknowns, id collisions kept apart, no
 * overlapping nodes, the draw limit, folds, filters, escaped text, and the map
 * and list as used (jsdom).
 *
 *   bun test packages/web/test/review-graph.test.tsx
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReviewRow, ReviewSurface } from '@conclave/core/client/review';
import { DRAW_LIMIT, buildGraph, chainsOf, clean, datasetKey, filterRows, heat, projectOf, related, sharedFixes, stateWords, weaknessOf, type EvNode } from '../src/features/review/graphModel';
import { busiest, layoutNetwork, markOf } from '../src/features/review/networkLayout';

let n = 0;
const row = (o: Partial<ReviewRow> = {}): ReviewRow => ({ id: `r${++n}`, sessionId: 's1', sessionTitle: 'Audit', device: 'madx', cwd: '/home/k/app', createdAt: n, title: `Finding ${n}`, state: 'confirmed', location: 'src/a.ts:1', summary: '', note: '', fix: '', revision: 1, ...o });
const surface = (...entries: string[]): ReviewSurface => ({ sessionId: 's1', device: 'madx', cwd: '/home/k/app', createdAt: 1, entries: entries.map((entry) => ({ entry, where: '' })) });
type Graph = ReturnType<typeof buildGraph>;
const kinds = (g: Graph, k: string) => g.nodes.filter((x) => x.kind === k);
const labels = (g: Graph, k: string) => kinds(g, k).map((x) => x.label);
const wires = (g: Graph, k: string) => g.edges.filter((e) => e.kind === k);

describe('attack map model', () => {
  test('files become one tree: the shared folder once, one node per file, a finding wired to its file', () => {
    const rows = [row({ location: 'src/a.ts:1' }), row({ location: 'src/a.ts:7', state: 'partial' }), row({ location: 'src/b.ts:9', state: 'refuted' })];
    const g = buildGraph(rows);
    expect(labels(g, 'project')).toEqual(['app']);
    expect(labels(g, 'asset')).toEqual(['src', 'a.ts', 'b.ts']);
    expect(kinds(g, 'asset').map((x) => x.rows.length)).toEqual([3, 2, 1]);
    expect(wires(g, 'on')).toHaveLength(3);
    expect(wires(g, 'chain')).toHaveLength(0);
    expect(stateWords(rows)).toBe('1 confirmed, 1 partial, 1 refuted');
  });

  test('routes: methods gather on one node, parameter names do not split it, and a finding sits on the route that reaches it', () => {
    const rows = [row({ entry: 'GET /api/orders/{id}', location: 'src/orders.ts:4' }), row({ entry: 'DELETE /api/orders/:orderId?x=1' }), row({ entry: 'GET https://k:pw@app.test/api/orders/42' })];
    const g = buildGraph(rows, { surface: [surface('GET /api/orders', 'POST /api/users')] });
    const order = kinds(g, 'asset').find((x) => x.sub === '/api/orders/{id}')!;
    expect(order).toMatchObject({ label: '/{id}', methods: ['DELETE', 'GET'], loc: 'Endpoint' });
    expect(order.rows).toHaveLength(2);
    // sign-in details in a recorded url are not drawn
    expect(g.nodes.map((x) => x.label + x.sub).join()).not.toContain('k:pw');
    expect(kinds(g, 'asset').some((x) => x.loc === 'Source')).toBe(false);
  });

  test('entry points with no finding are drawn, counted and can be hidden', () => {
    const at = { surface: [surface('GET /api/orders', 'GET /api/users', 'POST /login')] };
    const g = buildGraph([row({ entry: 'GET /api/orders' })], at);
    expect([g.places, g.quiet]).toEqual([3, 2]);
    expect(kinds(g, 'asset').map((x) => [x.sub, x.rows.length])).toEqual([['/api', 1], ['/api/orders', 1], ['/api/users', 0], ['/login', 0]]);
    expect(kinds(buildGraph([row({ entry: 'GET /api/orders' })], { ...at, hideQuiet: true }), 'asset').every((x) => x.rows.length)).toBe(true);
    // a hunt that has only mapped so far
    expect(kinds(buildGraph([], at), 'asset')).toHaveLength(4);
  });

  test('a chain needs one recorded word on both sides, in one project, and neither refuted', () => {
    const leak = row({ yields: 'id-disclosure' });
    const read = row({ needs: ['id-disclosure'] });
    const elsewhere = row({ needs: ['id-disclosure'], cwd: '/other' });
    const dead = row({ needs: ['id-disclosure'], state: 'refuted' });
    const other = row({ needs: ['file-read'] });
    expect(chainsOf([leak, read, elsewhere, dead, other])).toEqual([{ from: leak, to: read, word: 'id-disclosure' }]);
    // closed by the owner: nothing left to do, so it is drawn like a refuted one, under its own word
    const fixed = row({ needs: ['id-disclosure'], severity: 'high', status: 'fixed' });
    expect(chainsOf([leak, fixed])).toEqual([]);
    expect([heat([fixed]), heat([fixed, read])]).toEqual([undefined, 'hot']);
    const node = kinds(buildGraph([fixed]), 'finding')[0];
    expect(node.sub).toStartWith('fixed, ');
    expect(markOf(node)).toBe(markOf(kinds(buildGraph([dead]), 'finding')[0]));
    const second = row({ needs: ['id-disclosure'] });
    // the word is written once where the chains leave, not on every arrow
    expect(wires(buildGraph([leak, read, second]), 'chain').map((e) => e.label).filter(Boolean)).toEqual(['id-disclosure']);
  });

  test('a weakness is the recorded one, else one the title names, never a guess', () => {
    expect(weaknessOf({ title: 'CWE-79 in the title', cwe: 'CWE-639' })).toBe('CWE-639');
    expect(weaknessOf({ title: 'Reflected input (cwe-79)' })).toBe('CWE-79');
    expect(weaknessOf({ title: 'SQL injection' })).toBeUndefined();
    const g = buildGraph([row({ cwe: 'CWE-639' }), row({ cwe: 'CWE-639' }), row({ title: 'SQL injection' })]);
    expect(kinds(g, 'weakness').map((w) => [w.label, w.rows.length])).toEqual([['CWE-639', 2]]);
  });

  test('unknowns never merge: no folder, no device or no location stands alone', () => {
    const p1 = projectOf(row({ device: '', cwd: '', sessionId: 'x' }));
    const p2 = projectOf(row({ device: '', cwd: '', sessionId: 'y' }));
    const p3 = projectOf(row({ device: 'madx', cwd: '', sessionId: 'z' }));
    expect(new Set([p1.id, p2.id, p3.id]).size).toBe(3);
    expect(p3.sub).toBe('madx, no folder recorded');
    const g = buildGraph([row({ location: '' }), row({ location: '  ' }), row()]);
    // no location: wired to the project, no "unknown" place
    expect(labels(g, 'asset')).toEqual(['src/a.ts']);
    expect(wires(g, 'on').filter((e) => e.from === kinds(g, 'project')[0].id)).toHaveLength(2);
    expect(kinds(g, 'fix')).toHaveLength(0);
  });

  test('collisions: same id in two sessions, the same id twice, look-alike text, same folder on two devices', () => {
    const g = buildGraph([row({ id: 'dup' }), row({ id: 'dup' }), row({ id: 'dup', sessionId: 's2' }), row({ device: 'ipad' })]);
    const ids = g.nodes.map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(kinds(g, 'finding')).toHaveLength(4);
    expect(kinds(g, 'project')).toHaveLength(2);
    // text that looks like a separator cannot join two projects
    expect(projectOf(row({ device: 'a","b', cwd: 'c' })).id).not.toBe(projectOf(row({ device: 'a', cwd: 'b","c' })).id);
  });

  test('shortened labels do not merge different projects or places', () => {
    const prefix = 'long/'.repeat(110);
    const projects = [prefix + 'a', prefix + 'b', '/a  b', '/a b'].map((cwd) => row({ cwd }));
    expect(kinds(buildGraph(projects), 'project')).toHaveLength(4);
    const g = buildGraph(['a.ts', 'b.ts'].map((end) => row({ location: prefix + end, fix: prefix + end })));
    expect(kinds(g, 'asset').filter((x) => !x.folds)).toHaveLength(2);
    expect(kinds(g, 'fix')).toHaveLength(0);
  });

  test('a fix links findings only when the words match (spacing aside), never by similarity', () => {
    const rows = [row({ fix: 'Escape  output' }), row({ fix: 'Escape output' }), row({ fix: 'escape output' }), row({ fix: 'Escape outputs' }), row({ fix: 'Alone' })];
    expect([...sharedFixes(rows).keys()]).toEqual(['Escape output']);
    const fixes = kinds(buildGraph(rows), 'fix');
    expect(fixes.map((f) => [f.label, f.rows.length])).toEqual([['Escape output', 2]]);
  });

  test('no two nodes overlap and all sit inside the bounds', () => {
    const rows = Array.from({ length: 40 }, (_, i) => row({ cwd: `/p/${i % 4}`, location: i % 9 ? `lib/f${i % 7}.ts:${i}` : '', cwe: `CWE-${i % 6}`, fix: i % 3 ? `fix ${i % 5}` : '', state: (['confirmed', 'partial', 'refuted'] as const)[i % 3] }));
    const paths = buildGraph(rows, { surface: [surface('GET /a', 'GET /a/b', 'POST /c')] });
    for (const g of [paths, layoutNetwork(paths), layoutNetwork(paths, true)]) {
      expect(g.nodes.map((x) => x.id)).toEqual(paths.nodes.map((x) => x.id));
      for (const a of g.nodes) {
        expect(a.x).toBeGreaterThanOrEqual(0);
        expect(a.y).toBeGreaterThanOrEqual(0);
        expect(a.x + a.w).toBeLessThanOrEqual(g.bounds.w);
        expect(a.y + a.h).toBeLessThanOrEqual(g.bounds.h);
        for (const b of g.nodes) if (a !== b) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
      }
    }
    expect(buildGraph([])).toMatchObject({ nodes: [], edges: [], drawn: 0, omitted: 0 });
  });

  test('network: the same findings draw the same map, wide on a desk and tall on a phone, and the largest map stays quick', () => {
    const rows = Array.from({ length: 12 }, (_, i) => row({ entry: `GET /api/v2/r${i % 5}`, cwe: `CWE-${i % 4}`, severity: (['high', 'medium', 'low'] as const)[i % 3] }));
    const g = buildGraph(rows);
    const wide = layoutNetwork(g);
    expect(layoutNetwork(g)).toEqual(wide);
    expect(wide.bounds.w).toBeGreaterThan(wide.bounds.h);
    const tall = layoutNetwork(g, true);
    expect(tall.bounds.h / tall.bounds.w).toBeGreaterThan(wide.bounds.h / wide.bounds.w);
    const size = (s?: ReviewRow['severity']) => markOf(kinds(g, 'finding').find((x) => x.rows[0].severity === s)!);
    expect(size('high')).toBeGreaterThan(size('medium'));
    expect(size('medium')).toBeGreaterThan(size('low'));
    const big = buildGraph(Array.from({ length: DRAW_LIMIT }, (_, i) => row({ entry: `GET /api/${i % 40}/x${i}`, cwe: `CWE-${i % 60}` })), { folded: () => false });
    const t = performance.now();
    layoutNetwork(big);
    expect(performance.now() - t).toBeLessThan(1500);
  });

  test('a map too big for its frame opens where the most severe open findings are, not on refuted ones', () => {
    const at = (id: string, x: number, o: Partial<ReviewRow>) => ({ id, kind: 'finding', label: id, sub: '', rows: [row(o)], x, y: 0, w: 100, h: 60 }) as EvNode;
    const nodes = [
      ...Array.from({ length: 9 }, (_, i) => at(`no${i}`, i * 10, { state: 'refuted', severity: 'high' })),
      ...[0, 1, 2].map((i) => at(`low${i}`, 3000 + i * 110, { severity: 'low' })),
      ...[0, 1, 2].map((i) => at(`high${i}`, 6000 + i * 110, { severity: 'high' })),
    ];
    expect(busiest(nodes, 400, 300)?.id).toBe('high1');
    expect(busiest(nodes.slice(0, 9), 400, 300)).toBeUndefined();
  });

  test('large lists: at most the limit is drawn, the rest counted; a fold keeps its counts', () => {
    const rows = Array.from({ length: DRAW_LIMIT + 25 }, () => row());
    const g = buildGraph(rows, { folded: () => false });
    expect([g.drawn, g.omitted]).toEqual([DRAW_LIMIT, 25]);
    // newest first
    expect(kinds(g, 'finding')[0].rows[0].id).toBe(rows.at(-1)!.id);
    // a project on its own opens unfolded, however many it has: folded, the map is one mark
    expect(buildGraph(rows).drawn).toBe(DRAW_LIMIT);
    // beside another one, this many opens folded
    const folded = buildGraph([...rows, row({ cwd: '/other' })]);
    expect(folded.nodes).toHaveLength(2);
    expect(folded.nodes.every((n) => n.collapsed)).toBe(true);
    expect(folded.nodes.map((n) => n.rows.length).sort((a, b) => a - b)).toEqual([1, rows.length]);
  });

  test('filters by state and words', () => {
    const rows = [row({ title: 'SQL injection' }), row({ note: 'see LOGIN', state: 'partial' }), row({ entry: 'POST /login', state: 'weird' as ReviewRow['state'] })];
    expect(filterRows(rows, 'partial', '')).toEqual(rows.slice(1));
    expect(filterRows(rows, 'all', 'login')).toEqual(rows.slice(1));
    expect(filterRows(rows, 'confirmed', 'login')).toHaveLength(0);
  });

  test('a pick lights its own path: the finding, what it chains with, and nothing beside it', () => {
    const rows = [row({ title: 'Leak', entry: 'GET /search', yields: 'id-disclosure', cwe: 'CWE-200' }), row({ title: 'Read', entry: 'GET /orders', needs: ['id-disclosure'] }), row({ title: 'Apart', entry: 'POST /login', cwe: 'CWE-307' })];
    const g = buildGraph(rows);
    const lit = (label: string) => g.nodes.filter((x) => related(g, g.nodes.find((y) => y.label === label)!.id).has(x.id)).map((x) => x.label).sort();
    expect(lit('Leak')).toEqual(['/orders', '/search', 'CWE-200', 'Leak', 'Read', 'app']);
    expect(lit('CWE-307')).toEqual(['/login', 'Apart', 'CWE-307', 'app']);
    expect(lit('/login')).toEqual(['/login', 'Apart', 'CWE-307', 'app']);
    expect(lit('app')).toHaveLength(g.nodes.length);
    expect(related(g, undefined).size).toBe(0);
  });

  test('untrusted text: controls and direction overrides go, length is bounded; the dataset key ignores edits', () => {
    expect(clean('a\u202Egnp.exe\u0000\n b')).toBe('agnp.exe b');
    expect(clean(42)).toBe('');
    expect(clean('x'.repeat(900)).length).toBe(500);
    const rows = [row(), row()];
    expect(datasetKey(rows.map((r) => ({ ...r, note: 'edited', revision: 2 })))).toBe(datasetKey(rows));
    expect(datasetKey([rows[0]])).not.toBe(datasetKey(rows));
  });
});

describe('attack map rendered', () => {
  test('empty: a sentence, no canvas', async () => {
    const { EvidenceGraph } = await import('../src/features/review/EvidenceGraph');
    const html = renderToStaticMarkup(<EvidenceGraph rows={[]} onSelect={() => {}} />);
    expect(html).toContain('Nothing to map for this hunt yet');
    expect(html).not.toContain('react-flow');
  });
});

// ---------------------------------------------------------------------------
// jsdom: the map and the list as used
// ---------------------------------------------------------------------------

const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Element', 'DocumentFragment', 'matchMedia', 'IS_REACT_ACT_ENVIRONMENT', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'MutationObserver', 'ResizeObserver', 'DOMMatrixReadOnly', 'SVGElement', 'KeyboardEvent', 'MouseEvent'];
const saved: Record<string, unknown> = {};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let win: any;
let phone = false;

beforeAll(() => {
  win = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true }).window;
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) saved[k] = g[k];
  class Quiet {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  class Matrix {
    m22 = 1;
    constructor(t?: string) {
      const s = /scale\(([\d.]+)\)/.exec(t ?? '');
      if (s) this.m22 = Number(s[1]);
    }
  }
  win.DOMMatrixReadOnly = Matrix;
  win.matchMedia = (q: string) => ({ matches: phone && q.includes('max-width: 767px'), media: q, addEventListener() {}, removeEventListener() {} });
  Object.assign(g, {
    window: win,
    document: win.document,
    navigator: win.navigator,
    HTMLElement: win.HTMLElement,
    Node: win.Node,
    Element: win.Element,
    SVGElement: win.SVGElement,
    DocumentFragment: win.DocumentFragment,
    KeyboardEvent: win.KeyboardEvent,
    MouseEvent: win.MouseEvent,
    matchMedia: win.matchMedia,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    requestAnimationFrame: (f: () => void) => setTimeout(f, 0),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
    getComputedStyle: win.getComputedStyle.bind(win),
    MutationObserver: Quiet,
    ResizeObserver: Quiet,
    DOMMatrixReadOnly: Matrix,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
});

afterAll(async () => {
  await Bun.sleep(100);
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete g[k];
    else g[k] = saved[k];
  }
});

async function mount(rows: ReviewRow[], mapped?: ReviewSurface[]) {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { EvidenceGraph } = await import('../src/features/review/EvidenceGraph');
  const picked: ReviewRow[] = [];
  let cleared = 0;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const render = (rs: ReviewRow[]) => act(async () => root.render(<EvidenceGraph rows={rs} surface={mapped} onSelect={(r) => picked.push(r)} onClear={() => cleared++} />));
  await render(rows);
  const settle = () => act(async () => void (await Bun.sleep(80)));
  await settle();
  const click = async (el: Element | null | undefined) => {
    expect(el).toBeTruthy();
    await act(async () => void el!.dispatchEvent(new win.MouseEvent('click', { bubbles: true })));
  };
  const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === text || b.getAttribute('aria-label') === text);
  const node = (label: string) => [...host.querySelectorAll('.react-flow__node')].find((x) => x.getAttribute('aria-label')?.includes(label));
  const count = () => host.querySelectorAll('.react-flow__node').length;
  return { host, picked, cleared: () => cleared, render, settle, click, button, node, count, act, done: () => act(async () => root.unmount()).then(() => host.remove()) };
}

describe('attack map in use', () => {
  const hostile = '<img src=x onerror=alert(1)>';
  const rows = () => [row({ title: hostile, fix: 'Encode output', location: 'web/a.tsx:3' }), row({ title: 'Second', fix: 'Encode output', state: 'partial', location: 'web/b.tsx:8' }), row({ title: 'Other project', cwd: '/srv/api', state: 'refuted' })];

  test('map: a finding shows its state, severity, weakness and line; an untested endpoint says what it is not', async () => {
    const path = `${'packages/'.repeat(40)}src/profile.ts:72`;
    const m = await mount([row({ location: path, title: 'Profile display', severity: 'high', cwe: 'CWE-639' })], [surface('GET /profile')]);
    try {
      expect(m.host.querySelector('.net-node[data-kind="finding"]')!.textContent).toBe('Profile displayhigh, confirmed');
      expect(m.host.querySelector('.net-node[data-kind="weakness"]')!.textContent).toContain('CWE-639');
      await m.click(m.button('Paths'));
      await m.settle();
      const finding = m.host.querySelector('[data-kind="finding"]')!;
      for (const word of ['confirmed', 'high', 'CWE-639', 'profile.ts:72']) expect(finding.textContent).toContain(word);
      expect(finding.getAttribute('data-severity')).toBe('high');
      const quiet = m.host.querySelector('[data-quiet]')!;
      expect(quiet.textContent).toContain('GET');
      await m.click(quiet);
      expect(m.host.querySelector('[aria-label="Picked place"]')!.textContent).toContain('That does not mean it was tested or is safe.');
      expect(m.picked).toHaveLength(0);
      await m.click(m.button('Clear selection'));
      expect(m.host.querySelector('[aria-label="Picked place"]')).toBeNull();
      await m.click(finding);
      expect(m.host.querySelector('[aria-label="Picked finding"]')!.textContent).toContain(path);
    } finally {
      await m.done();
    }
  });

  test('map: nodes draw, untrusted text stays text, a finding opens its evidence, a place lists its findings and closes the open one', async () => {
    const data = rows();
    const m = await mount(data);
    try {
      expect(m.host.querySelector('[role="region"][aria-label="Attack map"]')).not.toBeNull();
      // 2 projects; web, a.tsx, b.tsx and src/a.ts; 3 findings; 1 shared fix
      expect(m.count()).toBe(2 + 4 + 3 + 1);
      expect(m.host.querySelector('img')).toBeNull();
      expect(m.host.textContent).toContain(hostile);
      await m.click(m.node(hostile));
      expect(m.picked.map((r) => r.id)).toEqual([data[0].id]);
      expect(m.cleared()).toBe(0);
      await m.click(m.node('Place: web/b.tsx'));
      expect(m.cleared()).toBe(1);
      const panel = m.host.querySelector('section[aria-label="Picked place"]')!;
      expect(panel.textContent).toContain('Second');
      // the rest dims; the pick and its path do not
      expect(m.host.querySelectorAll('.net-node.ev-dim').length).toBeGreaterThan(0);
      expect(m.node('Second')!.querySelector('.ev-dim')).toBeNull();
      await m.click(panel.querySelector('button'));
      expect(m.picked.at(-1)!.id).toBe(data[1].id);
      await m.act(async () => void m.host.firstElementChild!.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
      expect(m.host.querySelector('section[aria-label^="Picked"]')).toBeNull();
    } finally {
      await m.done();
    }
  });

  test('map: a chain is offered to test from both ends, never called proven', async () => {
    const data = [row({ title: 'Leak', yields: 'id-disclosure' }), row({ title: 'Read', needs: ['id-disclosure'], location: 'src/b.ts:2' })];
    const m = await mount(data);
    try {
      expect(m.host.textContent).toContain('1 chain to test');
      await m.click(m.node('Finding: Leak'));
      const chains = m.host.querySelector('ul[aria-label="Chains to test"]')!;
      expect(chains.textContent).toContain('This gives id-disclosure, which it needs');
      await m.click(chains.querySelector('button'));
      expect(m.picked.at(-1)!.id).toBe(data[1].id);
      await m.click(m.node('Finding: Read'));
      expect(m.host.querySelector('ul[aria-label="Chains to test"]')!.textContent).toContain('It gives id-disclosure, which this needs');
    } finally {
      await m.done();
    }
  });

  test('map: Enter on a focused node opens it; folds and filters redraw', async () => {
    const data = rows();
    const m = await mount(data);
    try {
      await m.act(async () => void m.node('Second')!.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
      expect(m.picked.at(-1)!.id).toBe(data[1].id);
      const before = m.count();
      // the network keeps its projects and folds the places round them, each with its count
      await m.click(m.button('Collapse all'));
      expect(m.count()).toBeLessThan(before);
      expect(m.node('Project: app')).toBeTruthy();
      expect(m.button('Expand web')!.textContent).toBe('+2');
      await m.click(m.button('Expand web'));
      expect(m.count()).toBe(before);
      await m.click(m.button('Paths'));
      await m.settle();
      await m.click(m.button('Collapse app'));
      await m.settle();
      expect(m.count()).toBeLessThan(before);
      expect(m.button('Expand app')!.getAttribute('aria-expanded')).toBe('false');
      await m.click(m.button('Expand all'));
      expect(m.count()).toBe(before);
      await m.click(m.button('Collapse all'));
      expect(m.count()).toBe(2);
      await m.click(m.button('Expand all'));
      await m.click([...m.host.querySelectorAll('[aria-label="Filter by state"] button')].find((b) => b.textContent?.startsWith('Refuted')));
      await m.settle();
      // the refuted row only: its project, file and finding
      expect(m.count()).toBe(3);
      for (const label of ['Zoom in', 'Zoom out', 'Fit all']) await m.click(m.button(label));
      await m.click(m.host.querySelector('button[title="Reset view"]'));
    } finally {
      await m.done();
    }
  });

  test('list: the same records nested, shared fixes said plainly, rows open evidence, no match offers a way back', async () => {
    const data = rows();
    const m = await mount(data);
    try {
      await m.click(m.button('List'));
      expect(m.host.querySelector('.react-flow')).toBeNull();
      expect(m.host.querySelector('section[aria-label="Project app"]')).not.toBeNull();
      expect(m.host.querySelector('section[aria-label="Project api"]')).not.toBeNull();
      const shared = m.host.querySelector('section[aria-label="Shared remediation"]')!;
      expect(shared.textContent).toContain('Encode output');
      expect(shared.textContent).toContain('Not a claim that the findings are related');
      await m.click(m.button('Open evidence: Other project, refuted'));
      expect(m.picked.at(-1)!.id).toBe(data[2].id);
      const input = m.host.querySelector('input[type="search"]') as HTMLInputElement;
      // React also follows the focused field's key events when a linkedom test loaded it first.
      Object.assign(input, { attachEvent() {}, detachEvent() {} });
      await m.act(async () => void input.focus());
      const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!;
      await m.act(async () => {
        setter.call(input, 'nothing like this');
        input.dispatchEvent(new win.Event('input', { bubbles: true }));
        input.dispatchEvent(new win.KeyboardEvent('keyup', { key: 's', bubbles: true }));
      });
      expect(m.host.textContent).toContain('Nothing matches these filters.');
      await m.click(m.button('Clear them'));
      expect(m.host.querySelectorAll('section[aria-label^="Project"]')).toHaveLength(2);
    } finally {
      await m.done();
    }
  });

  test('a new dataset opens fresh; edits to the same rows keep the view; big lists fold and page', async () => {
    const data = rows();
    const m = await mount(data);
    try {
      await m.click(m.button('List'));
      await m.render(data.map((r) => ({ ...r, note: 'edited', revision: 2 })));
      expect(m.host.querySelector('.react-flow')).toBeNull();
      const big = Array.from({ length: 230 }, (_, i) => row({ cwd: `/p/${i % 3}` }));
      await m.render(big);
      await m.settle();
      // fresh: back on the map, every project folded (over 60 rows)
      expect(m.count()).toBe(3);
      await m.click(m.button('Expand all'));
      await m.settle();
      expect(m.host.textContent).toContain(`The map draws the newest ${DRAW_LIMIT} findings; 80 more match.`);
      await m.click(m.button('Open the list'));
      expect(m.host.querySelectorAll('section[aria-label^="Project"] li')).toHaveLength(100);
      await m.click(m.button('Show 100 more of 130'));
      expect(m.host.querySelectorAll('section[aria-label^="Project"] li')).toHaveLength(200);
    } finally {
      await m.done();
    }
  });

  test('a phone opens on the list', async () => {
    phone = true;
    const m = await mount(rows());
    try {
      expect(m.host.querySelector('.react-flow')).toBeNull();
      expect(m.host.querySelector('[role="radio"][aria-checked="true"]')!.textContent).toBe('List');
    } finally {
      phone = false;
      await m.done();
    }
  });
});
