/**
 * The sessions in the sidebar (desktop) and the drawer (phone), as the
 * Claude app lists them: the conversations of the mode the switch is on,
 * one row each (the title, and "running" or "waiting" as a word while it
 * runs or waits on you; the device is in the session's header), in groups.
 *
 * Every mode but the assistant's goes by project (one group per project
 * across devices, the + of a group starts a session there; a chat in a
 * project goes under it, other chats under Chats, last), by device, or by
 * time (Today, Yesterday, This week, Older), Pinned first. Inside each group
 * the rows go by last activity, date created or name (Sort by), and Show
 * keeps all, unread, running or waiting, or pinned only: the iPad's "Sort
 * and group" (ios ConclaveKit Logic/Drawer.swift). The assistant is one thread
 * (meta.home, GET /api/assistant/home), on top with no heading; its older
 * conversations are under History, newest first. Subagents, a workflow's
 * own agents, routine runs and what is archived stay out: they are not
 * places the owner went.
 *
 * Delegated work (a Delegate call's Code or Assistant session) has a group
 * of its own under the list in every mode, newest first: the title, who did
 * it and where ("Code on MadX Arch"), its state word, and the conversation it came
 * from as a quiet second line ("from Capstone chat"). Moved to the main
 * list, it is a normal session of its kind. Pure, so test/sidebar.test.ts
 * checks it.
 *
 * Imported chats (core session/imported.ts) that were never written in
 * here have a group of their own, Imported, after the mode's groups:
 * newest first by their original date, each with its source and that date
 * ("claude.ai, 2 May"), so an export of hundreds never floods Today. The
 * first message sent in one moves it to its date group.
 */
import type { Session } from '@conclave/core/types';
import { delegateMark, isDelegated, underParent } from '@conclave/core/session/delegated';
import { isUnread } from '@conclave/core/session/unread';
import { IMPORTED_KEY, IMPORTED_WORDS, byImportedDate, importedLabel, inImported } from '@conclave/core/session/imported';
import { CHATS, groupSessions, type GroupContext } from './grouping';
import { hrefOf, liveState } from './recents';
import { sessionRepo } from './github';

/** canvas lists files (features/canvas/files.tsx), not sessions: sideModeOf never returns it. */
export type SideMode = 'chat' | 'assistant' | 'code' | 'security' | 'canvas';
export type SideGroupBy = 'project' | 'device' | 'time';

export const SIDE_GROUP_WORDS: Record<SideGroupBy, string> = { project: 'Project', device: 'Device', time: 'Time' };

/** The order inside each group: newest activity, newest created, or by name. Pinned stays first. */
export type SideSort = 'activity' | 'created' | 'name';
export const SIDE_SORT_WORDS: Record<SideSort, string> = { activity: 'Last activity', created: 'Date created', name: 'Name' };
/** Few words for the control's summary: "Time, newest". */
export const SIDE_SORT_SHORT: Record<SideSort, string> = { activity: 'newest', created: 'created', name: 'A to Z' };

/** Which conversations the list shows. */
export type SideShow = 'all' | 'unread' | 'active' | 'pinned';
export const SIDE_SHOW_WORDS: Record<SideShow, string> = { all: 'All', unread: 'Unread', active: 'Running or waiting', pinned: 'Pinned only' };
/** The empty list's words under a filter. */
export const SIDE_SHOW_EMPTY: Record<SideShow, string> = { all: 'Nothing here.', unread: 'Nothing unread.', active: 'Nothing is running or waiting on you.', pinned: 'Nothing is pinned.' };

const titleOf = (s: Pick<Session, 'title' | 'kind'>) => s.title?.trim() || (s.kind === 'chat' ? 'New chat' : 'New session');

/** The time an order goes by; a session from before createdAt was kept counts its last activity. */
export function sortStamp(s: Pick<Session, 'createdAt' | 'updatedAt'>, sort: SideSort): number {
  return sort === 'created' && s.createdAt > 0 ? s.createdAt : s.updatedAt;
}

/** A comparator for Sort by: by name A to Z (case-insensitive), else the newest stamp first. */
export function bySort(sort: SideSort): (a: Session, b: Session) => number {
  return (a, b) => {
    if (sort === 'name') {
      const r = titleOf(a).localeCompare(titleOf(b), undefined, { sensitivity: 'base' });
      if (r) return r;
    }
    return sortStamp(b, sort) - sortStamp(a, sort);
  };
}

/** Show: true when the filter keeps the session. Running or waiting counts an open approval or question. */
export function showKeeps(s: Session, show: SideShow, waiting: ReadonlySet<string>): boolean {
  if (show === 'unread') return isUnread(s);
  if (show === 'pinned') return s.pinned;
  if (show === 'active') return waiting.has(s.id) || s.status === 'running' || s.status === 'waiting_approval' || s.status === 'waiting_input' || s.status === 'waiting_reset';
  return true;
}

/** How many rows the sidebar lists at most; All conversations has the rest. */
export const SIDE_LIMIT = 80;

const ASSISTANT = 'assistant';
const SECURITY = 'security';
const inWorkflow = (s: Session) => !!(s.meta as { workflow?: unknown } | undefined)?.workflow || s.tags.includes('workflow');
// a `conclave run` one-shot (packages/cli/src/commands/run.ts tags it): a test or a script, not a place the owner went
const cliRun = (s: Session) => s.tags.includes('cli-run');

/** Which switch a conversation belongs to (features/home/start.ts modeOf, kept here so this file stays pure). */
export function sideModeOf(s: Pick<Session, 'kind' | 'agent'>): SideMode {
  if (s.kind === 'chat') return 'chat';
  return s.agent === ASSISTANT ? 'assistant' : s.agent === SECURITY ? 'security' : 'code';
}

/** Code and Security list by project or device, in folders on computers. */
export const inFolders = (mode: SideMode) => mode === 'code' || mode === 'security';

/** The conversations of a mode the owner went to, newest first: their own, not archived, not a subagent's, a workflow's, a routine's or a `conclave run`. */
export function modeSessions(sessions: Iterable<Session>, mode: SideMode): Session[] {
  const out: Session[] = [];
  for (const s of sessions) {
    // an incognito session is open only where you are in it (core session/incognito.ts)
    if (s.archived || s.incognito || underParent(s) || s.routineId || inWorkflow(s) || cliRun(s)) continue;
    if (sideModeOf(s) !== mode) continue;
    out.push(s);
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

export interface SideRow {
  id: string;
  title: string;
  href: string;
  /** running: the word in signal. waiting: in amber, an approval or a question waits on the owner. */
  state?: 'running' | 'waiting';
  /** A reply came after the owner last opened it: the title is bold (core session/unread.ts). */
  unread?: boolean;
  /** A quiet word at the right: an imported chat's source and date ("claude.ai, 2 May"). */
  device?: string;
}

/** Where the + of a project group starts a session: the newest session's folder on its device, or its repository. */
export interface SideTarget {
  device: string;
  cwd?: string;
  repo?: string;
}

export interface SideGroupOut {
  key: string;
  label: string;
  rows: SideRow[];
  /** Project groups: where a new session in it starts. */
  target?: SideTarget;
  /** A project of this hub (key "p:<id>"), which can be shared with friends. */
  projectId?: string;
}

const DAY = 86_400_000;

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Today, Yesterday, This week (the five days before yesterday) or Older, on the local clock. */
export function timeBucket(t: number, now: number): { key: 'today' | 'yesterday' | 'week' | 'older'; label: string } {
  const today = startOfDay(now);
  if (t >= today) return { key: 'today', label: 'Today' };
  // the day before, by the calendar (a 23 or 25 hour day around a clock change stays one day)
  const yesterday = startOfDay(today - 1);
  if (t >= yesterday) return { key: 'yesterday', label: 'Yesterday' };
  if (t >= startOfDay(today - 6 * DAY)) return { key: 'week', label: 'This week' };
  return { key: 'older', label: 'Older' };
}

/** A group of repo sessions of one repository says the repository: their folders are worktrees named after the task. */
function repoOf(items: Session[]): string | undefined {
  const repo = sessionRepo(items[0])?.repo;
  return repo && items.every((s) => sessionRepo(s)?.repo === repo) ? repo : undefined;
}

function rowOf(s: Session, waiting: ReadonlySet<string>, device?: string): SideRow {
  return { id: s.id, title: s.title || (s.kind === 'chat' ? 'New chat' : 'New session'), href: hrefOf(s), state: liveState(s, waiting), ...(isUnread(s) ? { unread: true } : {}), ...(device ? { device } : {}) };
}

/** The + of a project group: its newest session's place. */
function targetOf(items: Session[]): SideTarget | undefined {
  const s = items[0];
  if (!s) return undefined;
  const repo = sessionRepo(s)?.repo;
  if (repo) return { device: s.device, repo };
  if (!s.cwd || s.cwd === '~') return undefined;
  return { device: s.device, cwd: s.cwd };
}

export interface SideInput {
  sessions: Session[];
  mode: SideMode;
  /** Every mode but the assistant's, which is its home thread and History. */
  by: SideGroupBy;
  /** The order inside each group; last activity when not given. */
  sort?: SideSort;
  /** Which conversations to list; all when not given. */
  show?: SideShow;
  ctx: GroupContext;
  /** Ids of sessions with an approval or a question open. */
  waiting?: ReadonlySet<string>;
  now: number;
  limit?: number;
  /** Filter this list: titles that have it, or for a session its agent, folder, project or device name (iPad Drawer.groups). */
  query?: string;
}

/** How many rows Imported lists at most in the sidebar; All conversations has every one. */
export const IMPORTED_LIMIT = 30;

/** Imported chats of a mode still in their own place, newest first by their original date. */
export function importedSessions(sessions: Iterable<Session>, mode: SideMode): Session[] {
  const out: Session[] = [];
  for (const s of sessions) if (inImported(s) && !underParent(s) && sideModeOf(s) === mode) out.push(s);
  return out.sort(byImportedDate);
}

/** The sidebar's groups for a mode, then Imported. */
export function sideGroups(i: SideInput): SideGroupOut[] {
  const waiting = i.waiting ?? new Set<string>();
  const needle = i.query?.trim().toLowerCase();
  // a filter looks past the row limits, as the iPad's: Imported is filtered before its 30
  const imported = (i.show ?? 'all') === 'all' ? importedSessions(i.sessions, i.mode).map((s) => ({ s, row: rowOf(s, waiting, importedLabel(s, i.now)) })) : [];
  const rows = imported.filter(({ s, row }) => !needle || sideMatches(s, row.title, needle, '')).slice(0, IMPORTED_LIMIT).map((x) => x.row);
  const tail = rows.length ? [{ key: IMPORTED_KEY, label: IMPORTED_WORDS, rows }] : [];
  if (!needle) return [...modeGroups(i), ...tail];
  const byId = new Map(i.sessions.map((s) => [s.id, s]));
  const groups = modeGroups({ ...i, limit: Infinity })
    .map((g) => ({ ...g, rows: g.rows.filter((r) => sideMatches(byId.get(r.id), r.title, needle, /^[pd]:/.test(g.key) ? g.label : '')) }))
    .filter((g) => g.rows.length);
  return [...groups, ...tail];
}

/** A row a filter keeps: its title has the words, or a session's agent, folder or named group (a project or a device) does. */
function sideMatches(s: Session | undefined, title: string, needle: string, group: string): boolean {
  if (title.toLowerCase().includes(needle)) return true;
  if (!s || s.kind === 'chat') return false;
  const folder = (s.cwd ?? '').replace(/[/\\]+$/, '').split(/[/\\]/).pop() ?? '';
  return [s.agent, folder, group].some((x) => x.toLowerCase().includes(needle));
}

function modeGroups(i: SideInput): SideGroupOut[] {
  const waiting = i.waiting ?? new Set<string>();
  const sort = i.sort ?? 'activity';
  const show = i.show ?? 'all';
  // the newest of what Show keeps, then in Sort by order (Array.sort is stable: ties stay newest first)
  const list = modeSessions(i.sessions, i.mode)
    .filter((s) => showKeeps(s, show, waiting))
    .slice(0, i.limit ?? SIDE_LIMIT)
    .sort(bySort(sort));
  const by = i.by;
  if (i.mode === 'assistant') {
    const home = list.filter((s) => s.meta?.home);
    const history = list.filter((s) => !s.meta?.home);
    return [
      ...(home.length ? [{ key: 'home', label: 'Assistant', rows: home.map((s) => rowOf(s, waiting)) }] : []),
      ...(history.length ? [{ key: 'history', label: 'History', rows: history.map((s) => rowOf(s, waiting)) }] : []),
    ];
  }
  if (by === 'time') {
    const out: SideGroupOut[] = [];
    const push = (key: string, label: string, s: Session) => {
      let g = out.find((x) => x.key === key);
      if (!g) out.push((g = { key, label, rows: [] }));
      g.rows.push(rowOf(s, waiting));
    };
    for (const s of list) {
      if (s.pinned) push('pinned', 'Pinned', s);
      else {
        const b = timeBucket(sortStamp(s, sort), i.now);
        push(b.key, b.label, s);
      }
    }
    const order = ['pinned', 'today', 'yesterday', 'week', 'older'];
    return out.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  }
  const pinned = list.filter((s) => s.pinned);
  const head: SideGroupOut[] = pinned.length ? [{ key: 'pinned', label: 'Pinned', rows: pinned.map((s) => rowOf(s, waiting)) }] : [];
  const groups = groupSessions(list.filter((s) => !s.pinned), by, i.ctx, bySort(sort)).map((g): SideGroupOut => {
    const project = by === 'project';
    const label = project ? (g.key === CHATS ? (i.mode === 'chat' ? 'Chats' : 'No folder') : (repoOf(g.items) ?? g.label)) : g.label;
    // the + starts where the newest session is, whatever the order
    const target = project && g.key !== CHATS ? targetOf([...g.items].sort((a, b) => b.updatedAt - a.updatedAt)) : undefined;
    return {
      key: g.key,
      label,
      rows: g.items.map((s) => rowOf(s, waiting)),
      ...(target ? { target } : {}),
      ...(g.key.startsWith('p:') ? { projectId: g.key.slice(2) } : {}),
    };
  });
  // by name the groups go A to Z by the name they show; Chats (no folder) stays last
  if (sort === 'name') groups.sort((a, b) => (a.key === CHATS ? 1 : 0) - (b.key === CHATS ? 1 : 0) || a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
  return [...head, ...groups];
}

/** What the sidebar calls the list: "Chats", "Assistant", "Hunts" or "Sessions". */
export function sideListWord(mode: SideMode): string {
  return mode === 'chat' ? 'Chats' : mode === 'assistant' ? 'Assistant' : mode === 'canvas' ? 'Programs and workflows' : mode === 'security' ? 'Hunts' : 'Sessions';
}

/** The words of the New row for a mode. */
export const NEW_WORDS: Record<SideMode, string> = { chat: 'New chat', assistant: 'Message assistant', code: 'New session', security: 'New hunt', canvas: 'All of Canvas' };

// ---------------------------------------------------------------------------
// Delegated work
// ---------------------------------------------------------------------------

/** The group's name, and its key in the folded groups (one for every mode). */
export const DELEGATED_WORDS = 'Delegated work';
export const DELEGATED_KEY = 'delegated';

/** How many rows Delegated work lists at most. */
export const DELEGATED_LIMIT = 30;

export interface DelegatedRow extends SideRow {
  /** Who did it and where: "Code on MadX Arch", "Assistant on madx". */
  who: string;
  /** The conversation it came from: "from Capstone chat". Undefined when that is gone. */
  from?: string;
}

/** Who did a delegated job and where: "Code on MadX Arch". The device by its name now, else the name it had. */
export function delegateWho(s: Session, ctx: Pick<GroupContext, 'devices'>): string {
  const mark = delegateMark(s);
  const who = mark?.to === 'assistant' || (!mark?.to && s.agent === ASSISTANT) ? 'Assistant' : 'Code';
  const where = ctx.devices[s.device]?.name || mark?.deviceName || s.device;
  return where ? `${who} on ${where}` : who;
}

/** The second line: "from Capstone chat", "from Plan my week in Assistant", "from Fix auth in Code". */
export function fromWords(parent: Pick<Session, 'title' | 'kind' | 'agent'> | undefined): string | undefined {
  if (!parent) return undefined;
  const mode = sideModeOf(parent);
  const title = parent.title?.trim() || (mode === 'chat' ? 'a chat' : 'a session');
  if (mode === 'chat') return /\bchat$/i.test(title) ? `from ${title}` : `from ${title} chat`;
  return `from ${title} in ${mode === 'assistant' ? 'Assistant' : mode === 'security' ? 'Security' : 'Code'}`;
}

/** Delegated work that is not archived, newest first, as rows. */
export function delegatedRows(i: { sessions: Session[]; ctx: GroupContext; waiting?: ReadonlySet<string>; limit?: number; show?: SideShow; /** Keeps rows whose title, who and where, or origin has it (iPad Drawer.delegated). */ query?: string }): DelegatedRow[] {
  const waiting = i.waiting ?? new Set<string>();
  const byId = new Map(i.sessions.map((s) => [s.id, s]));
  const needle = i.query?.trim().toLowerCase();
  return i.sessions
    .filter((s) => !s.archived && !s.incognito && isDelegated(s) && showKeeps(s, i.show ?? 'all', waiting))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((s) => {
      const from = fromWords(s.parentId ? byId.get(s.parentId) : undefined);
      return { ...rowOf(s, waiting), who: delegateWho(s, i.ctx), ...(from ? { from } : {}) };
    })
    .filter((r) => !needle || [r.title, r.who, r.from].some((x) => x?.toLowerCase().includes(needle)))
    .slice(0, i.limit ?? DELEGATED_LIMIT);
}

/** The Next look's heading style for a group key: dates and lists are quiet labels, projects, folders and devices are places. */
export function groupKind(key: string): 'date' | 'project' | 'device' {
  if (key.startsWith('p:') || key.startsWith('f:')) return 'project';
  if (key.startsWith('d:')) return 'device';
  return 'date';
}

/** A stable hue (0-359) for a group key, so a project keeps its colour across reloads and devices. */
export function hueOf(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return h % 360;
}

/** The first letter or digit of a title, upper case; "?" when it has none (the Next look's chat tile). */
export function firstLetter(title: string | undefined): string {
  return (title?.match(/[\p{L}\p{N}]/u)?.[0] ?? '?').toLocaleUpperCase();
}
