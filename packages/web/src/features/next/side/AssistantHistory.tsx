/**
 * Assistant is one chat (r5 DESIGN.md §5): its earlier conversations stay
 * reachable from inside it. A clock button in the Assistant chat's header
 * (slot chat.header.history; area 3 mounts it with sessionId or session)
 * opens them newest first, plus "Back to Assistant" while an old one is open.
 */
import { useMemo, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { History } from 'lucide-react';
import type { Session } from '@conclave/core/types';
import { useHub } from '@/store/store';
import { relTime } from '@/lib/format';
import { modeSessions } from '@/lib/sidebar';
import { openAssistantChat, registerSlot } from '@/lib/next';
import { MenuList, Popover, type MenuItem } from '@/components/ui/Overlay';
import { Tooltip } from '@/components/ui/Tooltip';
import './side.css';

/** Earlier Assistant conversations, newest first: every listed Assistant session but the home thread. */
export function assistantHistory(sessions: Iterable<Session>): Session[] {
  return modeSessions(sessions, 'assistant').filter((s) => !s.meta?.home);
}

function AssistantHistory({ sessionId, session }: { sessionId?: string; session?: Session }) {
  const id = sessionId ?? session?.id;
  const current = useHub((s) => (id ? s.sessions[id] : undefined));
  const all = useHub((s) => s.sessions);
  const [, navigate] = useLocation();
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const history = useMemo(() => assistantHistory(Object.values(all)), [all]);
  if (!current || current.agent !== 'assistant' || current.parentId) return null;
  const home = !!current.meta?.home;
  if (home && !history.length) return null;
  const items: MenuItem[] = [
    ...(home ? [] : [{ label: 'Back to Assistant', onSelect: () => void openAssistantChat(navigate) }, { separator: true, label: '' }]),
    ...history.map((s) => ({ label: s.title || 'Conversation', hint: relTime(s.updatedAt), checked: s.id === current.id || undefined, onSelect: () => navigate(`/s/${s.id}`) })),
  ];
  return (
    <>
      <Tooltip content="Assistant history">
        <button ref={ref} type="button" aria-label="Assistant history" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} className="nx-hist-btn">
          <History className="size-4" strokeWidth={1.75} aria-hidden />
        </button>
      </Tooltip>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} placement="bottom-end" width={320} maxHeight={420} label="Assistant history" sheetTitle="Assistant history">
        <MenuList items={items} onDone={() => setOpen(false)} label="Assistant history" />
      </Popover>
    </>
  );
}
registerSlot('chat.header.history', AssistantHistory);
