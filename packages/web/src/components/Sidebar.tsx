/**
 * The left sidebar on a computer, like the Claude app's
 * (docs/design/SPEC.md 5.3):
 *
 *   mark Conclave              [chat assistant code] [fold]
 *   Search                                          ⌘K
 *   New session
 *   Inbox                                            3
 *   Meetings (when on)                          in 42m
 *   Today, Tasks, Goals, Routines (Assistant only)
 *   More             (a menu: Workflows, Memory, Extensions, Usage, Devices, Advanced...)
 *
 *   ⇅ Sort and group                  Project, newest v
 *   conclave                                    + ...
 *     Move auth middleware to jose            running
 *   ...
 *   All conversations
 *
 *   (K) Kai, Owner, madx                             .
 *
 * The sessions are the mode's (the switch in the header), grouped by
 * project, device or time and sorted inside each group, with a Show filter
 * (Sort and group, kept for Chat apart from the rest, as on the iPad); the
 * assistant's are its thread and History. Delegated
 * work (a Delegate call's sessions) is a group of its own under them, in
 * every mode; its rows' menus can move one to the main list. Folded
 * (Cmd \), it is a strip of icons. The phone's drawer reuses the list
 * (SideSessions) and the account row.
 */
import { NextSidebar } from '@/features/next/side/NextSidebar';
import { MoveToFolder } from '@/features/next/side/MoveToFolder';
import { useNext } from '@/lib/next';
import { useEffect, useMemo, useRef, useState, type ComponentType, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from 'react';
import { Link, useLocation } from 'wouter';
import { ArrowUpDown, Bug, CalendarClock, ChevronDown, ChevronRight, Ellipsis, Inbox, ListTodo, PanelLeft, PanelLeftClose, Plus, Presentation, Search, ShieldCheck, SquarePen, Sun, Target } from 'lucide-react';
import type { Session } from '@conclave/core/types';
import { api } from '@/lib/api';
import { attempt, removeKey, upsertSession, useHub } from '@/store/store';
import { openPalette, toggleFolded, useUi } from '@/store/ui';
import { cn } from '@/lib/text';
import { useNow } from '@/lib/hooks';
import { askHome } from '@/lib/asks';
import { useIsOwner } from '@/lib/people';
import { groupKind, hueOf } from '@/lib/sidebar';
import { TopicIcon } from './TopicIcon';
import type { CSSProperties } from 'react';
import { projectHref, useProjectAt } from '@/features/review/projects';
import { DELEGATED_KEY, DELEGATED_WORDS, delegatedRows, inFolders, NEW_WORDS, SIDE_GROUP_WORDS, SIDE_SHOW_EMPTY, SIDE_SHOW_WORDS, SIDE_SORT_SHORT, SIDE_SORT_WORDS, sideGroups, sideListWord, type DelegatedRow, type SideGroupBy, type SideGroupOut, type SideMode, type SideRow, type SideShow, type SideSort } from '@/lib/sidebar';
import { SharedChatsGroup } from '@/features/chat/shared';
import { isDelegated } from '@conclave/core/session/delegated';
import { moveToMainList, MOVE_TO_MAIN } from '@/features/chat/delegated';
import { setRailOpen, setSideFilter, useChatUi } from '@/features/conversation/state';
import { openNew, ModeSwitch, useCurrentMode } from '@/features/home/ModeSwitch';
import { listedMode, useModeOn } from '@/features/home/modes';
import { SideFiles } from '@/features/canvas/files';
import { LazyShareProjectDialog } from '@/features/friends/ShareProject';
import { useMeetingHint } from '@/features/meeting/useMeetingHint';
import { Mark } from './brand/Mark';
import { Button } from './ui/Button';
import { Input } from './ui/Field';
import { MOD } from './ui/Kbd';
import { Tooltip } from './ui/Tooltip';
import { ConfirmDialog, Dialog, Menu, MenuList, Popover, type MenuItem } from './ui/Overlay';
import { AccountRow } from './AccountMenu';
import { isActive, MORE_ADVANCED, MORE_PAGES, OWNER_PAGES, sidePages, useInboxCount } from './nav';

export const SIDEBAR_W = 272;
export const SIDEBAR_FOLDED_W = 56;
/** The Next look's rail (r5 DESIGN.md §3). */
export const NEXT_SIDEBAR_W = 252;

const SEARCH_KEY = MOD === '⌘' ? '⌘K' : 'Ctrl K';

type Icon = ComponentType<{ className?: string; strokeWidth?: number; 'aria-hidden'?: boolean }>;

const ROW = 'relative flex h-8 w-full min-w-0 items-center gap-2.5 rounded-[8px] px-2.5 text-left text-[13.5px] transition-colors duration-[var(--dur-1)] focus-visible:-outline-offset-2';
const ROW_IDLE = 'text-fg-2 hov:bg-side-hover hov:text-fg';
const ROW_ON = 'bg-side-active text-fg';
/** A reply came after it was last opened (core session/unread.ts). */
export const UNREAD = 'font-semibold text-fg';

/** The pages that can have a row of their own, after Search and New; nav.ts sidePages says which show. The phone drawer uses them too. */
export const SIDE_ROWS: Record<string, { to: string; label: string; Icon: Icon; match?: (p: string) => boolean }> = {
  '/approvals': { to: '/approvals', label: 'Inbox', Icon: Inbox, match: (p) => p.startsWith('/approvals') || p.startsWith('/inbox') },
  '/meetings': { to: '/meetings', label: 'Meetings', Icon: Presentation },
  '/today': { to: '/today', label: 'Today', Icon: Sun },
  '/tasks': { to: '/tasks', label: 'Tasks', Icon: ListTodo },
  '/goals': { to: '/goals', label: 'Goals', Icon: Target },
  '/routines': { to: '/routines', label: 'Routines', Icon: CalendarClock },
  '/security': { to: '/security', label: 'Security desk', Icon: ShieldCheck },
  '/bugs': { to: '/bugs', label: 'Bug dashboard', Icon: Bug },
};

/** The mode the sidebar lists and starts: the open one, or Chat when it is a mode turned off in Settings (a hunt or Canvas opened by a link). */
export function useSideMode() {
  const mode = useCurrentMode();
  const prefs = useHub((s) => s.me?.preferences);
  return listedMode(mode, prefs);
}

/** A new conversation in the mode the switch is on. */
export function useNewConversation(): { words: string; start: () => void } {
  const mode = useSideMode();
  const [, navigate] = useLocation();
  return { words: NEW_WORDS[mode], start: () => openNew(mode, navigate) };
}

export function Sidebar() {
  const open = useChatUi((s) => s.railOpen);
  const next = useNext();
  // what floats at the bottom left (the toasts) sits past it
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--side-w', `${open ? (next ? NEXT_SIDEBAR_W : SIDEBAR_W) : SIDEBAR_FOLDED_W}px`);
    return () => void root.style.removeProperty('--side-w');
  }, [open, next]);
  // the Next look has its own expanded rail; folded stays Classic's strip
  return open ? next ? <NextSidebar /> : <Expanded /> : <Folded />;
}

function Expanded() {
  const [loc] = useLocation();
  const path = loc.split('?')[0];
  const owner = useIsOwner();
  const inbox = useInboxCount();
  const mode = useSideMode();
  const meetingsOn = useModeOn('meetings');
  const fresh = useNewConversation();
  const rows = sidePages(mode, meetingsOn)
    .map((to) => SIDE_ROWS[to])
    .filter((r) => owner || !OWNER_PAGES.has(r.to));
  return (
    <aside aria-label="Sidebar" className="flex h-full shrink-0 flex-col bg-side pt-safe" style={{ width: SIDEBAR_W }}>
      <div className="flex h-[52px] shrink-0 items-center gap-2 pr-2 pl-4">
        <Link href="/" aria-label="Conclave, Home" className="flex min-w-0 items-center rounded-[var(--r-1)]">
          {/* five modes leave no room for the word beside the switch: the mark alone */}
          <Mark size={20} />
        </Link>
        <ModeSwitch compact className="ml-auto" />
        <FoldButton />
      </div>
      <nav aria-label="Main" className="shrink-0 space-y-px px-2 pt-1">
        <SideButton Icon={Search} label="Search" hint={SEARCH_KEY} onClick={() => openPalette()} />
        <SideButton Icon={SquarePen} label={fresh.words} onClick={fresh.start} />
        {rows.map((r) => {
          const on = isActive(r, path);
          return (
            <Link key={r.to} href={r.to} aria-current={on ? 'page' : undefined} className={cn(ROW, on ? ROW_ON : ROW_IDLE)}>
              <r.Icon className="size-4 shrink-0" strokeWidth={1.75} aria-hidden />
              <span className="min-w-0 flex-1 truncate">{r.label}</span>
              {r.to === '/approvals' && inbox > 0 && (
                <span className="num text-[12.5px] font-medium text-warn">
                  {inbox > 99 ? '99+' : inbox}
                  <span className="sr-only"> waiting on you</span>
                </span>
              )}
              {r.to === '/meetings' && <MeetingHint />}
            </Link>
          );
        })}
        <MoreRow path={path} />
      </nav>
      {/* the list fades out over its last 20px above the account row, instead of a rule */}
      <div className="mt-4 min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-5 [mask-image:linear-gradient(to_bottom,black_calc(100%-20px),transparent)]">
        <SideSessions mode={mode} />
      </div>
      <div className="shrink-0 px-2 pt-1 pb-2 pb-safe">
        <AccountRow />
      </div>
    </aside>
  );
}

/** The folded sidebar: a strip of icons, the account at its foot. */
function Folded() {
  const [loc] = useLocation();
  const path = loc.split('?')[0];
  const inbox = useInboxCount();
  const meetingsOn = useModeOn('meetings');
  const fresh = useNewConversation();
  const icon = 'relative grid size-9 place-items-center rounded-[9px] text-fg-2 transition-colors duration-[var(--dur-1)] hov:bg-side-hover hov:text-fg';
  return (
    <aside aria-label="Sidebar" className="flex h-full shrink-0 flex-col items-center gap-1 bg-side pt-safe pb-2" style={{ width: SIDEBAR_FOLDED_W }}>
      <div className="grid h-[52px] place-items-center">
        <Link href="/" aria-label="Conclave, Home" className="grid size-9 place-items-center rounded-[9px] hov:bg-side-hover">
          <Mark size={20} />
        </Link>
      </div>
      {/* the modes one click away while the strip is all there is */}
      <ModeSwitch compact vertical className="mb-1" />
      <Tooltip content={`Open the sidebar (${MOD} \\)`} side="right">
        <button type="button" aria-label="Open the sidebar" onClick={() => setRailOpen(true)} className={icon}>
          <PanelLeft className="size-4" strokeWidth={1.75} aria-hidden />
        </button>
      </Tooltip>
      <Tooltip content={fresh.words} side="right">
        <button type="button" aria-label={fresh.words} onClick={fresh.start} className={icon}>
          <SquarePen className="size-4" strokeWidth={1.75} aria-hidden />
        </button>
      </Tooltip>
      <Tooltip content={`Search (${SEARCH_KEY})`} side="right">
        <button type="button" aria-label="Search" onClick={() => openPalette()} className={icon}>
          <Search className="size-4" strokeWidth={1.75} aria-hidden />
        </button>
      </Tooltip>
      <Tooltip content={inbox ? `Inbox, ${inbox} waiting` : 'Inbox'} side="right">
        <Link href="/approvals" aria-label={inbox ? `Inbox, ${inbox} waiting on you` : 'Inbox'} aria-current={path.startsWith('/approvals') ? 'page' : undefined} className={cn(icon, path.startsWith('/approvals') && 'bg-side-active text-fg')}>
          <Inbox className="size-4" strokeWidth={1.75} aria-hidden />
          {inbox > 0 && <span aria-hidden className="absolute top-1.5 right-1.5 size-[7px] rounded-full bg-warn" />}
        </Link>
      </Tooltip>
      {meetingsOn && <FoldedMeetings path={path} className={icon} />}
      <div className="flex-1" />
      <AccountRow compact />
    </aside>
  );
}

/** A live meeting's dot, else the next one's countdown. Mounted only while Meetings is on, so off fetches nothing. */
export function MeetingHint() {
  const meeting = useMeetingHint();
  if (meeting.live)
    return (
      <span className="mr-1 size-[7px] shrink-0 rounded-full bg-fault">
        <span className="sr-only">listening</span>
      </span>
    );
  return meeting.text ? <span className="num text-[12.5px] text-fg-3">{meeting.text}</span> : null;
}

function FoldedMeetings({ path, className }: { path: string; className: string }) {
  const meeting = useMeetingHint();
  const tip = meeting.live ? `Meetings, ${meeting.live.title} listening` : meeting.next ? `Meetings, ${meeting.next.title} ${meeting.text}` : 'Meetings';
  const on = path.startsWith('/meetings');
  return (
    <Tooltip content={tip} side="right">
      <Link href="/meetings" aria-label={tip} aria-current={on ? 'page' : undefined} className={cn(className, on && 'bg-side-active text-fg')}>
        <Presentation className="size-4" strokeWidth={1.75} aria-hidden />
        {meeting.live && <span aria-hidden className="absolute top-1.5 right-1.5 size-[7px] rounded-full bg-fault" />}
      </Link>
    </Tooltip>
  );
}

export function FoldButton() {
  return (
    <Tooltip content={`Hide the sidebar (${MOD} \\)`} side="bottom">
      <button type="button" aria-label="Hide the sidebar" onClick={() => setRailOpen(false)} className="grid size-7 shrink-0 place-items-center rounded-[7px] text-fg-3 transition-colors duration-[var(--dur-1)] hov:bg-side-hover hov:text-fg">
        <PanelLeftClose className="size-4" strokeWidth={1.75} aria-hidden />
      </button>
    </Tooltip>
  );
}

function SideButton({ Icon, label, hint, onClick }: { Icon: Icon; label: string; hint?: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cn(ROW, ROW_IDLE)}>
      <Icon className="size-4 shrink-0" strokeWidth={1.75} aria-hidden />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint && <span className="text-[12px] text-fg-4">{hint}</span>}
    </button>
  );
}

/** More: the pages without a row of their own, All conversations, then the Advanced fold (open while one of its pages is). */
/** `lead`: rows the Next rail moved into More (Meetings, Tools, a theme pack's actions), first; `hint`: words after "More" (a live meeting). */
export function MoreRow({ path, lead = [], hint }: { path: string; lead?: Array<{ to: string; label: string } | { label: string; run: () => void }>; hint?: ReactNode }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [fold, setFold] = useState<boolean>();
  const [, navigate] = useLocation();
  const owner = useIsOwner();
  const pages = MORE_PAGES.filter((p) => owner || !OWNER_PAGES.has(p.to));
  const inAdvanced = MORE_ADVANCED.some((p) => isActive(p, path));
  const advanced = fold ?? inAdvanced;
  const leadPages = lead.filter((l): l is { to: string; label: string } => 'to' in l);
  const on = inAdvanced || [...leadPages, ...pages].some((p) => isActive(p, path));
  const row = (p: { to: string; label: string; key?: string }): MenuItem => ({ label: p.label, hint: p.key ? `G ${p.key.toUpperCase()}` : undefined, checked: isActive(p, path) || undefined, onSelect: () => navigate(p.to) });
  const items: MenuItem[] = [
    ...lead.map((l) => ('to' in l ? row(l) : { label: l.label, onSelect: l.run })),
    ...pages.filter((p) => !leadPages.some((l) => l.to === p.to)).map(row),
    { separator: true, label: '' },
    // the iPad's More: filter the sidebar's list in place
    { label: 'Filter this list', onSelect: () => setSideFilter('') },
    { label: 'All conversations', hint: 'G S', checked: path === '/sessions' || undefined, onSelect: () => navigate('/sessions') },
    { separator: true, label: '' },
    { label: 'Advanced', hint: <ChevronDown size={14} className={cn('transition-transform', advanced && 'rotate-180')} aria-hidden />, expanded: advanced, keep: true, onSelect: () => setFold(!advanced) },
    ...(advanced ? MORE_ADVANCED.map(row) : []),
  ];
  const close = () => (setOpen(false), setFold(undefined));
  return (
    <>
      <button ref={ref} type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))} className={cn(ROW, on || open ? ROW_ON : ROW_IDLE)}>
        <Ellipsis className="size-4 shrink-0" strokeWidth={1.75} aria-hidden />
        <span className="min-w-0 flex-1 truncate">More</span>
        {hint}
      </button>
      <Popover anchor={ref} open={open} onClose={close} placement="right-start" width={232} maxHeight={520} label="More pages">
        <MenuList items={items} onDone={close} label="More pages" />
      </Popover>
    </>
  );
}

// ---------------------------------------------------------------------------
// The sessions
// ---------------------------------------------------------------------------

/** The Next look's changes to the list: chats in a folder (unless pinned) stay out, and the rail draws the filter field itself. */
export interface NextList {
  hide: ReadonlySet<string>;
}

/** The mode's list: Canvas lists files, the others their sessions. */
export function SideSessions(p: { mode: SideMode; phone?: boolean; onPick?: () => void; next?: NextList }) {
  return p.mode === 'canvas' ? <SideFiles phone={p.phone} onPick={p.onPick} /> : <ModeSessions {...p} />;
}

/** The mode's sessions in groups, with Group by (Code) and All conversations. `phone`: the drawer's sizes. */
function ModeSessions({ mode, phone, onPick, next }: { mode: SideMode; phone?: boolean; onPick?: () => void; next?: NextList }) {
  const all = useHub((s) => s.sessions);
  // a chat someone else owns lists under Shared with you, not with your own
  const shared = useHub((s) => s.sharedChats);
  const hide = next?.hide;
  const sessions = useMemo(() => Object.fromEntries(Object.entries(all).filter(([id, s]) => !shared[id] && !(hide?.has(id) && !s.pinned))), [all, shared, hide]);
  const projects = useHub((s) => s.projects);
  const devices = useHub((s) => s.devices);
  const approvals = useHub((s) => s.approvals);
  const questions = useHub((s) => s.questions);
  // Sort and group: Chat keeps its own choices, the other modes share theirs (iPad SidebarView)
  const chat = mode === 'chat';
  const by = useUi((s) => (chat ? s.sideGroupChat : s.sideGroup));
  const sort = useUi((s) => (chat ? s.sideSortChat : s.sideSort));
  const show = useUi((s) => (chat ? s.sideShowChat : s.sideShow));
  const folded = useUi((s) => s.foldedGroups);
  const now = useNow(60_000);
  const [loc] = useLocation();
  const path = loc.split('?')[0];
  // a subagent's request waits on you in the conversation it shows in (lib/asks.ts)
  const waiting = useMemo(() => new Set([...Object.values(approvals), ...Object.values(questions)].flatMap((x) => [x.sessionId, askHome(x)])), [approvals, questions]);
  const filter = useChatUi((s) => s.sideFilter);
  const query = filter?.trim() ?? '';
  const groups = useMemo(() => sideGroups({ sessions: Object.values(sessions), mode, by, sort, show, ctx: { projects, devices }, waiting, now, query }), [sessions, mode, by, sort, show, projects, devices, waiting, now, query]);
  const delegated = useMemo(() => delegatedRows({ sessions: Object.values(sessions), ctx: { projects, devices }, waiting, show, query }), [sessions, projects, devices, waiting, show, query]);
  const actions = useRowActions();
  const code = inFolders(mode);
  const sorting = mode !== 'assistant';
  const empty = query ? `Nothing matches "${query}".` : sorting && show !== 'all' ? SIDE_SHOW_EMPTY[show] : mode === 'chat' ? 'No chats.' : mode === 'assistant' ? 'No assistant conversations.' : mode === 'security' ? 'No hunts. They are listed by project.' : 'No sessions. They are listed by project.';

  return (
    <section aria-label={sideListWord(mode)}>
      {/* the control is the list's heading row; the list's name stays for screen readers */}
      <div className="flex items-center">
        <h2 className={cn(sorting ? 'sr-only' : 'm-0 flex min-w-0 flex-1 items-center truncate pl-2.5 font-medium text-fg-3', !sorting && (phone ? 'h-11 text-[13px]' : 'h-7 text-[12px]'))}>{sideListWord(mode)}</h2>
        {/* the phone's drawer has no More, and the Assistant no Sort and group: Filter sits beside its heading */}
        {!sorting && phone && filter === undefined && (
          <button type="button" onClick={() => setSideFilter('')} className="flex h-11 shrink-0 items-center gap-1.5 px-2.5 text-[13px] text-fg-3 hov:text-fg">
            <Search className="size-3.5" strokeWidth={2} aria-hidden />
            Filter
          </button>
        )}
      </div>
      {filter !== undefined && !(next && !phone) && <SideFilter value={filter} phone={phone} />}
      {sorting && <SortAndGroup chat={chat} by={by} sort={sort} show={show} phone={phone} nx={!!next} />}
      {groups.length === 0 && !(query && delegated.length) && <p className={cn('m-0 px-2.5 py-2 leading-[1.45] text-fg-3', phone ? 'text-[14px]' : 'text-[12.5px]')}>{empty}</p>}
      {groups.map((g) => (
        // a filter opens folded groups, so a match is never hidden
        <Group key={g.key} nx={!!next} g={g} folded={!query && folded.includes(`${mode}:${g.key}`)} foldKey={`${mode}:${g.key}`} path={path} phone={phone} onPick={onPick} actions={actions} titled={g.key !== 'home' && (code || groups.length > 1 || g.key !== 'today')} newIn={mode === 'security' ? 'security' : 'code'} />
      ))}
      {delegated.length > 0 && <DelegatedGroup rows={delegated} folded={!query && folded.includes(DELEGATED_KEY)} path={path} phone={phone} onPick={onPick} actions={actions} />}
      {/* chats someone else owns, and invites to accept (SHARED-WITH-MEMBERS.md 6) */}
      {mode === 'chat' && !query && <SharedChatsGroup phone={phone} onPick={onPick} />}
      <Link
        href="/sessions"
        onClick={onPick}
        className={cn('mt-2 flex items-center rounded-[8px] px-2.5 text-fg-3 transition-colors duration-[var(--dur-1)] hov:bg-side-hover hov:text-fg', phone ? 'min-h-11 text-[15px]' : 'h-8 text-[13px]', path === '/sessions' && 'bg-side-active text-fg')}
      >
        All conversations
      </Link>
      {actions.dialogs}
    </section>
  );
}

/** Filter this list (the iPad's sidebar field): the words narrow the list as you type; Done or Escape closes it. */
function SideFilter({ value, phone }: { value: string; phone?: boolean }) {
  return (
    <div className={cn('mb-1 flex items-center gap-2.5 rounded-[8px] bg-side-active px-2.5', phone ? 'h-11' : 'h-8')}>
      <Search className="size-4 shrink-0 text-fg-3" strokeWidth={1.75} aria-hidden />
      <input
        autoFocus
        value={value}
        aria-label="Filter this list"
        placeholder="Search chats"
        enterKeyHint="search"
        onChange={(e) => setSideFilter(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setSideFilter(undefined);
          }
        }}
        className={cn('min-w-0 flex-1 bg-transparent text-fg outline-none placeholder:text-fg-3 focus-visible:outline-none', phone ? 'text-[16px]' : 'text-[13.5px]')}
      />
      <button type="button" onClick={() => setSideFilter(undefined)} className={cn('shrink-0 text-fg-3 hov:text-fg', phone ? 'text-[14px]' : 'text-[12.5px]')}>
        Done
      </button>
    </div>
  );
}

/**
 * "Sort and group" (the iPad's groupByRow): Group by, Sort by and Show in one
 * menu. The right side says what is in force ("Time, newest"); a filter
 * other than All takes its place, in signal.
 */
function SortAndGroup({ chat, by, sort, show, phone, nx }: { chat: boolean; by: SideGroupBy; sort: SideSort; show: SideShow; phone?: boolean; /** The Next look (r8 §1.2 S8): a "Chats" header with a ⋯; an active filter shows dim after the word. */ nx?: boolean }) {
  const set = useUi.getState().set;
  const items: MenuItem[] = [
    { group: true, label: 'Group by' },
    ...(['project', 'device', 'time'] as SideGroupBy[]).map((g) => ({ label: SIDE_GROUP_WORDS[g], checked: by === g, onSelect: () => set(chat ? { sideGroupChat: g } : { sideGroup: g }) })),
    { separator: true, label: '' },
    { group: true, label: 'Sort by' },
    ...(['activity', 'created', 'name'] as SideSort[]).map((o) => ({ label: SIDE_SORT_WORDS[o], checked: sort === o, onSelect: () => set(chat ? { sideSortChat: o } : { sideSort: o }) })),
    { separator: true, label: '' },
    { group: true, label: 'Show' },
    ...(['all', 'unread', 'active', 'pinned'] as SideShow[]).map((f) => ({ label: SIDE_SHOW_WORDS[f], checked: show === f, onSelect: () => set(chat ? { sideShowChat: f } : { sideShow: f }) })),
    // the phone's drawer has no More menu: the filter is here too
    { separator: true, label: '' },
    { label: 'Filter this list', onSelect: () => setSideFilter('') },
  ];
  const size = phone ? 'text-[13px]' : 'text-[12px]';
  const label = `Sort and group, by ${SIDE_GROUP_WORDS[by]}, ${SIDE_SORT_WORDS[sort]}${show === 'all' ? '' : `, showing ${SIDE_SHOW_WORDS[show]}`}`;
  if (nx)
    return (
      <div className={cn('nx-chats-head', phone && 'nx-chats-phone')}>
        <span>{chat ? 'Chats' : 'Sessions'}</span>
        {show !== 'all' && <span className="nx-chats-filter">{SIDE_SHOW_WORDS[show]}</span>}
        <span className="flex-1" />
        <Menu
          label="Sort and group"
          width={220}
          items={items}
          trigger={({ ref, props }) => (
            <button ref={ref} type="button" aria-label={label} title="Sort and group" {...props} className="nx-head-btn">
              <Ellipsis className="size-4" strokeWidth={1.75} aria-hidden />
            </button>
          )}
        />
      </div>
    );
  return (
    <Menu
      label="Sort and group"
      width={220}
      items={items}
      trigger={({ ref, props }) => (
        <button
          ref={ref}
          type="button"
          aria-label={label}
          {...props}
          className={cn('flex w-full items-center gap-1.5 rounded-[6px] px-2.5 text-fg-3 transition-colors duration-[var(--dur-1)] hov:bg-side-hover hov:text-fg', phone ? 'h-11' : 'h-7', size)}
        >
          <ArrowUpDown className="size-3 shrink-0" strokeWidth={2} aria-hidden />
          <span className="shrink-0 font-medium">Sort and group</span>
          <span className={cn('ml-auto min-w-0 truncate', show === 'all' ? 'text-fg-4' : 'font-medium text-signal')}>{show === 'all' ? `${SIDE_GROUP_WORDS[by]}, ${SIDE_SORT_SHORT[sort]}` : SIDE_SHOW_WORDS[show]}</span>
          <ChevronDown className="size-3 shrink-0 text-fg-4" strokeWidth={2} aria-hidden />
        </button>
      )}
    />
  );
}

function Group({ nx, g, folded, foldKey, path, phone, onPick, actions, titled, newIn }: { nx?: boolean; g: SideGroupOut; folded: boolean; foldKey: string; path: string; phone?: boolean; onPick?: () => void; actions: RowActions; titled: boolean; /** What the group's + starts there: a Code session, or a hunt in Security. */ newIn: 'code' | 'security' }) {
  const [, navigate] = useLocation();
  const [share, setShare] = useState(false);
  const owner = useIsOwner();
  const project = !!g.target || g.key.startsWith('p:') || g.key.startsWith('f:');
  const hunts = useProjectAt(newIn === 'security' ? g.target : undefined);
  const menu: MenuItem[] = [
    ...(hunts ? [{ label: 'Open project', onSelect: () => navigate(projectHref(hunts.id)) }] : []),
    ...(g.target ? [{ label: 'New session here', onSelect: () => openNew(newIn, navigate, g.target) }] : []),
    { label: folded ? 'Show its sessions' : 'Fold it', onSelect: () => toggleFolded(foldKey) },
    ...(owner && g.projectId ? [{ label: 'Share with friends…', onSelect: () => setTimeout(() => setShare(true), 0) }] : []),
  ];
  return (
    <div role="group" aria-label={g.label} className={cn(titled && GROUP_GAP, nx && 'nx-group')} data-nx-kind={nx ? groupKind(g.key) : undefined} style={nx ? ({ '--h': hueOf(g.key) } as CSSProperties) : undefined}>
      {titled && (
        <GroupHeading nx={nx ? groupKind(g.key) : undefined} label={hunts?.name ?? g.label} href={hunts && projectHref(hunts.id)} onPick={onPick} folded={folded} onToggle={() => toggleFolded(foldKey)} phone={phone} actions={project}>
          {project && (
            <span className={cn('absolute top-1/2 right-1 flex -translate-y-1/2 items-center gap-0.5 transition-opacity duration-[var(--dur-1)]', !phone && 'opacity-0 group-hover/head:opacity-100 group-focus-within/head:opacity-100 coarse:opacity-100')}>
              {g.target && (
                <Tooltip content={`New session in ${g.label}`}>
                  <button type="button" aria-label={`New session in ${g.label}`} onClick={() => openNew(newIn, navigate, g.target)} className={cn(HEAD_BTN, phone && 'size-9')}>
                    <Plus className="size-3.5" strokeWidth={2} aria-hidden />
                  </button>
                </Tooltip>
              )}
              {/* a phone folds a group with a tap on its name; its other actions are a computer's */}
              {!phone && (
                <Menu
                  label={`${g.label} actions`}
                  width={210}
                  items={menu}
                  trigger={({ ref, props }) => (
                    <button ref={ref} type="button" aria-label={`${g.label} actions`} {...props} className={HEAD_BTN}>
                      <Ellipsis className="size-3.5" strokeWidth={2} aria-hidden />
                    </button>
                  )}
                />
              )}
            </span>
          )}
        </GroupHeading>
      )}
      {!folded && g.rows.map((r) => <Row key={r.id} nx={nx} r={r} active={path === r.href} phone={phone} onPick={onPick} actions={actions} />)}
      {g.projectId && <LazyShareProjectDialog open={share} onClose={() => setShare(false)} from={{ localProjectId: g.projectId, name: g.label }} />}
    </div>
  );
}

/** Space above a titled group, so its heading reads as the start of a section. */
export const GROUP_GAP = 'mt-4';
/** A group heading's words: 600 in full `--fg`, so it stands out from the regular 13.5px `--fg-2` rows. Sentence case, never uppercase (SPEC.md 2). */
export const GROUP_HEAD_TEXT = 'font-semibold text-fg';

/**
 * A sidebar group's heading (Today, Yesterday, a project, a device): a quiet
 * section label, not a row. No hover fill; the words are an h3 with a
 * button inside that folds the group, and the chevron shows on hover.
 * `actions`: room at the right for the project's + and ... (children).
 */
export function GroupHeading({ nx, label, href, onPick, folded, onToggle, phone, actions, children }: { /** The words open this page; the chevron alone folds the group. */ href?: string; onPick?: () => void; /** The Next look's heading style: dates as quiet small capitals, places by name with their colour. */ nx?: 'date' | 'project' | 'device'; label: string; folded: boolean; onToggle: () => void; phone?: boolean; actions?: boolean; children?: ReactNode }) {
  const Chevron = folded ? ChevronRight : ChevronDown;
  return (
    <div className={cn('group/head relative flex items-center', phone ? 'min-h-10' : 'h-6', nx && `nx-gh nx-gh-${nx}`)}>
      <h3 className="m-0 flex min-w-0 flex-1 self-stretch">
        {href ? (
          <span className={cn('flex min-w-0 flex-1 items-center text-left', GROUP_HEAD_TEXT, phone ? 'text-[14px]' : 'text-[13px]', actions && 'pr-14')}>
            <Link href={href} onClick={onPick} className="flex min-w-0 items-center gap-1 self-stretch pl-2.5 hov:underline">
              {nx === 'project' && <span aria-hidden className="nx-gh-dot" />}
              <span className="min-w-0 truncate">{label}</span>
            </Link>
            <button type="button" aria-label={`${folded ? 'Show' : 'Fold'} the chats of ${label}`} aria-expanded={!folded} onClick={onToggle} className={cn(HEAD_BTN, 'shrink-0', phone && 'size-9')}>
              <Chevron className="size-3" strokeWidth={2} aria-hidden />
            </button>
          </span>
        ) : (
        <button type="button" aria-expanded={!folded} onClick={onToggle} className={cn('flex min-w-0 flex-1 items-center gap-1 pl-2.5 text-left', GROUP_HEAD_TEXT, phone ? 'text-[14px]' : 'text-[13px]', actions && 'pr-14')}>
          {nx === 'project' && <span aria-hidden className="nx-gh-dot" />}
          <span className="min-w-0 truncate">{label}</span>
          <Chevron className={cn('size-3 shrink-0 text-fg-4 transition-opacity duration-[var(--dur-1)]', !folded && 'opacity-0 group-hover/head:opacity-100 group-focus-within/head:opacity-100')} strokeWidth={2} aria-hidden />
        </button>
        )}
      </h3>
      {children}
    </div>
  );
}

const HEAD_BTN = 'grid size-6 place-items-center rounded-[6px] text-fg-3 transition-colors duration-[var(--dur-1)] hov:bg-side-active hov:text-fg';

/** A row's state as a word (SPEC 0.4 rule 2): "running" in signal, "waiting" in amber. */
export function StateText({ state, phone }: { state: 'running' | 'waiting'; phone?: boolean }) {
  return (
    <span className={cn('shrink-0', phone ? 'text-[13px]' : 'text-[12px]', state === 'running' ? 'text-signal' : 'text-warn')}>
      {state}
      {state === 'waiting' && <span className="sr-only"> on you</span>}
    </span>
  );
}

function Row({ nx, r, active, phone, onPick, actions }: { nx?: boolean; r: SideRow; active: boolean; phone?: boolean; onPick?: () => void; actions: RowActions }) {
  return (
    <div className="group/row relative">
      <Link
        href={r.href}
        onClick={onPick}
        onContextMenu={(e: ReactMouseEvent<HTMLAnchorElement>) => {
          e.preventDefault();
          actions.open(r.id, e.currentTarget);
        }}
        aria-current={active ? 'page' : undefined}
        className={cn(ROW, 'gap-2 pr-2', phone ? 'min-h-11 text-[15px]' : 'group-hover/row:pr-8 group-focus-within/row:pr-8', active ? ROW_ON : ROW_IDLE, nx && 'nx-row')}
        data-unread={nx && r.unread ? '' : undefined}
      >
        {nx && <TopicIcon id={r.id} />}
        <span className={cn('min-w-0 flex-1 truncate', nx ? 'nx-title' : r.unread && UNREAD)}>{r.title}</span>
        {r.unread && <span className="sr-only">, new reply</span>}
        {nx && r.unread && <span aria-hidden className="nx-unread" />}
        {(r.device || r.state) && (
          <span className={cn('flex max-w-[45%] shrink-0 items-center gap-2', !phone && 'group-hover/row:hidden group-focus-within/row:hidden')}>
            {r.device && <span className={cn('min-w-0 truncate text-fg-4', phone ? 'text-[13px]' : 'text-[12px]')}>{r.device}</span>}
            {r.state && <StateText state={r.state} phone={phone} />}
          </span>
        )}
      </Link>
      {!phone && (
        <button
          type="button"
          aria-label={`Actions for ${r.title}`}
          aria-haspopup="menu"
          onClick={(e) => actions.open(r.id, e.currentTarget)}
          className="absolute top-1/2 right-1 grid size-6 -translate-y-1/2 place-items-center rounded-[6px] text-fg-3 opacity-0 transition-opacity duration-[var(--dur-1)] group-hover/row:opacity-100 group-focus-within/row:opacity-100 hov:bg-side-active hov:text-fg focus-visible:opacity-100"
        >
          <Ellipsis className="size-3.5" strokeWidth={2} aria-hidden />
        </button>
      )}
    </div>
  );
}

/**
 * Delegated work: a Delegate call's Code and Assistant sessions, newest
 * first, under the mode's list in every mode. It folds like a group, the
 * same on every switch. A row is the title and its dot, then a quiet second
 * line with who did it and where and the conversation it came from ("Code
 * on MadX Arch, from Capstone chat"); its menu has Move to main list.
 */
export function DelegatedGroup({ rows, folded, path, phone, onPick, actions }: { rows: DelegatedRow[]; folded: boolean; path: string; phone?: boolean; onPick?: () => void; actions: RowActions }) {
  const next = useNext();
  return (
    <div role="group" aria-label={DELEGATED_WORDS} data-delegated-group="" className={GROUP_GAP}>
      <GroupHeading nx={next ? 'date' : undefined} label={DELEGATED_WORDS} folded={folded} onToggle={() => toggleFolded(DELEGATED_KEY)} phone={phone} />
      {!folded && rows.map((r) => <DelegatedItem key={r.id} r={r} active={path === r.href} phone={phone} onPick={onPick} actions={actions} />)}
    </div>
  );
}

function DelegatedItem({ r, active, phone, onPick, actions }: { r: DelegatedRow; active: boolean; phone?: boolean; onPick?: () => void; actions: RowActions }) {
  // the Next look's phone drawer is denser: 44px rows so more chats fit under the folders
  const next = useNext();
  return (
    <div className="group/row relative" data-delegated-row="">
      <Link
        href={r.href}
        onClick={onPick}
        onContextMenu={(e: ReactMouseEvent<HTMLAnchorElement>) => {
          e.preventDefault();
          actions.open(r.id, e.currentTarget);
        }}
        aria-current={active ? 'page' : undefined}
        className={cn(
          'relative flex w-full min-w-0 flex-col justify-center rounded-[8px] px-2.5 text-left transition-colors duration-[var(--dur-1)] focus-visible:-outline-offset-2',
          phone ? (next ? 'min-h-11 py-1 text-[15px]' : 'min-h-14 py-1.5 text-[15px]') : 'min-h-11 py-1 text-[13.5px] group-hover/row:pr-8 group-focus-within/row:pr-8',
          active ? ROW_ON : ROW_IDLE,
          next && 'nx-drow',
        )}
        data-unread={next && r.unread ? '' : undefined}
      >
        <span className="flex min-w-0 items-center gap-2">
          {next && <TopicIcon id={r.id} />}
          <span className={cn('min-w-0 flex-1 truncate', next ? 'nx-title' : r.unread && UNREAD)}>{r.title}</span>
          {r.unread && <span className="sr-only">, new reply</span>}
          {next && r.unread && <span aria-hidden className="nx-unread" />}
          {r.state && (
            <span className={cn('flex shrink-0 items-center', !phone && 'group-hover/row:hidden group-focus-within/row:hidden')}>
              <StateText state={r.state} phone={phone} />
            </span>
          )}
        </span>
        {/* the quiet second line: who did it and where, then the conversation it came from */}
        <span className={cn('block min-w-0 truncate leading-[1.35] text-fg-4', phone ? 'text-[13px]' : 'text-[12px]')}>
          <span className="text-fg-3">{r.who}</span>
          {r.from && `, ${r.from}`}
        </span>
      </Link>
      {!phone && (
        <button
          type="button"
          aria-label={`Actions for ${r.title}`}
          aria-haspopup="menu"
          onClick={(e) => actions.open(r.id, e.currentTarget)}
          className="absolute top-1.5 right-1 grid size-6 place-items-center rounded-[6px] text-fg-3 opacity-0 transition-opacity duration-[var(--dur-1)] group-hover/row:opacity-100 group-focus-within/row:opacity-100 hov:bg-side-active hov:text-fg focus-visible:opacity-100"
        >
          <Ellipsis className="size-3.5" strokeWidth={2} aria-hidden />
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// A row's menu: Rename, Pin, Archive, Delete (delegated work: Move to main list first)
// ---------------------------------------------------------------------------

export interface RowActions {
  open: (id: string, anchor: HTMLElement) => void;
  dialogs: ReactNode;
}

export function useRowActions(): RowActions {
  const anchor = useRef<HTMLElement | null>(null);
  const [id, setId] = useState<string>();
  // Next look: Move to folder, for the owner only (useNext is false for everyone else)
  const next = useNext();
  const [moving, setMoving] = useState<string>();
  const [rename, setRename] = useState<Session>();
  const [title, setTitle] = useState('');
  const [del, setDel] = useState<Session>();
  const session = useHub((s) => (id ? s.sessions[id] : undefined));
  const [loc, navigate] = useLocation();
  const later = (fn: () => void) => () => setTimeout(fn, 0);
  const patch = async (s: Session, p: { pinned?: boolean; archived?: boolean; title?: string }) => {
    const next = await attempt(() => api().updateSession(s.id, p));
    if (next) upsertSession(next);
  };
  const delegated = !!session && isDelegated(session);
  const items: MenuItem[] = session
    ? [
        // delegated work: Move to main list first; a pin would not show while it is in Delegated work
        ...(delegated ? [{ label: MOVE_TO_MAIN, onSelect: () => void moveToMainList(session.id) }] : []),
        {
          label: 'Rename',
          onSelect: later(() => {
            setTitle(session.title);
            setRename(session);
          }),
        },
        ...(delegated ? [] : [{ label: session.pinned ? 'Unpin' : 'Pin', onSelect: () => void patch(session, { pinned: !session.pinned }) }]),
        ...(next ? [{ label: 'Move to folder…', onSelect: later(() => setMoving(session.id)) }] : []),
        { label: 'Archive', onSelect: () => void patch(session, { archived: true }) },
        { separator: true, label: '' },
        { label: 'Delete', danger: true, onSelect: later(() => setDel(session)) },
      ]
    : [];
  const save = () => {
    const t = title.trim();
    if (rename && t && t !== rename.title) void patch(rename, { title: t });
    setRename(undefined);
  };
  const dialogs = (
    <>
      <Popover anchor={anchor as RefObject<HTMLElement | null>} open={!!session} onClose={() => setId(undefined)} placement="bottom-end" width={200} label="Session actions" sheetTitle={session?.title}>
        <MenuList items={items} onDone={() => setId(undefined)} label="Session actions" />
      </Popover>
      {next && <MoveToFolder sessionId={moving} anchor={anchor as RefObject<HTMLElement | null>} open={!!moving} onClose={() => setMoving(undefined)} />}
      <Dialog
        open={!!rename}
        onClose={() => setRename(undefined)}
        title="Rename"
        footer={
          <>
            <Button variant="quiet" onClick={() => setRename(undefined)}>
              Cancel
            </Button>
            <Button variant="solid" disabled={!title.trim()} onClick={save}>
              Save
            </Button>
          </>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Title" />
        </form>
      </Dialog>
      <ConfirmDialog
        open={!!del}
        onClose={() => setDel(undefined)}
        title={del ? `Delete ${del.title}?` : 'Delete?'}
        body="Its messages leave the hub. Archive keeps them out of the list instead."
        confirm="Delete"
        busy="Deleting"
        onConfirm={async () => {
          if (!del) return;
          const ok = await attempt(() => api().deleteSession(del.id));
          if (!ok) return;
          removeKey('sessions', del.id);
          if (loc.startsWith(`/s/${del.id}`) || loc.startsWith(`/chat/${del.id}`)) navigate('/', { replace: true });
        }}
      />
    </>
  );
  return {
    open: (sid, el) => {
      anchor.current = el;
      setId((cur) => (cur === sid ? undefined : sid));
    },
    dialogs,
  };
}
