/**
 * The live progress row (#571, r5 DESIGN.md §7.6, r8 DESIGN.md §5 E1) over a
 * Bash call under the Next look: "Downloading model.gguf  318 / 640 MB  21
 * MB/s  15s left" and a 2px rule along the bottom. Amounts only from what the
 * command's own output states. A hub that parses transfers (hub feature
 * 'transfer-progress', core tools/transfer.ts) sends its snapshot or nothing:
 * no snapshot is no transfer, and the raw output is never read here. Only an
 * older hub's output is parsed on the client (progress.ts), and only once the
 * command printed something (tool.started comes before any approval).
 * A transfer with nothing measured that runs past 3 s gets an indeterminate
 * row: the verb, the file when it is named, a moving rule. Only a stated total
 * fills the bar; a bare percent is printed, the rule stays indeterminate.
 * Rate and time left drop after 5 s without the amount moving. Several
 * transfers in one call stack, three, then "+N more" shows the rest. When the
 * call ends the row says Downloaded or Failed for 1.5 s, then folds. Stop is
 * the turn's own Stop (the hub has no route to stop one command): it says
 * "Stop turn" and asks once more before it stops. Phones: verb and fraction, 44px.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { TransferSnapshot } from '@conclave/core/types';
import { bytes } from '@/lib/format';
import { useIsMobile, useNow } from '@/lib/hooks';
import { api } from '@/lib/api';
import { attempt, useHub } from '@/store/store';
import { estimates, fillOf, leftWords, meterOf, metersOf, parseTransfers, pastVerb, progressVerb, shownTransfers, transferName, verbNoun, type Meter, type Sample } from './progress';
import './ledger.css';

const amount = (n: number, unit: 'B' | '') => (unit === 'B' ? bytes(n) : String(n));

/** How long a finished row says Downloaded or Failed before it folds. */
export const SETTLE_MS = 1500;
/** A transfer with nothing measured gets its indeterminate row only after this long. */
const QUIET_MS = 3000;
/** How long Stop turn waits for its confirming second press. */
const CONFIRM_MS = 4000;

type Status = 'running' | 'done' | 'failed' | string;

export function ProgressRow({ output, command, status, since, sessionId, transfer }: { output: string; command?: string; status: Status; since?: number; sessionId: string; transfer?: TransferSnapshot }) {
  const mobile = useIsMobile();
  const running = status === 'running';
  const now = useNow(running ? 1000 : 60_000);
  const hubParses = useHub((s) => !!s.hub?.features?.includes('transfer-progress'));
  const samples = useRef(new Map<string, Sample[]>());
  // the row settles only if it showed while this call ran here, never for a call loaded finished
  const shown = useRef(false);
  const [folded, setFolded] = useState(false);
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (running || !shown.current) return;
    const t = setTimeout(() => setFolded(true), SETTLE_MS);
    return () => clearTimeout(t);
  }, [running]);

  // a hub that parses: its snapshot or nothing; only an older hub's raw output is read here
  const legacy = !hubParses && !transfer;
  const verb = transfer?.verb ?? (legacy ? progressVerb(command) : 'Working');
  const list: Meter[] = transfer ? metersOf(transfer) : legacy ? parseTransfers(output).map(meterOf) : [];
  const measured = list.some((m) => m.done !== undefined || m.percent !== undefined || m.phase);
  // a name the hub left out (a URL with no file part) is never put back from the raw command
  const fallback = legacy ? transferName(command, output) : undefined;
  const label = transfer ? transfer.label : list.length === 1 && !list[0].name ? fallback : undefined;
  // an older hub: the command printed something, so it runs (not waiting on approval)
  const start = transfer?.startedAt ?? (legacy && output ? since : undefined);
  const indeterminate = !measured && (!!transfer || (legacy && verb !== 'Working')) && running && start !== undefined && now - start >= QUIET_MS;

  if (running) shown.current ||= measured || indeterminate;
  // denied or still waiting: nothing ran to settle
  if (folded || !shown.current || (!running && status !== 'done' && status !== 'failed')) return null;

  if (!running) {
    const failed = status === 'failed';
    const last = list[list.length - 1];
    const what = list.length > 1 ? `${list.length} files` : (last?.name ?? label ?? fallback);
    const size = last?.total ?? last?.done;
    return (
      <div data-nx-progress="" data-state={failed ? 'failed' : 'done'} role="status" className="nx-prog nx-prog-settle">
        <span className={failed ? 'shrink-0 font-medium text-fault' : 'shrink-0 font-medium text-fg-2'}>{failed ? `${verb === 'Working' ? 'Command' : verbNoun(verb).replace(/^./, (c) => c.toUpperCase())} failed` : pastVerb(verb)}</span>
        {what && <span className="min-w-0 truncate text-fg-2">{what}</span>}
        {!failed && last && size !== undefined && <span className="nx-num ml-auto shrink-0 text-fg-3">{amount(size, last.unit)}{last.count ? ` ${last.count}` : ''}</span>}
        <span aria-hidden className="nx-prog-rule">
          <span className={failed ? 'absolute inset-0 bg-fault' : 'absolute inset-0 bg-ok'} />
        </span>
      </div>
    );
  }

  const stop = <StopTurn sessionId={sessionId} noun={verbNoun(verb)} />;

  if (indeterminate) {
    const what = label ?? fallback;
    return (
      <div data-nx-progress="" data-state="indeterminate" className="nx-prog">
        <span role="status" aria-label={`${verb}${what ? ` ${what}` : ''}, size not known`} className="nx-prog-body">
          <span className="shrink-0 font-medium text-signal">{verb}</span>
          {what && <span className="min-w-0 truncate text-fg-2">{what}</span>}
        </span>
        {stop}
        <span aria-hidden className="nx-prog-rule">
          <span className="nx-prog-indet" />
        </span>
      </div>
    );
  }

  const { shown: rows, more } = shownTransfers(list, all ? Infinity : 3);
  return (
    <div className="nx-prog-stack">
      {rows.map((m, i) => (
        <Row key={m.key} m={m} verb={verb} name={m.name ?? label} now={now} mobile={mobile} samples={samples.current} stop={i === 0 ? stop : null} />
      ))}
      {more > 0 && (
        <button type="button" onClick={() => setAll(true)} className="nx-prog-more">
          +{more} more
        </button>
      )}
    </div>
  );
}

function Row({ m, verb, name, now, mobile, samples, stop }: { m: Meter; verb: string; name?: string; now: number; mobile: boolean; samples: Map<string, Sample[]>; stop: ReactNode }) {
  // a new item, phase or total starts its own samples: the old ones say nothing about it
  const key = `${m.key}|${m.phase ?? ''}|${m.total ?? ''}`;
  const s = samples.get(key) ?? [];
  samples.set(key, s);
  const done = m.done;
  if (done !== undefined) {
    if (s.length && done < s[s.length - 1].done) s.length = 0;
    if (!s.length || s[s.length - 1].done !== done) s.push({ t: now, done });
    if (s.length > 30) s.splice(0, s.length - 30);
  }
  const { eta, rate } = estimates(m, s, now);
  const fill = fillOf(m);
  const unitWord = m.count ? ` ${m.count}` : '';
  const pct = fill !== undefined ? `${Math.floor(fill * 100)}%` : m.percent !== undefined ? `${m.percent}%` : '';
  const what = m.phase ? `${m.phase}${name ? ` ${name}` : ''}` : name;
  const value = done !== undefined ? `${m.total !== undefined ? `${amount(done, m.unit)} of ${amount(m.total, m.unit)}` : amount(done, m.unit)}${unitWord}` : (m.phase ?? verb);
  const bar = fill !== undefined && m.total !== undefined && done !== undefined ? { role: 'progressbar' as const, 'aria-valuemin': 0, 'aria-valuemax': m.total, 'aria-valuenow': done } : { role: 'status' as const };
  return (
    <div data-nx-progress="" data-state={fill === undefined ? 'indeterminate' : 'running'} className="nx-prog">
      <span {...bar} aria-label={`${verb}${what ? ` ${what}` : ''}: ${value}${pct ? `, ${pct}` : ''}`} className="nx-prog-body">
        <span className="shrink-0 font-medium text-signal">{m.phase && !mobile ? m.phase : verb}</span>
        {name && !mobile && <span className="min-w-0 truncate text-fg-2">{name}</span>}
        {done !== undefined && (
          <span className="nx-num shrink-0 text-fg">
            {amount(done, m.unit)}
            {m.total !== undefined && (
              <>
                {' '}
                <span className="text-fg-3">/</span> {amount(m.total, m.unit)}
              </>
            )}
            {unitWord && <span className="text-fg-3">{unitWord}</span>}
          </span>
        )}
        {!mobile && m.bytes !== undefined && <span className="nx-num shrink-0 text-fg-3">{bytes(m.bytes)}</span>}
        {!mobile && rate !== undefined && <span className="nx-num shrink-0 text-fg-3">{bytes(rate)}/s</span>}
        {!mobile && eta !== undefined && <span className="nx-num shrink-0 text-fg-3">{eta === 0 && fill !== undefined && fill < 1 ? '<1s left' : leftWords(eta)}</span>}
        <span className="nx-num ml-auto shrink-0 text-fg-3">{pct}</span>
      </span>
      {stop}
      <span aria-hidden className="nx-prog-rule">{fill !== undefined ? <span className="nx-advance absolute inset-0 bg-signal" style={{ ['--nx-p' as string]: fill }} /> : <span className="nx-prog-indet" />}</span>
    </div>
  );
}

/** The turn's Stop, where the transfer is: the hub stops the whole turn, so it says so and asks once more. */
function StopTurn({ sessionId, noun }: { sessionId: string; noun: string }) {
  const [busy, setBusy] = useState(false);
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), CONFIRM_MS);
    return () => clearTimeout(t);
  }, [armed]);
  const label = armed ? `Confirm: stop the whole turn, not only the ${noun}` : `Stop turn (stops the ${noun} and everything else this turn runs)`;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-armed={armed || undefined}
      disabled={busy}
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        setBusy(true);
        void attempt(() => api().abort(sessionId)).finally(() => setBusy(false));
      }}
      className="nx-prog-stop"
    >
      {armed ? 'Stop turn?' : 'Stop turn'}
    </button>
  );
}
