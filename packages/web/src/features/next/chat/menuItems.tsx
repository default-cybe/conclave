/**
 * The Next look's rows in a chat's desktop menu (ChatView, ChatPage): Move to
 * folder and Hide/Show Purl, as plain MenuList rows above Export and Delete.
 * Empty with Next off, so Classic's menu is unchanged. The phone sheet keeps
 * the chat.menu.items slot (its rows are Actions, not a MenuList).
 */
import { useState, type ReactNode, type RefObject } from 'react';
import type { MenuItem } from '@/components/ui/Overlay';
import { setNext, useNext, useNextPrefs } from '@/lib/next';
import { MoveToFolder } from '@/features/next/side/MoveToFolder';
import { folderOf, useFolders } from '@/features/next/side/folders';

export function useNextChatMenu(sessionId: string, anchor: RefObject<HTMLElement | null>): { items: MenuItem[]; overlay: ReactNode } {
  const next = useNext();
  const { pet, petHidden } = useNextPrefs();
  const folder = useFolders((s) => folderOf(s.list, sessionId)?.name);
  const [moving, setMoving] = useState(false);
  if (!next) return { items: [], overlay: null };
  const hidden = petHidden.includes(sessionId);
  const items: MenuItem[] = [
    { separator: true, label: '' },
    // opens after the menu closes, anchored to the same button
    { label: 'Move to folder…', detail: folder, onSelect: () => setTimeout(() => setMoving(true), 0) },
    ...(pet === 'off' ? [] : [{ label: hidden ? 'Show Purl in this chat' : 'Hide Purl in this chat', onSelect: () => void setNext({ petHidden: hidden ? petHidden.filter((x) => x !== sessionId) : [...petHidden, sessionId].slice(-200) }) }]),
  ];
  return { items, overlay: <MoveToFolder sessionId={sessionId} anchor={anchor} open={moving} onClose={() => setMoving(false)} /> };
}
