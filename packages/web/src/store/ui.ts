/** UI state and per-device preferences (appearance, list grouping, panels). */
import { create } from 'zustand';
import type { SessionMode } from '@conclave/core/types';
import { NEXT_DEFAULTS, type NextPrefs } from '@conclave/core/client/people';
import { applyTextSize, textSizeOf, type TextSize } from '@/lib/textSize';

export type Theme = 'system' | 'dark' | 'light';
export type LogoTone = 'brand' | 'mono';
export type Density = 'comfortable' | 'compact';
/** full: motion even when the device asks to reduce it (Windows with Animation effects off). */
export type MotionPref = 'system' | 'reduce' | 'full';
/** Group by: date is Recent (time, and on the desktop list the state groups). */
export type ListGroup = 'date' | 'project' | 'agent' | 'task' | 'device';
/** Group by for the sidebar (desktop sidebar and phone drawer). The assistant's are its home thread and History. */
export type SideGroup = 'project' | 'device' | 'time';
/** Sort by and Show in the sidebar (lib/sidebar.ts SideSort and SideShow). */
export type SideSortPref = 'activity' | 'created' | 'name';
export type SideShowPref = 'all' | 'unread' | 'active' | 'pinned';
/** All conversations' Sort by. */
export type ListSort = SideSortPref;

interface Prefs {
  theme: Theme;
  /** Appearance: logos in brand colors where the model is the subject, or one color everywhere. */
  logos: LogoTone;
  density: Density;
  motion: MotionPref;
  /** Appearance: the conversation's text, Small to Larger (lib/textSize.ts). */
  textSize: TextSize;
  /** Appearance: pictures from tools (screenshots, a Read of a PNG) as thumbnails under their tool row, outside the fold. */
  toolImages: boolean;
  /** Appearance: tok/s next to the live status line and on a finished reply's meta line. */
  showSpeed: boolean;
  /** Appearance: ```mermaid and ```svg fences in replies draw as pictures (conversation/Diagram.tsx). */
  diagrams: boolean;
  listGroup: ListGroup;
  showArchived: boolean;
  pinnedOnly: boolean;
  contextOpen: boolean;
  /** The same column in Chat: its own choice, closed until opened (sessions keep theirs open). */
  chatContextOpen: boolean;
  juryLayout: 'tabs' | 'columns';
  /** The sidebar's Sort and group, kept for Chat apart from the other modes (as on the iPad). */
  sideGroup: SideGroup;
  sideGroupChat: SideGroup;
  sideSort: SideSortPref;
  sideSortChat: SideSortPref;
  sideShow: SideShowPref;
  sideShowChat: SideShowPref;
  /** All conversations' Sort by. */
  listSort: ListSort;
  /** Sidebar groups folded shut, by group key ("p:prj_x"). */
  foldedGroups: string[];
  /** The session panel's cards that are open, by card id. */
  cards: Record<string, boolean>;
  /** The Next look's right panel width while an artifact is open, as a share of the page (features/next/panel). */
  nxPanelW: number;
}

export interface PageHeaderInfo {
  /** Title shown in the phone header on inner pages. */
  title: string;
  /** Where the phone back chevron goes. */
  back?: string;
  /** A text action at the right of the phone header ("Details"), replacing the hub state. */
  action?: import('react').ReactNode;
}

interface UiState extends Prefs {
  /** Resolved theme, kept in sync with html[data-theme]. */
  resolved: 'dark' | 'light';
  paletteOpen: boolean;
  paletteMode: 'root' | 'model' | 'agent' | 'mode' | 'search' | 'routine' | 'workflow';
  /** Prefill for the palette input, e.g. ">" for actions only. */
  paletteQuery?: string;
  shortcutsOpen: boolean;
  newChatOpen: boolean;
  /** context panel drawer on phones and tablets (not persisted) */
  drawerOpen: boolean;
  /** The session panel's tab (ContextPanel.tsx): its cards, or the Files tab. Not persisted. */
  panelTab: 'details' | 'files' | 'artifact' | 'findings' | 'controls';
  /** Phones: the side panel is open (components/PhoneFrame.tsx). */
  panelOpen: boolean;
  /** A chat page is open (features/conversation/ChatPage.tsx), so the panel toggle uses chatContextOpen. Not persisted. */
  onChat: boolean;
  /** The notes strip at the top of a conversation (features/chat/NotesStrip.tsx): one line, open, or open with the add box focused. */
  notes: 'closed' | 'open' | 'add';
  newChatPreset?: { agent?: string; model?: string; taskId?: string; prompt?: string; device?: string; mode?: SessionMode };
  /** Set by pages through usePageHeader. */
  header?: PageHeaderInfo;
  /**
   * The owner's Next look prefs (lib/next): kept in conclave.next with the
   * sign in it belongs to, and on the hub. They do nothing unless the hub
   * opened the Next look to this person (lib/next useNextAllowed).
   */
  next: NextPrefs;
  set: (p: Partial<UiState>) => void;
}

const PREFS_KEY = 'conclave.ui';
const APPEARANCE_KEY = 'conclave.appearance';

function loadPrefs(): Prefs {
  const base: Prefs = {
    theme: 'system',
    logos: 'brand',
    density: 'comfortable',
    motion: 'system',
    textSize: 'default',
    toolImages: true,
    showSpeed: true,
    diagrams: true,
    listGroup: 'date',
    showArchived: false,
    pinnedOnly: false,
    contextOpen: true,
    chatContextOpen: false,
    juryLayout: 'columns',
    sideGroup: 'project',
    // chats went by time before; that stays their default
    sideGroupChat: 'time',
    sideSort: 'activity',
    sideSortChat: 'activity',
    sideShow: 'all',
    sideShowChat: 'all',
    listSort: 'activity',
    foldedGroups: [],
    // the panel starts as one row per card, as Settings does; a card opens with a click
    cards: {},
    nxPanelW: 0.44,
  };
  try {
    const a = JSON.parse(localStorage.getItem(APPEARANCE_KEY) || '{}');
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    return { ...base, ...p, ...a, textSize: textSizeOf(a.textSize) };
  } catch {
    return base;
  }
}

const media = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: light)') : undefined;

function resolve(theme: Theme): 'dark' | 'light' {
  if (theme === 'system') return media?.matches ? 'light' : 'dark';
  return theme;
}

const initial = loadPrefs();

/** localStorage: { grant, ...NextPrefs }; grant is the sign in it belongs to (lib/next/prefs.ts, public/theme.js). */
export const NEXT_KEY = 'conclave.next';

function loadNext(): NextPrefs {
  try {
    const { grant: _g, ...p } = JSON.parse(localStorage.getItem(NEXT_KEY) || '{}');
    return { ...NEXT_DEFAULTS, ...p };
  } catch {
    return { ...NEXT_DEFAULTS };
  }
}

export const useUi = create<UiState>((set) => ({
  ...initial,
  resolved: resolve(initial.theme),
  paletteOpen: false,
  paletteMode: 'root',
  shortcutsOpen: false,
  newChatOpen: false,
  drawerOpen: false,
  panelTab: 'details',
  panelOpen: false,
  onChat: false,
  notes: 'closed',
  next: typeof localStorage === 'undefined' ? { ...NEXT_DEFAULTS } : loadNext(),
  set: (p) => set(p),
}));

// the Next prefs keep their grant: only lib/next writes or drops it
useUi.subscribe((s, prev) => {
  if (s.next === prev.next) return;
  try {
    const grant = JSON.parse(localStorage.getItem(NEXT_KEY) || '{}').grant;
    if (grant) localStorage.setItem(NEXT_KEY, JSON.stringify({ grant, ...s.next }));
  } catch {
    /* private mode */
  }
});

// persist prefs on change
useUi.subscribe((s, prev) => {
  const keys: Array<keyof Prefs> = ['theme', 'logos', 'density', 'motion', 'textSize', 'toolImages', 'showSpeed', 'diagrams', 'listGroup', 'showArchived', 'pinnedOnly', 'contextOpen', 'chatContextOpen', 'juryLayout', 'sideGroup', 'sideGroupChat', 'sideSort', 'sideSortChat', 'sideShow', 'sideShowChat', 'listSort', 'foldedGroups', 'cards', 'nxPanelW'];
  if (!keys.some((k) => s[k] !== prev[k])) return;
  try {
    const { theme, logos, density, motion, textSize, toolImages, showSpeed, diagrams, listGroup, showArchived, pinnedOnly, contextOpen, chatContextOpen, juryLayout, sideGroup, sideGroupChat, sideSort, sideSortChat, sideShow, sideShowChat, listSort, foldedGroups, cards, nxPanelW } = s;
    localStorage.setItem(PREFS_KEY, JSON.stringify({ listGroup, showArchived, pinnedOnly, contextOpen, chatContextOpen, juryLayout, sideGroup, sideGroupChat, sideSort, sideSortChat, sideShow, sideShowChat, listSort, foldedGroups, cards, nxPanelW }));
    localStorage.setItem(APPEARANCE_KEY, JSON.stringify({ theme, logos, density, motion, textSize, toolImages, showSpeed, diagrams }));
  } catch {
    /* private mode: keep it in memory */
  }
  if (s.theme !== prev.theme || s.density !== prev.density || s.motion !== prev.motion || s.textSize !== prev.textSize) applyTheme();
});

export function resolvedTheme(): 'dark' | 'light' {
  return resolve(useUi.getState().theme);
}

/** Write the appearance to <html>. The wave engine and logos follow it. */
export function applyTheme() {
  const root = document.documentElement;
  const s = useUi.getState();
  const t = resolve(s.theme);
  root.dataset.theme = t;
  if (s.density === 'compact') root.dataset.density = 'compact';
  else delete root.dataset.density;
  if (s.motion === 'system') delete root.dataset.motion;
  else root.dataset.motion = s.motion;
  // the conversation's text (index.css .log-text): a variable, so it changes live
  applyTextSize(root, s.textSize);
  root.style.removeProperty('--accent-h');
  const meta = document.querySelector('meta[name="theme-color"]:not([media])');
  meta?.setAttribute('content', t === 'light' ? '#f9f9fa' : '#141417');
  if (s.resolved !== t) useUi.setState({ resolved: t });
}

media?.addEventListener('change', () => {
  if (useUi.getState().theme === 'system') applyTheme();
});

export function toggleTheme() {
  const s = useUi.getState();
  s.set({ theme: resolve(s.theme) === 'dark' ? 'light' : 'dark' });
}

export function openPalette(mode: UiState['paletteMode'] = 'root', query?: string) {
  useUi.setState({ paletteOpen: true, paletteMode: mode, paletteQuery: query });
}

export function closePalette() {
  useUi.setState({ paletteOpen: false, paletteQuery: undefined });
}

/** Toggle the context panel: docked on wide screens, a drawer elsewhere. A chat keeps its own docked choice. */
export function toggleContext() {
  const s = useUi.getState();
  if (window.matchMedia('(min-width: 1280px)').matches) s.set(s.onChat ? { chatContextOpen: !s.chatContextOpen } : { contextOpen: !s.contextOpen });
  else s.set({ drawerOpen: !s.drawerOpen });
}

export function openNewChat(preset?: UiState['newChatPreset']) {
  useUi.setState({ newChatOpen: true, newChatPreset: preset });
}

export function openShortcuts() {
  useUi.setState({ shortcutsOpen: true });
}

/** Fold a sidebar group shut, or open it again. */
export function toggleFolded(key: string) {
  const s = useUi.getState();
  s.set({ foldedGroups: s.foldedGroups.includes(key) ? s.foldedGroups.filter((k) => k !== key) : [...s.foldedGroups, key] });
}

/** Open or close a card of the session panel; the choice is kept on this device. */
export function setCardOpen(id: string, open: boolean) {
  const s = useUi.getState();
  s.set({ cards: { ...s.cards, [id]: open } });
}
