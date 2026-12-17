/**
 * The Next look's side panel (r8 DESIGN.md §1.2): brand row, Classic's mode
 * row, then six rows (New, Search as an in-place field, Home, Agents, Inbox,
 * More; Meetings, Tools and the mode's pages moved into More), then Made by
 * you and Folders as closed disclosures, the mode's list under a "Chats"
 * header with a ⋯, and a one-line footer: account, theme menu, devices, pet.
 * Mounted by components/Sidebar.tsx only while useNext() is true; the
 * folded strip stays Classic's.
 */
import { useMemo, type ComponentType, type DragEvent, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { ArrowUpRight, Bot, CalendarClock, ChevronRight, House, Laptop, Moon, Sailboat, Search, SquarePen, Sun } from 'lucide-react';
import { useHub } from '@/store/store';
import { openPalette, useUi } from '@/store/ui';
import { cn } from '@/lib/text';
import { useIsOwner } from '@/lib/people';
import { openAssistantChat } from '@/lib/next';
import { Brand } from '@/components/brand/Mark';
import { Tooltip } from '@/components/ui/Tooltip';
import { Menu, type MenuItem } from '@/components/ui/Overlay';
import { useMeetingHint } from '@/features/meeting/useMeetingHint';
import { useSideOpen } from './sideOpen';
import { usePins } from '@/features/next/home/Widgets';
import { MOD } from '@/components/ui/Kbd';
import { AccountRow } from '@/components/AccountMenu';
import { MORE_ADVANCED, MORE_PAGES, OWNER_PAGES, sidePages, useInboxCount } from '@/components/nav';
import { actionOf, Icon as NxIcon, SlotActions, useOverflow, useSlot, type SlotCtx } from '@/lib/next/theme';
import { FoldButton, MoreRow, NEXT_SIDEBAR_W, SIDE_ROWS, SideSessions, useNewConversation, useSideMode, type NextList } from '@/components/Sidebar';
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
  const needs = useHub((s) => Object.keys(s.approvals).length + Object.keys(s.questions).length);
  const meeting = useMeetingHint();
  // r8 4.6: the rail's parts, rows, More and footer come from the theme pack's side slots
  const ctx: SlotCtx = { surface: 'side', phone: false };
  const sections = useSlot('sidepanel.sections', ctx);
  const navIds = useSlot('sidepanel.nav', ctx);
  const moreIds = useSlot('sidepanel.more', ctx);
  const collections = useSlot('sidepanel.collections', ctx);
  const footIds = useSlot('sidepanel.footer', ctx);
  const spare = useOverflow('sidepanel.more', ctx).filter((a) => a.home === 'sidepanel.more');
  const allowed = (to: string) => (owner || !OWNER_PAGES.has(to)) && (to !== '/meetings' || meetingsOn);
  // r8 S5: Meetings and Tools sit first in More; the rest of More follows (more.pages); pack actions placed nowhere after them
  const lead = [
    ...moreIds.filter((id) => id.startsWith('page:') && allowed(id.slice(5))).map((id) => ({ to: id.slice(5), label: pageLabel(id.slice(5)) })),
    ...spare.map((a) => ({ label: a.label, run: () => a.run(ctx) })),
  ];
  const modePages = sidePages(mode, meetingsOn).filter((to) => to !== '/approvals' && to !== '/meetings' && allowed(to));
  const row = (id: string): ReactNode => {
    switch (id) {
      // Assistant is one chat: its New row opens that chat
      case 'new':
        return <NavRow key={id} Icon={SquarePen} label={fresh.words} onClick={mode === 'assistant' ? () => void openAssistantChat(navigate) : fresh.start} />;
      case 'search':
        return <SearchRow key={id} />;
      case 'home':
        return <NavRow key={id} Icon={House} label="Home" to="/" on={path === '/'} />;
      // plain trailing numbers (r8 S4): only unresolved requests take --warn
      case 'agents':
        return (
          <NavRow key={id} Icon={Bot} label="Agents" to="/dashboard" on={path === '/dashboard'}>
            <Count n={needs} tone="warn" words="requests waiting" />
          </NavRow>
        );
      case 'inbox':
        return (
          <NavRow key={id} Icon={SIDE_ROWS['/approvals'].Icon} label="Inbox" to="/approvals" on={SIDE_ROWS['/approvals'].match!(path)}>
            <Count n={inbox} words="unread" />
          </NavRow>
        );
      case 'mode.pages':
        return modePages.map((to) => <NavRow key={to} Icon={SIDE_ROWS[to].Icon} label={SIDE_ROWS[to].label} to={to} on={path.startsWith(to)} />);
      case 'more':
        return <MoreRow key={id} path={path} lead={lead} hint={meeting.live ? <span className="text-[12.5px] text-fg-3">Live</span> : undefined} />;
    }
    if (id.startsWith('page:')) {
      const to = id.slice(5);
      if (!allowed(to)) return null;
      return <NavRow key={id} Icon={SIDE_ROWS[to]?.Icon ?? ArrowUpRight} label={pageLabel(to)} to={to} on={path.startsWith(to)} />;
    }
    const a = actionOf(id);
    return a && <ActionRow key={id} icon={a.icon} label={a.label} onClick={() => a.run(ctx)} />;
  };
  const foot: Record<string, ReactNode> = { account: <AccountRow key="account" className="min-w-0 flex-1" />, theme: <ThemeMenu key="theme" />, devices: <DevicesButton key="devices" />, pet: <NextPet key="pet" /> };
  // Assistant is one chat: the list under it is the Chat list, never a second Assistant list
  const listMode = mode === 'assistant' ? 'chat' : mode;
  const part = (id: string): ReactNode => {
    if (id === 'brand')
      return (
        <div key={id} className="flex h-11 shrink-0 items-center gap-2 pr-2 pl-4">
          <Link href="/" aria-label="Conclave, Home" className="nx-brand">
            {/* Classic's own mark and wordmark (Mona Sans 600) */}
            <Brand size={16} />
          </Link>
          <span className="flex-1" />
          <FoldButton />
        </div>
      );
    if (id === 'modes')
      return (
        <div key={id} className="flex h-9 shrink-0 items-center px-3">
          <ModeSwitch compact />
        </div>
      );
    if (id === 'nav')
      return (
        <nav key={id} aria-label="Main" className="shrink-0 space-y-px px-2 pt-1">
          {navIds.map(row)}
        </nav>
      );
    return null;
  };
  return (
    <aside aria-label="Sidebar" className="nx-rail flex h-full shrink-0 flex-col bg-side pt-safe" style={{ width: NEXT_SIDEBAR_W }}>
      {sections.map(part)}
      <div className="mt-3 min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-5 [mask-image:linear-gradient(to_bottom,black_calc(100%-20px),transparent)]">
        {sections.map((id) =>
          id === 'chats' ? (
            <div key={id} {...unfileOnDrop} className="nx-list">
              <SideSessions mode={listMode} next={nextList} />
            </div>
          ) : id === 'collections' ? (
            collections.map((c) => (c === 'madeby' ? <MadeByYou key={c} path={path} /> : c === 'folders' ? <NextFolders key={c} /> : null))
          ) : null,
        )}
      </div>
      {sections.includes('footer') && (
        <div className="nx-side-foot flex shrink-0 items-center gap-0.5 px-2 pt-1 pb-2 pb-safe">
          {footIds.map((id) => foot[id] ?? <SlotActions key={id} slot="sidepanel.footer" ctx={ctx} as="bar" ids={[id]} itemClass="nx-foot-btn" />)}
        </div>
      )}
    </aside>
  );
}

/** A page's row words: its side row, else its More entry; /extensions is Tools here. */
function pageLabel(to: string): string {
  if (to === '/extensions') return 'Tools';
  return SIDE_ROWS[to]?.label ?? [...MORE_PAGES, ...MORE_ADVANCED].find((p) => p.to === to)?.label ?? to;
}

/** A pack-placed action as a rail row. */
function ActionRow({ icon, label, onClick }: { icon: string; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="nx-nav">
      <NxIcon name={icon} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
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

/** A trailing count: nothing at zero, 99+ over 99, words for screen readers. */
function Count({ n, tone, words }: { n: number; tone?: 'warn'; words: string }) {
  if (n <= 0) return null;
  return (
    <span className={cn('nx-num text-[13px]', tone === 'warn' ? 'text-warn' : 'text-fg-3')}>
      {n > 99 ? '99+' : n}
      <span className="sr-only"> {words}</span>
    </span>
  );
}

/**
 * Made by you: what the owner set up to run for them, one row each: the tiles pinned on Home and the
 * routines that are on (at most three, then Routines). r8 S6: one disclosure, closed by default. Nothing made yet: no group.
 */
function MadeByYou({ path }: { path: string }) {
  const [open, toggle] = useSideOpen('madeby');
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
        <h2 id="nx-made">
          <button type="button" className="nx-disclose" aria-expanded={open} onClick={toggle}>
            <ChevronRight className="nx-chevron size-3.5" strokeWidth={2} aria-hidden />
            Made by you
          </button>
        </h2>
      </div>
      {open && focus && <NavRow Icon={Sailboat} label="Focus boat" to="/" on={false} />}
      {open && on.slice(0, 3).map((r) => (
        <NavRow key={r.id} Icon={CalendarClock} label={r.name} to={`/routines/${r.id}`} on={path === `/routines/${r.id}`} />
      ))}
      {open && on.length > 3 && (
        <Link href="/routines" className="nx-nav nx-viewall">
          <span className="w-4 shrink-0" />
          All {on.length} routines
        </Link>
      )}
    </section>
  );
}

/** Light, Dark, System and Themes… beside the account (r8 S9): themes are reachable outside Settings. */
function ThemeMenu() {
  const [, navigate] = useLocation();
  const dark = useUi((s) => s.resolved === 'dark');
  const theme = useUi((s) => s.theme);
  const set = useUi((s) => s.set);
  const Icon = dark ? Sun : Moon;
  const items: MenuItem[] = [
    { label: 'Light', checked: theme === 'light', onSelect: () => set({ theme: 'light' }) },
    { label: 'Dark', checked: theme === 'dark', onSelect: () => set({ theme: 'dark' }) },
    { label: 'System', checked: theme === 'system', onSelect: () => set({ theme: 'system' }) },
    { separator: true, label: '' },
    { label: 'Themes…', onSelect: () => navigate('/settings/appearance') },
  ];
  return (
    <Menu
      label="Appearance"
      width={180}
      placement="top-start"
      items={items}
      trigger={({ ref, props }) => (
        <button ref={ref} type="button" aria-label="Appearance" title="Appearance" {...props} className="nx-foot-btn">
          <Icon className="size-4" strokeWidth={1.75} aria-hidden />
        </button>
      )}
    />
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
