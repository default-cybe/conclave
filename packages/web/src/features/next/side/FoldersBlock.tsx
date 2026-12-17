/**
 * The side panel's Folders block (r5 DESIGN.md §3-4, Next look only):
 * folders the owner makes for chats from any project folder or device.
 * Create inline, rename, colour and icon, reorder (drag or Alt+Up/Down or
 * the menu), delete with an inline confirm (chats stay), and file a chat by
 * dragging any chat row onto a folder (hover 400 ms opens a closed one) or
 * from a chat's menu (MoveToFolder). Renders nothing unless Next is on.
 */
import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { BookOpen, Briefcase, ChevronRight, Code, Ellipsis, FlaskConical, Folder, FolderPlus, House, Shield, Star, type LucideIcon } from 'lucide-react';
import { useHub } from '@/store/store';
import { useNow } from '@/lib/hooks';
import { askHome } from '@/lib/asks';
import { cn } from '@/lib/text';
import { useNext } from '@/lib/next';
import { Menu, type MenuItem } from '@/components/ui/Overlay';
import { useChatUi } from '@/features/conversation/state';
import { createFolder, deleteFolder, fileChat, FOLDER_GLYPHS, FOLDER_PEEK, FOLDER_SWATCHES, folderRows, moveFolder, patchFolder, sessionOfDrag, toggleFolder, useFolders, wireFolders, type ChatFolder, type FolderRow } from './folders';
import { useSideOpen } from './sideOpen';
import './side.css';

export const GLYPH: Record<string, LucideIcon> = { folder: Folder, book: BookOpen, home: House, code: Code, shield: Shield, flask: FlaskConical, briefcase: Briefcase, star: Star };
const FOLDER_DRAG = 'application/x-conclave-folder';

/** Classic mounts nothing: no store subscription, fetch or listener without Next. */
export function NextFolders({ phone, onPick }: { phone?: boolean; onPick?: () => void }) {
  return useNext() ? <Folders phone={phone} onPick={onPick} /> : null;
}

function Folders({ phone, onPick }: { phone?: boolean; onPick?: () => void }) {
  const { list, open, loaded } = useFolders();
  const [making, setMaking] = useState(false);
  const [expanded, toggle] = useSideOpen('folders');
  const query = useChatUi((s) => s.sideFilter)?.trim() ?? '';
  useEffect(wireFolders, []);
  const sessions = useHub((s) => s.sessions);
  const approvals = useHub((s) => s.approvals);
  const questions = useHub((s) => s.questions);
  const waiting = useMemo(() => new Set([...Object.values(approvals), ...Object.values(questions)].flatMap((x) => [x.sessionId, askHome(x)])), [approvals, questions]);
  const now = useNow(60_000);
  const shown = list.map((f) => ({ f, rows: folderRows(f, sessions, waiting, now, query) })).filter((x) => !query || x.rows.length || x.f.name.toLowerCase().includes(query.toLowerCase()));
  if (query && !shown.length) return null;
  // r8 §1.2 S7: closed by default (kept per device); a filter opens it so a match is never hidden
  const show = expanded || !!query || making;
  return (
    <section aria-label="Folders" className="nx-folders" data-phone={phone || undefined}>
      <div className="nx-side-head">
        <h2>
          <button type="button" className="nx-disclose" aria-expanded={show} onClick={toggle}>
            <ChevronRight className="nx-chevron size-3.5" strokeWidth={2} aria-hidden />
            Folders
            {!show && list.length > 0 && <span className="nx-num nx-disclose-n">{list.length}</span>}
          </button>
        </h2>
        {!query && (
          <button type="button" aria-label="New folder" className="nx-head-btn" onClick={() => setMaking(true)}>
            <FolderPlus className="size-3.5" strokeWidth={1.75} aria-hidden />
          </button>
        )}
      </div>
      {!show ? null : <>
      {making && <NewFolder onDone={() => setMaking(false)} />}
      {shown.map(({ f, rows }, i) => (
        // a filter opens every folder with a match
        <FolderItem key={f.id} f={f} rows={rows} index={i} count={list.length} open={!!query || open.includes(f.id)} phone={phone} onPick={onPick} />
      ))}
      {loaded && list.length === 0 && !making && <p className="nx-side-hint">Folders hold chats from any project or device. Drag a chat onto one, or use its menu.</p>}
      </>}
    </section>
  );
}

/** Six swatches and the glyphs: the new-folder row and Colour and icon share it. */
function Look({ color, icon, onColor, onIcon }: { color?: string; icon?: string; onColor: (c: string) => void; onIcon: (i: string) => void }) {
  return (
    <div className="nx-look">
      <div role="radiogroup" aria-label="Colour" className="flex gap-1">
        {FOLDER_SWATCHES.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={(color ?? 'violet') === c} aria-label={c} className="nx-folder nx-swatch" data-color={c} onMouseDown={(e) => e.preventDefault()} onClick={() => onColor(c)} />
        ))}
      </div>
      <div role="radiogroup" aria-label="Icon" className="flex gap-0.5">
        {FOLDER_GLYPHS.map((g) => {
          const G = GLYPH[g];
          return (
            <button key={g} type="button" role="radio" aria-checked={(icon ?? 'folder') === g} aria-label={g} className="nx-glyph-pick" onMouseDown={(e) => e.preventDefault()} onClick={() => onIcon(g)}>
              <G className="size-3.5" strokeWidth={1.75} aria-hidden />
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The inline new-folder row: nothing reaches the hub before Enter. */
function NewFolder({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState('');
  const [color, setColor] = useState('violet');
  const [icon, setIcon] = useState('folder');
  const G = GLYPH[icon] ?? Folder;
  const save = async () => {
    const n = name.trim();
    onDone();
    if (n) await createFolder({ name: n.slice(0, 60), color, icon });
  };
  return (
    <div className="nx-folder nx-new nx-arrive" data-fresh="" data-color={color}>
      <div className="nx-frow" data-editing="">
        <span className="nx-caret" />
        <G className="nx-folder-glyph size-4 shrink-0" strokeWidth={1.75} aria-hidden />
        <input
          autoFocus
          value={name}
          maxLength={60}
          aria-label="Folder name"
          placeholder="Folder name"
          onChange={(e) => setName(e.target.value)}
          onBlur={() => !name.trim() && onDone()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void save();
            if (e.key === 'Escape') onDone();
          }}
        />
      </div>
      <Look color={color} icon={icon} onColor={setColor} onIcon={setIcon} />
    </div>
  );
}

function FolderItem({ f, rows, index, count, open, phone, onPick }: { f: ChatFolder; rows: FolderRow[]; index: number; count: number; open: boolean; phone?: boolean; onPick?: () => void }) {
  const [loc, navigate] = useLocation();
  const path = loc.split('?')[0];
  const [mode, setMode] = useState<'rename' | 'look' | 'delete'>();
  const [over, setOver] = useState<'chat' | 'before' | 'after'>();
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined);
  const landed = useFolders((s) => s.landed === f.id);
  const G = GLYPH[f.icon ?? 'folder'] ?? Folder;
  const peek = rows.slice(0, FOLDER_PEEK);
  const tag = folderTag(rows);
  useEffect(() => () => clearTimeout(hold.current), []);
  useEffect(() => {
    if (!landed) return;
    const t = setTimeout(() => useFolders.setState({ landed: undefined }), 400);
    return () => clearTimeout(t);
  }, [landed]);

  const kind = (e: DragEvent) => (e.dataTransfer.types.includes(FOLDER_DRAG) ? 'folder' : 'chat');
  const onDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (kind(e) === 'folder') {
      const r = e.currentTarget.getBoundingClientRect();
      setOver(e.clientY < r.top + r.height / 2 ? 'before' : 'after');
      return;
    }
    if (over !== 'chat') {
      setOver('chat');
      // hovering a closed folder with a chat opens it after 400 ms
      if (!open) hold.current = setTimeout(() => toggleFolder(f.id, true), 400);
    }
  };
  const leave = () => {
    clearTimeout(hold.current);
    setOver(undefined);
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const where = over;
    leave();
    const moved = e.dataTransfer.getData(FOLDER_DRAG);
    if (moved) {
      if (moved === f.id) return;
      const ids = useFolders.getState().list.map((x) => x.id);
      const from = ids.indexOf(moved);
      let to = index + (where === 'after' ? 1 : 0);
      if (from < to) to -= 1;
      return void moveFolder(moved, to);
    }
    const sid = sessionOfDrag(e.dataTransfer);
    if (sid && useHub.getState().sessions[sid]) void fileChat(sid, f.id);
  };
  const onKey = (e: KeyboardEvent) => {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    void moveFolder(f.id, index + (e.key === 'ArrowUp' ? -1 : 1));
  };
  const menu: MenuItem[] = [
    { label: 'Rename', onSelect: () => setTimeout(() => setMode('rename'), 0) },
    { label: 'Colour and icon', onSelect: () => setMode('look') },
    { label: 'View all chats', onSelect: () => (navigate(`/sessions?folder=${f.id}`), onPick?.()) },
    { separator: true, label: '' },
    { label: 'Move up', disabled: index === 0, onSelect: () => void moveFolder(f.id, index - 1) },
    { label: 'Move down', disabled: index === count - 1, onSelect: () => void moveFolder(f.id, index + 1) },
    { separator: true, label: '' },
    { label: 'Delete folder', danger: true, onSelect: () => setMode('delete') },
  ];

  if (mode === 'delete')
    return (
      <div className="nx-confirm nx-arrive" data-fresh="" role="alertdialog" aria-label={`Delete ${f.name}?`}>
        <span className="min-w-0 flex-1">
          Delete {f.name}? {rows.length ? `Its ${rows.length} chat${rows.length === 1 ? '' : 's'} stay in your lists.` : ''}
        </span>
        <button type="button" className="nx-confirm-go" autoFocus onClick={() => (setMode(undefined), void deleteFolder(f.id))}>
          Delete
        </button>
        <button type="button" className="nx-confirm-no" onClick={() => setMode(undefined)}>
          Cancel
        </button>
      </div>
    );

  return (
    <div className="nx-folder" data-color={f.color ?? 'violet'} data-over={over} onDragOver={onDragOver} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && leave()} onDrop={onDrop}>
      <div className="nx-frow group/f" data-open={open || undefined} draggable={!phone && mode !== 'rename'} onDragStart={(e) => e.dataTransfer.setData(FOLDER_DRAG, f.id)} onKeyDown={onKey}>
        <button type="button" aria-expanded={open} aria-label={`${open ? 'Close' : 'Open'} ${f.name}`} onClick={() => toggleFolder(f.id)} className="nx-ftoggle">
          <ChevronRight className="nx-caret nx-chevron size-3 shrink-0" strokeWidth={2} aria-hidden />
          <G className={cn('nx-folder-glyph size-4 shrink-0', landed && 'nx-landed')} strokeWidth={1.75} aria-hidden />
          {mode === 'rename' ? (
            <input
              autoFocus
              defaultValue={f.name}
              maxLength={60}
              aria-label="Folder name"
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                if (e.key === 'Escape') setMode(undefined);
              }}
              onBlur={(e) => {
                const n = e.target.value.trim();
                setMode(undefined);
                if (n && n !== f.name) void patchFolder(f.id, { name: n });
              }}
            />
          ) : (
            <span className="min-w-0 flex-1 truncate">{f.name}</span>
          )}
        </button>
        {/* a chat in it waits on you, failed or runs: the folder says so (r5's "Waiting"), else the count */}
        {tag ? (
          <span className={cn('nx-ftag', SLOT_CLASS[tag])}>{TAG_WORDS[tag]}</span>
        ) : (
          <span className="nx-count nx-num" aria-label={`${rows.length} chats`}>
            {rows.length || ''}
          </span>
        )}
        <Menu
          label={`${f.name} actions`}
          width={200}
          items={menu}
          trigger={({ ref, props }) => (
            <button ref={ref} type="button" aria-label={`${f.name} actions`} {...props} className="nx-row-menu">
              <Ellipsis className="size-3.5" strokeWidth={2} aria-hidden />
            </button>
          )}
        />
      </div>
      {mode === 'look' && (
        <div className="nx-look-wrap" onKeyDown={(e) => e.key === 'Escape' && setMode(undefined)}>
          <Look color={f.color} icon={f.icon} onColor={(c) => void patchFolder(f.id, { color: c })} onIcon={(i) => void patchFolder(f.id, { icon: i })} />
          <button type="button" className="nx-look-done" onClick={() => setMode(undefined)}>
            Done
          </button>
        </div>
      )}
      <div className="nx-fold" data-open={open || undefined}>
        <div>
          {open && peek.length === 0 && <p className="nx-side-hint nx-child-hint">Drag a chat here</p>}
          {open && peek.map((r) => <Child key={r.id} r={r} active={path === r.href} onPick={onPick} />)}
          {open && rows.length > FOLDER_PEEK && (
            <Link href={`/sessions?folder=${f.id}`} onClick={onPick} className="nx-child nx-viewall">
              View all {rows.length}
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

const TAG_WORDS = { waiting: 'Waiting', failed: 'Failed', running: 'Running' } as const;

/** The folder's tag: the most urgent state among its chats, waiting before failed before running. */
export function folderTag(rows: readonly Pick<FolderRow, 'slot'>[]): keyof typeof TAG_WORDS | undefined {
  return (['waiting', 'failed', 'running'] as const).find((k) => rows.some((r) => r.slot.kind === k));
}

const SLOT_CLASS: Record<FolderRow['slot']['kind'], string> = { waiting: 'text-warn', failed: 'text-fault', running: 'text-fg-3', time: 'text-fg-4' };

function Child({ r, active, onPick }: { r: FolderRow; active: boolean; onPick?: () => void }): ReactNode {
  return (
    <Link
      href={r.href}
      onClick={onPick}
      draggable
      onDragStart={(e) => e.dataTransfer.setData('application/x-conclave-chat', r.id)}
      aria-current={active ? 'page' : undefined}
      className={cn('nx-child', active && 'nx-on')}
    >
      <span className={cn('min-w-0 flex-1 truncate', r.unread && 'font-semibold text-fg')}>{r.title}</span>
      <span className={cn('nx-num shrink-0 text-[12px]', SLOT_CLASS[r.slot.kind])}>{r.slot.text}</span>
    </Link>
  );
}
