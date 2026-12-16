/**
 * Move to folder (Next look): a chat menu's searchable folder list, with
 * the current folder checked, No folder, and New folder from the typed
 * words. Used by the side panel's row menu and the chat.menu.items slot.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { Folder, FolderInput } from 'lucide-react';
import { MenuList, Popover, type MenuItem } from '@/components/ui/Overlay';
import { registerSlot } from '@/lib/next';
import { createFolder, fileChat, folderOf, useFolders, wireFolders } from './folders';
import { GLYPH } from './FoldersBlock';

export function MoveToFolder({ sessionId, anchor, open, onClose, onPicked }: { sessionId?: string; anchor: RefObject<HTMLElement | null>; open: boolean; onClose: () => void; /** after a pick, e.g. close the chat's own menu or sheet */ onPicked?: () => void }) {
  const list = useFolders((s) => s.list);
  const [q, setQ] = useState('');
  useEffect(() => {
    if (open) {
      setQ('');
      if (!useFolders.getState().loaded) wireFolders();
    }
  }, [open]);
  if (!sessionId) return null;
  const current = folderOf(list, sessionId)?.id ?? null;
  const needle = q.trim().toLowerCase();
  const hits = list.filter((f) => !needle || f.name.toLowerCase().includes(needle));
  const exact = list.some((f) => f.name.toLowerCase() === needle);
  const items: MenuItem[] = [
    ...hits.map((f): MenuItem => {
      const G = GLYPH[f.icon ?? 'folder'] ?? Folder;
      return {
        label: f.name,
        lead: (
          <span className="nx-folder" data-color={f.color ?? 'violet'}>
            <G className="nx-folder-glyph size-4" strokeWidth={1.75} aria-hidden />
          </span>
        ),
        checked: f.id === current,
        onSelect: () => (void fileChat(sessionId, f.id), onPicked?.()),
      };
    }),
    ...(needle && !exact
      ? [
          {
            label: `New folder "${q.trim()}"`,
            onSelect: async () => {
              const f = await createFolder({ name: q.trim().slice(0, 60) });
              if (f) void fileChat(sessionId, f.id);
              onPicked?.();
            },
          },
        ]
      : []),
    ...(current && !needle ? [{ separator: true, label: '' }, { label: 'No folder', onSelect: () => (void fileChat(sessionId, null), onPicked?.()) }] : []),
  ];
  return (
    <Popover anchor={anchor} open={open} onClose={onClose} placement="bottom-end" width={232} label="Move to folder" sheetTitle="Move to folder">
      <div className="nx-move">
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={list.length ? 'Find or make a folder' : 'Name a new folder'} aria-label="Find or make a folder" onKeyDown={(e) => e.key === 'Enter' && needle && !exact && !hits.length && items[0]?.onSelect?.()} />
      </div>
      {items.length > 0 ? <MenuList items={items} onDone={onClose} autoFocus={false} label="Folders" /> : <p className="nx-side-hint px-3 pb-2">Type a name to make a folder.</p>}
    </Popover>
  );
}

/** chat.menu.items: a "Move to folder" row for a chat's own menu (area 3 mounts the slot with sessionId). */
function MoveToFolderItem({ sessionId, onDone }: { sessionId?: string; onDone?: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const name = useFolders((s) => (sessionId ? folderOf(s.list, sessionId)?.name : undefined));
  if (!sessionId) return null;
  return (
    <>
      <button ref={ref} type="button" role="menuitem" className="nx-slot-item" onClick={() => setOpen(true)}>
        <FolderInput className="size-4 shrink-0" strokeWidth={1.75} aria-hidden />
        <span className="min-w-0 flex-1 truncate text-left">Move to folder</span>
        {name && <span className="truncate text-[12px] text-fg-3">{name}</span>}
      </button>
      <MoveToFolder sessionId={sessionId} anchor={ref} open={open} onClose={() => setOpen(false)} onPicked={onDone} />
    </>
  );
}
registerSlot('chat.menu.items', MoveToFolderItem);
