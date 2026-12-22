/**
 * The Security review desk (features/review): finding notices as read-only
 * rows, imported report rows, the breakdown, filters, per-session notes, the
 * Markdown draft, the file size bound, when the chat must show, and the desk
 * as rendered (text only, the empty state).
 *
 *   bun test packages/web/test/review-desk.test.tsx
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Message, Session } from '@conclave/core/types';
import { useHub } from '../src/store/store';
import { breakdown, draftMarkdown, filterItems, findingItems, importItems, nextImportId, notesOf, readReport, saveNote } from '../src/features/review/model';
import { needsChat, shownView } from '../src/features/review/ReviewSwitch';
import ReviewDesk from '../src/features/review/ReviewDesk';
import { useReviewRows } from '../src/features/review/hubRows';
import { REPORT_LIMITS, type ReviewReport } from '../src/features/review/imports';

const msg = (id: string, meta?: Record<string, unknown>, role: 'user' | 'assistant' = 'assistant'): Message =>
  ({ id, sessionId: 's1', role, content: [{ type: 'text', text: 'x' }], kind: meta ? 'notice' : undefined, meta, createdAt: 1 }) as unknown as Message;

const finding = (n: number, state: string, extra: Record<string, unknown> = {}) => ({ type: 'finding', n, title: `Bug ${n}`, state, where: `src/a.ts:${n}`, summary: `Summary ${n}`, ...extra });

const REPORT: ReviewReport = {
  format: 'KTAP',
  items: [
    { title: 'a', detail: 'ok 1 a', state: 'passed' },
    { title: 'b', detail: 'not ok 2 b', state: 'review', location: 'lib/b.c' },
    { title: 'c', detail: 'skip', state: 'unscored' },
  ],
  omitted: 4,
  totals: { passed: 5, failed: 1, unscored: 1 },
};

describe('review desk model', () => {
  test('only finding notices become rows, an unknown state reads partial, other messages stay out', () => {
    const rows = findingItems([msg('m1', finding(1, 'confirmed')), msg('m2'), msg('m3', { type: 'lane' }), msg('m4', finding(2, 'weird'))]);
    expect(rows.map((r) => [r.key, r.state, r.tone, r.location, r.messageId])).toEqual([
      ['f:m1', 'confirmed', 'ok', 'src/a.ts:1', 'm1'],
      ['f:m4', 'partial', 'warn', 'src/a.ts:2', 'm4'],
    ]);
    expect(findingItems(undefined)).toEqual([]);
  });

  test('imported rows: words per state, keys never repeat across imports, the bar uses the file totals', () => {
    const a = importItems(REPORT, nextImportId());
    const b = importItems(REPORT, nextImportId());
    expect(a.map((r) => r.state)).toEqual(['passed', 'needs review', 'not scored']);
    expect(a.some((r) => b.some((s) => s.key === r.key))).toBe(false);
    expect(breakdown(a, 'import').map((s) => [s.label, s.count])).toEqual([['needs review', 1], ['passed', 1], ['not scored', 1]]);
    expect(breakdown(a, 'import', REPORT).map((s) => [s.label, s.count])).toEqual([['failed', 1], ['passed', 5], ['not scored', 1]]);
    expect(breakdown([], 'session').map((s) => s.count)).toEqual([0, 0, 0]);
  });

  test('filters by state and by words in the title, detail or place', () => {
    const rows = importItems(REPORT, nextImportId());
    expect(filterItems(rows, 'passed', '').map((r) => r.title)).toEqual(['a']);
    expect(filterItems(rows, 'all', 'LIB/B').map((r) => r.title)).toEqual(['b']);
    expect(filterItems(rows, 'all', 'skip').map((r) => r.title)).toEqual(['c']);
    expect(filterItems(rows, 'passed', 'skip')).toEqual([]);
  });

  test('notes belong to one session, and an empty note is dropped', () => {
    saveNote('sA', 'k', { note: 'mine', fix: '' });
    expect(notesOf('sA').k?.note).toBe('mine');
    expect(notesOf('sB')).toEqual({});
    saveNote('sA', 'k', { note: ' ', fix: '' });
    expect(notesOf('sA')).toEqual({});
  });

  test('the draft keeps untrusted text inside fences and one-line headings, and says it is not submitted', () => {
    const f = findingItems([msg('m1', finding(1, 'confirmed', { title: 'T\n# injected', summary: 'a ``` b', oracle: { evidence: 'GET /x ````' } }))]);
    const md = draftMarkdown({ project: 'acme', findings: f, imported: { name: 'r.ktap', report: REPORT, items: importItems(REPORT, 9) }, notes: { [f[0].key]: { note: 'check', fix: 'add tenant check' } } });
    expect(md).toContain('Not submitted.');
    expect(md).toContain('### T # injected');
    expect(md).not.toMatch(/^# injected/m);
    expect(md).toContain('````text\na ``` b\n````');
    expect(md).toContain('`````text\nGET /x ````\n`````');
    expect(md).toContain('add tenant check');
    expect(md).toContain('## Imported KTAP report: r.ktap');
    expect(md).toContain('4 more results in the file are not listed.');
  });

  test('a file over the parser limit is refused before it is read; a small one goes through the parser', async () => {
    let read = false;
    await expect(readReport({ size: 3 * 1024 * 1024, text: async () => ((read = true), '') })).rejects.toThrow('larger than 2 MiB');
    expect(read).toBe(false);
    const r = await readReport({ size: 30, text: async () => 'KTAP version 1\n1..1\nnot ok 1 boom\n' });
    expect(r.format).toBe('KTAP');
    expect(r.items[0].state).toBe('review');
    await expect(readReport({ size: 5, text: async () => 'hello' })).rejects.toThrow();
  });

  test('the desk limit is the parser limit, 2 MiB: one byte over is refused unread, exactly at it is read', async () => {
    expect(REPORT_LIMITS.bytes).toBe(2 * 1024 * 1024);
    let read = 0;
    const file = (size: number) => ({ size, text: async () => (read++, 'KTAP version 1\n1..1\nok 1 a\n') });
    await expect(readReport(file(REPORT_LIMITS.bytes + 1))).rejects.toThrow('larger than 2 MiB');
    expect(read).toBe(0);
    expect((await readReport(file(REPORT_LIMITS.bytes))).format).toBe('KTAP');
    expect(read).toBe(1);
  });

  test('importing, notes and the draft never touch the network or storage', async () => {
    const g = globalThis as Record<string, unknown>;
    const keys = ['fetch', 'XMLHttpRequest', 'WebSocket', 'localStorage', 'sessionStorage'];
    const saved = keys.map((k) => g[k]);
    const calls: string[] = [];
    for (const k of keys) g[k] = new Proxy(() => {}, { apply: () => void calls.push(k), construct: () => (calls.push(k), {}), get: () => () => void calls.push(k) });
    try {
      const r = await readReport({ size: 40, text: async () => 'KTAP version 1\n1..1\nnot ok 1 boom\n' });
      const items = importItems(r, nextImportId());
      saveNote('sNet', items[0].key, { note: 'n', fix: 'f' });
      draftMarkdown({ project: 'p', findings: [], imported: { name: 'r.ktap', report: r, items }, notes: notesOf('sNet') });
    } finally {
      keys.forEach((k, i) => (g[k] = saved[i]));
    }
    expect(calls).toEqual([]);
  });

  test('a later import of the same file never shows an earlier import note', () => {
    const a = importItems(REPORT, nextImportId());
    saveNote('sF', a[1].key, { note: 'old file', fix: '' });
    const b = importItems(REPORT, nextImportId());
    expect(b.map((i) => notesOf('sF')[i.key])).toEqual([undefined, undefined, undefined]);
  });

  test('the chat shows when a request, a queued message or a wait needs it; Side by side falls back to the chat when narrow', () => {
    expect(needsChat({ asks: 0, queued: 0, status: 'running' })).toBe(false);
    expect(needsChat({ asks: 1, queued: 0, status: 'idle' })).toBe(true);
    expect(needsChat({ asks: 0, queued: 1, status: 'running' })).toBe(true);
    expect(needsChat({ asks: 0, queued: 0, status: 'waiting_input' })).toBe(true);
    expect(shownView('split', false)).toBe('chat');
    expect(shownView('split', true)).toBe('split');
    expect(shownView('review', false)).toBe('review');
  });
});

describe('review desk render', () => {
  const session = { id: 's1', title: 'Hunt acme', agent: 'security', device: 'd1', cwd: '/home/k/hunts/acme', status: 'idle', model: 'm', stats: {} } as unknown as Session;
  const render = () => renderToStaticMarkup(<ReviewDesk session={session} onShowChat={() => {}} />);
  // renderToStaticMarkup reads the initial state; put it back so later files (store resets) start clean
  const initial = useHub.getInitialState();
  const { messages, messagesLoaded } = initial;
  afterEach(() => Object.assign(initial, { messages, messagesLoaded }));

  test('no finding yet: the empty state with import, chat and local tools', () => {
    const s = useHub.getInitialState();
    s.messages = { s1: [msg('u1', undefined, 'user')] };
    s.messagesLoaded = { s1: true };
    const h = render();
    expect(h).toContain('No findings in this session yet.');
    expect(h).toContain('Import report…');
    expect(h).toContain('Open chat');
    expect(h).toContain('Local tools');
    expect(h).not.toContain('Download draft');
  });

  test('findings render grouped, as text only, with evidence and notes fields', () => {
    const s = useHub.getInitialState();
    s.messages = { s1: [msg('m1', finding(1, 'confirmed', { summary: '<img src=x onerror=alert(1)>', oracle: { evidence: '<script>x</script>', runs: [{ label: 'Run 1', detail: 'ok', pass: true }] } })), msg('m2', finding(2, 'refuted'))] };
    s.messagesLoaded = { s1: true };
    // an older hub: the notes stay in this window (hub notes: test/review-projects.test.tsx)
    const rs = useReviewRows.getInitialState();
    const sessions = rs.sessions;
    rs.sessions = { s1: { status: 'unavailable', ids: [], complete: false } };
    const h = render();
    rs.sessions = sessions;
    expect(h).toContain('This hub cannot keep notes yet');
    expect(h).not.toContain('<img src=x');
    expect(h).not.toContain('<script>');
    expect(h).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(h).toContain('&lt;script&gt;x&lt;/script&gt;');
    expect(h).toContain('Confirmed');
    expect(h).toContain('Refuted');
    expect(h).toContain('Show in chat');
    expect(h).toContain('Remediation');
    expect(h).toContain('Download draft');
    expect(h).toContain('aria-label="Status: 1 confirmed, 0 partial, 1 refuted"');
  });
});
