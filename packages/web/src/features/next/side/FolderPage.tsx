/**
 * One folder's chats in full (/sessions?folder=<id>, Next look only): the
 * rail shows the 8 newest, this page all of them, with where each one lives
 * (project and device) so a folder of chats from many places stays readable.
 */
import { useEffect, useMemo } from 'react';
import { Link } from 'wouter';
import { Folder, FolderMinus } from 'lucide-react';
import { usePageHeader } from '@/components/ui/Page';
import { useHub } from '@/store/store';
import { useNow } from '@/lib/hooks';
import { askHome } from '@/lib/asks';
import { cn } from '@/lib/text';
import { deviceName, projectGroupOf } from '@/lib/grouping';
import { fileChat, folderRows, useFolders, wireFolders } from './folders';
import { GLYPH } from './FoldersBlock';
import './side.css';

const SLOT: Record<string, string> = { waiting: 'text-warn', failed: 'text-fault', running: 'text-signal', time: 'text-fg-3' };

export function FolderPage({ id }: { id: string }) {
  const f = useFolders((s) => s.list.find((x) => x.id === id));
  const loaded = useFolders((s) => s.loaded);
  const sessions = useHub((s) => s.sessions);
  const projects = useHub((s) => s.projects);
  const devices = useHub((s) => s.devices);
  const approvals = useHub((s) => s.approvals);
  const questions = useHub((s) => s.questions);
  const now = useNow(60_000);
  // the phone bar shows the folder's name, not the route's mode title
  usePageHeader(f?.name, '/');
  useEffect(() => {
    if (!useFolders.getState().loaded) wireFolders();
  }, []);
  const waiting = useMemo(() => new Set([...Object.values(approvals), ...Object.values(questions)].flatMap((x) => [x.sessionId, askHome(x)])), [approvals, questions]);
  if (!f) return <p className="px-4 py-6 text-[14px] text-fg-3">{loaded ? 'This folder is gone. Its chats are still in your lists.' : ''}</p>;
  const rows = folderRows(f, sessions, waiting, now);
  const G = GLYPH[f.icon ?? 'folder'] ?? Folder;
  return (
    <div className="flex min-h-0 flex-1 justify-center overflow-y-auto">
      <div className="w-full max-w-[760px] px-4 pt-6 pb-10">
        <h1 className="t-page nx-folder m-0 flex items-center gap-2 px-3 pb-3 text-fg" data-color={f.color ?? 'violet'}>
          <G className="nx-folder-glyph size-5" strokeWidth={1.75} aria-hidden />
          {f.name}
          <span className="nx-num text-[14px] font-normal text-fg-3">{rows.length}</span>
        </h1>
        {rows.length === 0 && <p className="px-3 text-[14px] text-fg-3">No chats yet. Drag a chat onto the folder in the side panel, or use a chat's menu, Move to folder.</p>}
        {rows.map((r) => {
          const s = sessions[r.id];
          const where = [s.kind === 'chat' && (!s.cwd || s.cwd === '~') ? 'Chat' : projectGroupOf(s, { projects, devices }).label, deviceName(s, { devices })].join(' · ');
          return (
            <div key={r.id} className="group/r flex items-center">
              <Link href={r.href} className="nx-fpage-row min-w-0 flex-1">
                <span className={cn('min-w-0 flex-1 truncate', r.unread && 'font-semibold')}>{r.title}</span>
                <span className="hidden max-w-[40%] truncate text-[12.5px] text-fg-3 sm:block">{where}</span>
                <span className={cn('nx-num w-16 shrink-0 text-right text-[12.5px]', SLOT[r.slot.kind])}>{r.slot.text}</span>
              </Link>
              <button type="button" onClick={() => void fileChat(r.id, null)} aria-label={`Remove ${r.title} from ${f.name}`} title="Remove from folder" className="ml-1 grid size-8 shrink-0 place-items-center rounded-[6px] text-fg-3 opacity-0 group-hover/r:opacity-100 focus-visible:opacity-100 hov:bg-hover hov:text-fg coarse:size-11 coarse:opacity-70">
                <FolderMinus className="size-4" strokeWidth={1.75} aria-hidden />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
