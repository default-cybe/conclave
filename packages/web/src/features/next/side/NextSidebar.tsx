/**
 * The Next look's side panel (r5 DESIGN.md §3): GPT's rail, de-slopped,
 * at Classic density. Brand row, Classic's mode row unchanged, the main
 * rows (New, Search as an in-place field, Home, Assistant as one chat,
 * Inbox, the mode's pages, More), then Folders and the mode's list without
 * the chats that sit in a folder, then the account and the pet.
 * Mounted by components/Sidebar.tsx only while useNext() is true; the
 * folded strip stays Classic's.
 */
import { useMemo, type ComponentType, type DragEvent, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { Bot, CalendarClock, CalendarDays, House, Laptop, Moon, Sailboat, Search, SquarePen, Sun, Wrench } from 'lucide-react';
import { useHub } from '@/store/store';
import { openPalette, toggleTheme, useUi } from '@/store/ui';
import { cn } from '@/lib/text';
import { useIsOwner } from '@/lib/people';
import { openAssistantChat } from '@/lib/next';
import { Brand } from '@/components/brand/Mark';
import { Tooltip } from '@/components/ui/Tooltip';
import { usePins } from '@/features/next/home/Widgets';
import { MOD } from '@/components/ui/Kbd';
import { AccountRow } from '@/components/AccountMenu';
import { isActive, OWNER_PAGES, sidePages, useInboxCount } from '@/components/nav';
import { FoldButton, MeetingHint, MoreRow, NEXT_SIDEBAR_W, SIDE_ROWS, SideSessions, useNewConversation, useSideMode, type NextList } from '@/components/Sidebar';
import type { SideMode } from '@/lib/sidebar';
import { setSideFilter, useChatUi } from '@/features/conversation/state';
import { ModeSwitch } from '@/features/home/ModeSwitch';
import { useModeOn } from '@/features/home/modes';
import { NextPet } from '@/features/next/pet/NextPet';
import { NextFolders } from './FoldersBlock';
import { fileChat, filedIds, folderOf, sessionOfDrag, useFolders } from './folders';
// registers the chat.header.history slot
import './AssistantHistory';
import './side.css';

type Icon = ComponentType<{ className?: string; strokeWidth?: number; 'aria-hidden'?: boolean }>;
const SEARCH_KEY = MOD === '⌘' ? '⌘K' : 'Ctrl K';

/** What the list leaves out under Next: chats in a folder. Shared with the phone drawer. */
export function useNextList(): NextList {
  const list = useFolders((s) => s.list);
  return useMemo(() => ({ hide: filedIds(list) }), [list]);
}

/** Dropping a chat on the list takes it out of its folder. */
export const unfileOnDrop = {
  onDragOver: (e: DragEvent) => e.preventDefault(),
  onDrop: (e: DragEvent) => {
    const sid = sessionOfDrag(e.dataTransfer);
    if (sid && folderOf(useFolders.getState().list, sid)) {
      e.preventDefault();
      void fileChat(sid, null);
    }
  },
};

export function NextSidebar() {
  const [loc, navigate] = useLocation();
  const path = loc.split('?')[0];
  const owner = useIsOwner();
  const inbox = useInboxCount();
  const mode = useSideMode();
  const meetingsOn = useModeOn('meetings');
  const fresh = useNewConversation();
  const nextList = useNextList();
  const assistantHome = useHub((s) => Object.values(s.sessions).find((x) => x.agent === 'assistant' && x.meta?.home)?.id);
  const needs = useHub((s) => Object.keys(s.approvals).length + Object.keys(s.questions).length);
  const running = useHub((s) => Object.values(s.sessions).filter((x) => x.status === 'running' && !x.archived).length);
  const rows = sidePages(mode, meetingsOn)
    .map((to) => SIDE_ROWS[to])
    .filter((r) => owner || !OWNER_PAGES.has(r.to));
  // Assistant is one chat: the list under it is the Chat list, never a second Assistant list
  const listMode = mode === 'assistant' ? 'chat' : mode;
  return (
    <aside aria-label="Sidebar" className="nx-rail flex h-full shrink-0 flex-col bg-side pt-safe" style={{ width: NEXT_SIDEBAR_W }}>
      <div className="flex h-11 shrink-0 items-center gap-2 pr-2 pl-4">
        <Link href="/" aria-label="Conclave, Home" className="nx-brand">
          {/* Classic's own mark and wordmark (Mona Sans 600) */}
          <Brand size={16} />
        </Link>
        <span className="flex-1" />
        <FoldButton />
      </div>
      <div className="flex h-9 shrink-0 items-center px-3">
        <ModeSwitch compact />
      </div>
      <nav aria-label="Main" className="shrink-0 space-y-px px-2 pt-1">
        {/* Assistant is one chat: its New row opens that chat */}
        <NavRow Icon={SquarePen} label={fresh.words} onClick={mode === 'assistant' ? () => void openAssistantChat(navigate) : fresh.start} />
        <SearchRow />
        <NavRow Icon={House} label="Home" to="/" on={path === '/'} />
        {/* the Dashboard: what needs you first, else what runs */}
        <NavRow Icon={Bot} label="Agents" to="/dashboard" on={path === '/dashboard'}>
          {needs > 0 ? <span className="nx-num nx-need">{needs} needs you</span> : running > 0 ? <span className="nx-num text-[12.5px] text-fg-3">{running} running</span> : null}
        </NavRow>
        <NavRow Icon={CalendarDays} label="Assistant" on={!!assistantHome && path === `/s/${assistantHome}`} onClick={() => void openAssistantChat(navigate)} />
        {rows.map((r) => (
          <NavRow key={r.to} Icon={r.Icon} label={r.label} to={r.to} on={isActive(r, path)}>
            {r.to === '/approvals' && inbox > 0 && (
              <span className="nx-num text-[12.5px] font-medium text-warn">
                {inbox > 99 ? '99+' : inbox}
                <span className="sr-only"> waiting on you</span>
              </span>
            )}
            {r.to === '/meetings' && <MeetingHint />}
          </NavRow>
        ))}
        {/* Tools: skills, tools, MCP servers and plugins; Workflows and Canvas stay in More and the mode row */}
        <NavRow Icon={Wrench} label="Tools" to="/extensions" on={path.startsWith('/extensions')} />
        <MoreRow path={path} />
      </nav>
      <div className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-5 [mask-image:linear-gradient(to_bottom,black_calc(100%-20px),transparent)]">
        <MadeByYou path={path} />
        <NextFolders />
        <div {...unfileOnDrop} className="nx-list">
          <SideSessions mode={listMode} next={nextList} />
        </div>
      </div>
      <div className="nx-side-foot flex shrink-0 items-center gap-0.5 px-2 pt-1 pb-2 pb-safe">
        <AccountRow className="min-w-0 flex-1" />
        <ThemeToggle />
        <DevicesButton />
        <NextPet />
      </div>
    </aside>
  );
}

/** The phone drawer's list under Next: Folders on top (44px rows, no drag), then the list without filed chats; Assistant lists Chat. */
export function NextDrawerList({ mode, onPick }: { mode: SideMode; onPick: () => void }) {
  const nextList = useNextList();
  return (
    <>
      <NextFolders phone onPick={onPick} />
      <SideSessions mode={mode === 'assistant' ? 'chat' : mode} phone onPick={onPick} next={nextList} />
    </>
  );
}

/** A main row: a link with `to`, else a button. Selected: the sel fill, weight 600, glyph in the accent. */
function NavRow({ Icon, label, to, on, onClick, children }: { Icon: Icon; label: string; to?: string; on?: boolean; onClick?: () => void; children?: ReactNode }) {
  const inner = (
    <>
      <Icon className="size-4 shrink-0" strokeWidth={1.75} aria-hidden />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {children}
    </>
  );
  const cls = cn('nx-nav', on && 'nx-on');
  return to ? (
    <Link href={to} aria-current={on ? 'page' : undefined} className={cls}>
      {inner}
    </Link>
  ) : (
    <button type="button" onClick={onClick} aria-current={on ? 'page' : undefined} className={cls}>
      {inner}
    </button>
  );
}

/**
 * Made by you (r5): what the owner set up to run for them, one row each: the tiles pinned on Home and the
 * routines that are on (at most three, then Routines). Nothing made yet: no group.
 */
function MadeByYou({ path }: { path: string }) {
  const pins = usePins();
  const routines = useHub((s) => s.routines);
  const on = Object.values(routines)
    .filter((r) => r.enabled)
    .sort((a, b) => (a.nextRunAt ?? Infinity) - (b.nextRunAt ?? Infinity));
  const focus = pins.includes('focus');
  if (!focus && !on.length) return null;
  return (
    <section aria-labelledby="nx-made" className="nx-made">
      <div className="nx-side-head">
        <h2 id="nx-made">Made by you</h2>
      </div>
      {focus && <NavRow Icon={Sailboat} label="Focus boat" to="/" on={false} />}
      {on.slice(0, 3).map((r) => (
        <NavRow key={r.id} Icon={CalendarClock} label={r.name} to={`/routines/${r.id}`} on={path === `/routines/${r.id}`} />
      ))}
      {on.length > 3 && (
        <Link href="/routines" className="nx-nav nx-viewall">
          <span className="w-4 shrink-0" />
          All {on.length} routines
        </Link>
      )}
    </section>
  );
}

/** Light or dark in one tap, beside the account (r5's footer). System stays in Settings, Appearance. */
function ThemeToggle() {
  const dark = useUi((s) => s.resolved === 'dark');
  const label = dark ? 'Switch to light' : 'Switch to dark';
  const Icon = dark ? Sun : Moon;
  return (
    <Tooltip content={label}>
      <button type="button" aria-label={label} onClick={toggleTheme} className="nx-foot-btn">
        <Icon className="size-4" strokeWidth={1.75} aria-hidden />
      </button>
    </Tooltip>
  );
}

/** Devices, with how many are online (r5's device toggle, on Conclave's own page). */
function DevicesButton() {
  const online = useHub((s) => Object.values(s.devices).filter((d) => d.online).length);
  const label = `Devices, ${online} online`;
  return (
    <Tooltip content={label}>
      <Link href="/devices" aria-label={label} className="nx-foot-btn">
        <Laptop className="size-4" strokeWidth={1.75} aria-hidden />
      </Link>
    </Tooltip>
  );
}

/** Search turns into a field in place: it filters folders and the list as you type; Enter or the key hint searches everywhere (the palette). */
function SearchRow() {
  const filter = useChatUi((s) => s.sideFilter);
  if (filter === undefined)
    return (
      <button type="button" onClick={() => setSideFilter('')} className="nx-nav">
        <Search className="size-4 shrink-0" strokeWidth={1.75} aria-hidden />
        <span className="min-w-0 flex-1 truncate">Search</span>
        <span className="text-[12px] text-fg-4">{SEARCH_KEY}</span>
      </button>
    );
  return (
    <div className="nx-nav nx-search">
      <Search className="size-4 shrink-0 text-fg-3" strokeWidth={1.75} aria-hidden />
      <input
        autoFocus
        value={filter}
        aria-label="Search chats and folders"
        placeholder="Search chats and folders"
        enterKeyHint="search"
        onChange={(e) => setSideFilter(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setSideFilter(undefined);
          }
          if (e.key === 'Enter' && filter.trim()) openPalette('root', filter.trim());
        }}
        onBlur={() => !filter.trim() && setSideFilter(undefined)}
      />
      <button type="button" className="shrink-0 text-[12px] text-fg-3 hov:text-fg" onMouseDown={(e) => e.preventDefault()} onClick={() => openPalette('root', filter.trim() || undefined)} title="Search everywhere">
        {SEARCH_KEY}
      </button>
    </div>
  );
}
