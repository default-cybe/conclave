/**
 * A fan-out in the Next look (r5 DESIGN.md §8.1): one 30px summary, "4
 * subagents · 2 of 4 done · 1 failed", the time at the right; open, up to
 * three children sorted needs you, failed, at a limit, running, done, then
 * "View all N". A child row is a glyph, its label, what it does now (or the
 * first line of its report) and its time, or Review when it waits on you. A
 * tap opens its report with everything Classic shows (agent, model, tokens,
 * bill, round) and Open session. Opens by itself while it runs or when
 * something needs a look; a tap on the summary wins after that.
 */
import { useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { ChevronRight } from 'lucide-react';
import { attempt, useHub } from '@/store/store';
import { api } from '@/lib/api';
import { cn } from '@/lib/text';
import { durationShort } from '@/lib/format';
import { AgentGlyph, Elapsed } from '@/components/motion';
import { Markdown } from '@/features/chat/Markdown';
import type { ToolItem } from '@/features/chat/ToolRows';
import type { Subagent } from '@/features/chat/liveTasks';
import type { ChildNews, LineState } from '@/features/chat/fanOut';
import { useLineInfo } from '@/features/chat/FanOutCard';
import { childGlyph, childSummary, sortChildren, visibleChildren } from './runs';
import './agents.css';

export interface FanLine {
  item: ToolItem;
  sub: Subagent;
  news?: ChildNews;
  state: LineState;
  took?: number;
  report?: string;
}

const WAITS = new Set(['waiting_approval', 'waiting_input']);

export function NextFanOut({ lines, time, running }: { lines: FanLine[]; time: ReactNode; running: boolean }) {
  // which running children wait on the owner: one string, so the card draws again only when that changes
  const waitKey = useHub((s) => lines.map((l) => (l.state === 'running' && l.sub.childId && WAITS.has(s.sessions[l.sub.childId]?.status ?? '') ? '1' : '0')).join(''));
  const keyed = lines.map((l, i) => ({ ...l, waiting: waitKey[i] === '1' }));
  const sorted = sortChildren(keyed);
  const attention = keyed.some((l) => l.waiting || l.state === 'failed' || l.state === 'limited');
  const [chosen, setChosen] = useState<boolean>();
  const [all, setAll] = useState(false);
  const open = chosen ?? (running || attention);
  const { shown, more } = visibleChildren(sorted, all);
  const first = lines[0];
  const glyph = first ? (running ? 'running' : attention ? (keyed.some((l) => l.state === 'failed') ? 'failed' : 'waiting') : 'done') : 'done';
  return (
    <div data-fanout="" data-state={running ? 'running' : 'ended'} className="nx-run">
      <button type="button" aria-expanded={open} onClick={() => setChosen(!open)} className="nx-run-head nx-press">
        <AgentGlyph type={lines.length > 1 ? 'general-purpose' : first?.sub.agent} state={glyph} size={14} />
        <span className="nx-run-title">
          <span className="text-fg">{lines.length === 1 ? (first.news?.label ?? first.sub.description) : `${lines.length} subagents`}</span>
          <span className="text-fg-3"> · {childSummary(keyed)}</span>
        </span>
        <span className="nx-run-time num">{time}</span>
        <ChevronRight aria-hidden strokeWidth={1.75} className="nx-chevron size-3 text-fg-4" data-open={open || undefined} />
      </button>
      <div className="nx-fold" data-open={open || undefined}>
        {/* kept mounted so closing folds too; inert while closed */}
        <div inert={!open || undefined}>
          <ol className="nx-run-kids" aria-label="Subagents">
            {shown.map((l) => (
              <Child key={l.item.tool.id} line={l} waiting={l.waiting} />
            ))}
            {(more > 0 || all) && sorted.length > 3 && (
              <li className="nx-run-more">
                <button type="button" className="link" onClick={() => setAll(!all)}>
                  {all ? 'Show fewer' : `View all ${sorted.length}`}
                </button>
              </li>
            )}
          </ol>
          <RunActions lines={sorted} running={running} />
        </div>
      </div>
    </div>
  );
}

/** Pause and Open for the whole fan-out (ledger A4): Pause stops each running subagent after its current tool call (POST /api/sessions/:id/pause); Open goes to the one that needs a look first. */
function RunActions({ lines, running }: { lines: Array<FanLine & { waiting: boolean }>; running: boolean }) {
  const [busy, setBusy] = useState(false);
  const live = running ? lines.filter((l) => l.state === 'running' && l.sub.childId) : [];
  const first = lines.find((l) => l.sub.childId);
  if (!live.length && !first) return null;
  return (
    <div className="nx-run-more gap-3">
      {live.length > 0 && (
        <button
          type="button"
          className="link"
          disabled={busy}
          title="Each running subagent stops after its current tool call"
          onClick={() => {
            setBusy(true);
            void attempt(() => Promise.all(live.map((l) => api().pauseSession(l.sub.childId!))), live.length === 1 ? 'Pausing the subagent.' : `Pausing ${live.length} subagents.`).finally(() => setBusy(false));
          }}
        >
          {live.length === 1 ? 'Pause' : `Pause ${live.length}`}
        </button>
      )}
      {first && (
        <Link href={`/s/${first.sub.childId}`} className="link" title={`Open ${first.news?.label ?? first.sub.description}`}>
          Open
        </Link>
      )}
    </div>
  );
}

function Child({ line, waiting }: { line: FanLine & { waiting: boolean }; waiting: boolean }) {
  const { item, sub, news, state, took, report } = line;
  const [open, setOpen] = useState(false);
  const { detail, meta, label, moved } = useLineInfo(sub, news, state, report);
  const running = state === 'running';
  let right: ReactNode = took !== undefined ? durationShort(took) : '';
  if (running) right = <Elapsed since={sub.startedAt} format="short" className="text-signal" />;
  return (
    <li id={`tool-${item.tool.id}`} data-fanout-line="" data-state={state} className="nx-receipt">
      <div className="nx-kid">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="nx-kid-btn">
          <AgentGlyph type={sub.agent} state={childGlyph({ state, waiting })} size={14} still={!running} />
          <span className={cn('nx-kid-name', running ? 'text-fg' : 'text-fg-2')} title={typeof item.tool.input?.prompt === 'string' ? item.tool.input.prompt : label}>
            {label}
          </span>
          <span className={cn('nx-kid-now', waiting || detail.tone === 'warn' ? 'text-warn' : detail.tone === 'fault' ? 'text-fault' : 'text-fg-3')}>{waiting ? 'Needs your answer' : detail.text}</span>
        </button>
        <span className="nx-kid-right num">
          {waiting && sub.childId ? (
            <Link href={`/s/${sub.childId}`} className="link">
              Review
            </Link>
          ) : (
            right
          )}
        </span>
      </div>
      {open && (
        <div className="nx-kid-detail nx-arrive" data-fresh="">
          {meta && (
            <p className="m-0 tx-12 text-fg-3 phone:tx-13" title={moved?.tip}>
              {meta}
            </p>
          )}
          {report ? (
            <div className="max-h-[320px] overflow-y-auto overscroll-contain">
              <Markdown text={report} className="tx-13.5 text-fg-2 phone:tx-15" />
            </div>
          ) : (
            <p className="m-0 tx-12.5 text-fg-3 phone:tx-14">{running ? 'No report yet.' : 'The report is not in this view.'}</p>
          )}
          {sub.childId && (
            <Link href={`/s/${sub.childId}`} className="link inline-block tx-12 phone:flex phone:min-h-11 phone:items-center phone:tx-14">
              Open session
            </Link>
          )}
        </div>
      )}
    </li>
  );
}
