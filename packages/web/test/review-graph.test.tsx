/**
 * The evidence map (features/review/EvidenceGraph.tsx, graphModel.ts): only
 * recorded links, no merged unknowns, id collisions kept apart, shared fixes
 * by exact words, no overlapping nodes, the draw limit, folds, filters,
 * escaped text, and the map and list as used (jsdom).
 *
 *   bun test packages/web/test/review-graph.test.tsx
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReviewRow } from '@conclave/core/client';
import { DRAW_LIMIT, NODE_H, NODE_W, buildGraph, clean, datasetKey, filterRows, neighbours, projectOf, sharedFixes, stateWords } from '../src/features/review/graphModel';

let n = 0;
const row = (o: Partial<ReviewRow> = {}): ReviewRow => ({ id: `r${++n}`, sessionId: 's1', sessionTitle: 'Audit', device: 'madx', cwd: '/home/k/app', createdAt: n, title: `Finding ${n}`, state: 'confirmed', location: 'src/a.ts:1', summary: '', note: '', fix: '', revision: 1, ...o });
const kinds = (g: ReturnType<typeof buildGraph>, k: string) => g.nodes.filter((x) => x.kind === k);
const NONE = new Set<string>();

describe('evidence map model', () => {
  test('project, location, finding: one node each, wired only as recorded', () => {
    const a = row({ location: 'src/a.ts:1' });
    const b = row({ location: 'src/a.ts:1', state: 'partial' });
    const c = row({ location: 'src/b.ts:9', state: 'refuted' });
    const g = buildGraph([a, b, c], NONE);
    expect(kinds(g, 'project')).toHaveLength(1);
    expect(kinds(g, 'asset').map((x) => x.label).sort()).toEqual(['src/a.ts:1', 'src/b.ts:9']);
    expect(kinds(g, 'finding')).toHaveLength(3);
    const findings = new Set(kinds(g, 'finding').map((x) => x.id));
    // findings never wire to each other
    expect(g.edges.some((e) => findings.has(e.from) && findings.has(e.to))).toBe(false);
    expect(g.edges).toHaveLength(2 + 3);
    expect(stateWords([a, b, c])).toBe('1 confirmed, 1 partial, 1 refuted');
  });

  test('unknowns never merge: no folder, no device or no location stands alone', () => {
    const p1 = projectOf(row({ device: '', cwd: '', sessionId: 'x' }));
    const p2 = projectOf(row({ device: '', cwd: '', sessionId: 'y' }));
    const p3 = projectOf(row({ device: 'madx', cwd: '', sessionId: 'z' }));
    expect(new Set([p1.id, p2.id, p3.id]).size).toBe(3);
    expect(p3.sub).toBe('madx, no folder recorded');
    const g = buildGraph([row({ location: '' }), row({ location: '  ' }), row({ fix: '' }), row({ fix: '' })], NONE);
    // no location: wired to the project, no "unknown" location node; no fix: no node
    expect(kinds(g, 'asset').map((x) => x.label)).toEqual(['src/a.ts:1']);
    expect(kinds(g, 'fix')).toHaveLength(0);
    const proj = kinds(g, 'project')[0];
    expect(g.edges.filter((e) => e.from === proj.id && e.to.startsWith('finding:'))).toHaveLength(2);
  });

  test('collisions: same id in two sessions, the same id twice, look-alike text, same folder on two devices', () => {
    const g = buildGraph([row({ id: 'dup' }), row({ id: 'dup' }), row({ id: 'dup', sessionId: 's2' }), row({ device: 'ipad' })], NONE);
    const ids = g.nodes.map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(kinds(g, 'finding')).toHaveLength(4);
    expect(kinds(g, 'project')).toHaveLength(2);
    // text that looks like a separator cannot join two projects
    expect(projectOf(row({ device: 'a","b', cwd: 'c' })).id).not.toBe(projectOf(row({ device: 'a', cwd: 'b","c' })).id);
  });

  test('shortened labels do not merge different projects, locations or fixes', () => {
    const prefix = 'long/'.repeat(110);
    const projects = [prefix + 'a', prefix + 'b', '/a  b', '/a b'].map((cwd) => row({ cwd }));
    expect(kinds(buildGraph(projects, NONE), 'project')).toHaveLength(4);
    const rows = ['a', 'b'].map((end) => row({ location: prefix + end, fix: prefix + end }));
    const g = buildGraph(rows, NONE);
    expect(kinds(g, 'asset')).toHaveLength(2);
    expect(kinds(g, 'fix')).toHaveLength(0);
  });

  test('a fix links findings only when the words match (spacing aside), never by similarity', () => {
    const rows = [row({ fix: 'Escape  output' }), row({ fix: 'Escape output' }), row({ fix: 'escape output' }), row({ fix: 'Escape outputs' }), row({ fix: 'Alone' })];
    const shared = sharedFixes(rows);
    expect([...shared.keys()]).toEqual(['Escape output']);
    const g = buildGraph(rows, NONE);
    const fixes = kinds(g, 'fix');
    expect(fixes.map((f) => [f.label, f.rows.length])).toEqual([['Escape output', 2]]);
    expect(g.edges.filter((e) => e.to === fixes[0].id)).toHaveLength(2);
  });

  test('no two nodes overlap and all sit inside the bounds', () => {
    const rows = Array.from({ length: 40 }, (_, i) => row({ cwd: `/p/${i % 4}`, location: `f${i % 7}`, fix: i % 3 ? `fix ${i % 5}` : '', state: (['confirmed', 'partial', 'refuted'] as const)[i % 3] }));
    const g = buildGraph(rows, NONE);
    for (const a of g.nodes) {
      expect(a.x).toBeGreaterThanOrEqual(0);
      expect(a.y).toBeGreaterThanOrEqual(0);
      expect(a.x + NODE_W).toBeLessThanOrEqual(g.bounds.w);
      expect(a.y + NODE_H).toBeLessThanOrEqual(g.bounds.h);
      for (const b of g.nodes) if (a !== b && a.x === b.x) expect(Math.abs(a.y - b.y)).toBeGreaterThanOrEqual(NODE_H);
    }
    expect(buildGraph([], NONE)).toMatchObject({ nodes: [], edges: [], drawn: 0, omitted: 0 });
  });

  test('large lists: at most the limit is drawn, the rest counted; a fold hides a project', () => {
    const rows = Array.from({ length: DRAW_LIMIT + 25 }, () => row());
    const g = buildGraph(rows, NONE);
    expect(g.drawn).toBe(DRAW_LIMIT);
    expect(g.omitted).toBe(25);
    // newest first
    expect(kinds(g, 'finding')[0].rows[0].id).toBe(rows.at(-1)!.id);
    const folded = buildGraph(rows, new Set([kinds(g, 'project')[0].id]));
    expect(folded.drawn).toBe(0);
    expect(folded.nodes).toHaveLength(1);
    expect(folded.nodes[0]).toMatchObject({ collapsed: true });
    expect(folded.nodes[0].rows).toHaveLength(rows.length);
  });

  test('filters by state and words; a pick lights one wire away', () => {
    const rows = [row({ title: 'SQL injection', state: 'confirmed' }), row({ note: 'see LOGIN', state: 'partial' }), row({ state: 'weird' as ReviewRow['state'] })];
    expect(filterRows(rows, 'partial', '').map((r) => r.note)).toEqual(['see LOGIN', '']);
    expect(filterRows(rows, 'all', 'login')).toHaveLength(1);
    expect(filterRows(rows, 'confirmed', 'login')).toHaveLength(0);
    const g = buildGraph(rows, NONE);
    const f = kinds(g, 'finding')[0];
    const lit = neighbours(g, f.id);
    expect(lit.has(f.id)).toBe(true);
    expect([...lit].filter((id) => id.startsWith('finding:'))).toEqual([f.id]);
    expect(neighbours(g, undefined).size).toBe(0);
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

describe('evidence map rendered', () => {
  test('empty: a sentence, no canvas', async () => {
    const { EvidenceGraph } = await import('../src/features/review/EvidenceGraph');
    const html = renderToStaticMarkup(<EvidenceGraph rows={[]} onSelect={() => {}} />);
    expect(html).toContain('No documented review records to map yet');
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

async function mount(rows: ReviewRow[]) {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { EvidenceGraph } = await import('../src/features/review/EvidenceGraph');
  const picked: ReviewRow[] = [];
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const render = (rs: ReviewRow[]) => act(async () => root.render(<EvidenceGraph rows={rs} onSelect={(r) => picked.push(r)} />));
  await render(rows);
  const settle = () => act(async () => void (await Bun.sleep(80)));
  await settle();
  const click = async (el: Element | null | undefined) => {
    expect(el).toBeTruthy();
    await act(async () => void el!.dispatchEvent(new win.MouseEvent('click', { bubbles: true })));
  };
  const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === text || b.getAttribute('aria-label') === text);
  return { host, picked, render, settle, click, button, act, done: () => act(async () => root.unmount()).then(() => host.remove()) };
}

describe('evidence map in use', () => {
  const hostile = '<img src=x onerror=alert(1)>';
  const rows = () => [row({ title: hostile, fix: 'Encode output', location: 'web/a.tsx:3' }), row({ title: 'Second', fix: 'Encode output', state: 'partial', location: 'web/b.tsx:8' }), row({ title: 'Other project', cwd: '/srv/api', state: 'refuted' })];

  test('map: typed locations, explicit tags, shared fix and full recorded path on pick', async () => {
    const path = `${'packages/'.repeat(40)}src/profile.ts:72`;
    const data = [
      row({ location: path, title: 'Profile display', fix: 'Update the view' }),
      row({ location: 'GET /profile', title: 'CWE-200 Profile fields', fix: 'Update the view' }),
      row({ location: 'Profile editor', title: 'Unclassified', state: 'partial' }),
    ];
    const m = await mount(data);
    try {
      const source = m.host.querySelector('[data-location="Source"]')!;
      expect(source.textContent).toContain('profile.ts');
      expect(source.textContent).toContain('Line 72');
      const endpoint = m.host.querySelector('[data-location="Endpoint"]')!;
      expect(endpoint.textContent).toContain('GET');
      expect(endpoint.textContent).toContain('/profile');
      expect(m.host.querySelector('[data-location="Location"]')!.textContent).toContain('Profile editor');
      expect(m.host.querySelector('[data-kind="project"]')!.textContent).toContain('3 findings');
      expect(m.host.querySelector('[data-kind="fix"]')!.textContent).toContain('Shared fix');
      const captions = [...m.host.querySelectorAll('[data-kind="finding"] .ev-caption')].map((el) => el.textContent);
      expect(captions.filter((c) => c?.includes('CWE-'))).toHaveLength(1);
      expect(captions.join(' ')).toContain('CWE-200');
      expect(captions.join(' ')).toContain('Review: partial');
      expect(m.host.querySelector('.react-flow__minimap')).not.toBeNull();
      await m.click(m.button('Fit all'));
      await m.click(source);
      expect(m.host.querySelector('[aria-label="Picked location"]')!.textContent).toContain(path);
      expect(m.picked).toHaveLength(0);
      await m.click(m.button('Clear selection'));
      expect(m.host.querySelector('[aria-label="Picked location"]')).toBeNull();
      await m.click(m.host.querySelector('[data-kind="finding"]'));
      expect(m.host.querySelector('[aria-label="Picked finding"]')!.textContent).toContain('Profile editor');
      expect(m.host.querySelector('[aria-label="Picked finding"] li')).toBeNull();
      await m.click(m.button('List'));
      expect(m.host.textContent).toContain(path);
    } finally {
      await m.done();
    }
  });

  test('map: nodes draw, untrusted text stays text, a finding opens its evidence, a location lists its findings', async () => {
    const data = rows();
    const m = await mount(data);
    try {
      expect(m.host.querySelector('[role="region"][aria-label="Evidence map"]')).not.toBeNull();
      expect(m.host.querySelectorAll('.react-flow__node')).toHaveLength(2 + 3 + 3 + 1);
      expect(m.host.querySelector('img')).toBeNull();
      expect(m.host.textContent).toContain(hostile);
      const nodeOf = (label: string) => [...m.host.querySelectorAll('.react-flow__node')].find((x) => x.getAttribute('aria-label')?.includes(label));
      await m.click(nodeOf(hostile));
      expect(m.picked.map((r) => r.id)).toEqual([data[0].id]);
      await m.click(nodeOf('Location: web/b.tsx:8'));
      const panel = m.host.querySelector('section[aria-label="Picked location"]')!;
      expect(panel.textContent).toContain('Second');
      // the other nodes dim; the pick and its neighbours do not
      expect(m.host.querySelectorAll('[data-kind].opacity-40').length).toBeGreaterThan(0);
      await m.click(panel.querySelector('button'));
      expect(m.picked.at(-1)!.id).toBe(data[1].id);
      // Escape clears the pick
      await m.act(async () => void m.host.firstElementChild!.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
      expect(m.host.querySelector('section[aria-label^="Picked"]')).toBeNull();
    } finally {
      await m.done();
    }
  });

  test('map: Enter on a focused node opens it; Hide and Show fold a project; filters redraw', async () => {
    const data = rows();
    const m = await mount(data);
    try {
      const finding = [...m.host.querySelectorAll('.react-flow__node')].find((x) => x.getAttribute('aria-label')?.includes('Second'))!;
      await m.act(async () => void finding.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
      expect(m.picked.at(-1)!.id).toBe(data[1].id);
      const count = () => m.host.querySelectorAll('.react-flow__node').length;
      const before = count();
      const hide = m.host.querySelector('button[aria-expanded="true"]')!;
      await m.click(hide);
      await m.settle();
      expect(count()).toBeLessThan(before);
      expect(m.host.querySelector('button[aria-expanded="false"]')!.textContent).toMatch(/^Show \d+$/);
      await m.click(m.button('Expand all'));
      expect(count()).toBe(before);
      await m.click(m.button('Collapse all'));
      expect(count()).toBe(2);
      await m.click(m.button('Expand all'));
      await m.click([...m.host.querySelectorAll('[aria-label="Filter by state"] button')].find((b) => b.textContent?.startsWith('Refuted')));
      await m.settle();
      // the refuted row only: its project, location and finding
      expect(m.host.querySelectorAll('.react-flow__node')).toHaveLength(3);
      for (const label of ['Zoom in', 'Zoom out', 'Reset view']) await m.click(m.button(label));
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
      expect(m.host.querySelectorAll('.react-flow__node')).toHaveLength(3);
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
