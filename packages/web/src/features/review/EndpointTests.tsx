/**
 * What was tested on one entry point: a line of counts for its row, and under
 * it one row per weakness and role that opens the evidence and its chat.
 */
import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Link } from 'wouter';
import type { SecurityProjectSession, SecurityTest } from '@conclave/core/client/security-projects';
import { cn } from '@/lib/text';
import { relTime } from '@/lib/format';
import { hrefOf } from '@/lib/recents';
import { useHub } from '@/store/store';
import { STATE_TEXT, StateWord, type StateTone } from '@/components/ui/List';
import { useWeaknesses } from './classification';
import { RESULTS, type Endpoint } from './projects';

const TONE: Record<SecurityTest['result'], StateTone> = { vulnerable: 'fault', unclear: 'warn', blocked: 'neutral', clean: 'ok' };

/** "1 vulnerable, 2 clean", or "not tested". */
export function Coverage({ tests }: { tests: SecurityTest[] }) {
  if (!tests.length) return <span className="text-fg-2">not tested</span>;
  const counts = RESULTS.map((r) => ({ r, n: tests.filter((t) => t.result === r).length })).filter((c) => c.n);
  return counts.map(({ r, n }, i) => (
    <span key={r}>
      {i > 0 && ', '}
      <span className={cn('num whitespace-nowrap', r === 'vulnerable' && STATE_TEXT.fault)}>
        {n} {r}
      </span>
    </span>
  ));
}

export function EndpointTests({ endpoint, sessions }: { endpoint: Endpoint; sessions: SecurityProjectSession[] }) {
  const all = useWeaknesses();
  const [open, setOpen] = useState<SecurityTest>();
  const live = useHub((s) => s.sessions);
  return (
    <ul className="rows" aria-label={`Tests of ${endpoint.entry}`}>
      {endpoint.tests.map((t) => {
        const cwe = /^CWE-(\d+)$/.exec(t.weakness)?.[1];
        const name = cwe && all?.byId.get(Number(cwe))?.name;
        const chat = live[t.sessionId] ?? sessions.find((s) => s.id === t.sessionId);
        const shown = open === t;
        return (
          <li key={`${t.weakness}\u0000${t.role}`}>
            <button type="button" aria-expanded={shown} onClick={() => setOpen(shown ? undefined : t)} className="flex w-full items-baseline gap-3 px-3 py-[var(--row-py)] text-left hover:bg-hover">
              <span className="min-w-0 flex-1">
                <span className="t-row block text-fg [overflow-wrap:anywhere]">
                  {t.weakness} {name && <span className="font-normal text-fg-2">{name}</span>}
                </span>
                <span className="mt-0.5 block text-[12px] text-fg-3 [overflow-wrap:anywhere] phone:text-[13px]">
                  {t.role ? `as ${t.role}` : 'without a login'}, {relTime(t.at)}
                </span>
              </span>
              <StateWord tone={TONE[t.result]} className="text-[12px] phone:text-[13px]">
                {t.result}
              </StateWord>
              <ChevronRight aria-hidden size={13} className={cn('shrink-0 self-center text-fg-3 transition-transform duration-[var(--dur-1)]', shown && 'rotate-90')} />
            </button>
            {shown && (
              <div className="px-3 pb-3 text-[13px] leading-[1.5] phone:text-[14px]">
                <p className="m-0 max-w-[70ch] whitespace-pre-wrap text-fg-2 [overflow-wrap:anywhere]">{t.evidence || 'No evidence was recorded.'}</p>
                {chat && (
                  <Link href={live[t.sessionId] ? hrefOf(live[t.sessionId]) : `/s/${t.sessionId}`} className="link mt-1.5 inline-block">
                    Open the chat
                  </Link>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
