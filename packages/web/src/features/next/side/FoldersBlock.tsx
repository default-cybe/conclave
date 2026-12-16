/**
 * Chat folders in the side panel (placeholder from the foundation; area 2
 * replaces it with NextSidebar, r5 DESIGN.md §3-4). Drag a chat (any row
 * with a /s/ link) onto a folder to file it. Renders nothing unless Next is on.
 */
import { useEffect, useState, type DragEvent } from 'react';
import { create } from 'zustand';
import { Link, useLocation } from 'wouter';
import { ChevronRight, Folder, FolderPlus, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { attempt, useHub } from '@/store/store';
import { cn } from '@/lib/text';
import { useNext } from '@/lib/next';

export interface ChatFolder {
  id: string;
  name: string;
  color?: string;
  icon?: string;
  position: number;
  sessions: string[];
}

interface FolderState {
  list: ChatFolder[];
  open: string[];
  set: (p: Partial<FolderState>) => void;
}
export const useFolders = create<FolderState>((set) => ({ list: [], open: [], set: (p) => set(p) }));

const call = async (method: string, path: string, body?: unknown) => {
  const out = await attempt(() => api().request<ChatFolder[] | ChatFolder>(method, path, body));
  await reloadFolders();
  return out;
};
export async function reloadFolders() {
  const list = await api().request<ChatFolder[]>('GET', '/api/chat-folders').catch(() => undefined);
  if (list) useFolders.setState({ list });
}
export const fileChat = (sessionId: string, folderId: string | null) => call('PUT', `/api/chat-folders/items/${sessionId}`, { folderId });
export const newFolder = (name: string) => call('POST', '/api/chat-folders', { name });
export const renameFolder = (id: string, name: string) => call('PATCH', `/api/chat-folders/${id}`, { name });
export const colorFolder = (id: string, color: string) => call('PATCH', `/api/chat-folders/${id}`, { color });
export const deleteFolder = (id: string) => call('DELETE', `/api/chat-folders/${id}`);
export const orderFolders = (ids: string[]) => call('PUT', '/api/chat-folders/order', { ids });

const COLORS = ['violet', 'blue', 'teal', 'green', 'amber', 'orange', 'red', 'pink', 'gray'];
const sessionOfDrag = (e: DragEvent) => {
  const raw = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
  return /\/s\/([^/?#\s]+)/.exec(raw)?.[1] ?? e.dataTransfer.getData('application/x-conclave-folder') ?? '';
};

/** The side panel's Folders block: drag a chat (any row with a /s/ link) onto a folder to file it. */
export function NextFolders() {
  // Classic mounts nothing: no store subscription or listener without Next
  return useNext() ? <Folders /> : null;
}

function Folders() {
  const { list, open, set } = useFolders();
  const sessions = useHub((s) => s.sessions);
  const [loc] = useLocation();
  const [over, setOver] = useState<string | null>(null);
  const [edit, setEdit] = useState<string | null>(null);
  useEffect(() => {
    void reloadFolders();
    // other devices change folders too: read again when this window comes back
    const back = () => document.visibilityState === 'visible' && void reloadFolders();
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);
  const toggle = (id: string) => set({ open: open.includes(id) ? open.filter((o) => o !== id) : [...open, id] });
  const drop = (folderId: string) => (e: DragEvent) => {
    e.preventDefault();
    setOver(null);
    const moved = e.dataTransfer.getData('application/x-conclave-folder');
    if (moved && moved !== folderId) {
      const ids = list.map((f) => f.id).filter((i) => i !== moved);
      ids.splice(ids.indexOf(folderId), 0, moved);
      return void orderFolders(ids);
    }
    const sid = sessionOfDrag(e);
    if (sid && sessions[sid]) void fileChat(sid, folderId);
  };
  return (
    <section aria-label="Folders" className="nx-folders mb-3">
      <div className="flex h-7 items-center justify-between px-2.5 text-[12px] font-medium text-fg-3">
        <span>Folders</span>
        <button
          type="button"
          aria-label="New folder"
          className="grid size-6 place-items-center rounded-[6px] hov:bg-side-hover hov:text-fg"
          onClick={async () => {
            const f = (await newFolder('New folder')) as ChatFolder | undefined;
            if (f) setEdit(f.id);
          }}
        >
          <FolderPlus className="size-3.5" />
        </button>
      </div>
      {list.map((f) => {
        const isOpen = open.includes(f.id);
        const rows = f.sessions.map((id) => sessions[id]).filter(Boolean);
        return (
          <div key={f.id} className="nx-folder" data-color={f.color ?? 'violet'}>
            <div
              draggable
              onDragStart={(e) => e.dataTransfer.setData('application/x-conclave-folder', f.id)}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(f.id);
              }}
              onDragLeave={() => setOver(null)}
              onDrop={drop(f.id)}
              className={cn('group flex h-8 items-center gap-2 rounded-[8px] px-2.5 text-[13.5px] transition-colors duration-[var(--dur-1)] hov:bg-side-hover', over === f.id && 'nx-drop bg-side-active')}
            >
              <button type="button" aria-expanded={isOpen} aria-label={`${isOpen ? 'Close' : 'Open'} ${f.name}`} onClick={() => toggle(f.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                <ChevronRight className={cn('size-3 shrink-0 text-fg-4 transition-transform duration-[var(--dur-2)]', isOpen && 'rotate-90')} />
                <Folder className="nx-folder-glyph size-3.5 shrink-0" />
                {edit === f.id ? (
                  <input
                    autoFocus
                    defaultValue={f.name}
                    aria-label="Folder name"
                    className="min-w-0 flex-1 bg-transparent outline-none"
                    onClick={(e) => e.stopPropagation()}
                    onBlur={(e) => {
                      setEdit(null);
                      if (e.target.value.trim() && e.target.value.trim() !== f.name) void renameFolder(f.id, e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      if (e.key === 'Escape') setEdit(null);
                    }}
                  />
                ) : (
                  <span className="truncate" onDoubleClick={() => setEdit(f.id)}>
                    {f.name}
                  </span>
                )}
              </button>
              <button
                type="button"
                aria-label={`Colour of ${f.name}`}
                className="nx-dot hidden size-3 shrink-0 rounded-full group-hover:block"
                onClick={() => void colorFolder(f.id, COLORS[(COLORS.indexOf(f.color ?? 'violet') + 1) % COLORS.length])}
              />
              <button type="button" aria-label={`Delete ${f.name}, its chats stay`} className="hidden text-fg-4 group-hover:block hov:text-fault" onClick={() => void deleteFolder(f.id)}>
                <Trash2 className="size-3.5" />
              </button>
              <span className="text-[12px] text-fg-4 tabular-nums group-hover:hidden">{rows.length || ''}</span>
            </div>
            {isOpen && (
              <div className="nx-folder-rows">
                {rows.length === 0 && <div className="py-1 pl-9 text-[12.5px] text-fg-4">Drag a chat here</div>}
                {rows.map((s) => (
                  <Link
                    key={s.id}
                    href={`/s/${s.id}`}
                    className={cn('flex h-7 items-center rounded-[8px] pr-2.5 pl-9 text-[13px] text-fg-2 hov:bg-side-hover hov:text-fg', loc === `/s/${s.id}` && 'bg-side-active text-fg')}
                  >
                    <span className="truncate">{s.title || 'Untitled'}</span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        );
      })}
      {list.length === 0 && <div className="px-2.5 text-[12.5px] text-fg-4">Make a folder, then drag chats from any project or device onto it.</div>}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          const sid = sessionOfDrag(e);
          if (sid && sessions[sid]) void fileChat(sid, null);
        }}
        className="sr-only focus-within:not-sr-only"
      />
    </section>
  );
}

