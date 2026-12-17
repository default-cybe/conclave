/**
 * A workflow run as a timeline in the Next look (r5 DESIGN.md §8.2, the r4
 * run view): sticky phase headers, one 28px lane per worker, one common time
 * axis, bars from each call's real start and stop (never a percent from
 * elapsed time), a now line while it runs. Filters Failed / Waiting / Running
 * and a search by worker. A lane opens the agent's transcript (RunView's side
 * sheet), as a Classic row does; Table switches back to Classic's rows, where
 * skip and run again live. LiveTail is the narrator log's last lines.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { WorkflowCall, WorkflowRunDetail } from '@conclave/core/client';
import { AgentGlyph, glyphState } from '@/components/motion';
import { api } from '@/lib/api';
import { attempt } from '@/store/store';
import { compact, durationShort, hhmm, usd } from '@/lib/format';
import { useNow } from '@/lib/hooks';
import { agentDoing } from '@/lib/toolLine';
import { cn } from '@/lib/text';
import { byPhase, isLive } from '@/features/workflows/words';
import { laneMatches, laneOf, runAxis, type LaneFilter } from './runs';
import './agents.css';

const FILTERS: Array<[LaneFilter, string]> = [
  ['all', 'All'],
  ['running', 'Running'],
  ['waiting', 'Waiting'],
  ['failed', 'Failed'],
];

export type RunLook = 'timeline' | 'table';

/** Timeline | Table, the run view's switch. */
export function RunLookSwitch({ value, onChange }: { value: RunLook; onChange: (v: RunLook) => void }) {
  return (
    <div className="nx-tl-tabs" role="group" aria-label="View">
      {(['timeline', 'table'] as const).map((v) => (
        <button key={v} type="button" className="nx-tl-tab nx-press" aria-pressed={value === v} onClick={() => onChange(v)}>
          {v === 'timeline' ? 'Timeline' : 'Table'}
        </button>
      ))}
    </div>
  );
}

export function RunTimeline({ detail, progress, selected, onOpen, look, onLook }: { detail: WorkflowRunDetail; progress: Record<number, string>; selected?: number; onOpen: (c: WorkflowCall) => void; look: RunLook; onLook: (v: RunLook) => void }) {
  const { run, calls } = detail;
  const live = isLive(run.status);
  const now = useNow(live ? 1000 : 60_000);
  const [filter, setFilter] = useState<LaneFilter>('all');
  const [query, setQuery] = useState('');
  const axis = runAxis(run, calls, now, live);
  const span = axis.t1 - axis.t0;
  const phases = byPhase(run, calls);
  const counts = useMemo(() => {
    const n: Record<LaneFilter, number> = { all: calls.length, running: 0, waiting: 0, failed: 0 };
    for (const c of calls) {
      const t = laneOf(c, axis, now).tone;
      if (t === 'run') n.running++;
      else if (t === 'wait') n.waiting++;
      else if (t === 'fail') n.failed++;
    }
    return n;
  }, [calls, axis, now]);
  let shown = 0;
  return (
    <section aria-label="Timeline" className="nx-tl">
      <div className="nx-tl-tools">
        <RunLookSwitch value={look} onChange={onLook} />
        <span aria-hidden className="h-4 w-px bg-rule" />
        <div className="nx-tl-tabs" role="group" aria-label="Filter">
          {FILTERS.map(([f, label]) => (
            <button key={f} type="button" className="nx-tl-tab nx-press" aria-pressed={filter === f} disabled={f !== 'all' && !counts[f]} onClick={() => setFilter(f)}>
              {label}
              {f !== 'all' && counts[f] > 0 && <span className={cn('num ml-1', f === 'failed' ? 'text-fault' : f === 'waiting' ? 'text-warn' : 'text-signal')}>{counts[f]}</span>}
            </button>
          ))}
        </div>
        {!live && counts.failed > 0 && <RetryFailed runId={run.id} seqs={calls.filter((c) => c.state === 'failed').map((c) => c.seq)} />}
        <input type="search" className="nx-tl-search ml-auto phone:ml-0" placeholder="Find a worker" aria-label="Find a worker" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <div className="nx-tl-head" aria-hidden>
        <span />
        <span>Agent</span>
        <span className="out">Latest</span>
        <div className="nx-tl-axis">
          <span style={{ left: 0 }}>0:00</span>
          <span style={{ left: '50%' }}>{durationShort(span / 2)}</span>
          <span style={{ left: '100%' }}>{durationShort(span)}</span>
        </div>
        <span className="text-right">Time</span>
        <span className="tok text-right">Tokens</span>
        <span className="cost text-right">Cost</span>
      </div>
      {phases.map((p, i) => {
        const lanes = p.calls.map((c) => laneOf(c, axis, now)).filter((l) => laneMatches(l, filter, query));
        if (!lanes.length && (filter !== 'all' || query)) return null;
        shown += lanes.length;
        const done = p.calls.filter((c) => c.state === 'done' || c.state === 'cached').length;
        return (
          <div key={`${p.title}${i}`} role="group" aria-label={p.title}>
            <div className="nx-tl-phase" data-current={(live && i === run.phaseIndex) || undefined}>
              <span className="n num">{String(i + 1).padStart(2, '0')}</span>
              {p.title}
              <span className="r num">{p.calls.length ? `${done} of ${p.calls.length} done` : live && i > run.phaseIndex ? 'Not started' : 'No agents'}</span>
            </div>
            {lanes.map((l) => {
              const c = l.call;
              const out = c.state === 'failed' ? (c.error ?? 'Failed') : c.state === 'running' || c.state === 'parked' ? (agentDoing(progress[c.seq] ?? c.lastTool)?.text ?? (c.state === 'parked' ? 'Waiting for a limit' : 'Working')) : (c.resultPreview?.split('\n')[0] ?? '');
              return (
                <button key={c.seq} type="button" className="nx-tl-row" aria-current={selected === c.seq || undefined} onClick={() => onOpen(c)} title={c.label}>
                  <AgentGlyph type={c.kind === 'workflow' ? 'workflow' : c.agentType} state={glyphState(c.state, !!c.waiting)} size={14} still={c.state !== 'running'} />
                  <span className={cn('c', l.tone === 'fail' ? 'text-fault' : l.tone === 'wait' ? 'text-warn' : 'text-fg')}>{c.label ?? `Call ${c.seq}`}</span>
                  <span className={cn('c out tx-12.5', l.tone === 'fail' ? 'text-fault' : 'text-fg-3')}>{out}</span>
                  <span className="nx-tl-track">
                    {l.width > 0 || l.ms !== undefined ? <span className="nx-tl-bar" data-tone={l.tone} style={{ left: `${l.left * 100}%`, width: `${l.width * 100}%` }} /> : null}
                  </span>
                  <span className="m">{l.ms !== undefined ? durationShort(l.ms) : c.state}</span>
                  <span className="m tok">{c.inputTokens + c.outputTokens ? compact(c.inputTokens + c.outputTokens) : ''}</span>
                  <span className="m cost">{c.costUsd ? usd(c.costUsd) : ''}</span>
                </button>
              );
            })}
          </div>
        );
      })}
      {shown === 0 && <p className="nx-tl-empty">{calls.length ? 'No worker matches.' : 'No agents yet.'}</p>}
    </section>
  );
}

/** "Retry failed (2)": runs only the failed calls again; the others replay from the journal (POST /api/workflows/runs/:id/rerun { seqs }). */
function RetryFailed({ runId, seqs }: { runId: string; seqs: number[] }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="nx-tl-tab nx-press"
      disabled={busy}
      title="Run only the failed steps again; finished steps are reused"
      onClick={() => {
        setBusy(true);
        void attempt(() => api().rerunWorkflow(runId, { seqs }), seqs.length === 1 ? 'Running the failed step again.' : `Running ${seqs.length} failed steps again.`).finally(() => setBusy(false));
      }}
    >
      Retry failed <span className="num text-fault">{seqs.length}</span>
    </button>
  );
}

/** The narrator log's last lines, following live; Show all lists every line. Lines that arrive after mount slide in. */
export function LiveTail({ logs, live }: { logs: WorkflowRunDetail['logs']; live: boolean }) {
  const [all, setAll] = useState(false);
  const seen = useRef<number | undefined>(undefined);
  const firstN = logs.length ? logs[logs.length - 1].n : 0;
  useEffect(() => {
    seen.current ??= firstN;
  }, [firstN]);
  if (!logs.length) return null;
  const list = all ? logs : logs.slice(-8);
  return (
    <section aria-labelledby="nx-tail">
      <div className="flex items-baseline gap-3 border-b border-rule pb-1.5">
        <h2 id="nx-tail" className="m-0 tx-14 font-semibold text-fg">
          {live && <span aria-hidden className="nx-live-dot" />}
          {live ? 'Live tail' : 'Log'}
        </h2>
        <span className="num tx-12 text-fg-3">{logs.length} lines</span>
        {logs.length > 8 && (
          <button type="button" className="link ml-auto tx-12" onClick={() => setAll(!all)}>
            {all ? 'Last 8' : 'Show all'}
          </button>
        )}
      </div>
      <ol className="nx-tail pt-1.5" aria-live={live ? 'polite' : undefined}>
        {list.map((l) => (
          <li key={l.n} data-fresh={seen.current !== undefined && l.n > seen.current ? '' : undefined}>
            <span className="t">{hhmm(l.ts)}</span>
            <span className="min-w-0 break-words text-fg-2">{l.text}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
