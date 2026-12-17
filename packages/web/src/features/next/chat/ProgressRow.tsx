/**
 * The live progress row (#571, r5 DESIGN.md §7.6, r8 DESIGN.md §5 E1) over a
 * Bash call under the Next look: "Downloading model.gguf  318 / 640 MB  21
 * MB/s  15s left" and a 2px rule along the bottom. Amounts only from what the
 * command's own output states (progress.ts). Without a stated total, a
 * transfer command (curl, cp, npm install...) that runs past 3 s gets an
 * indeterminate row: the verb, the file when it is named, a moving rule.
 * Several transfers in one call stack, at most three, then "+N more". When the
 * call ends the row says Downloaded or Failed for 1.5 s, then folds. Stop is
 * the turn's own Stop (the hub has no route to stop one command), labelled
 * for what it cancels. Phones: verb and fraction, 44px.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { bytes } from '@/lib/format';
import { useIsMobile, useNow } from '@/lib/hooks';
import { api } from '@/lib/api';
import { attempt } from '@/store/store';
import { etaSeconds, leftWords, parseTransfers, pastVerb, progressVerb, sampleRate, shownTransfers, transferName, verbNoun, type Sample, type Transfer } from './progress';
import './ledger.css';

const amount = (n: number, unit: 'B' | '') => (unit === 'B' ? bytes(n) : String(n));

/** How long a finished row says Downloaded or Failed before it folds. */
export const SETTLE_MS = 1500;
/** A transfer with no stated total gets its indeterminate row only after this long. */
const QUIET_MS = 3000;

type Status = 'running' | 'done' | 'failed' | string;

export function ProgressRow({ output, command, status, since, sessionId }: { output: string; command?: string; status: Status; since?: number; sessionId: string }) {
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

  const verb = progressVerb(command);
  const list = parseTransfers(output);
  const name = list.length === 1 && !list[0].name ? transferName(command, output) : undefined;
  const indeterminate = !list.length && verb !== 'Working' && running && since !== undefined && now - since >= QUIET_MS;

  if (running) shown.current ||= list.length > 0 || indeterminate;
  // denied or still waiting: nothing ran to settle
  if (folded || !shown.current || (!running && status !== 'done' && status !== 'failed')) return null;

  if (!running) {
    const failed = status === 'failed';
    const last = list[list.length - 1];
    const what = list.length > 1 ? `${list.length} files` : (last?.name ?? name ?? transferName(command, output));
    return (
      <div data-nx-progress="" data-state={failed ? 'failed' : 'done'} role="status" className="nx-prog nx-prog-settle">
        <span className={failed ? 'shrink-0 font-medium text-fault' : 'shrink-0 font-medium text-fg-2'}>{failed ? `${verb === 'Working' ? 'Command' : verbNoun(verb).replace(/^./, (c) => c.toUpperCase())} failed` : pastVerb(verb)}</span>
        {what && <span className="min-w-0 truncate text-fg-2">{what}</span>}
        {!failed && last && <span className="nx-num ml-auto shrink-0 text-fg-3">{amount(last.total, last.unit)}</span>}
        <span aria-hidden className="nx-prog-rule">
          <span className={failed ? 'absolute inset-0 bg-fault' : 'absolute inset-0 bg-ok'} />
        </span>
      </div>
    );
  }

  const stop = <StopTurn sessionId={sessionId} noun={verbNoun(verb)} />;

  if (indeterminate) {
    const what = transferName(command, output);
    return (
      <div data-nx-progress="" data-state="indeterminate" role="progressbar" aria-valuetext={`${verb}${what ? ` ${what}` : ''}, size not known`} className="nx-prog">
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
      {rows.map((p, i) => (
        <Row key={p.name ?? ''} p={p} verb={verb} name={p.name ?? name} now={now} mobile={mobile} samples={samples.current} stop={i === 0 ? stop : null} />
      ))}
      {more > 0 && <div className="nx-prog-more">+{more} more</div>}
    </div>
  );
}

function Row({ p, verb, name, now, mobile, samples, stop }: { p: Transfer; verb: string; name?: string; now: number; mobile: boolean; samples: Map<string, Sample[]>; stop: ReactNode }) {
  const key = p.name ?? '';
  const s = samples.get(key) ?? [];
  samples.set(key, s);
  if (s.length && p.done < s[s.length - 1].done) s.length = 0; // a new file or step started over
  if (!s.length || s[s.length - 1].done !== p.done) s.push({ t: now, done: p.done });
  if (s.length > 30) s.splice(0, s.length - 30);
  const eta = etaSeconds(s, p.total);
  const rate = p.unit === 'B' ? (p.rate ?? sampleRate(s)) : undefined;
  const frac = p.done / p.total;
  return (
    <div data-nx-progress="" data-state="running" role="progressbar" aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.done} aria-valuetext={`${name ? `${name}: ` : ''}${amount(p.done, p.unit)} of ${amount(p.total, p.unit)}`} className="nx-prog">
      <span className="shrink-0 font-medium text-signal">{verb}</span>
      {name && <span className="min-w-0 truncate text-fg-2">{name}</span>}
      <span className="nx-num shrink-0 text-fg">
        {amount(p.done, p.unit)} <span className="text-fg-3">/</span> {amount(p.total, p.unit)}
      </span>
      {!mobile && rate !== undefined && <span className="nx-num shrink-0 text-fg-3">{bytes(rate)}/s</span>}
      {!mobile && eta !== undefined && <span className="nx-num shrink-0 text-fg-3">{leftWords(eta)}</span>}
      <span className="nx-num ml-auto shrink-0 text-fg-3">{Math.floor(frac * 100)}%</span>
      {stop}
      <span aria-hidden className="nx-prog-rule">
        <span className="nx-advance absolute inset-0 bg-signal" style={{ ['--nx-p' as string]: frac }} />
      </span>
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
