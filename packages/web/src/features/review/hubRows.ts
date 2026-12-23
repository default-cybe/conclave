/**
 * The Security desk's hub data (tested in test/review-projects.test.tsx):
 * finding rows from every Security session, read from the hub a page at a
 * time (latest first, 100 a page), the notes and remediation saved on the
 * hub, and the pure parts of the views: filters, assets by documented
 * location, and the comparison of two sessions of one project.
 *
 * Only the hub's own finding rows come here. An imported report file and
 * its notes stay in the desk (model.ts) and never reach this module, and an
 * incognito session's rows are dropped. Nothing here scans, probes or calls
 * anything but the hub API, and only when the owner opens a view or acts.
 */
import { create } from 'zustand';
import { ApiError, type ReviewRow } from '@conclave/core/client';
import { REVIEW_NOTE_MAX, REVIEW_REASON_MAX, type ReviewNoteInput, type ReviewSurface } from '@conclave/core/client/review';
import type { Session } from '@conclave/core/types';
import { api } from '@/lib/api';
import { folderName } from '@/lib/format';
import type { StateTone } from '@/components/ui/List';

export type { ReviewRow };
export type RowState = ReviewRow['state'];

/** The hub's limit per field. */
export const NOTE_MAX = REVIEW_NOTE_MAX;
/** Pages read for one session (100 each); past it the session reads as partial. */
export const SESSION_PAGES = 20;

export const STATES: RowState[] = ['confirmed', 'partial', 'refuted'];
export const ROW_TONE: Record<RowState, StateTone> = { confirmed: 'ok', partial: 'warn', refuted: 'fault' };

export type LoadStatus = 'idle' | 'loading' | 'ready' | 'unavailable' | 'error';

export interface InboxLoad {
  status: LoadStatus;
  ids: string[];
  next?: string;
  /** A Load more is on the way. */
  more: boolean;
  error?: string;
}

export interface SessionLoad {
  status: LoadStatus;
  ids: string[];
  /** Every page was read; false when SESSION_PAGES ran out first. */
  complete: boolean;
  /** Entry points this session mapped. */
  surface: ReviewSurface[];
  error?: string;
}

interface State {
  byId: Record<string, ReviewRow>;
  inbox: InboxLoad;
  sessions: Record<string, SessionLoad>;
}

const EMPTY: State = { byId: {}, inbox: { status: 'idle', ids: [], more: false }, sessions: {} };
export const useReviewRows = create<State>(() => EMPTY);

/** Back to nothing loaded (tests, and a new hub connection). */
export function resetReviewRows() {
  useReviewRows.setState(EMPTY, true);
  drafts.clear();
  focus.clear();
}

// ---------------------------------------------------------------------------
// Reading the hub
// ---------------------------------------------------------------------------

const str = (v: unknown, max = 20_000) => (typeof v === 'string' ? v.slice(0, max) : '');

/** One row as the hub sent it, checked: no id, no row; an unknown state reads partial. */
export function cleanRow(v: unknown): ReviewRow | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const r = v as Record<string, unknown>;
  const id = str(r.id, 200);
  const sessionId = str(r.sessionId, 200);
  if (!id || !sessionId) return undefined;
  const state = r.state === 'confirmed' || r.state === 'refuted' ? r.state : 'partial';
  return {
    id,
    sessionId,
    sessionTitle: str(r.sessionTitle, 500),
    device: str(r.device, 200),
    cwd: str(r.cwd, 2000),
    createdAt: Number.isFinite(r.createdAt) ? Number(r.createdAt) : 0,
    title: str(r.title, 500),
    state,
    location: str(r.location, 2000),
    summary: str(r.summary),
    note: str(r.note, NOTE_MAX),
    fix: str(r.fix, NOTE_MAX),
    revision: Number.isSafeInteger(r.revision) ? Number(r.revision) : 0,
    ...(r.status === 'fixed' || r.status === 'dismissed' ? { status: r.status, ...(str(r.statusReason) ? { statusReason: str(r.statusReason, REVIEW_REASON_MAX) } : {}) } : {}),
    ...(str(r.entry) ? { entry: str(r.entry, 500) } : {}),
    ...(/^CWE-\d{1,5}$/.test(str(r.cwe)) ? { cwe: str(r.cwe) } : {}),
    ...(str(r.huntClass) ? { huntClass: str(r.huntClass, 60) } : {}),
    ...(r.severity === 'high' || r.severity === 'medium' || r.severity === 'low' ? { severity: r.severity } : {}),
    ...(str(r.yields) ? { yields: str(r.yields, 60) } : {}),
    ...(Array.isArray(r.needs) ? { needs: r.needs.map((n) => str(n, 60)).filter(Boolean) } : {}),
  };
}

/** One hunt's mapped entry points, checked like a row. */
function cleanSurface(v: unknown): ReviewSurface | undefined {
  const s = (v ?? {}) as Record<string, unknown>;
  if (!str(s.sessionId) || !Array.isArray(s.entries)) return undefined;
  const entries = s.entries.map((e) => ({ entry: str(e?.entry, 500), where: str(e?.where, 500) })).filter((e) => e.entry);
  return { sessionId: str(s.sessionId, 200), device: str(s.device, 200), cwd: str(s.cwd, 2000), createdAt: Number(s.createdAt) || 0, entries };
}

function rowsOf(page: unknown): { items: ReviewRow[]; next?: string; surface: ReviewSurface[] } {
  const p = (page ?? {}) as { items?: unknown; next?: unknown; surface?: unknown };
  const items = (Array.isArray(p.items) ? p.items : []).map(cleanRow).filter((r): r is ReviewRow => !!r);
  const surface = (Array.isArray(p.surface) ? p.surface : []).map(cleanSurface).filter((s): s is ReviewSurface => !!s);
  return { items, next: typeof p.next === 'string' && p.next ? p.next : undefined, surface };
}

/** A hub from before review rows: no route (404 and the like) or a client without the call. */
export function isUnavailable(e: unknown): boolean {
  return e instanceof ApiError && (e.status === 404 || e.status === 405 || e.status === 501);
}

const hasApi = () => typeof api().reviewFindings === 'function';
const words = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Rows into the cache. A row never goes back to an older revision. */
export function putRows(rows: ReviewRow[]) {
  if (!rows.length) return;
  useReviewRows.setState((s) => {
    const byId = { ...s.byId };
    for (const r of rows) {
      const old = byId[r.id];
      if (!old || r.revision >= old.revision) byId[r.id] = r;
    }
    return { byId };
  });
}

const setInbox = (patch: Partial<InboxLoad> | ((i: InboxLoad) => Partial<InboxLoad>)) =>
  useReviewRows.setState((s) => ({ inbox: { ...s.inbox, ...(typeof patch === 'function' ? patch(s.inbox) : patch) } }));

/** The newest page (again, from the top) or, with `more`, the next one. One read at a time. */
export async function loadInbox(more = false): Promise<void> {
  const now = useReviewRows.getState().inbox;
  if (now.status === 'loading' || now.more || (more && !now.next)) return;
  if (!hasApi()) return setInbox({ status: 'unavailable', ids: [], next: undefined, more: false });
  setInbox(more ? { more: true, error: undefined } : { status: 'loading', error: undefined });
  try {
    const page = rowsOf(await api().reviewFindings(more ? { cursor: now.next } : undefined));
    putRows(page.items);
    const ids = page.items.map((r) => r.id);
    setInbox((i) => ({ status: 'ready', ids: more ? [...new Set([...i.ids, ...ids])] : ids, next: page.next, more: false }));
  } catch (e) {
    if (isUnavailable(e)) setInbox({ status: 'unavailable', ids: [], next: undefined, more: false });
    // a failed Load more keeps the rows already shown
    else setInbox(more ? { more: false, error: words(e) } : { status: 'error', error: words(e), more: false });
  }
}

const sessionReads = new Map<string, Promise<SessionLoad>>();

/** Every row of one session, up to SESSION_PAGES pages; `complete` says whether that was all. */
export function loadSession(sessionId: string, force = false): Promise<SessionLoad> {
  const held = useReviewRows.getState().sessions[sessionId];
  const pending = sessionReads.get(sessionId);
  if (pending) return pending;
  if (held && !force && held.status !== 'error' && held.status !== 'idle') return Promise.resolve(held);
  const set = (l: SessionLoad) => (useReviewRows.setState((s) => ({ sessions: { ...s.sessions, [sessionId]: l } })), l);
  const read = (async (): Promise<SessionLoad> => {
    if (!hasApi()) return set({ status: 'unavailable', ids: [], complete: false, surface: [] });
    set({ status: 'loading', ids: held?.ids ?? [], complete: false, surface: held?.surface ?? [] });
    const ids: string[] = [];
    const surface: ReviewSurface[] = [];
    let cursor: string | undefined;
    try {
      for (let n = 0; n < SESSION_PAGES; n++) {
        const page = rowsOf(await api().reviewFindings(cursor ? { sessionId, cursor } : { sessionId }));
        // a hub that ignores sessionId must not mix other sessions in
        const mine = page.items.filter((r) => r.sessionId === sessionId);
        putRows(mine);
        ids.push(...mine.map((r) => r.id));
        surface.push(...page.surface.filter((s) => s.sessionId === sessionId));
        cursor = page.next;
        if (!cursor) break;
      }
      return set({ status: 'ready', ids: [...new Set(ids)], complete: !cursor, surface });
    } catch (e) {
      return set(isUnavailable(e) ? { status: 'unavailable', ids: [], complete: false, surface: [] } : { status: 'error', ids, complete: false, surface, error: words(e) });
    } finally {
      sessionReads.delete(sessionId);
    }
  })();
  sessionReads.set(sessionId, read);
  return read;
}

// ---------------------------------------------------------------------------
// Notes and remediation on the hub
// ---------------------------------------------------------------------------

/** What is typed in a row's fields, the revision it was typed over, and the saved text it started from. */
export interface Draft {
  note: string;
  fix: string;
  rev: number;
  from: { note: string; fix: string };
}

// shortcut: unsaved drafts live in this tab only (no storage), so a reload drops them; keep them in storage if owners ask
const drafts = new Map<string, Draft>();

export const draftFrom = (r: ReviewRow): Draft => ({ note: r.note, fix: r.fix, rev: r.revision, from: { note: r.note, fix: r.fix } });
export const isDirty = (d: Draft) => d.note !== d.from.note || d.fix !== d.from.fix;
/** The row's unsaved draft, if one was typed and left. */
export const draftOf = (id: string): Draft | undefined => drafts.get(id);
export function keepDraft(id: string, d: Draft | undefined) {
  if (d && isDirty(d)) drafts.set(id, d);
  else drafts.delete(id);
}
export const hasDraft = (id: string) => drafts.has(id);

export type SaveResult = { ok: true; row: ReviewRow } | { ok: false; conflict: true } | { ok: false; error: string; unavailable?: boolean };

/** Saves over the revision the draft was typed on. 409: someone saved first; the latest is read so both can be shown. */
export async function saveHubNote(row: ReviewRow, d: Draft, close: Pick<ReviewNoteInput, 'status' | 'statusReason'> = {}): Promise<SaveResult> {
  if (d.note.length > NOTE_MAX || d.fix.length > NOTE_MAX) return { ok: false, error: `Each field holds at most ${NOTE_MAX} characters.` };
  if (typeof api().saveReviewNote !== 'function') return { ok: false, error: 'This hub cannot keep notes yet.', unavailable: true };
  try {
    const saved = cleanRow(await api().saveReviewNote(row.id, { note: d.note, fix: d.fix, revision: d.rev, ...close }));
    if (!saved || saved.id !== row.id) return { ok: false, error: 'The hub sent back something else. Nothing was changed here.' };
    putRows([saved]);
    // an older hub saves the notes and leaves the status out
    if (close.status && close.status !== (saved.status ?? 'open')) return { ok: false, error: 'This hub cannot close findings yet. Update the hub first.', unavailable: true };
    return { ok: true, row: saved };
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      const latest = cleanRow((e.body as { row?: unknown } | undefined)?.row ?? e.body);
      if (latest?.id === row.id) putRows([latest]);
      else await loadSession(row.sessionId, true);
      return { ok: false, conflict: true };
    }
    if (isUnavailable(e)) return { ok: false, error: 'This hub cannot keep notes yet.', unavailable: true };
    return { ok: false, error: words(e) };
  }
}

// ---------------------------------------------------------------------------
// Going to a finding in its session
// ---------------------------------------------------------------------------

export type FocusWhere = 'review' | 'chat';
const focus = new Map<string, { messageId: string; where: FocusWhere }>();

/** Asks the session's desk to open this finding (or show it in the chat) when it opens. */
export const setFocus = (sessionId: string, messageId: string, where: FocusWhere) => focus.set(sessionId, { messageId, where });
export const peekFocus = (sessionId: string) => focus.get(sessionId);
/** The finding to open, once. */
export function takeFocus(sessionId: string) {
  const f = focus.get(sessionId);
  focus.delete(sessionId);
  return f;
}

// ---------------------------------------------------------------------------
// Projects, filters, assets
// ---------------------------------------------------------------------------

/** A project is one folder on one device. */
export const projectKey = (r: Pick<ReviewRow, 'device' | 'cwd'>) => `${r.device}\u0000${r.cwd}`;
export const projectName = (r: Pick<ReviewRow, 'cwd'>) => folderName(r.cwd) || r.cwd || 'No folder';

/** The rows the owner may see here: an incognito session's never, even if a hub sent them. */
export function visibleRows(rows: ReviewRow[], sessions: Record<string, Pick<Session, 'incognito'> | undefined>): ReviewRow[] {
  return rows.filter((r) => !sessions[r.sessionId]?.incognito);
}

export interface ProjectInfo {
  key: string;
  device: string;
  cwd: string;
  name: string;
  count: number;
}

/** Projects in the rows, most findings first. */
export function projectsOf(rows: ReviewRow[]): ProjectInfo[] {
  const m = new Map<string, ProjectInfo>();
  for (const r of rows) {
    const k = projectKey(r);
    const p = m.get(k) ?? { key: k, device: r.device, cwd: r.cwd, name: projectName(r), count: 0 };
    p.count++;
    m.set(k, p);
  }
  return [...m.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export interface SessionInfo {
  id: string;
  title: string;
  device: string;
  cwd: string;
  /** The newest row's time, or the session's own when it has none. */
  at: number;
  count: number;
}

/** Sessions in the rows, newest first, plus the given sessions with no rows loaded yet. */
export function sessionsOf(rows: ReviewRow[], extra: Array<Pick<Session, 'id' | 'title' | 'device' | 'cwd' | 'createdAt'>> = []): SessionInfo[] {
  const m = new Map<string, SessionInfo>();
  for (const r of rows) {
    const s = m.get(r.sessionId) ?? { id: r.sessionId, title: r.sessionTitle, device: r.device, cwd: r.cwd, at: 0, count: 0 };
    s.count++;
    s.at = Math.max(s.at, r.createdAt);
    m.set(r.sessionId, s);
  }
  for (const s of extra) if (!m.has(s.id)) m.set(s.id, { id: s.id, title: s.title, device: s.device, cwd: s.cwd ?? '', at: s.createdAt ?? 0, count: 0 });
  return [...m.values()].sort((a, b) => b.at - a.at);
}

export interface RowFilter {
  project: string;
  session: string;
  state: 'all' | RowState;
  query: string;
}

export const NO_FILTER: RowFilter = { project: 'all', session: 'all', state: 'all', query: '' };

/** The rows one filter shows; every word must appear in the title, place, summary, notes, fix or session title. */
export function pickRows(rows: ReviewRow[], f: RowFilter): ReviewRow[] {
  const q = f.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    if (f.project !== 'all' && projectKey(r) !== f.project) return false;
    if (f.session !== 'all' && r.sessionId !== f.session) return false;
    if (f.state !== 'all' && r.state !== f.state) return false;
    if (!q.length) return true;
    const text = [r.title, r.location, r.summary, r.note, r.fix, r.statusReason, r.sessionTitle].join('\n').toLowerCase();
    return q.every((w) => text.includes(w));
  });
}

export const countStates = (rows: ReviewRow[]): Record<RowState, number> => {
  const c = { confirmed: 0, partial: 0, refuted: 0 };
  for (const r of rows) c[r.state]++;
  return c;
};

/**
 * The resource a documented location names: a file without its line and
 * column, a URL without its fragment, a route as written. Empty: unknown.
 */
export function resourceOf(location: string): string {
  const l = location.trim().replace(/\s+/g, ' ');
  if (!l) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(l)) return l.replace(/#.*$/, '');
  return l.replace(/#L\d+(?:-L?\d+)?$/i, '').replace(/:\d+(?::\d+)?(?:-\d+)?$/, '');
}

export interface Asset {
  key: string;
  resource: string;
  rows: ReviewRow[];
  counts: Record<RowState, number>;
  sessions: number;
}

export interface AssetGroup {
  project: ProjectInfo;
  assets: Asset[];
  /** Rows with no documented location, kept apart, never merged into an asset. */
  unknown: ReviewRow[];
}

/** Rows grouped by project, then by the resource their location names. Built from the rows only: nothing is discovered. */
export function assetGroups(rows: ReviewRow[]): AssetGroup[] {
  return projectsOf(rows).map((project) => {
    const mine = rows.filter((r) => projectKey(r) === project.key);
    const by = new Map<string, ReviewRow[]>();
    const unknown: ReviewRow[] = [];
    for (const r of mine) {
      const res = resourceOf(r.location);
      if (!res) unknown.push(r);
      else by.set(res, [...(by.get(res) ?? []), r]);
    }
    const assets = [...by.entries()]
      .map(([resource, list]) => ({ key: `${project.key}\u0000${resource}`, resource, rows: newest(list), counts: countStates(list), sessions: new Set(list.map((r) => r.sessionId)).size }))
      .sort((a, b) => b.counts.confirmed - a.counts.confirmed || b.rows.length - a.rows.length || a.resource.localeCompare(b.resource));
    return { project, assets, unknown: newest(unknown) };
  });
}

export const newest = (rows: ReviewRow[]) => [...rows].sort((a, b) => b.createdAt - a.createdAt);

// ---------------------------------------------------------------------------
// Comparing two sessions of one project
// ---------------------------------------------------------------------------

/** Rows match on the title (case and spacing aside) and the exact documented location. */
export const matchKey = (r: Pick<ReviewRow, 'title' | 'location'>) => `${r.title.trim().replace(/\s+/g, ' ').toLowerCase()}\u0000${r.location.trim().replace(/\s+/g, ' ')}`;

export interface Match {
  key: string;
  title: string;
  location: string;
  /** Rows in the earlier session (more than one: recorded more than once). */
  a: ReviewRow[];
  b: ReviewRow[];
}

export interface Comparison {
  /** Recorded in both. */
  both: Match[];
  /** Recorded in the later session only. */
  added: Match[];
  /** Recorded in the earlier session only. Not seen is not fixed. */
  notSeen: Match[];
  /** A side was not read whole: new and not seen may be wrong. */
  partial: boolean;
}

/** The two sessions belong to one project: same device and folder. */
export const sameProject = (a: Pick<SessionInfo, 'device' | 'cwd'>, b: Pick<SessionInfo, 'device' | 'cwd'>) => a.device === b.device && a.cwd === b.cwd;

export function compareRows(a: ReviewRow[], b: ReviewRow[], complete: { a: boolean; b: boolean }): Comparison {
  const m = new Map<string, Match>();
  const add = (r: ReviewRow, side: 'a' | 'b') => {
    const k = matchKey(r);
    const x = m.get(k) ?? { key: k, title: r.title, location: r.location, a: [], b: [] };
    x[side].push(r);
    m.set(k, x);
  };
  for (const r of a) add(r, 'a');
  for (const r of b) add(r, 'b');
  const all = [...m.values()].map((x) => ({ ...x, a: newest(x.a), b: newest(x.b) }));
  const by = (x: Match) => x.title.toLowerCase();
  const sort = (l: Match[]) => l.sort((p, q) => by(p).localeCompare(by(q)));
  return {
    both: sort(all.filter((x) => x.a.length && x.b.length)),
    added: sort(all.filter((x) => !x.a.length)),
    notSeen: sort(all.filter((x) => !x.b.length)),
    partial: !complete.a || !complete.b,
  };
}

/** The newest state on each side, and whether it moved. */
export function stateMove(x: Match): { from?: RowState; to?: RowState; moved: boolean } {
  const from = x.a[0]?.state;
  const to = x.b[0]?.state;
  return { from, to, moved: !!from && !!to && from !== to };
}
