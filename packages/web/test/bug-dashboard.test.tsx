/**
 * The Bug dashboard (features/review/BugDashboard.tsx) as used, in linkedom:
 * filter counts, search, sort, the note row, safe links, and where it is.
 *
 *   cd packages/web && bun test test/bug-dashboard.test.tsx
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { Bug } from '@conclave/core/client';
import { phonePlace, phoneTitle } from '../src/components/PhoneFrame';
import { api, connectClient } from '../src/lib/api';

const saved: Record<string, unknown> = {};
const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Event', 'matchMedia', 'IS_REACT_ACT_ENVIRONMENT', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver'];
class Quiet {
  observe() {}
  unobserve() {}
  disconnect() {}
}
let narrow = false;

beforeAll(async () => {
  const { parseHTML } = createRequire(join(import.meta.dir, '../../core/package.json'))('linkedom');
  const { window: win, document: doc } = parseHTML('<!doctype html><html><body></body></html>');
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) saved[k] = g[k];
  const store = new Map<string, string>();
  win.matchMedia = (q: string) => ({ matches: narrow && q === '(max-width: 1023px)', media: q, addEventListener() {}, removeEventListener() {} });
  win.location = { pathname: '/bugs', search: '', hash: '' };
  Object.assign(g, {
    window: win,
    document: doc,
    HTMLElement: win.HTMLElement,
    Node: win.Node,
    Event: win.Event,
    matchMedia: win.matchMedia,
    localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) },
    requestAnimationFrame: (f: () => void) => setTimeout(f, 0),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    MutationObserver: Quiet,
    ResizeObserver: Quiet,
    IntersectionObserver: Quiet,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  g.navigator = win.navigator;
  const create = doc.createElement.bind(doc);
  doc.createElement = (tag: string, opts?: ElementCreationOptions) => {
    const el = create(tag, opts);
    if (tag === 'canvas') el.getContext = () => new Proxy({}, { get: () => () => {} });
    return el;
  };
  await connectClient({ baseUrl: 'http://hub.test', token: 't' });
});

afterAll(async () => {
  await Bun.sleep(100);
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete g[k];
    else g[k] = saved[k];
  }
});

let n = 0;
const bug = (o: Partial<Bug>): Bug => ({ id: `bug_${++n}`, title: `Bug ${n}`, target: 'Acme Invoices', vendor: 'Acme', status: 'reported', severity: 'unknown', cvss: null, cwe: '', ref: '', url: '', foundAt: '', reportedAt: '', reward: '', note: '', createdAt: n, updatedAt: n, ...o });

const ROWS = [
  bug({ title: 'Banner', status: 'closed', severity: 'low', url: 'javascript:alert(1)', ref: 'ACME-1', reportedAt: '2026-03-01' }),
  bug({ title: 'Medium one', severity: 'medium', cvss: 5, reportedAt: '2026-05-01' }),
  bug({ title: 'Invoice IDOR', severity: 'high', cvss: 7.7, cwe: 'CWE-639', ref: 'CVE-2099-10001', url: 'https://advisories.example/1', note: 'Two tenants', reward: '$500', reportedAt: '2026-04-01' }),
  bug({ title: 'Heap overflow', target: 'Acme Viewer', status: 'to-report', severity: 'critical', cwe: 'CWE-787' }),
];

async function mount(bugs: () => Promise<{ items: Bug[] }>) {
  Object.assign(api(), { bugs });
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { default: BugDashboard } = await import('../src/features/review/BugDashboard');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<BugDashboard />));
  await act(async () => Bun.sleep(50));
  const q = (sel: string) => [...host.querySelectorAll<HTMLElement>(sel)];
  const button = (label: string) => q('button').find((b) => b.textContent?.includes(label))!;
  return {
    q,
    button,
    text: () => host.textContent ?? '',
    titles: () => q('tbody tr').map((r) => ROWS.find((b) => r.textContent?.includes(b.title))?.title),
    click: async (el: Element) => void (await act(async () => void el.dispatchEvent(new Event('click', { bubbles: true })))),
    // linkedom's input events do not reach React's onChange: call it as React would
    type: async (el: Element, value: string) => {
      const props = (el as unknown as Record<string, { onChange: (e: unknown) => void }>)[Object.keys(el).find((k) => k.startsWith('__reactProps$'))!];
      await act(async () => props.onChange({ target: { value } }));
    },
    unmount: async () => (await act(async () => root.unmount()), host.remove()),
  };
}

describe('the dashboard as used', () => {
  test('the sub counts, the filters count and hide empty statuses, and one filters the rows', async () => {
    const v = await mount(async () => ({ items: ROWS }));
    expect(v.text()).toContain('4 bugs, 2 with vendors, 1 to report');
    const filters = v.q('[aria-label="Status"] button');
    // Roll writes a count twice: for screen readers, then the drawn digits
    expect(filters.map((b) => [b.querySelector('span')?.textContent, b.querySelector('.sr-only')?.textContent])).toEqual([['All', '4'], ['To report', '1'], ['Reported', '2'], ['Closed', '1']]);
    await v.click(filters[2]);
    expect(v.titles()).toEqual(['Invoice IDOR', 'Medium one']);
    await v.unmount();
  });

  test('search reads title, target, vendor, CWE and reference', async () => {
    const v = await mount(async () => ({ items: ROWS }));
    const box = v.q('input[aria-label="Search bugs"]')[0];
    for (const [words, found] of [['viewer', ['Heap overflow']], ['cwe-639', ['Invoice IDOR']], ['acme-1', ['Banner']], ['ACME idor', ['Invoice IDOR']]] as const) {
      await v.type(box, words);
      expect(v.titles()).toEqual([...found]);
    }
    await v.type(box, 'nothing here');
    expect(v.text()).toContain('No bugs match.');
    await v.unmount();
  });

  test('sorted by status then severity; a heading sorts by severity or date', async () => {
    const v = await mount(async () => ({ items: ROWS }));
    expect(v.titles()).toEqual(['Heap overflow', 'Invoice IDOR', 'Medium one', 'Banner']);
    const head = (label: string) => v.q('th button').find((b) => b.textContent?.startsWith(label))!;
    await v.click(head('Severity'));
    await v.click(head('Severity'));
    expect(v.titles()).toEqual(['Banner', 'Medium one', 'Invoice IDOR', 'Heap overflow']);
    await v.click(head('Reported'));
    expect(v.titles()).toEqual(['Medium one', 'Invoice IDOR', 'Banner', 'Heap overflow']);
    await v.unmount();
  });

  test('a row with a note opens under its title; a row without is not a button', async () => {
    const v = await mount(async () => ({ items: ROWS }));
    expect(v.q('tbody button')).toHaveLength(1);
    const row = v.button('Invoice IDOR');
    expect(row.getAttribute('aria-expanded')).toBe('false');
    expect(v.text()).not.toContain('Two tenants');
    await v.click(row);
    expect(row.getAttribute('aria-expanded')).toBe('true');
    expect(v.text()).toContain('Two tenants');
    expect(v.text()).toContain('Reward: $500');
    await v.unmount();
  });

  test('only an https address is a link, wide and narrow', async () => {
    for (narrow of [false, true]) {
      const v = await mount(async () => ({ items: ROWS }));
      expect(v.q('table')).toHaveLength(narrow ? 0 : 1);
      expect(v.text()).toContain('ACME-1');
      expect(v.q('a').map((a) => [a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')])).toEqual([['https://advisories.example/1', '_blank', 'noopener noreferrer']]);
      await v.unmount();
    }
    narrow = false;
  });

  test('no bugs, and a failed read that can be tried again', async () => {
    const empty = await mount(async () => ({ items: [] }));
    expect(empty.text()).toContain('No bugs yet. Tell the Security agent about one');
    await empty.unmount();
    let fail = true;
    const v = await mount(async () => {
      if (fail) throw new Error('hub busy');
      return { items: ROWS };
    });
    expect(v.q('[role=alert]')[0].textContent).toContain('hub busy');
    fail = false;
    await v.click(v.button('Try again'));
    const { act } = await import('react');
    await act(async () => Bun.sleep(30));
    expect(v.titles()).toHaveLength(4);
    await v.unmount();
  });
});

test('on a phone it is a page of its own that goes back Home', () => {
  expect(phonePlace('/bugs')).toBe('page');
  expect(phoneTitle('/bugs')).toEqual({ title: 'Bug dashboard', back: '/' });
});
