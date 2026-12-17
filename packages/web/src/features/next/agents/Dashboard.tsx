/**
 * The dense Dashboard of the Next look (r5 DESIGN.md §9, r3's layout): one
 * table of what runs (live sessions and workflow runs, today's ended ones),
 * sortable by Run / Device / State / Time / Cost with live filters, one
 * detail pane; under it Decisions, Limits, Devices and Routines in 32px
 * rows. All from the store and the runs list: no new hub data, no KPI tiles.
 * Next-only route (/dashboard): Classic's not-found otherwise (App.tsx).
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { ChevronRight, Monitor, MessageCircleQuestion, ShieldCheck, Clock } from 'lucide-react';
import type { Session } from '@conclave/core/types';
import type { WorkflowRun } from '@conclave/core/client';
import { useHub } from '@/store/store';
import { useNow } from '@/lib/hooks';
import { compact, durationShort, folderName, hhmm, usd } from '@/lib/format';
import { tokensIn } from '@/features/usage/value';
import { modelName } from '@/lib/models';
import { cn } from '@/lib/text';
import { usePageHeader } from '@/components/ui/Page';
import { AgentGlyph } from '@/components/motion';
import { ModelMark } from '@/components/logo';
import { useRuns } from '@/features/workflows/data';
import { isLive } from '@/features/workflows/words';
import { ago, windowLabel } from '@/components/ui/Meter';
import { askHome } from '@/lib/asks';
import './agents.css';

type Tone = 'run' | 'wait' | 'fail' | 'done';
interface Row {
  id: string;
  kind: 'session' | 'workflow';
  name: string;
  device: string;
  state: string;
  tone: Tone;
  /** Ms: a run's elapsed time, a session's time since it last moved. */
  time: number;
  timeWord: string;
  cost: number;
  tokens: number;
  href: string;
  model?: string;
  agent?: string;
  cwd?: string;
  started?: number;
}
type Filter = 'all' | 'running' | 'needs' | 'failed' | 'today';
type Sort = 'name' | 'device' | 'state' | 'time' | 'cost';

const DAY_START = () => new Date().setHours(0, 0, 0, 0);
const TONE_RANK: Record<Tone, number> = { wait: 0, fail: 1, run: 2, done: 3 };
const TONE_TEXT: Record<Tone, string> = { run: 'text-signal', wait: 'text-warn', fail: 'text-fault', done: 'text-fg-3' };

function sessionRow(s: Session, devices: Record<string, { name: string }>, now: number, since: number): Row | undefined {
  if (s.parentId || s.archived) return undefined;
  const waits = s.status === 'waiting_approval' || s.status === 'waiting_input';
  const live = s.status === 'running' || waits || s.status === 'waiting_reset' || s.status === 'paused';
  if (!live && !(s.status === 'error' && s.updatedAt >= since)) return undefined;
  const tone: Tone = waits ? 'wait' : s.status === 'error' ? 'fail' : s.status === 'running' ? 'run' : 'wait';
  const state = { running: 'Running', waiting_approval: 'Needs you', waiting_input: 'Needs you', waiting_reset: 'Waiting for a limit', paused: 'Paused', error: 'Failed', idle: 'Idle' }[s.status];
  const st = s.stats;
  return {
    id: s.id,
    kind: 'session',
    name: s.title || 'Untitled',
    device: s.device === 'local' ? 'Hub' : (devices[s.device]?.name ?? s.device),
    state,
    tone,
    time: now - s.updatedAt,
    timeWord: ago(s.updatedAt, now),
    cost: st?.costUsd ?? 0,
    tokens: st ? tokensIn(st) + st.outputTokens : 0,
    href: `/s/${s.id}`,
    model: s.model,
    agent: s.agent,
    cwd: s.cwd,
    started: s.createdAt,
  };
}

function runRow(r: WorkflowRun, devices: Record<string, { name: string }>, now: number, since: number): Row | undefined {
  const live = isLive(r.status);
  const start = r.startedAt ?? r.createdAt;
  if (!live && start < since) return undefined;
  const waits = r.status === 'paused' || r.status === 'waiting_reset' || r.counts.parked > 0;
  const tone: Tone = r.status === 'failed' || r.counts.failed > 0 ? 'fail' : waits ? 'wait' : live ? 'run' : 'done';
  const state = live ? (r.status === 'paused' ? 'Paused' : r.status === 'waiting_reset' ? 'Waiting for a limit' : `${r.counts.running} running`) : { done: 'Done', failed: 'Failed', stopped: 'Stopped', budget: 'Over budget' }[r.status as 'done'] ?? r.status;
  const ms = (live ? now : (r.finishedAt ?? now)) - start;
  return {
    id: r.id,
    kind: 'workflow',
    name: r.name,
    device: r.device === 'local' ? 'Hub' : (devices[r.device]?.name ?? r.device),
    state,
    tone,
    time: ms,
    timeWord: durationShort(ms),
    cost: r.costUsd,
    tokens: r.inputTokens + r.outputTokens,
    href: `/workflows/runs/${r.id}`,
    cwd: r.cwd,
    started: start,
  };
}

export default function Dashboard() {
  usePageHeader('Dashboard');
  const now = useNow(5_000);
  const sessions = useHub((s) => s.sessions);
  const devices = useHub((s) => s.devices);
  const { data: runs } = useRuns({ limit: 50 });
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<{ by: Sort; desc: boolean }>({ by: 'state', desc: false });
  const [picked, setPicked] = useState<string>();
  const since = DAY_START();

  const rows = useMemo(() => {
    const list = [...Object.values(sessions).flatMap((s) => sessionRow(s, devices, now, since) ?? []), ...(runs ?? []).flatMap((r) => runRow(r, devices, now, since) ?? [])];
    return list;
  }, [sessions, devices, runs, now, since]);

  const counts = { all: rows.length, running: rows.filter((r) => r.tone === 'run').length, needs: rows.filter((r) => r.tone === 'wait').length, failed: rows.filter((r) => r.tone === 'fail').length, today: rows.filter((r) => (r.started ?? 0) >= since).length };
  const shown = rows
    .filter((r) => filter === 'all' || (filter === 'running' && r.tone === 'run') || (filter === 'needs' && r.tone === 'wait') || (filter === 'failed' && r.tone === 'fail') || (filter === 'today' && (r.started ?? 0) >= since))
    .sort((a, b) => {
      const d =
        sort.by === 'name' ? a.name.localeCompare(b.name) : sort.by === 'device' ? a.device.localeCompare(b.device) : sort.by === 'state' ? TONE_RANK[a.tone] - TONE_RANK[b.tone] || a.time - b.time : sort.by === 'time' ? a.time - b.time : a.cost - b.cost;
      return sort.desc ? -d : d;
    });
  const pick = picked ? rows.find((r) => r.id === picked) : undefined;
  const th = (by: Sort, label: string, cls = '') => (
    <th className={cls} aria-sort={sort.by === by ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button type="button" onClick={() => setSort((s) => ({ by, desc: s.by === by ? !s.desc : by === 'time' || by === 'cost' }))}>
        {label}
        {sort.by === by && <span aria-hidden>{sort.desc ? '↓' : '↑'}</span>}
      </button>
    </th>
  );

  return (
    <div className="nx-dash">
      <div className="nx-dash-top">
        <h1>Dashboard</h1>
        <div className="nx-tl-tabs ml-auto" role="group" aria-label="Filter">
          {(
            [
              ['all', 'All'],
              ['running', 'Running'],
              ['needs', 'Needs you'],
              ['failed', 'Failed'],
              ['today', 'Today'],
            ] as Array<[Filter, string]>
          ).map(([f, label]) => (
            <button key={f} type="button" className="nx-tl-tab nx-press" aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {label}
              {counts[f] > 0 && <span className={cn('num ml-1', f === 'needs' ? 'text-warn' : f === 'failed' ? 'text-fault' : f === 'running' ? 'text-signal' : 'text-fg-3')}>{counts[f]}</span>}
            </button>
          ))}
        </div>
      </div>

      <div className="nx-dash-split" data-pane={pick ? '' : undefined}>
        <section aria-label="Runs" className="min-w-0">
          <table className="nx-table">
            <thead>
              <tr>
                <th style={{ width: 22 }} aria-label="Kind" />
                {th('name', 'Run')}
                {th('device', 'Device', 'wide')}
                {th('state', 'State')}
                {th('time', 'Time', 'num')}
                {th('cost', 'Cost', 'num wide')}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} aria-selected={picked === r.id} onClick={() => setPicked(picked === r.id ? undefined : r.id)}>
                  <td>
                    <AgentGlyph type={r.kind === 'workflow' ? 'workflow' : 'general-purpose'} state={r.tone === 'run' ? 'running' : r.tone === 'wait' ? 'waiting' : r.tone === 'fail' ? 'failed' : 'done'} size={14} still={r.tone !== 'run'} />
                  </td>
                  <td className="text-fg" title={r.name}>
                    {r.name}
                    {/* phones hide the Device and Cost columns: they ride here as a second line */}
                    <span className="nx-sub">{[r.device, r.cost ? usd(r.cost) : ''].filter(Boolean).join(' · ')}</span>
                  </td>
                  <td className="wide text-fg-2">{r.device}</td>
                  <td className={TONE_TEXT[r.tone]}>{r.state}</td>
                  <td className="num text-fg-3">{r.timeWord}</td>
                  <td className="num wide text-fg-3">{r.cost ? usd(r.cost) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 && <p className="nx-tl-empty">{rows.length ? 'Nothing matches this filter.' : 'Nothing is running. Runs and live chats show here.'}</p>}
        </section>
        {pick && <Pane row={pick} now={now} />}
      </div>

      <div className="nx-dash-grid">
        <Decisions />
        <Limits now={now} />
        <Devices now={now} />
        <Routines now={now} />
      </div>
    </div>
  );
}

function Pane({ row, now }: { row: Row; now: number }) {
  return (
    <aside className="nx-pane" aria-label={row.name}>
      <div className="tx-15 font-semibold text-balance text-fg">{row.name}</div>
      <div className={cn('mt-0.5 tx-12.5', TONE_TEXT[row.tone])}>{row.state}</div>
      <dl>
        <dt>Kind</dt>
        <dd>{row.kind === 'workflow' ? 'Workflow run' : row.agent === 'assistant' ? 'Assistant' : 'Session'}</dd>
        <dt>Device</dt>
        <dd>{row.device}</dd>
        {row.cwd && (
          <>
            <dt>Folder</dt>
            <dd>{folderName(row.cwd) || row.cwd}</dd>
          </>
        )}
        {row.model && (
          <>
            <dt>Model</dt>
            <dd className="flex items-center gap-1.5">
              <ModelMark model={row.model} size={14} />
              {modelName(row.model)}
            </dd>
          </>
        )}
        {row.started && (
          <>
            <dt>Started</dt>
            <dd>{hhmm(row.started)}</dd>
          </>
        )}
        <dt>{row.kind === 'workflow' ? 'Elapsed' : 'Last moved'}</dt>
        <dd>{row.kind === 'workflow' ? row.timeWord : ago(now - row.time, now)}</dd>
        <dt>Tokens</dt>
        <dd>{row.tokens ? compact(row.tokens) : 'None yet'}</dd>
        <dt>Cost</dt>
        <dd>{usd(row.cost)}</dd>
      </dl>
      <Link href={row.href} className="link tx-13">
        {row.kind === 'workflow' ? 'Open run' : 'Open chat'}
      </Link>
    </aside>
  );
}

function Sec({ title, href, right, children }: { title: string; href: string; right?: string; children: ReactNode }) {
  return (
    <section className="nx-sec" aria-label={title}>
      <h2>
        <Link href={href} className="inline-flex items-center gap-1">
          {title}
          <ChevronRight aria-hidden className="size-3.5 text-fg-4" />
        </Link>
        {right && <span className="r">{right}</span>}
      </h2>
      {children}
    </section>
  );
}

function Decisions() {
  const approvals = useHub((s) => s.approvals);
  const questions = useHub((s) => s.questions);
  const sessions = useHub((s) => s.sessions);
  const list = [
    ...Object.values(questions).map((q) => ({ id: q.id, icon: MessageCircleQuestion, title: q.questions[0]?.header ?? q.questions[0]?.question ?? 'Question', at: askHome(q), word: 'Answer' })),
    ...Object.values(approvals).map((a) => ({ id: a.id, icon: ShieldCheck, title: `${a.tool}`, at: askHome(a), word: 'Review' })),
  ];
  return (
    <Sec title="Decisions" href="/approvals" right={list.length ? `${list.length} waiting` : undefined}>
      <ul>
        {list.slice(0, 5).map((d) => (
          <li key={d.id}>
            <Link href={`/s/${d.at}`}>
              <d.icon aria-hidden className="size-3.5 text-warn" />
              <span className="c">{d.title}</span>
              <span className="d">{sessions[d.at]?.title ?? ''}</span>
              <span className="t link">{d.word}</span>
            </Link>
          </li>
        ))}
        {list.length === 0 && <li className="none">Nothing waits on you.</li>}
      </ul>
    </Sec>
  );
}

function Limits({ now }: { now: number }) {
  const limits = useHub((s) => s.limits);
  const list = Object.values(limits)
    .map((l) => {
      const w = l.windows.filter((x) => x.usedPercent !== undefined).sort((a, b) => (b.usedPercent ?? 0) - (a.usedPercent ?? 0))[0];
      return { l, w };
    })
    .slice(0, 6);
  return (
    <Sec title="Limits" href="/usage">
      <ul>
        {list.map(({ l, w }) => {
          const pct = w?.usedPercent;
          const tone = l.blocked || (pct ?? 0) >= 90 ? 'text-fault' : (pct ?? 0) >= 75 ? 'text-warn' : 'text-fg-2';
          return (
            <li key={`${l.provider}:${l.account ?? ''}`}>
              <div>
                <span aria-hidden className="grid place-items-center text-fg-3">
                  <Clock className="size-3.5" />
                </span>
                <span className="c">{l.label}</span>
                <span className={cn('d num', tone)}>{l.blocked ? 'Limit reached' : pct !== undefined ? `${Math.round(pct)}% used · ${windowLabel(w!.name)}` : (l.note ?? 'Unavailable')}</span>
                <span className="t">{w?.resetsAt && w.resetsAt > now ? `resets ${hhmm(w.resetsAt)}` : ''}</span>
              </div>
            </li>
          );
        })}
        {list.length === 0 && <li className="none">Limits unavailable.</li>}
      </ul>
    </Sec>
  );
}

function Devices({ now }: { now: number }) {
  const devices = useHub((s) => s.devices);
  const list = Object.values(devices).sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
  return (
    <Sec title="Devices" href="/devices" right={list.length ? `${list.filter((d) => d.online).length} of ${list.length} online` : undefined}>
      <ul>
        {list.slice(0, 6).map((d) => (
          <li key={d.id}>
            <Link href="/devices">
              <Monitor aria-hidden className="size-3.5 text-fg-3" />
              <span className="c">{d.name}</span>
              <span className={cn('d', d.online ? 'text-ok' : 'text-fg-3')}>{d.online ? 'Online' : 'Offline'}</span>
              <span className="t">{d.lastSeenAt ? ago(d.lastSeenAt, now) : ''}</span>
            </Link>
          </li>
        ))}
        {list.length === 0 && <li className="none">No devices paired.</li>}
      </ul>
    </Sec>
  );
}

function Routines({ now }: { now: number }) {
  const routines = useHub((s) => s.routines);
  const list = Object.values(routines)
    .filter((r) => r.enabled && r.nextRunAt)
    .sort((a, b) => (a.nextRunAt ?? 0) - (b.nextRunAt ?? 0));
  return (
    <Sec title="Routines" href="/routines" right={list.length ? `${list.length} on` : undefined}>
      <ul>
        {list.slice(0, 5).map((r) => (
          <li key={r.id}>
            <Link href={`/routines/${r.id}`}>
              <Clock aria-hidden className="size-3.5 text-fg-3" />
              <span className="c">{r.name}</span>
              <span className="d">{r.lastRunAt ? `Ran ${ago(r.lastRunAt, now)}` : 'Not run yet'}</span>
              <span className="t">{r.nextRunAt && r.nextRunAt - now < 86_400_000 ? hhmm(r.nextRunAt) : r.nextRunAt ? new Date(r.nextRunAt).toLocaleDateString(undefined, { weekday: 'short' }) : ''}</span>
            </Link>
          </li>
        ))}
        {list.length === 0 && <li className="none">No routines scheduled.</li>}
      </ul>
    </Sec>
  );
}
