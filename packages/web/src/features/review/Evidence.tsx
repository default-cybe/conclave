/**
 * A finding card's recorded parts, as text: the runs and evidence, the
 * refuter's votes, the assumptions and the next step. Shared by the session
 * desk (ReviewDesk.tsx) and the cross-project views (ProjectViews.tsx).
 */
import type { ReactNode } from 'react';
import { StateWord, type StateTone } from '@/components/ui/List';
import type { FindingMeta } from '@/features/chat/FindingCard';

const arr = <T,>(v: T[] | undefined): T[] => (Array.isArray(v) ? v : []);

export function Part({ title, meta, children }: { title: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <div className="mt-5">
      <div className="flex flex-wrap items-baseline gap-x-2 border-b border-rule pb-1.5">
        <h4 className="m-0 text-[13px] font-semibold text-fg phone:text-[14px]">{title}</h4>
        {meta && <span className="text-[12px] text-fg-3 phone:text-[13px]">{meta}</span>}
      </div>
      {children}
    </div>
  );
}

function Line({ k, v, state, tone }: { k: string; v: ReactNode; state: string; tone: StateTone }) {
  return (
    <li className="grid grid-cols-[minmax(0,140px)_minmax(0,1fr)_auto] items-baseline gap-x-3 py-[7px] text-[13px] phone:grid-cols-[minmax(0,1fr)_auto] phone:text-[14px]">
      <span className="text-fg-2">{k}</span>
      <span className="min-w-0 text-fg-3 phone:order-3 phone:col-span-2">{v}</span>
      <StateWord tone={tone}>{state}</StateWord>
    </li>
  );
}

const PRE = 'mono mt-2 max-h-72 overflow-auto rounded-[var(--r-1)] border border-rule bg-sunk p-3 text-[12px] leading-[1.6] whitespace-pre-wrap text-fg-2 [overflow-wrap:anywhere]';

/** The finding card's parts, as the hub sent them: the runs and evidence, the refuter's votes, the assumptions. */
export function FindingParts({ f }: { f: FindingMeta }) {
  const runs = arr(f.oracle?.runs);
  const votes = arr(f.refuter?.votes);
  const assumptions = arr(f.refuter?.assumptions);
  return (
    <>
      <Part title="Evidence" meta={f.oracle ? [f.oracle.on && `on ${f.oracle.on}`, f.oracle.result].filter(Boolean).join(', ') || undefined : 'not run'}>
        {runs.length > 0 && (
          <ul className="rows">
            {runs.map((r, i) => (
              <Line key={i} k={r.label} v={r.detail} state={r.pass ? 'pass' : 'fail'} tone={r.pass ? 'ok' : 'fault'} />
            ))}
          </ul>
        )}
        {typeof f.oracle?.evidence === 'string' && f.oracle.evidence && <pre className={PRE}>{f.oracle.evidence}</pre>}
        {!runs.length && !f.oracle?.evidence && <p className="m-0 py-[7px] text-[13px] text-fg-3 phone:text-[14px]">No run recorded for this finding.</p>}
      </Part>
      {votes.length > 0 && (
        <Part title="Refuter" meta="votes never confirm a finding">
          <ul className="rows">
            {votes.map((v, i) => (
              <Line key={i} k={v.lens} v={v.reason} state={v.vote} tone={v.vote === 'holds' ? 'neutral' : 'fault'} />
            ))}
          </ul>
        </Part>
      )}
      {assumptions.length > 0 && (
        <Part title="Assumptions">
          <ul className="rows">
            {assumptions.map((a, i) => (
              <Line key={i} k={a.tested ? 'tested' : 'untested'} v={<><span className="text-fg">{a.text}</span> {a.how}</>} state={a.tested ? 'checked' : 'open'} tone={a.tested ? 'ok' : 'warn'} />
            ))}
          </ul>
        </Part>
      )}
      {typeof f.next === 'string' && f.next && (
        <Part title="Next">
          <p className="m-0 py-[7px] text-[13px] text-fg-2 phone:text-[14px]">{f.next}</p>
        </Part>
      )}
    </>
  );
}
