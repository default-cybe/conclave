/**
 * The live progress row (#571, r5 DESIGN.md §7.6, r8 DESIGN.md §5 E1) over a
 * Bash call under the Next look: "Downloading model.gguf  318 / 640 MB  21
 * MB/s  15s left" and a 2px rule along the bottom. Amounts only from what the
 * command's own output states: the hub's parsed transfer (tool.progress
 * transfer, core tools/transfer.ts: curl, wget, git clone, rsync, scp, apt,
 * bun, pip, cargo...) when it sends one, else the output's explicit amounts
 * (progress.ts, an older hub). A transfer with nothing measured that runs past
 * 3 s gets an indeterminate row: the verb, the file when it is named, a moving
 * rule. Several transfers in one call stack, at most three, then "+N more".
 * When the call ends the row says Downloaded or Failed for 1.5 s, then folds.
 * Stop is the turn's own Stop (the hub has no route to stop one command),
 * labelled for what it cancels. Phones: verb and fraction, 44px.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { TransferSnapshot } from '@conclave/core/types';
import { bytes } from '@/lib/format';
import { useIsMobile, useNow } from '@/lib/hooks';
import { api } from '@/lib/api';
import { attempt } from '@/store/store';
import { etaSeconds, fillOf, leftWords, meterOf, metersOf, parseTransfers, pastVerb, progressVerb, sampleRate, shownTransfers, transferName, verbNoun, type Meter, type Sample } from './progress';
import './ledger.css';

const amount = (n: number, unit: 'B' | '') => (unit === 'B' ? bytes(n) : String(n));

/** How long a finished row says Downloaded or Failed before it folds. */
export const SETTLE_MS = 1500;
/** A transfer with nothing measured gets its indeterminate row only after this long. */
const QUIET_MS = 3000;

type Status = 'running' | 'done' | 'failed' | string;

export function ProgressRow({ output, command, status, since, sessionId, transfer }: { output: string; command?: string; status: Status; since?: number; sessionId: string; transfer?: TransferSnapshot }) {
  const mobile = useIsMobile();
  const running = status === 'running';
  const now = useNow(running ? 1000 : 60_000);
  const samples = useRef(new Map<string, Sample[]>());
  // the row settles only if it showed while this call ran here, never for a call loaded finished
  const shown = useRef(false);
  const [folded, setFolded] = useState(false);
  useEffect(() => {
    if (running || !shown.current) return;
    const t = setTimeout(() => setFolded(true), SETTLE_MS);
    return () => clearTimeout(t);
  }, [running]);

  const verb = transfer?.verb ?? progressVerb(command);
  // the hub's rows when it parsed this command; an older hub's output read here
  const list: Meter[] = transfer ? metersOf(transfer) : parseTransfers(output).map(meterOf);
  const measured = list.some((m) => m.done !== undefined || m.percent !== undefined || m.phase);
  const label = transfer ? transfer.label : list.length === 1 && !list[0].name ? transferName(command, output) : undefined;
  const start = transfer?.startedAt ?? since;
  const indeterminate = !measured && (transfer || verb !== 'Working') && running && start !== undefined && now - start >= QUIET_MS;

  if (running) shown.current ||= measured || !!indeterminate;
  // denied or still waiting: nothing ran to settle
  if (folded || !shown.current || (!running && status !== 'done' && status !== 'failed')) return null;

  if (!running) {
    const failed = status === 'failed';
    const last = list[list.length - 1];
    const what = list.length > 1 ? `${list.length} files` : (last?.name ?? label ?? transferName(command, output));
    const size = last?.total ?? last?.done;
    return (
      <div data-nx-progress="" data-state={failed ? 'failed' : 'done'} role="status" className="nx-prog nx-prog-settle">
        <span className={failed ? 'shrink-0 font-medium text-fault' : 'shrink-0 font-medium text-fg-2'}>{failed ? `${verb === 'Working' ? 'Command' : verbNoun(verb).replace(/^./, (c) => c.toUpperCase())} failed` : pastVerb(verb)}</span>
        {what && <span className="min-w-0 truncate text-fg-2">{what}</span>}
        {!failed && last && size !== undefined && <span className="nx-num ml-auto shrink-0 text-fg-3">{amount(size, last.unit)}</span>}
        <span aria-hidden className="nx-prog-rule">
          <span className={failed ? 'absolute inset-0 bg-fault' : 'absolute inset-0 bg-ok'} />
        </span>
      </div>
    );
  }

  const stop = <StopTurn sessionId={sessionId} noun={verbNoun(verb)} />;

  if (indeterminate) {
    const what = label ?? transferName(command, output);
    return (
      <div data-nx-progress="" data-state="indeterminate" role="status" aria-label={`${verb}${what ? ` ${what}` : ''}, size not known`} className="nx-prog">
        <span className="shrink-0 font-medium text-signal">{verb}</span>
        {what && <span className="min-w-0 truncate text-fg-2">{what}</span>}
        <span className="ml-auto" />
        {stop}
        <span aria-hidden className="nx-prog-rule">
          <span className="nx-prog-indet" />
        </span>
      </div>
    );
  }

  const { shown: rows, more } = shownTransfers(list);
  return (
    <div className="nx-prog-stack">
      {rows.map((m, i) => (
        <Row key={m.key} m={m} verb={verb} name={m.name ?? label} now={now} mobile={mobile} samples={samples.current} stop={i === 0 ? stop : null} />
      ))}
      {more > 0 && <div className="nx-prog-more">+{more} more</div>}
    </div>
  );
}

function Row({ m, verb, name, now, mobile, samples, stop }: { m: Meter; verb: string; name?: string; now: number; mobile: boolean; samples: Map<string, Sample[]>; stop: ReactNode }) {
  const s = samples.get(m.key) ?? [];
  samples.set(m.key, s);
  const done = m.done;
  // a new file, phase or step started over: its old samples say nothing about this one
  if (done !== undefined) {
    if (s.length && done < s[s.length - 1].done) s.length = 0;
    if (!s.length || s[s.length - 1].done !== done) s.push({ t: now, done });
    if (s.length > 30) s.splice(0, s.length - 30);
  }
  const eta = m.eta ?? (m.total !== undefined ? etaSeconds(s, m.total) : undefined);
  const rate = m.unit === 'B' ? (m.rate ?? sampleRate(s)) : undefined;
  const fill = fillOf(m);
  const what = m.phase ? `${m.phase}${name ? ` ${name}` : ''}` : name;
  const value = done !== undefined ? (m.total !== undefined ? `${amount(done, m.unit)} of ${amount(m.total, m.unit)}` : amount(done, m.unit)) : (m.phase ?? verb);
  const bar = fill !== undefined && m.total !== undefined && done !== undefined ? { role: 'progressbar' as const, 'aria-valuemin': 0, 'aria-valuemax': m.total, 'aria-valuenow': done } : { role: 'status' as const };
  return (
    <div data-nx-progress="" data-state={fill === undefined ? 'indeterminate' : 'running'} {...bar} aria-label={`${verb}${what ? ` ${what}` : ''}: ${value}${fill !== undefined ? `, ${Math.floor(fill * 100)}%` : ''}`} className="nx-prog">
      <span className="shrink-0 font-medium text-signal">{m.phase && !mobile ? m.phase : verb}</span>
      {name && <span className="min-w-0 truncate text-fg-2">{name}</span>}
      {done !== undefined && (
        <span className="nx-num shrink-0 text-fg">
          {amount(done, m.unit)}
          {m.total !== undefined && (
            <>
              {' '}
              <span className="text-fg-3">/</span> {amount(m.total, m.unit)}
            </>
          )}
        </span>
      )}
      {!mobile && rate !== undefined && <span className="nx-num shrink-0 text-fg-3">{bytes(rate)}/s</span>}
      {!mobile && eta !== undefined && <span className="nx-num shrink-0 text-fg-3">{eta === 0 && fill !== undefined && fill < 1 ? '<1s left' : leftWords(eta)}</span>}
      <span className="nx-num ml-auto shrink-0 text-fg-3">{fill !== undefined ? `${Math.floor(fill * 100)}%` : ''}</span>
      {stop}
      <span aria-hidden className="nx-prog-rule">{fill !== undefined ? <span className="nx-advance absolute inset-0 bg-signal" style={{ ['--nx-p' as string]: fill }} /> : <span className="nx-prog-indet" />}</span>
    </div>
  );
}

/** The turn's Stop, where the transfer is: the hub stops the whole turn, so the label says what that cancels. */
function StopTurn({ sessionId, noun }: { sessionId: string; noun: string }) {
  const [busy, setBusy] = useState(false);
  const label = `Stop (cancels the ${noun})`;
  return (
    <button
      type="button"
      aria-label={label}
      title={`${label}. This stops the whole turn.`}
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void attempt(() => api().abort(sessionId)).finally(() => setBusy(false));
      }}
      className="nx-prog-stop"
    >
      Stop
    </button>
  );
}
