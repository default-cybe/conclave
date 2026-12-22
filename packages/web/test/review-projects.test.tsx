/**
 * The Security desk views (features/review/hubRows.ts, ProjectViews.tsx,
 * HubNotes.tsx, SecurityPage.tsx): hub rows read a page at a time, filters,
 * assets by documented location, comparisons that say "not seen" and
 * "partial", notes saved on the hub with revisions and 409s, drafts kept,
 * an older hub, incognito and imported notes kept local, the navigation
 * rows, and the views as used (linkedom).
 *
 *   cd packages/web && bun test test/review-projects.test.tsx
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { ApiError, type ReviewRow } from '@conclave/core/client';
import type { Session } from '@conclave/core/types';
import { api, connectClient } from '../src/lib/api';
import { useHub } from '../src/store/store';
import {
  assetGroups,
  cleanRow,
  compareRows,
  draftFrom,
  draftOf,
  keepDraft,
  loadInbox,
  loadSession,
  matchKey,
  NO_FILTER,
  pickRows,
  resetReviewRows,
  resourceOf,
  saveHubNote,
  SESSION_PAGES,
  setFocus,
  stateMove,
  takeFocus,
  useReviewRows,
  visibleRows,
} from '../src/features/review/hubRows';
import { MODE_PAGES, sidePages } from '../src/components/nav';
import { phonePlace, phoneTitle } from '../src/components/PhoneFrame';

let n = 0;
const row = (o: Partial<ReviewRow> = {}): ReviewRow => ({ id: `r${++n}`, sessionId: 's1', sessionTitle: 'Hunt one', device: 'arch', cwd: '/home/k/hunts/acme', createdAt: 1000 - n, title: `Finding ${n}`, state: 'confirmed', location: 'src/a.ts:1', summary: '', note: '', fix: '', revision: 0, ...o });

const saved: Record<string, unknown> = {};
const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Event', 'KeyboardEvent', 'matchMedia', 'IS_REACT_ACT_ENVIRONMENT', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver'];
class Quiet {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

beforeAll(async () => {
  const req = createRequire(join(import.meta.dir, '../../core/package.json'));
  const { parseHTML } = req('linkedom');
  const dom = parseHTML('<!doctype html><html><body></body></html>');
  const win = dom.window;
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) saved[k] = g[k];
  const store = new Map<string, string>();
  win.matchMedia = (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} });
  win.location = { pathname: '/', search: '', hash: '' };
  g.window = win;
  g.document = dom.document;
  g.navigator = win.navigator;
  g.HTMLElement = win.HTMLElement;
  g.Node = win.Node;
  g.Event = win.Event;
  g.KeyboardEvent = win.KeyboardEvent ?? win.Event;
  g.matchMedia = win.matchMedia;
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
  g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.getComputedStyle = () => ({ getPropertyValue: () => '', lineHeight: '20px', paddingTop: '0', paddingBottom: '0', borderTopWidth: '0', borderBottomWidth: '0' });
  g.MutationObserver = Quiet;
  g.ResizeObserver = Quiet;
  g.IntersectionObserver = Quiet;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  // Linkedom shares the canvas prototype across documents. Stub this document's wave only.
  const create = dom.document.createElement.bind(dom.document);
  dom.document.createElement = (tag: string, opts?: ElementCreationOptions) => {
    const el = create(tag, opts);
    if (tag === 'canvas') el.getContext = (_kind: string, options?: CanvasRenderingContext2DSettings) =>
      options?.willReadFrequently ? null : new Proxy({}, { get: () => () => {} });
    return el;
  };
  await connectClient({ baseUrl: 'http://hub.test', token: 't' });
  useHub.setState({ devices: { arch: { id: 'arch', name: 'arch-desktop', online: true } }, sessions: {}, messages: {}, messagesLoaded: {} } as never);
});

afterAll(async () => {
  await Bun.sleep(100);
  // the store is shared with the other test files: a chat left loaded here is counted by theirs
  useHub.setState({ messages: {}, messagesLoaded: {} } as never);
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete g[k];
    else g[k] = saved[k];
  }
});

beforeEach(() => resetReviewRows());

/** The client's two calls, faked over a list of rows: newest first, `size` a page. */
function fakeHub(all: ReviewRow[], size = 100, opts: { failMore?: boolean } = {}) {
  const calls: Array<{ cursor?: string; sessionId?: string }> = [];
  const saves: Array<{ id: string; body: { note: string; fix: string; revision: number } }> = [];
  Object.assign(api(), {
    reviewFindings: async (o?: { cursor?: string; sessionId?: string }) => {
      calls.push(o ?? {});
      if (opts.failMore && o?.cursor) throw new ApiError(500, 'hub busy');
      const list = all.filter((r) => !o?.sessionId || r.sessionId === o.sessionId);
      const start = Number(o?.cursor ?? 0);
      return { items: list.slice(start, start + size), next: start + size < list.length ? String(start + size) : undefined };
    },
    saveReviewNote: async (id: string, body: { note: string; fix: string; revision: number }) => {
      saves.push({ id, body });
      const r = all.find((x) => x.id === id)!;
      if (body.revision !== r.revision) throw new ApiError(409, 'stale');
      Object.assign(r, { note: body.note, fix: body.fix, revision: r.revision + 1 });
      return { ...r };
    },
  });
  return { calls, saves };
}

describe('rows, filters, assets (pure)', () => {
  test('a row from the hub is checked: no id, no row; an unknown state reads partial; long text is cut', () => {
    expect(cleanRow({ sessionId: 's' })).toBeUndefined();
    expect(cleanRow(null)).toBeUndefined();
    const r = cleanRow({ id: 'm1', sessionId: 's', state: 'weird', note: 'x'.repeat(5000), revision: 'x' })!;
    expect(r.state).toBe('partial');
    expect(r.note.length).toBe(4000);
    expect(r.revision).toBe(0);
  });

  test('filters by project, session, state and every search word, across title, place, notes and session title', () => {
    const rows = [row({ title: 'IDOR on invoices', note: 'tenant check' }), row({ sessionId: 's2', sessionTitle: 'Retest', state: 'partial' }), row({ cwd: '/other', state: 'refuted', location: 'api/members.ts:9' })];
    expect(pickRows(rows, { ...NO_FILTER, state: 'partial' }).map((r) => r.sessionId)).toEqual(['s2']);
    expect(pickRows(rows, { ...NO_FILTER, query: 'TENANT idor' })).toHaveLength(1);
    expect(pickRows(rows, { ...NO_FILTER, query: 'retest' })).toHaveLength(1);
    expect(pickRows(rows, { ...NO_FILTER, project: 'arch\u0000/other' })).toHaveLength(1);
    expect(pickRows(rows, { ...NO_FILTER, session: 's2' })).toHaveLength(1);
    expect(pickRows(rows, { ...NO_FILTER, query: 'nothing here' })).toHaveLength(0);
  });

  test('an incognito session never shows, even if a hub sent its rows', () => {
    const rows = [row({ sessionId: 'inc' }), row({ sessionId: 'ok' })];
    expect(visibleRows(rows, { inc: { incognito: true } as Session }).map((r) => r.sessionId)).toEqual(['ok']);
  });

  test('assets: one resource per documented file or URL, lines folded, unknown kept apart, projects never merged', () => {
    expect(resourceOf('src/a.ts:41')).toBe('src/a.ts');
    expect(resourceOf('src/a.ts:41:7')).toBe('src/a.ts');
    expect(resourceOf('https://app.test/x#frag')).toBe('https://app.test/x');
    expect(resourceOf('GET /api/v2/invoices/:id')).toBe('GET /api/v2/invoices/:id');
    expect(resourceOf('  ')).toBe('');
    const g = assetGroups([row({ location: 'src/a.ts:1' }), row({ location: 'src/a.ts:9', state: 'partial', sessionId: 's2' }), row({ location: '' }), row({ device: 'mac', location: 'src/a.ts:1' })]);
    expect(g).toHaveLength(2);
    const arch = g.find((x) => x.project.device === 'arch')!;
    expect(arch.assets).toHaveLength(1);
    expect(arch.assets[0]).toMatchObject({ resource: 'src/a.ts', sessions: 2, counts: { confirmed: 1, partial: 1, refuted: 0 } });
    expect(arch.unknown).toHaveLength(1);
  });
});

describe('comparing two sessions', () => {
  const a = [row({ title: 'Invoice IDOR', location: 'api/i.ts:4', state: 'partial' }), row({ title: 'Export link', location: 'api/e.ts:1' }), row({ title: 'Export link', location: 'api/e.ts:1' }), row({ title: 'Old banner', location: '' })];
  const b = [row({ sessionId: 's2', title: 'invoice  IDOR', location: 'api/i.ts:4' }), row({ sessionId: 's2', title: 'Memo write', location: 'api/m.ts:2' }), row({ sessionId: 's2', title: 'Export link', location: 'api/e.ts:9' })];

  test('matches on title (case and spaces aside) and exact location; duplicates fold; earlier-only is not seen; states move', () => {
    const c = compareRows(a, b, { a: true, b: true });
    expect(c.partial).toBe(false);
    expect(c.both.map((x) => x.title)).toEqual(['Invoice IDOR']);
    expect(stateMove(c.both[0])).toEqual({ from: 'partial', to: 'confirmed', moved: true });
    // another line is another place: not the same finding
    expect(c.added.map((x) => x.title).sort()).toEqual(['Export link', 'Memo write']);
    const dup = c.notSeen.find((x) => x.title === 'Export link')!;
    expect(dup.a).toHaveLength(2);
    expect(c.notSeen.map((x) => x.title).sort()).toEqual(['Export link', 'Old banner']);
    expect(matchKey({ title: ' A  b ', location: 'x' })).toBe(matchKey({ title: 'a b', location: 'x' }));
  });

  test('a side not read whole marks the comparison partial', () => {
    expect(compareRows(a, b, { a: true, b: false }).partial).toBe(true);
  });

  test('the view words: "not seen", never "fixed"; partial labels the lists', () => {
    const src = readFileSync(join(import.meta.dir, '../src/features/review/ProjectViews.tsx'), 'utf8');
    expect(src).toContain('Not seen does not mean fixed');
    expect(src).not.toMatch(/['"`>]\s*Fixed\b/);
    expect(src).toContain('Not seen in the loaded rows of the later session');
  });
});

describe('reading the hub', () => {
  test('the inbox reads 100 a page, latest first, and Load more adds the next page without duplicates', async () => {
    const all = Array.from({ length: 230 }, () => row());
    const { calls } = fakeHub(all);
    await loadInbox();
    expect(useReviewRows.getState().inbox).toMatchObject({ status: 'ready', next: '100' });
    expect(useReviewRows.getState().inbox.ids).toHaveLength(100);
    await loadInbox(true);
    await loadInbox(true);
    expect(useReviewRows.getState().inbox.ids).toHaveLength(230);
    expect(useReviewRows.getState().inbox.next).toBeUndefined();
    await loadInbox(true);
    expect(calls.map((c) => c.cursor)).toEqual([undefined, '100', '200']);
  });

  test('a failed Load more keeps the rows shown and says so', async () => {
    fakeHub(Array.from({ length: 150 }, () => row()), 100, { failMore: true });
    await loadInbox();
    await loadInbox(true);
    const i = useReviewRows.getState().inbox;
    expect(i.status).toBe('ready');
    expect(i.ids).toHaveLength(100);
    expect(i.error).toBe('hub busy');
  });

  test('an older hub (404) reads as unavailable, for the inbox and for one session', async () => {
    Object.assign(api(), {
      reviewFindings: async () => {
        throw new ApiError(404, 'not found');
      },
    });
    await loadInbox();
    expect(useReviewRows.getState().inbox.status).toBe('unavailable');
    expect((await loadSession('s1')).status).toBe('unavailable');
  });

  test('one session reads every page; past the page cap it is marked not complete; other sessions are dropped', async () => {
    fakeHub([...Array.from({ length: 250 }, () => row({ sessionId: 'big' })), row({ sessionId: 'other' })]);
    const big = await loadSession('big');
    expect(big).toMatchObject({ status: 'ready', complete: true });
    expect(big.ids).toHaveLength(250);
    resetReviewRows();
    fakeHub(Array.from({ length: SESSION_PAGES * 2 + 1 }, () => row({ sessionId: 'huge' })), 2);
    const huge = await loadSession('huge');
    expect(huge.complete).toBe(false);
    expect(huge.ids).toHaveLength(SESSION_PAGES * 2);
  });

  test('a finding asked for from another page is taken once', () => {
    setFocus('s9', 'm1', 'chat');
    expect(takeFocus('s9')).toEqual({ messageId: 'm1', where: 'chat' });
    expect(takeFocus('s9')).toBeUndefined();
  });
});

describe('notes on the hub', () => {
  test('saves over the revision read; a stale save is a conflict and the latest is read, never overwritten', async () => {
    const r = row({ id: 'n1', sessionId: 'sn' });
    const hub = fakeHub([r]);
    await loadSession('sn');
    const ok = await saveHubNote(r, { ...draftFrom(r), note: 'first' });
    expect(ok.ok && ok.row.revision).toBe(1);
    // someone else saves meanwhile
    Object.assign(r, { note: 'theirs', revision: 2 });
    const stale = await saveHubNote(r, { note: 'mine', fix: '', rev: 1, from: { note: 'first', fix: '' } });
    expect(stale).toEqual({ ok: false, conflict: true });
    expect(useReviewRows.getState().byId.n1).toMatchObject({ note: 'theirs', revision: 2 });
    expect(hub.saves.at(-1)?.body.revision).toBe(1);
  });

  test('over 4000 characters is refused before it is sent; an older hub cannot keep notes', async () => {
    const r = row();
    const hub = fakeHub([r]);
    expect(await saveHubNote(r, { ...draftFrom(r), fix: 'x'.repeat(4001) })).toMatchObject({ ok: false });
    expect(hub.saves).toHaveLength(0);
    Object.assign(api(), {
      saveReviewNote: async () => {
        throw new ApiError(404, 'nope');
      },
    });
    expect(await saveHubNote(r, { ...draftFrom(r), note: 'n' })).toMatchObject({ ok: false, unavailable: true });
  });

  test('an unsaved draft is kept for the row until it matches what was saved', () => {
    const r = row({ id: 'd1' });
    keepDraft('d1', { ...draftFrom(r), note: 'half typed' });
    expect(draftOf('d1')?.note).toBe('half typed');
    keepDraft('d1', draftFrom(r));
    expect(draftOf('d1')).toBeUndefined();
  });
});

async function mount(node: React.ReactNode) {
  const { act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  await act(async () => Bun.sleep(30));
  const q = <T extends Element = HTMLElement>(sel: string) => [...host.querySelectorAll<T>(sel)] as T[];
  const button = (label: string) => q<HTMLButtonElement>('button').find((b) => b.textContent?.trim() === label || b.textContent?.includes(label));
  const click = async (el: Element | undefined) => {
    expect(el).toBeTruthy();
    await act(async () => void el!.dispatchEvent(new Event('click', { bubbles: true })));
    await act(async () => Bun.sleep(30));
  };
  // linkedom's input events do not reach React's onChange: call it as React would
  const type = async (el: Element, value: string) => {
    const props = (el as unknown as Record<string, { onChange: (e: unknown) => void }>)[Object.keys(el).find((k) => k.startsWith('__reactProps$'))!];
    await act(async () => props.onChange({ target: { value }, currentTarget: { value } }));
    await act(async () => Bun.sleep(30));
  };
  return { host, q, button, click, type, text: () => host.textContent ?? '', unmount: async () => (await act(async () => root.unmount()), host.remove()) };
}

describe('the views as used', () => {
  test('the inbox: rows with project and session, the state filter, a row opens its evidence, notes and its session', async () => {
    fakeHub([row({ id: 'a1', title: 'Invoice IDOR', sessionTitle: 'Hunt acme' }), row({ id: 'a2', title: 'Memo write', state: 'partial' }), row({ id: 'a3', title: 'Banner', state: 'refuted', cwd: '/home/k/hunts/other' })]);
    const { ProjectViews } = await import('../src/features/review/ProjectViews');
    const opened: string[] = [];
    const v = await mount(<ProjectViews view="inbox" onOpen={(r, w) => opened.push(`${r.id}:${w}`)} />);
    expect(v.text()).toContain('3 findings from the hub, all loaded.');
    expect(v.text()).toContain('Invoice IDOR');
    expect(v.text()).toContain('Hunt acme');
    await v.click(v.button('Partial'));
    expect(v.text()).not.toContain('Invoice IDOR');
    expect(v.text()).toContain('Memo write');
    await v.click(v.button('All'));
    await v.click(v.q('[aria-label="Findings"] button').find((b) => b.textContent?.includes('Invoice IDOR')));
    expect(v.q('article[aria-label="Invoice IDOR"]')).toHaveLength(1);
    expect(v.q('[data-hub-notes]')).toHaveLength(1);
    await v.click(v.button('Show in chat'));
    await v.click(v.button('Open in'));
    expect(opened).toEqual(['a1:chat', 'a1:review']);
    // search
    await v.type(v.q('input[aria-label="Search findings"]')[0], 'banner');
    expect(v.q('[aria-label="Findings"] li')).toHaveLength(1);
    await v.unmount();
  });

  test('notes: save, then a conflict shows the saved version and keeps what was typed until a choice', async () => {
    const r = row({ id: 'c1', title: 'Conflict me' });
    fakeHub([r]);
    await loadInbox();
    const { HubNotes } = await import('../src/features/review/HubNotes');
    const v = await mount(<HubNotes row={useReviewRows.getState().byId.c1} />);
    const [note] = v.q('textarea');
    await v.type(note, 'first note');
    expect(v.text()).toContain('Not saved yet.');
    await v.click(v.button('Save notes'));
    expect(v.text()).toContain('Saved on the hub.');
    expect(r.revision).toBe(1);
    // typed again, then someone else saves
    await v.type(v.q('textarea')[0], 'my second');
    Object.assign(r, { note: 'their edit', revision: 2 });
    await v.click(v.button('Save notes'));
    expect(v.q('[role=alert]')[0]?.textContent).toContain('Nothing was overwritten');
    expect(v.text()).toContain('their edit');
    expect((v.q<HTMLTextAreaElement>('textarea')[0] as HTMLTextAreaElement).value).toBe('my second');
    await v.click(v.button('Keep mine and save'));
    expect(r).toMatchObject({ note: 'my second', revision: 3 });
    expect(v.q('[role=alert]')).toHaveLength(0);
    await v.unmount();
  });

  test('a draft left in a row comes back when the row opens again', async () => {
    const r = row({ id: 'k1' });
    fakeHub([r]);
    await loadInbox();
    const { HubNotes } = await import('../src/features/review/HubNotes');
    let v = await mount(<HubNotes row={r} />);
    await v.type(v.q('textarea')[1], 'patch the query');
    expect(v.text()).toContain('Not saved yet.');
    await v.unmount();
    expect(draftOf('k1')?.fix).toBe('patch the query');
    v = await mount(<HubNotes row={r} />);
    // the reopened row starts from the draft (linkedom does not reflect a first textarea value, so the status says it)
    expect(v.text()).toContain('Not saved yet.');
    expect(v.button('Discard changes')).toBeTruthy();
    await v.unmount();
  });

  test('assets drill down: a resource opens its findings; unknown stands apart', async () => {
    fakeHub([row({ id: 'x1', location: 'src/api/i.ts:4', title: 'One' }), row({ id: 'x2', location: 'src/api/i.ts:9', title: 'Two' }), row({ id: 'x3', location: '', title: 'Nowhere' })]);
    const { ProjectViews } = await import('../src/features/review/ProjectViews');
    const v = await mount(<ProjectViews view="assets" onOpen={() => {}} />);
    expect(v.text()).toContain('Nothing is scanned');
    expect(v.text()).toContain('Unknown location');
    const res = v.q('button[aria-expanded]').find((b) => b.textContent?.includes('src/api/i.ts'));
    expect(res?.getAttribute('aria-expanded')).toBe('false');
    await v.click(res);
    expect(res?.getAttribute('aria-expanded')).toBe('true');
    await v.click(v.button('Two'));
    expect(v.q('article[aria-label="Two"]')).toHaveLength(1);
    await v.unmount();
  });

  test('compare: two sessions of one project, defaults newest as later, partial and not seen shown', async () => {
    const rows = [
      row({ id: 'p1', sessionId: 'new', sessionTitle: 'Later hunt', createdAt: 900, title: 'Invoice IDOR', location: 'a.ts:1' }),
      row({ id: 'p2', sessionId: 'old', sessionTitle: 'First hunt', createdAt: 100, title: 'Invoice IDOR', location: 'a.ts:1', state: 'partial' }),
      row({ id: 'p3', sessionId: 'old', sessionTitle: 'First hunt', createdAt: 90, title: 'Old leak', location: 'b.ts:2' }),
      row({ id: 'p4', sessionId: 'elsewhere', cwd: '/x', createdAt: 50 }),
    ];
    fakeHub(rows);
    const { ProjectViews } = await import('../src/features/review/ProjectViews');
    const v = await mount(<ProjectViews view="compare" onOpen={() => {}} />);
    const { act } = await import('react');
    await act(async () => Bun.sleep(50));
    expect(v.text()).toContain('1 in both, 0 new in the later session, 1 not seen in it.');
    expect(v.text()).toContain('partial then confirmed');
    expect(v.text()).toContain('Not seen does not mean fixed');
    expect(v.text()).not.toContain('Partial:');
    const selects = v.q<HTMLSelectElement>('select');
    expect(selects).toHaveLength(3);
    await v.unmount();
  });

  test('graph labels distinguish recorded endpoints and source references', async () => {
    const { locationInfo } = await import('../src/features/review/graphModel');
    expect(locationInfo('GET /receipts/{id}?key=private')).toEqual({ kind: 'Endpoint', method: 'GET', label: '/receipts/{id}', path: '/receipts/{id}' });
    expect(locationInfo('https://example.test/profile#x')).toEqual({ kind: 'Endpoint', label: 'example.test/profile', path: 'example.test/profile' });
    expect(locationInfo('src/views/receipt.ts:82:3')).toEqual({ kind: 'Source', label: 'receipt.ts', line: '82', path: 'src/views/receipt.ts' });
    expect(locationInfo('unmapped component').kind).toBe('Location');
  });

  const hunt = (o: Partial<Session> = {}) => ({ id: 'mine', title: 'Hunt', agent: 'security', device: 'arch', cwd: '/live/billing', status: 'idle', model: 'm', stats: {}, ...o }) as unknown as Session;
  const surfaceOf = (sessionId: string, entry: string) => ({ sessionId, device: 'arch', cwd: '/live/billing', createdAt: 1, entries: [{ entry, where: '' }] });

  test("a hunt's map has its own endpoints and findings, never another hunt's in the same folder", async () => {
    const items = [row({ sessionId: 'mine', cwd: '/live/billing', title: 'Receipt policy' }), row({ sessionId: 'other', cwd: '/live/billing', title: 'Unrelated note' })];
    // a hub that ignores sessionId must not mix them either
    Object.assign(api(), { reviewFindings: async () => ({ items, surface: [surfaceOf('mine', 'GET /receipts'), surfaceOf('other', 'GET /secret')] }) });
    const { HuntMap } = await import('../src/features/review/HuntMap');
    const v = await mount(<HuntMap session={hunt()} onOpen={() => {}} />);
    try {
      expect(v.text()).toContain('Receipt policy');
      expect(v.text()).toContain('/receipts');
      expect(v.text()).not.toContain('Unrelated note');
      expect(v.text()).not.toContain('/secret');
    } finally {
      await v.unmount();
    }
  });

  test('a hunt with endpoints and no finding is mapped, and a finding it posts later is read', async () => {
    const items: ReviewRow[] = [];
    Object.assign(api(), { reviewFindings: async () => ({ items, surface: [surfaceOf('mine', 'GET /receipts')] }) });
    useHub.setState({ messages: { mine: [] } } as never);
    const { HuntMap } = await import('../src/features/review/HuntMap');
    const { act } = await import('react');
    const v = await mount(<HuntMap session={hunt()} onOpen={() => {}} />);
    try {
      expect(v.text()).toContain('1 with no finding');
      items.push(row({ sessionId: 'mine', title: 'Receipt policy' }));
      await act(async () => void useHub.setState({ messages: { mine: [{ id: 'm', kind: 'notice', meta: { type: 'finding' } }] } } as never));
      await act(async () => Bun.sleep(500));
      expect(v.text()).toContain('Receipt policy');
    } finally {
      await v.unmount();
    }
  });

  test('an incognito hunt has no map and asks the hub nothing', async () => {
    const { calls } = fakeHub([row({ sessionId: 'mine' })]);
    const { HuntMap } = await import('../src/features/review/HuntMap');
    const v = await mount(<HuntMap session={hunt({ incognito: true })} onOpen={() => {}} />);
    expect(v.text()).toContain('An incognito session is not kept on the hub, so it has no map.');
    expect(calls).toEqual([]);
    await v.unmount();
  });

  test('an older hub: the views say so and point at the session desk', async () => {
    Object.assign(api(), {
      reviewFindings: async () => {
        throw new ApiError(404, 'nope');
      },
    });
    const { ProjectViews } = await import('../src/features/review/ProjectViews');
    const v = await mount(<ProjectViews view="inbox" onOpen={() => {}} />);
    expect(v.text()).toContain('This hub does not list findings across sessions yet.');
    await v.unmount();
  });

  test('no findings yet: an empty state, no error', async () => {
    fakeHub([]);
    const { ProjectViews } = await import('../src/features/review/ProjectViews');
    const v = await mount(<ProjectViews view="inbox" onOpen={() => {}} />);
    expect(v.text()).toContain('No findings from Security sessions yet.');
    await v.unmount();
  });
});

describe('where the desk is', () => {
  test('a Security desk row in Security mode on the sidebar and the phone drawer; a page with a back arrow', () => {
    expect(MODE_PAGES.security).toEqual(['/security', '/bugs']);
    expect(sidePages('security', false)).toEqual(['/approvals', '/security', '/bugs']);
    expect(sidePages('code', false)).not.toContain('/security');
    expect(phonePlace('/security')).toBe('page');
    expect(phoneTitle('/security?view=assets')).toEqual({ title: 'Security desk', back: '/' });
    const side = readFileSync(join(import.meta.dir, '../src/components/Sidebar.tsx'), 'utf8');
    expect(side).toContain("'/security': { to: '/security'");
    const app = readFileSync(join(import.meta.dir, '../src/App.tsx'), 'utf8');
    expect(app).toContain('<Route path="/security" component={SecurityPage} />');
  });

  test('the page has the projects, the views across them and the weaknesses as tabs, no map of findings, and says when Security is off', async () => {
    fakeHub([]);
    Object.assign(api(), { securityProjects: async () => ({ items: [] }) });
    useHub.setState({ me: { preferences: { modes: { security: false } } } } as never);
    const { default: SecurityPage } = await import('../src/features/review/SecurityPage');
    const { act } = await import('react');
    const v = await mount(<SecurityPage />);
    expect(v.q('[role=tablist] [role=tab]').map((t) => t.textContent)).toEqual(['Projects', 'All findings', 'Assets', 'Compare', 'Weaknesses']);
    expect(v.text()).toContain('Security is off in Settings.');
    await act(async () => void useHub.setState({ me: { preferences: { modes: { security: true } } } } as never));
    expect(v.text()).not.toContain('Security is off in Settings.');
    await v.unmount();
  });

  test('the weaknesses need no hub rows: the tree, a pick, a CVE search and the filter', async () => {
    const { calls } = fakeHub([]);
    const { default: Weaknesses } = await import('../src/features/review/ClassificationReference');
    const v = await mount(<Weaknesses />);
    expect(calls).toEqual([]);
    expect(v.text()).toContain('Hunt classes sweep 796 of 957 weaknesses. No hunt can find the other 161: 71 need the chip itself, 77 are about code style, 13 are headings.');
    expect(v.text()).toContain('It does not mean your code was tested or is safe.');

    // it opens on the map: a mark for each weakness, a button for each pillar
    expect(v.q('.wm-mark')).toHaveLength(957);
    expect(v.q('.wm-mark.is-swept').length).toBeGreaterThan(300);
    expect(v.q('.wm-pillar')).toHaveLength(10);
    await v.click(v.q('[data-id="89"]')[0]);
    expect(v.q('article[aria-label="CWE-89"]')).toHaveLength(1);
    expect(v.q('[data-id="89"]')[0].getAttribute('class')).toContain('is-picked');
    // its parent stays lit, an unrelated one dims
    expect(v.q('[data-id="943"]')[0].getAttribute('class')).not.toContain('is-dim');
    expect(v.q('[data-id="787"]')[0].getAttribute('class')).toContain('is-dim');
    await v.click(v.button('Close'));
    expect(v.q('.is-dim')).toHaveLength(0);

    await v.click(v.button('List'));
    expect(v.q('[aria-label="Weakness tree"] > li')).toHaveLength(10);
    await v.click(v.q('[aria-label="Open CWE-664"]')[0]);
    expect(v.q('[aria-label="Under CWE-664"] > li')).toHaveLength(29);

    const search = v.q('input[aria-label="Search weaknesses"]')[0];
    await v.type(search, 'CVE-2024-37032');
    expect(v.text()).toContain('MITRE cites CVE-2024-37032 under 4 weaknesses.');
    expect(v.q('[aria-label="Matching weaknesses"] > li')).toHaveLength(4);
    await v.type(search, 'cve-1999-99999');
    expect(v.text()).toContain('MITRE cites no weakness for CVE-1999-99999.');
    expect(v.q('a').map((a) => a.getAttribute('href'))).toEqual(['https://nvd.nist.gov/vuln/detail/CVE-1999-99999']);

    await v.type(search, '787');
    await v.click(v.q('[aria-label="Matching weaknesses"] button')[0]);
    const detail = v.q('article[aria-label="CWE-787"]')[0];
    for (const w of ['length-copy', 'MUS Memory Use', 'CWE-119', 'Also cited under']) expect(detail.textContent).toContain(w);
    for (const a of detail.querySelectorAll('a')) expect([a.getAttribute('target'), a.getAttribute('rel')]).toEqual(['_blank', 'noopener noreferrer']);
    await v.type(search, '20');
    await v.click(v.q('[aria-label="Matching weaknesses"] button')[0]);
    expect(v.q('article')[0].textContent).toContain('Discouraged');
    // a heading or a chip weakness says why no hunt looks for it
    await v.type(search, '1239');
    await v.click(v.button('Not for hunts'));
    await v.click(v.q('[aria-label="Matching weaknesses"] button')[0]);
    expect(v.q('article')[0].textContent).toContain('finding it takes the chip');
    await v.unmount();
  });

  test("the session desk has the view tabs; an imported file's notes and an incognito session's are marked local", async () => {
    const { default: ReviewDesk } = await import('../src/features/review/ReviewDesk');
    const s = { id: 'sd', title: 'Hunt', agent: 'security', device: 'arch', cwd: '/h', status: 'idle', model: 'm', stats: {} } as unknown as Session;
    useHub.setState({ messages: { sd: [] }, messagesLoaded: { sd: true } } as never);
    const h = renderToStaticMarkup(<ReviewDesk session={s} onShowChat={() => {}} />);
    for (const w of ['This session', 'Map', 'All findings', 'Assets', 'Compare']) expect(h).toContain(w);
    const src = readFileSync(join(import.meta.dir, '../src/features/review/ReviewDesk.tsx'), 'utf8');
    expect(src).toContain('Local only: kept in this window for the imported file, never sent to the hub or the model.');
    expect(src).toContain('Incognito: kept in this window only, never synced to the hub.');
  });

  test('the new module never reads imported reports or calls anything but the two hub calls', () => {
    const src = readFileSync(join(import.meta.dir, '../src/features/review/hubRows.ts'), 'utf8');
    expect(src).not.toMatch(/from '\.\/imports'|from '\.\/model'/);
    expect(src).not.toMatch(/\bfetch\(|WebSocket|localStorage|sessionStorage/);
    expect([...src.matchAll(/api\(\)\.(\w+)/g)].map((m) => m[1]).every((c) => c === 'reviewFindings' || c === 'saveReviewNote')).toBe(true);
  });
});
