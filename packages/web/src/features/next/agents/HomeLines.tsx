/**
 * Calm Home in the Next look (r5 DESIGN.md §9): under the box, at most three
 * quiet 32px lines. Resume: the mode's last conversation. Running: live runs
 * and sessions, to the Dashboard. Today (Assistant only): the day's page, in
 * place of Classic's full day section, which stays at /today. Lines with
 * nothing to say are left out.
 */
import { Link } from 'wouter';
import { ArrowUpRight, CalendarDays, CornerDownRight } from 'lucide-react';
import type { Session } from '@conclave/core/types';
import { useHub } from '@/store/store';
import { useNow } from '@/lib/hooks';
import { ago } from '@/components/ui/Meter';
import { AgentGlyph } from '@/components/motion';
import { isChat } from '@/features/chat/util';
import type { StartMode } from '@/features/home/start';
import './agents.css';

const LIVE = new Set(['running', 'waiting_approval', 'waiting_input', 'waiting_reset']);

export function inMode(s: Session, mode: StartMode): boolean {
  if (s.parentId || s.archived) return false;
  if (mode === 'chat') return isChat(s);
  if (isChat(s)) return false;
  if (mode === 'assistant') return s.agent === 'assistant';
  if (mode === 'security') return s.agent === 'security';
  return s.agent !== 'assistant' && s.agent !== 'security';
}

export function NextHomeLines({ mode, phone }: { mode: StartMode; phone?: boolean }) {
  const now = useNow(60_000);
  // one string, so the lines draw again only when what they say changes
  const key = useHub((s) => {
    let last: Session | undefined;
    let live = 0;
    for (const x of Object.values(s.sessions)) {
      if (!x.parentId && LIVE.has(x.status)) live++;
      if (inMode(x, mode) && (!last || x.updatedAt > last.updatedAt)) last = x;
    }
    return JSON.stringify([last ? [last.id, last.title, last.updatedAt, isChat(last)] : null, live]);
  });
  const [last, live] = JSON.parse(key) as [[string, string, number, boolean] | null, number];
  if (!last && !live && mode !== 'assistant') return null;
  return (
    <ul className="nx-home-lines" aria-label="Pick up" style={phone ? { width: '100%', textAlign: 'left' } : undefined}>
      {last && (
        <li className="nx-receipt">
          <Link href={last[3] ? `/chat/${last[0]}` : `/s/${last[0]}`}>
            <CornerDownRight aria-hidden className="size-3.5 text-fg-3" />
            <span className="c">
              <span className="text-fg-3">Resume </span>
              <span className="text-fg">{last[1] || 'Untitled'}</span>
            </span>
            <span className="t">{ago(last[2], now)}</span>
          </Link>
        </li>
      )}
      {live > 0 && (
        <li className="nx-receipt">
          <Link href="/dashboard">
            <AgentGlyph type="general-purpose" state="running" size={14} />
            <span className="c text-fg">{live} running</span>
            <span className="t inline-flex items-center gap-1">
              Dashboard <ArrowUpRight aria-hidden className="size-3" />
            </span>
          </Link>
        </li>
      )}
      {mode === 'assistant' && (
        <li className="nx-receipt">
          <Link href="/today">
            <CalendarDays aria-hidden className="size-3.5 text-fg-3" />
            <span className="c">Your day</span>
            <span className="t inline-flex items-center gap-1">
              Today <ArrowUpRight aria-hidden className="size-3" />
            </span>
          </Link>
        </li>
      )}
    </ul>
  );
}
