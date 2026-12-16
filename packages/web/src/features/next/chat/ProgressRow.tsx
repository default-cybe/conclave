/**
 * The live progress row (#571, r5 DESIGN.md §7.6) over a running Bash call
 * under the Next look: "Downloading  318 / 640 MB  21 MB/s  15s left" and a
 * 2px rule along the bottom. Only what the command's own output states
 * (progress.ts); without an explicit total it says nothing and the terminal
 * tail below stays the only view. Phones: verb and fraction.
 */
import { useRef } from 'react';
import { bytes } from '@/lib/format';
import { useIsMobile, useNow } from '@/lib/hooks';
import { etaSeconds, leftWords, parseProgress, progressVerb, sampleRate, type Sample } from './progress';

const amount = (n: number, unit: 'B' | '') => (unit === 'B' ? bytes(n) : String(n));

export function ProgressRow({ output, command }: { output: string; command?: string }) {
  const mobile = useIsMobile();
  const now = useNow(1000);
  const samples = useRef<Sample[]>([]);
  const p = parseProgress(output);
  if (!p) {
    samples.current = [];
    return null;
  }
  const s = samples.current;
  if (s.length && p.done < s[s.length - 1].done) s.length = 0; // a new file or step started over
  if (!s.length || s[s.length - 1].done !== p.done) s.push({ t: now, done: p.done });
  if (s.length > 30) s.splice(0, s.length - 30);
  const eta = etaSeconds(s, p.total);
  const rate = p.unit === 'B' ? (p.rate ?? sampleRate(s)) : undefined;
  const frac = p.done / p.total;
  return (
    <div data-nx-progress="" role="progressbar" aria-valuemin={0} aria-valuemax={p.total} aria-valuenow={p.done} aria-valuetext={`${amount(p.done, p.unit)} of ${amount(p.total, p.unit)}`} className="nx-receipt relative mb-2 ml-[76px] flex h-8 items-center gap-3 overflow-hidden rounded-[8px] border border-rule bg-raise px-2.5 text-[12.5px] phone:ml-0 phone:h-11 phone:text-[13px]">
      <span className="shrink-0 font-medium text-signal">{progressVerb(command)}</span>
      <span className="nx-num shrink-0 text-fg">
        {amount(p.done, p.unit)} <span className="text-fg-3">/</span> {amount(p.total, p.unit)}
      </span>
      {!mobile && rate !== undefined && <span className="nx-num shrink-0 text-fg-3">{bytes(rate)}/s</span>}
      {!mobile && eta !== undefined && <span className="nx-num shrink-0 text-fg-3">{leftWords(eta)}</span>}
      <span className="nx-num ml-auto shrink-0 text-fg-3">{Math.floor(frac * 100)}%</span>
      <span aria-hidden className="absolute inset-x-0 bottom-0 h-[2px] bg-rule">
        <span className="nx-advance absolute inset-0 bg-signal" style={{ ['--nx-p' as string]: frac }} />
      </span>
    </div>
  );
}
