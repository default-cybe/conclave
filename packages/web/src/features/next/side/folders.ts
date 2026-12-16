/**
 * Chat folders on the web (hub routes-folders.ts, Next look only): the
 * list, its moves with optimistic updates and Undo, and the pure helpers
 * the side panel and test/next-side.test.ts use. A chat lives in at most
 * one folder; folders hold chats from any project folder or device.
 */
import { create } from 'zustand';
import type { Session } from '@conclave/core/types';
import { isUnread } from '@conclave/core/session/unread';
import type { ChatFolder } from '@conclave/core/client/folders';
import { api } from '@/lib/api';
import { registerNextEvent } from '@/lib/next/events';
import { relTime } from '@/lib/format';
import { hrefOf, liveState } from '@/lib/recents';
import { attempt, toast } from '@/store/store';

export type { ChatFolder };

/** The six colours offered (the hub keeps a longer list). Glyph colour only. */
export const FOLDER_SWATCHES = ['violet', 'blue', 'teal', 'green', 'amber', 'red'] as const;
export const FOLDER_GLYPHS = ['folder', 'book', 'home', 'code', 'shield', 'flask', 'briefcase', 'star'] as const;
/** Child rows a folder shows in the rail before "View all". */
export const FOLDER_PEEK = 8;

interface FolderState {
  list: ChatFolder[];
  loaded: boolean;
  /** Open folders, kept for this tab. */
  open: string[];
  /** The folder a chat just landed in: its glyph turns once (File motion). */
  landed?: string;
}
export const useFolders = create<FolderState>(() => ({ list: [], loaded: false, open: [] }));
const put = (list: ChatFolder[]) => useFolders.setState({ list, loaded: true });

// ---- pure helpers --------------------------------------------------------

/** Every chat id that sits in a folder. */
export function filedIds(list: readonly ChatFolder[]): Set<string> {
  return new Set(list.flatMap((f) => f.sessions));
}

/** The folder a chat is in, if any. */
export function folderOf(list: readonly ChatFolder[], sessionId: string): ChatFolder | undefined {
  return list.find((f) => f.sessions.includes(sessionId));
}

/** The list after moving a chat to a folder (or none), newest first in its new folder. */
export function movedTo(list: readonly ChatFolder[], sessionId: string, folderId: string | null): ChatFolder[] {
  return list.map((f) => {
    const rest = f.sessions.filter((s) => s !== sessionId);
    return { ...f, sessions: f.id === folderId ? [sessionId, ...rest] : rest };
  });
}

/** The ids in a new order: `id` placed at `to` (0-based, clamped). */
export function reordered(ids: readonly string[], id: string, to: number): string[] {
  const rest = ids.filter((i) => i !== id);
  rest.splice(Math.max(0, Math.min(to, rest.length)), 0, id);
  return rest;
}

export interface FolderRow {
  id: string;
  title: string;
  href: string;
  /** Right slot, by priority: Needs you, Failed, Running, else the last activity. */
  slot: { kind: 'waiting' | 'failed' | 'running'; text: string } | { kind: 'time'; text: string };
  unread?: boolean;
}

/** A folder's chats as rows, newest activity first; archived and missing ones are left out. `query` keeps titles that have it. */
export function folderRows(f: ChatFolder, sessions: Record<string, Session>, waiting: ReadonlySet<string>, now: number, query = ''): FolderRow[] {
  const needle = query.trim().toLowerCase();
  return f.sessions
    .map((id) => sessions[id])
    .filter((s): s is Session => !!s && !s.archived)
    .filter((s) => !needle || (s.title || '').toLowerCase().includes(needle))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((s) => {
      const live = liveState(s, waiting);
      const slot: FolderRow['slot'] =
        live === 'waiting' ? { kind: 'waiting', text: 'Needs you' } : s.status === 'error' ? { kind: 'failed', text: 'Failed' } : live === 'running' ? { kind: 'running', text: 'Running' } : { kind: 'time', text: relTime(s.updatedAt, now) };
      return { id: s.id, title: s.title?.trim() || (s.kind === 'chat' ? 'New chat' : 'New session'), href: hrefOf(s), slot, ...(isUnread(s) ? { unread: true } : {}) };
    });
}

/** A chat id from a drag: a row's link (/chat/<id> or /s/<id>) or our own type. */
export function sessionOfDrag(data: { getData: (t: string) => string }): string {
  const own = data.getData('application/x-conclave-chat');
  if (own) return own;
  const raw = data.getData('text/uri-list') || data.getData('text/plain');
  return /\/(?:s|chat)\/([^/?#\s]+)/.exec(raw)?.[1] ?? '';
}

// ---- hub calls -------------------------------------------------------------

let wired = false;
/** Read the list, and follow other devices: the hub's event and a refetch when the window comes back. Once per page. */
export function wireFolders(): void {
  void reloadFolders();
  if (wired) return;
  wired = true;
  registerNextEvent('chatfolders.updated', (e) => {
    if (Array.isArray(e.folders)) put(e.folders as ChatFolder[]);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && useFolders.getState().loaded) void reloadFolders();
  });
}

export async function reloadFolders(): Promise<void> {
  const list = await api()
    .chatFolders()
    .catch(() => undefined);
  if (list) put(list);
}

export async function createFolder(input: { name: string; color?: string; icon?: string }): Promise<ChatFolder | undefined> {
  const f = await attempt(() => api().createChatFolder(input));
  if (f) {
    put([...useFolders.getState().list.filter((x) => x.id !== f.id), f]);
    useFolders.setState((s) => ({ open: [...s.open, f.id] }));
  }
  return f;
}

export async function patchFolder(id: string, patch: { name?: string; color?: string | null; icon?: string | null }): Promise<void> {
  const before = useFolders.getState().list;
  put(before.map((f) => (f.id === id ? { ...f, ...(patch.name ? { name: patch.name } : {}), ...(patch.color !== undefined ? { color: patch.color ?? undefined } : {}), ...(patch.icon !== undefined ? { icon: patch.icon ?? undefined } : {}) } : f)));
  const f = await attempt(() => api().patchChatFolder(id, patch));
  if (!f) put(before);
}

export async function deleteFolder(id: string): Promise<void> {
  const before = useFolders.getState().list;
  put(before.filter((f) => f.id !== id));
  const ok = await attempt(() => api().deleteChatFolder(id));
  if (!ok) put(before);
}

/** Move a folder to a new place in the list. */
export async function moveFolder(id: string, to: number): Promise<void> {
  const before = useFolders.getState().list;
  const ids = reordered(
    before.map((f) => f.id),
    id,
    to,
  );
  put(ids.map((i, n) => ({ ...before.find((f) => f.id === i)!, position: n })));
  const list = await attempt(() => api().orderChatFolders(ids));
  if (list) put(list);
  else put(before);
}

/**
 * File a chat: the rail changes at once, the hub follows; a toast says where
 * it went with Undo, or Retry on failure. Never touches cwd, device, pin or draft.
 */
export async function fileChat(sessionId: string, folderId: string | null, opts: { quiet?: boolean } = {}): Promise<void> {
  const before = useFolders.getState().list;
  const from = folderOf(before, sessionId)?.id ?? null;
  if (from === folderId) return;
  put(movedTo(before, sessionId, folderId));
  if (folderId) useFolders.setState({ landed: folderId });
  const list = await api()
    .fileChat(sessionId, folderId)
    .catch(() => undefined);
  if (!list) {
    put(movedTo(useFolders.getState().list, sessionId, from));
    toast({ title: 'Could not move the chat', level: 'error', action: { label: 'Retry', run: () => void fileChat(sessionId, folderId, opts) } });
    return;
  }
  put(list);
  if (opts.quiet) return;
  const name = list.find((f) => f.id === folderId)?.name;
  toast({ title: name ? `Moved to ${name}` : 'Taken out of its folder', action: { label: 'Undo', run: () => void fileChat(sessionId, from, { quiet: true }) } });
}

export function toggleFolder(id: string, open?: boolean): void {
  useFolders.setState((s) => {
    const isOpen = s.open.includes(id);
    const want = open ?? !isOpen;
    return { open: want ? (isOpen ? s.open : [...s.open, id]) : s.open.filter((o) => o !== id) };
  });
}
