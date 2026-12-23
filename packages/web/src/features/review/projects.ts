/**
 * Security projects in the app (tested in test/security-projects.test.tsx):
 * the list and each project as the hub sends them, read again when a chat of
 * the project posts a finding or its entry points, starts or stops, and the
 * pure parts of the project page: entry points merged across chats, what
 * needs work, the weaknesses found and the hunt classes not run yet.
 */
import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import type { SecurityLogin, SecurityProject, SecurityProjectDetail, SecurityProjectList, SecurityRetest, SecuritySweep, SecurityTest } from '@conclave/core/client/security-projects';
import type { ReviewSurface } from '@conclave/core/client/review';
import type { Message, Session } from '@conclave/core/types';
import { api } from '@/lib/api';
import { hrefOf } from '@/lib/recents';
import { useHub, type HubState } from '@/store/store';
import { modeOf } from '@/features/home/start';
import { placeKey, weaknessOf } from './graphModel';
import { cleanRow, countStates, isUnavailable, matchKey, newest, putRows, setFocus, visibleRows, type FocusWhere, type LoadStatus, type ReviewRow } from './hubRows';

export type ProjectItem = SecurityProjectList['items'][number];

interface ListLoad {
  status: LoadStatus;
  items: ProjectItem[];
  /** With items shown: the last read failed and they may be old. */
  error?: string;
}
export interface DetailLoad {
  /** `gone`: this hub keeps projects, but not this one. */
  status: LoadStatus | 'gone';
  detail?: SecurityProjectDetail;
  error?: string;
}

const EMPTY = { list: { status: 'idle', items: [] } as ListLoad, details: {} as Record<string, DetailLoad> };
export const useProjectStore = create<typeof EMPTY>(() => EMPTY);
export const resetProjects = () => useProjectStore.setState(EMPTY, true);

export const projectHref = (id: string, view?: string) => `/security/p/${encodeURIComponent(id)}${view ? `?view=${view}` : ''}`;

// ---------------------------------------------------------------------------
// Reading the hub
// ---------------------------------------------------------------------------

const words = (e: unknown) => (e instanceof Error ? e.message : String(e));
const reads = new Map<string, Promise<void>>();
const again = new Set<string>();

/** One read of a thing at a time; asked for meanwhile, it runs once more, so the last answer is never an old one. */
function oneAtATime(key: string, read: () => Promise<void>): Promise<void> {
  const going = reads.get(key);
  if (going) return again.add(key), going;
  const run = (async () => {
    do {
      again.delete(key);
      await read();
    } while (again.has(key));
    reads.delete(key);
  })();
  reads.set(key, run);
  return run;
}

/** A read that began before a save answers with the old name, brief and inbox: the copy that changed last stands. */
const newer = <T extends SecurityProject>(read: T, held: SecurityProject | undefined): T =>
  held && held.updatedAt > read.updatedAt ? { ...read, name: held.name, brief: held.brief, inbox: held.inbox, archived: held.archived, updatedAt: held.updatedAt } : read;

const setList = (list: ListLoad) => useProjectStore.setState({ list });

export function loadProjects(): Promise<void> {
  return oneAtATime('list', async () => {
    const was = useProjectStore.getState().list;
    if (was.status !== 'ready') setList({ status: 'loading', items: [] });
    try {
      const { items } = await api().securityProjects();
      const held = new Map(useProjectStore.getState().list.items.map((i) => [i.id, i]));
      setList({ status: 'ready', items: Array.isArray(items) ? items.map((i) => newer(i, held.get(i.id))) : [] });
    } catch (e) {
      if (isUnavailable(e)) setList({ status: 'unavailable', items: [] });
      else setList({ ...useProjectStore.getState().list, status: was.status === 'ready' ? 'ready' : 'error', error: words(e) });
    }
  });
}

const setDetail = (id: string, d: DetailLoad) => useProjectStore.setState((s) => ({ details: { ...s.details, [id]: d } }));

/** The project as the hub sent it, checked: rows of chats that are not its own never show here. */
function cleanDetail(id: string, d: SecurityProjectDetail): SecurityProjectDetail {
  if (d?.project?.id !== id) throw new Error('the hub answered for another project');
  const own = new Set(d.sessions.map((s) => s.id));
  const findings = d.findings.map(cleanRow).filter((r): r is ReviewRow => !!r && own.has(r.sessionId));
  return { ...d, findings: visibleRows(findings, useHub.getState().sessions), surface: d.surface.filter((s) => own.has(s.sessionId)), sweeps: d.sweeps.filter((s) => own.has(s.sessionId)) };
}

/** Role logins changed here, per project. They have no one time to compare, and a removed one has none: a read that began before a change keeps the list held here. */
const loginEdits = new Map<string, number>();

export function loadProject(id: string): Promise<void> {
  return oneAtATime(`p:${id}`, async () => {
    const was = useProjectStore.getState().details[id];
    if (!was?.detail) setDetail(id, { status: 'loading' });
    const edits = loginEdits.get(id);
    try {
      const detail = cleanDetail(id, await api().securityProject(id));
      putRows(detail.findings);
      const held = useProjectStore.getState().details[id]?.detail;
      const logins = held && loginEdits.get(id) !== edits ? held.logins : detail.logins;
      setDetail(id, { status: 'ready', detail: { ...detail, project: newer(detail.project, held?.project), logins } });
    } catch (e) {
      if (isUnavailable(e)) {
        // an old hub and a deleted project both answer 404: the list tells them apart
        await loadProjects();
        const { status, error } = useProjectStore.getState().list;
        setDetail(id, status === 'unavailable' ? { status } : status === 'ready' ? { status: 'gone' } : { status: 'error', error });
      } else setDetail(id, was?.detail ? { ...useProjectStore.getState().details[id], error: words(e) } : { status: 'error', error: words(e) });
    }
  });
}

/** What a saved change answers with, put where it shows. */
export function putProject(p: SecurityProject) {
  useProjectStore.setState((s) => {
    const d = s.details[p.id];
    return {
      list: { ...s.list, items: s.list.items.map((i) => (i.id === p.id ? { ...i, ...p } : i)) },
      details: d?.detail ? { ...s.details, [p.id]: { ...d, detail: { ...d.detail, project: p } } } : s.details,
    };
  });
}

/** A login saved or removed here, put in its own project whatever page is open by now. */
export function changeLogins(id: string, change: (list: SecurityLogin[]) => SecurityLogin[]) {
  loginEdits.set(id, (loginEdits.get(id) ?? 0) + 1);
  const d = useProjectStore.getState().details[id];
  if (d?.detail) setDetail(id, { ...d, detail: { ...d.detail, logins: change(d.detail.logins ?? []) } });
}

// ---------------------------------------------------------------------------
// Live
// ---------------------------------------------------------------------------

const lasts = new WeakMap<Message[], string>();
/** The newest finding or surface notice a chat holds here. Not a count: a chat that is not open keeps only its last messages. */
function lastNotice(list: Message[] | undefined): string {
  if (!list) return '';
  let id = lasts.get(list);
  if (id === undefined) lasts.set(list, (id = list.findLast((m) => m.kind === 'notice' && (m.meta?.type === 'finding' || m.meta?.type === 'surface'))?.id ?? ''));
  return id;
}

/** Changes when one of these hunts posts, starts, stops or gets a name. */
const newsOf = (h: HubState, mine: (s: Session) => boolean): string =>
  Object.values(h.sessions)
    .filter((s) => modeOf(s) === 'security' && !s.incognito && mine(s))
    .map((s) => `${s.id} ${s.status} ${lastNotice(h.messages[s.id])} ${s.title}`)
    .join('\n');

/** Reads when opened, then again on news. A hunt posts in bursts: wait for the end of one. */
function useLive(key: string, mine: (s: Session) => boolean, read: () => void) {
  const news = useHub((h) => newsOf(h, mine));
  /** The store as the last read began: the first answer says which chats are ours, so only then can their news be compared. */
  const seen = useRef<{ key: string; hub: HubState }>(undefined);
  useEffect(() => {
    const start = () => {
      seen.current = { key, hub: useHub.getState() };
      read();
    };
    if (seen.current?.key !== key) return start();
    if (newsOf(seen.current.hub, mine) === news) return;
    const t = setTimeout(start, 400);
    return () => clearTimeout(t);
  }, [key, news]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function useProjects(): ListLoad {
  useLive('list', () => true, () => void loadProjects());
  return useProjectStore((s) => s.list);
}

export function useProject(id: string): DetailLoad {
  const load = useProjectStore((s) => s.details[id]);
  const d = load?.detail;
  useLive(id, (s) => !!d && (samePlace(s, d.project) || d.sessions.some((x) => x.id === s.id)), () => void loadProject(id));
  return load ?? { status: 'idle' };
}

// ---------------------------------------------------------------------------
// Places
// ---------------------------------------------------------------------------

type Place = { device: string; cwd?: string };
const trim = (p: string) => p.replace(/\\/g, '/').replace(/(.)\/+$/, '$1');
const tilde = (p: string) => p.replace(/^((\/home|\/Users|[A-Za-z]:\/Users)\/[^/]+|\/root)(?=\/|$)/, '~');

/** The same folder on the same device. A chat may hold ~/hunts/acme where the project holds the whole path. */
export function samePlace(a: Place, b: Place): boolean {
  if (a.device !== b.device || !a.cwd || !b.cwd) return false;
  const [x, y] = [trim(a.cwd), trim(b.cwd)];
  return x === y || (x.startsWith('~') !== y.startsWith('~') && tilde(x) === tilde(y));
}

/** The project a folder belongs to, once the list is read. */
export function useProjectAt(place: Place | undefined): ProjectItem | undefined {
  const list = useProjectStore((s) => s.list);
  const ask = !!place && list.status === 'idle';
  useEffect(() => {
    if (ask) void loadProjects();
  }, [ask]);
  return place && list.items.find((p) => samePlace(p, place));
}

/** Opens a finding where it was recorded: on its chat's desk, or in the chat. */
export function openFinding(row: ReviewRow, where: FocusWhere, navigate: (to: string) => void) {
  setFocus(row.sessionId, row.id, where);
  const s = useHub.getState().sessions[row.sessionId];
  navigate(s ? hrefOf(s) : `/s/${row.sessionId}`);
}

// ---------------------------------------------------------------------------
// The project page's views (pure)
// ---------------------------------------------------------------------------

export interface Endpoint {
  key: string;
  entry: string;
  /** Where it is handled, as each chat wrote it. */
  where: string[];
  rows: ReviewRow[];
  /** The newest test per weakness and role, worst result first. */
  tests: SecurityTest[];
}

const SEVERITY = ['high', 'medium', 'low'];
const rank = (r: ReviewRow) => (r.severity ? SEVERITY.indexOf(r.severity) : SEVERITY.length);
/** Groups of findings, worst first: a refuted or closed finding weighs less than any other, no finding least. */
const top = (rows: ReviewRow[]) => Math.min(9, ...rows.map((r) => (r.state === 'refuted' || r.status ? 8 : rank(r))));
const worst = (a: ReviewRow[], b: ReviewRow[]) => top(a) - top(b) || countStates(b).confirmed - countStates(a).confirmed || b.length - a.length;

/** Worst first: the order results are listed and counted in. */
export const RESULTS: Array<SecurityTest['result']> = ['vulnerable', 'unclear', 'blocked', 'clean'];

/** Every mapped or tested entry point once: the same method and path in two chats is one row, whatever its parameters are called. */
export function endpointsOf(surface: ReviewSurface[], rows: ReviewRow[], tests: SecurityTest[] = []): Endpoint[] {
  const by = new Map<string, Endpoint>();
  for (const s of surface)
    for (const e of s.entries) {
      const key = placeKey(e.entry);
      const at = by.get(key) ?? { key, entry: e.entry, where: [], rows: [], tests: [] };
      if (e.where && !at.where.includes(e.where)) at.where.push(e.where);
      by.set(key, at);
    }
  for (const t of [...tests].sort((a, b) => b.at - a.at)) {
    const key = placeKey(t.entry);
    const at = by.get(key) ?? { key, entry: t.entry, where: [], rows: [], tests: [] };
    if (!at.tests.some((x) => x.weakness === t.weakness && x.role === t.role)) at.tests.push(t);
    by.set(key, at);
  }
  for (const e of by.values()) e.tests.sort((a, b) => RESULTS.indexOf(a.result) - RESULTS.indexOf(b.result) || a.weakness.localeCompare(b.weakness) || a.role.localeCompare(b.role));
  for (const r of rows) by.get(placeKey(r.entry || r.location))?.rows.push(r);
  const path = (e: Endpoint) => e.entry.replace(/^[A-Z]+\s+/, '');
  return [...by.values()].sort((a, b) => worst(a.rows, b.rows) || path(a).localeCompare(path(b)) || a.entry.localeCompare(b.entry));
}

/** The retests of one finding or bug, newest first. */
export const retestsOf = (list: SecurityRetest[] | undefined, id: string) => (list ?? []).filter((r) => r.subject === id).sort((a, b) => b.at - a.at);

/** Open findings to work on, worst first. One recorded in two chats counts once, as its newest record has it. */
export function needsWork(rows: ReviewRow[]): ReviewRow[] {
  const latest = new Map<string, ReviewRow>();
  for (const r of newest(rows)) if (!latest.has(matchKey(r))) latest.set(matchKey(r), r);
  return [...latest.values()].filter((r) => r.state !== 'refuted' && !r.status).sort((a, b) => rank(a) - rank(b) || Number(b.state === 'confirmed') - Number(a.state === 'confirmed') || b.createdAt - a.createdAt);
}

/** The weaknesses found, with their findings; those that name none come last. A refuted finding is no weakness. */
export function weaknessGroups(rows: ReviewRow[]): Array<{ cwe?: string; rows: ReviewRow[] }> {
  const by = new Map<string | undefined, ReviewRow[]>();
  for (const r of rows) if (r.state !== 'refuted') by.set(weaknessOf(r), [...(by.get(weaknessOf(r)) ?? []), r]);
  return [...by].map(([cwe, list]) => ({ cwe, rows: list })).sort((a, b) => Number(!a.cwe) - Number(!b.cwe) || worst(a.rows, b.rows));
}

/** The hunt classes no chat of the project has run. */
export const notRun = (classes: string[], sweeps: SecuritySweep[]) => classes.filter((c) => !sweeps.some((s) => s.huntClass === c));

/** Hosts as typed, one per line or with commas, each once. */
export const hostsOf = (text: string) => [...new Set(text.split(/[\n,]+/).map((h) => h.trim()).filter(Boolean))];
