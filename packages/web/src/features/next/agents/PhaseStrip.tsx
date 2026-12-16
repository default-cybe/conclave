/**
 * Under a Workflow row in the Next look (r5 DESIGN.md §8.1): a segmented
 * phase bar (one 3px segment per phase: done, the current one filled by its
 * agents done, red with a failure, amber while one waits) with "Phase 3 of
 * 5 · Verify", and the steps that wait on the owner listed under it.
 */
import { Link } from 'wouter';
import type { WorkflowCall, WorkflowRun } from '@conclave/core/client';
import { cardPhases, isLive } from '@/features/workflows/words';
import { agentDoing } from '@/lib/toolLine';
import { AgentGlyph } from '@/components/motion';
import { phaseTone } from './runs';
import './agents.css';

export function PhaseStrip({ run, calls }: { run: WorkflowRun; calls: WorkflowCall[] }) {
  const phases = cardPhases(run, calls).slice(0, run.phases.length);
  if (!phases.length) return null;
  const live = isLive(run.status);
  const at = Math.min(Math.max(run.phaseIndex, 0), phases.length - 1);
  const words = live ? `Phase ${at + 1} of ${phases.length} · ${phases[at].title}` : `${phases.length} phases`;
  const asks = calls.filter((c) => (c.state === 'running' && c.waiting) || c.state === 'parked');
  return (
    <>
      <div className="nx-phases" data-phase-strip="">
        <div className="nx-phase-bar" role="img" aria-label={words}>
          {phases.map((p, i) => {
            const tone = phaseTone(p);
            const fill = tone === 'current' ? Math.max(0.1, p.calls.length ? p.done / p.calls.length : 0) : 0;
            return (
              <span key={`${p.title}${i}`} className="nx-phase-seg" data-tone={tone} title={`${p.title}: ${p.state === 'next' ? 'pending' : p.state === 'current' ? 'running' : 'done'}`}>
                {tone === 'current' && <i className="nx-advance" style={{ ['--nx-p' as string]: fill }} />}
              </span>
            );
          })}
        </div>
        <span className="nx-phase-words num">{words}</span>
      </div>
      {asks.length > 0 && (
        <ul className="nx-asks">
          {asks.slice(0, 3).map((c) => (
            <li key={c.seq}>
              <AgentGlyph type={c.agentType} state="waiting" size={14} still />
              <span className="min-w-0 truncate text-fg-2">{c.label ?? `Call ${c.seq}`}</span>
              <span className="min-w-0 truncate text-warn">{c.state === 'parked' ? 'Waiting for a limit' : (agentDoing(c.lastTool)?.text ?? 'Needs your approval')}</span>
              <Link href={`/workflows/runs/${run.id}`} className="link ml-auto shrink-0">
                Review
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
