/**
 * Pure rules for the Next look's run rows (r5 DESIGN.md §8): the order of a
 * fan-out's children (needs you, failed, limited, running, done), how many
 * show before "View all", the summary words, and the timeline geometry of a
 * workflow run (bars from real start and stop times, never a percent from
 * elapsed time). test/next-runs.test.ts.
 */
import type { WorkflowCall, WorkflowRun } from '@conclave/core/client';
import type { GlyphState } from '@/components/motion/agentGlyphs';

/** A fan-out line's state as FanOutCard knows it, plus whether its agent waits on the owner. */
export type ChildState = 'running' | 'done' | 'failed' | 'limited' | 'pending';
export interface ChildKey {
  state: ChildState;
  waiting?: boolean;
}

/** Lower first: what needs the owner, then what went wrong, then what still works, then what is settled. */
export function childRank(c: ChildKey): number {
  if (c.state === 'running' && c.waiting) return 0;
  return { failed: 1, limited: 2, running: 3, done: 4, pending: 5 }[c.state];
}

/** Stable sort by rank: equal ranks keep the order the agents were started in. */
export function sortChildren<T extends ChildKey>(list: readonly T[]): T[] {
  return list
    .map((c, i) => [c, i] as const)
    .sort((a, b) => childRank(a[0]) - childRank(b[0]) || a[1] - b[1])
    .map(([c]) => c);
}

/** The rows an expanded summary shows: up to `max`, the rest behind "View all N". */
export function visibleChildren<T>(sorted: readonly T[], all: boolean, max = 3): { shown: readonly T[]; more: number } {
  if (all || sorted.length <= max) return { shown: sorted, more: 0 };
  return { shown: sorted.slice(0, max), more: sorted.length - max };
}

/** "3 of 5 done · 1 failed · 1 needs you", the 30px summary's words. */
export function childSummary(list: readonly ChildKey[]): string {
  const n = (f: (c: ChildKey) => boolean) => list.filter(f).length;
  const waiting = n((c) => c.state === 'running' && !!c.waiting);
  const running = n((c) => c.state === 'running' && !c.waiting);
  const failed = n((c) => c.state === 'failed');
  const limited = n((c) => c.state === 'limited');
  return [`${n((c) => c.state === 'done')} of ${list.length} done`, running ? `${running} running` : '', failed ? `${failed} failed` : '', limited ? `${limited} at a limit` : '', waiting ? `${waiting} ${waiting === 1 ? 'needs' : 'need'} you` : '']
    .filter(Boolean)
    .join(' · ');
}

/** The glyph state for a child row (components/motion AgentGlyph). */
export function childGlyph(c: ChildKey): GlyphState {
  if (c.state === 'running') return c.waiting ? 'waiting' : 'running';
  if (c.state === 'failed') return 'failed';
  if (c.state === 'limited') return 'waiting';
  return 'done';
}

// ---------------------------------------------------------------------------
// Workflow run timeline

export type LaneTone = 'run' | 'done' | 'fail' | 'wait' | 'idle';

export interface Lane {
  call: WorkflowCall;
  /** 0..1 of the axis, from the call's real start. */
  left: number;
  /** 0..1 of the axis; 0 when the call never started. */
  width: number;
  tone: LaneTone;
  /** Ms it ran (to now while it runs). */
  ms?: number;
}

export function laneTone(c: WorkflowCall): LaneTone {
  if (c.state === 'running') return c.waiting ? 'wait' : 'run';
  if (c.state === 'parked') return 'wait';
  if (c.state === 'failed') return 'fail';
  if (c.state === 'done' || c.state === 'cached') return 'done';
  return 'idle';
}

/** The common axis: from the run's start to its end, or to now while it is live. */
export function runAxis(run: WorkflowRun, calls: readonly WorkflowCall[], now: number, live: boolean): { t0: number; t1: number } {
  const t0 = run.startedAt ?? run.createdAt;
  const ends = calls.map((c) => c.finishedAt ?? (c.state === 'running' || c.state === 'parked' ? now : (c.startedAt ?? t0)));
  const t1 = live ? now : Math.max(run.finishedAt ?? 0, ...ends);
  return { t0, t1: Math.max(t1, t0 + 1000) };
}

/** A call's bar on the axis; a call that never started has none. */
export function laneOf(c: WorkflowCall, axis: { t0: number; t1: number }, now: number): Lane {
  const span = axis.t1 - axis.t0;
  const tone = laneTone(c);
  if (!c.startedAt) return { call: c, left: 0, width: 0, tone };
  const end = c.finishedAt ?? (tone === 'run' || tone === 'wait' ? now : c.startedAt);
  const left = clamp01((c.startedAt - axis.t0) / span);
  const width = Math.max(0, Math.min(1 - left, (end - c.startedAt) / span));
  return { call: c, left, width, tone, ms: end - c.startedAt };
}

export type LaneFilter = 'all' | 'failed' | 'waiting' | 'running';

export function laneMatches(l: Lane, filter: LaneFilter, query: string): boolean {
  if (filter === 'failed' && l.tone !== 'fail') return false;
  if (filter === 'waiting' && l.tone !== 'wait') return false;
  if (filter === 'running' && l.tone !== 'run') return false;
  const q = query.trim().toLowerCase();
  return !q || `${l.call.label ?? ''} ${l.call.agentType ?? ''} ${l.call.model ?? ''}`.toLowerCase().includes(q);
}

/** A phase strip segment's tone. */
export function phaseTone(p: { state: 'done' | 'current' | 'next'; failed: number; waiting: number }): 'done' | 'current' | 'fail' | 'wait' | 'next' {
  if (p.failed) return 'fail';
  if (p.waiting) return 'wait';
  return p.state;
}

/** Output tokens over generation seconds; undefined below 1 s of generation or 1 tok/s. */
export function ratePerSec(tokens: number, genMs: number): number | undefined {
  if (!(genMs >= 1000) || !(tokens > 0)) return undefined;
  const r = tokens / (genMs / 1000);
  return r >= 1 ? r : undefined;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}
