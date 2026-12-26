/**
 * Meters (spec 10.9). Two kinds only:
 * - LimitGauge: 24 segmented ticks, for usage limits on Home and Usage
 * - Meter: a 3px bar for everything else (context, cache hits, steps, storage)
 */
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import type { LimitState, LimitWindow } from '@conclave/core/types';
import type { AccountDto, AccountNowDto } from '@conclave/core/client';
import { isSignIn, windowPace } from '@conclave/core/accounts/windows';
import { cn } from '@/lib/text';
import { useHub } from '@/store/store';
import { useNow } from '@/lib/hooks';
import { durationShort, hhmm } from '@/lib/format';
import { CompanyMark, logoGap } from '../logo';
import { Roll } from '../motion/Roll';
import { ResetLine } from '../subscriptions/ResetLine';
import { balanceWords, budgetWords, markedName, resetWords, rowWindows, starterLine, usedOf } from '@/lib/accounts';

/** Thresholds from hub config ui.limitWarn (default 70) and ui.limitFault (unset: a used up plan is amber, not an error). */
export function useLimitThresholds(): { warn: number; fault: number } {
  const ui = useHub((s) => s.config?.ui);
  return { warn: ui?.limitWarn ?? 70, fault: ui?.limitFault ?? Infinity };
}

export type LimitTone = 'neutral' | 'warn' | 'fault';

export function limitTone(pct: number, t: { warn: number; fault: number }, blocked?: boolean): LimitTone {
  if (pct >= t.fault) return 'fault';
  if (blocked || pct >= t.warn) return 'warn';
  return 'neutral';
}

const TONE_TEXT: Record<LimitTone, string> = { neutral: 'text-fg', warn: 'text-warn', fault: 'text-fault' };
const TONE_FILL: Record<LimitTone, string> = { neutral: 'var(--meter-on)', warn: 'var(--warn)', fault: 'var(--fault)' };

/** 3px bar. tone="signal" for the live context window of a running session. */
export function Meter({ value, max = 100, label, tone = 'neutral', className }: { value: number; max?: number; label?: string; tone?: 'neutral' | 'signal' | 'warn' | 'fault'; className?: string }) {
  const pct = Math.max(0, Math.min(100, (value / (max || 1)) * 100));
  const fill = tone === 'signal' ? 'var(--signal)' : tone === 'warn' ? 'var(--warn)' : tone === 'fault' ? 'var(--fault)' : 'var(--meter-on)';
  return (
    <div
      role="meter"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
      className={cn('relative h-[3px] w-full overflow-hidden rounded-[1.5px] bg-meter-off', className)}
    >
      {/* the fill slides in from the left (transform only, nothing lays out); the track clips it */}
      <div className="absolute inset-0 rounded-[1.5px] transition-transform duration-[var(--dur-3)] ease-[var(--ease)]" style={{ transform: `translateX(${pct - 100}%)`, background: fill }} />
    </div>
  );
}

/**
 * Segmented tick gauge: 24 segments, 2px gaps, 8px tall (6 on phones). On
 * segments meter-on below the warn threshold, warn from it or when the
 * provider is blocking, fault only from a ui.limitFault someone set.
 */
export function LimitGauge({ value, label, blocked, segments = 24, pace, dim, className }: { value: number; label: string; blocked?: boolean; segments?: number; /** 0..1: how far through its window the limit is, drawn as a 1px tick (windowPace). */ pace?: number; /** Stale numbers: fg-3 fill. */ dim?: boolean; className?: string }) {
  const t = useLimitThresholds();
  const pct = blocked ? 100 : Math.max(0, Math.min(100, value));
  const tone = limitTone(pct, t, blocked);
  const on = Math.round((pct / 100) * segments);
  return (
    <div
      role="meter"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`${label}, ${Math.round(pct)}%`}
      className={cn('relative flex h-2 items-stretch gap-[2px] phone:h-1.5', className)}
    >
      {Array.from({ length: segments }, (_, i) => (
        <i key={i} className="min-w-0 flex-1 rounded-[0.5px]" style={{ background: i < on ? (dim ? 'var(--fg-3)' : TONE_FILL[tone]) : 'var(--meter-off)' }} />
      ))}
      {/* where an even pace would be by now: fill past the tick burns faster than the window */}
      {pace !== undefined && pace > 0 && pace < 1 && <span data-pace="" aria-hidden className="absolute -inset-y-[3px] w-px bg-fg-3" style={{ left: `${pace * 100}%` }} />}
    </div>
  );
}

/** "5h" -> "5 hours", "7d" -> "Week", "7d opus" -> "Week, Opus", "requests / min" -> "Requests per minute". */
export function windowLabel(name: string): string {
  const n = name.trim().toLowerCase();
  const parts = n.split(/\s+/);
  const base = parts[0];
  const rest = parts.slice(1).join(' ');
  const map: Record<string, string> = { '5h': '5 hours', '1h': 'Hour', '24h': 'Day', '1d': 'Day', daily: 'Day', '7d': 'Week', weekly: 'Week', week: 'Week', monthly: 'Month', '30d': 'Month' };
  if (map[base]) {
    const extra = rest.replace(/\b(prompts?|block)\b/, '').trim();
    return extra ? `${map[base]}, ${extra[0].toUpperCase()}${extra.slice(1)}` : map[base];
  }
  const s = n.replace(/\s*\/\s*min(ute)?\b/, ' per minute').replace(/\s*\/\s*day\b/, ' per day').replace(/\s*\/\s*h(our)?\b/, ' per hour');
  return s[0].toUpperCase() + s.slice(1);
}

/** Per-minute API rate windows are noise unless they are above 50% (spec 11.1). */
export function isRateWindow(w: LimitWindow): boolean {
  return /\/\s*(min|minute|s|sec)\b|per[- ]minute|rpm|tpm/i.test(w.name);
}

/**
 * One window: name (72px column), gauge with its pace tick, "62% used" right
 * aligned in the fill color; under it the reset line ("resets 15:40 (in 1h
 * 22m)" under a day, "resets Tue 10:00" for longer windows, "396 of 600
 * left", or the full sentence), then the forecast when it qualifies.
 */
export function LimitRow({ window: w, plan, blocked, compact, stale, className }: { window: LimitWindow; plan: string; blocked?: boolean; compact?: boolean; /** Last known numbers: percents and gauge in fg-3. */ stale?: boolean; className?: string }) {
  const t = useLimitThresholds();
  const now = useNow(compact ? 60_000 : 1000);
  const balance = balanceWords(w);
  // a window whose reset has passed (or never started, at 0) starts again with the next message
  const idle = !blocked && balance === undefined && (w.resetsAt ? w.resetsAt <= now : w.usedPercent === 0 && !!w.windowMs);
  const pct = balance !== undefined ? undefined : blocked ? 100 : idle ? 0 : usedOf(w);
  const tone = pct === undefined || stale ? 'neutral' : limitTone(pct, t, blocked);
  const name = windowLabel(w.name);
  const pace = idle || blocked ? {} : windowPace(w, now);
  // the clock time answers "when" at a glance; the countdown says how far away it is, for windows under a day
  const long = (w.windowMs ?? (w.resetsAt ? w.resetsAt - now : 0)) >= DAY_MS;
  const until = w.resetsAt && !idle ? durationShort(w.resetsAt - now) : undefined;
  const at = until && w.resetsAt ? long ? <> {resetWords(w.resetsAt, now)}</> : <> {resetWords(w.resetsAt, now)} (in <Roll value={until} direction="down" />)</> : null;
  let reset: ReactNode = null;
  if (blocked && w.resetsAt)
    reset = (
      <span className="text-warn">
        Full. Resets <span className="num">{resetWords(w.resetsAt, now)}</span> (in <Roll value={until!} direction="down" />).
      </span>
    );
  else if (idle) reset = 'starts with your next message';
  else if (w.kind === 'budget' && w.limit !== undefined)
    reset = (
      <>
        {budgetWords(w)}
        {at && (
          <>
            , resets
            {at}
          </>
        )}
      </>
    );
  else if (w.limit && w.remaining !== undefined)
    reset = (
      <>
        <Roll value={w.remaining} /> of <span className="num">{w.limit.toLocaleString('en-US')}</span> left
        {at && (
          <>
            , resets
            {at}
          </>
        )}
      </>
    );
  else if (until && ((pct !== undefined && pct >= t.warn) || !compact))
    reset = (
      <>
        resets
        {at}
      </>
    );
  // the numbers roll in the direction they move (Roll): the percent up as it is used, the reset time down
  return (
    <div className={cn('py-[5px]', className)}>
      <div className="grid grid-cols-[72px_minmax(0,1fr)_64px] items-center gap-3">
        <span className="text-[12px] leading-[1.25] text-fg-3 phone:text-[13px]">{name}</span>
        {pct === undefined ? <span className="text-[12px] text-fg-3">{balance ?? 'not read yet'}</span> : <LimitGauge value={pct} blocked={blocked} label={`${plan}, ${name}`} pace={pace.elapsed} dim={stale} />}
        <span className={cn('num text-right text-[13px] font-[560] whitespace-nowrap', stale ? 'text-fg-3' : TONE_TEXT[tone])}>
          {pct !== undefined && (
            <>
              <Roll value={`${pct}%`} />
              <span className="font-[450] text-fg-3"> used</span>
            </>
          )}
        </span>
      </div>
      {reset && <div className="mt-0.5 pl-[84px] text-[12px] text-fg-3 phone:text-[13px]">{reset}</div>}
      {pace.fullAt && !stale && (
        <div className="pl-[84px] text-[12px] text-warn phone:text-[13px]">
          at this pace, full around <span className="num">{resetWords(pace.fullAt, now)}</span> (est.)
        </div>
      )}
    </div>
  );
}

const DAY_MS = 86_400_000;

/** "Claude Max" -> ["Claude", "Max"], "ChatGPT Pro · Codex" -> ["ChatGPT", "Pro, Codex"]. */
export function planParts(label: string): [string, string] {
  const clean = label.replace(/\s*·\s*/g, ', ');
  const m = clean.match(/^(Claude|ChatGPT|Z\.ai|Gemini|Anthropic|OpenAI|Google|OpenRouter|GLM)\s+(.+)$/i);
  return m ? [m[1], m[2]] : [clean, ''];
}

/**
 * A plan or provider with its windows (Home Limits, Usage Limits): brand
 * company logo 16 + plan name (500) + plan detail in fg-3, then a LimitRow
 * per window in the hub's order. Sort groups with limitPeak, highest first. `right` sits at the end of the header line
 * ("read from OAuth 2 min ago", a Refresh button).
 */
export function LimitGroup({ limit, compact, right, hideRate = true, className }: { limit: LimitState; compact?: boolean; right?: ReactNode; hideRate?: boolean; className?: string }) {
  const [name, detail] = planParts(limit.label);
  // an account's state is kept under its gateway (cliproxy): the mark is the vendor's, from the label
  const mark = limit.account ? name : limit.provider;
  // windows keep their natural order (5 hours, then week); groups sort by limitPeak
  const windows = limit.windows.filter((w) => !hideRate || !isRateWindow(w) || (w.usedPercent ?? 0) > 50);
  if (!windows.length && !limit.note) return null;
  return (
    <div className={cn('py-3', className)}>
      <div className="mb-1.5 flex items-center text-[13px]" style={{ gap: logoGap(16) }}>
        <CompanyMark provider={mark} size={16} tone="brand" />
        <span className="shrink-0 font-medium text-fg">{name}</span>
        {detail && <span className="min-w-0 truncate text-fg-3">{detail}</span>}
        {right && <span className="ml-auto shrink-0 pl-2 text-[12px] whitespace-nowrap text-fg-3">{right}</span>}
      </div>
      {windows.map((w) => (
        <LimitRow key={w.name} window={w} plan={limit.label} blocked={limit.blocked && (w.usedPercent ?? 0) >= 99} compact={compact} />
      ))}
      {!windows.length && (
        <p className={cn('m-0 text-[12px]', limit.blocked ? 'text-warn' : 'text-fg-3')}>
          {limit.blocked && 'Blocked. '}
          {limit.note}
        </p>
      )}
    </div>
  );
}

/** Numbers older than this read as last known (spec A.2). */
export const STALE_MS = 15 * 60_000;

/** Where an account's numbers came from, in words. */
const READ_FROM: Record<string, string> = { oauth: 'usage API', headers: 'last reply', logs: 'CLI logs', api: 'plan API', ledger: 'cost records' };

const TONE_WORD: Record<string, string> = { ok: 'text-fg-3', live: 'text-fg-3', warn: 'text-warn', fault: 'text-fault', dim: 'text-fg-3' };

/** "3 min ago", "2h ago". */
export function ago(ts: number, now: number): string {
  const d = Math.max(0, now - ts);
  if (d < 45_000) return 'just now';
  if (d < 3_600_000) return `${Math.max(1, Math.round(d / 60_000))} min ago`;
  if (d < DAY_MS) return `${Math.round(d / 3_600_000)}h ago`;
  return `${Math.round(d / DAY_MS)}d ago`;
}

/** The windows an account's card shows: the row windows, and rate windows only above 50%. */
export function cardWindows(a: Pick<AccountDto, 'windows' | 'budget'>): LimitWindow[] {
  const list = a.windows.filter((w) => rowWindows({ windows: [w] }).length > 0 || ((w.kind === 'rate' || isRateWindow(w)) && (w.usedPercent ?? 0) > 50));
  // a key with a budget the hub sent no window for: one budget row from the budget itself
  if (a.budget && !list.some((w) => w.kind === 'budget')) {
    const b = a.budget;
    list.push({ name: 'budget', kind: 'budget', limit: b.usd, remaining: Math.max(0, b.usd - b.spentUsd), usedPercent: Math.min(100, Math.round((b.spentUsd / (b.usd || 1)) * 1000) / 10), resetsAt: b.periodEnd, windowMs: b.periodEnd - b.periodStart });
  }
  return list;
}

/** The state word at the right of a card: Next call, Limited until 15:40, Cooldown 4m, Paused, Signed out, Not working, Ready. */
export function accountStateWord(a: AccountDto, next: boolean, now: number): { word: string; tone: 'signal' | 'fault' | 'warn' | 'dim'; signedOut?: boolean } {
  if (a.gone || (a.state === 'error' && isSignIn(a.detail ?? ''))) return { word: 'Signed out', tone: 'fault', signedOut: true };
  if (a.state === 'error') return { word: 'Not working', tone: 'fault' };
  if (a.state === 'paused' || !a.enabled) return { word: 'Paused', tone: 'dim' };
  if ((a.state === 'limited' || a.state === 'budget') && a.until && a.until > now) return { word: `Limited until ${resetWords(a.until, now)}`, tone: 'warn' };
  if (a.state === 'budget') return { word: 'Budget spent', tone: 'fault' };
  const cool = (a.cooldowns ?? []).filter((c) => c.until > now).sort((x, y) => x.until - y.until)[0];
  if (a.state === 'cooldown' || cool) return { word: `Cooldown ${durationShort((cool?.until ?? a.until ?? now) - now)}`, tone: 'warn' };
  if (next) return { word: 'Next call', tone: 'signal' };
  return { word: 'Ready', tone: 'dim' };
}

const STATE_TEXT = { signal: 'text-signal', fault: 'text-fault', warn: 'text-warn', dim: 'text-fg-3' };

/**
 * One plan or key on Usage (spec A.2): mark, name and plan, one state word;
 * a LimitRow per window in hub order; a footer that says where the numbers
 * came from, the window starter, and why the router passed it over. Old
 * numbers dim and say "last known"; a full window draws the border in warn.
 */
export function AccountLimitCard({ a, now: route, className }: { a: AccountDto; /** The vendor's line from AccountsStatus.now. */ now?: AccountNowDto; className?: string }) {
  const now = useNow(30_000);
  const windows = cardWindows(a);
  const state = accountStateWord(a, route?.account === a.id, now);
  const observed = a.observedAt ?? Math.max(0, ...a.windows.map((w) => w.observedAt ?? 0));
  const source = a.windows.find((w) => w.source)?.source;
  const stale = (observed > 0 && now - observed > STALE_MS) || source === 'error';
  const full = (w: LimitWindow) => (w.usedPercent ?? 0) >= 99 && (a.state === 'limited' || a.state === 'budget');
  const blocked = windows.some(full);
  const name = markedName(a);
  const skipped = route?.skipped.find((s) => s.account === a.id);
  const line = a.starter?.enabled ? starterLine(a.starter, now) : undefined;
  // the first sentence is enough on a card: "next start 14:03", "stopped until tomorrow: 429"
  const first = line?.text.split(/\.\s/)[0].replace(/\.$/, '');
  const starter = line && first ? { tone: line.tone, text: first[0].toLowerCase() + first.slice(1) } : undefined;
  const read = observed > 0 ? (stale ? `last known, ${ago(observed, now)}` : `read ${ago(observed, now)}${source && READ_FROM[source] ? ` from ${READ_FROM[source]}` : ''}`) : undefined;
  return (
    <article aria-label={`${name}, ${state.word}`} className={cn('min-w-0 rounded-[var(--r-2)] border bg-card px-4 pt-3 pb-3', blocked ? 'border-warn' : 'border-rule', className)}>
      <div className="mb-1 flex items-center text-[13px] phone:text-[14px]" style={{ gap: logoGap(16) }}>
        <CompanyMark provider={a.vendor === 'gemini' ? 'google' : a.vendor} size={16} tone="brand" />
        <span className="min-w-0 truncate font-medium text-fg">{name}</span>
        {a.plan && <span className="shrink-0 text-fg-3">{a.plan}</span>}
        <span className={cn('ml-auto shrink-0 pl-2 text-[12px] whitespace-nowrap phone:text-[13px]', STATE_TEXT[state.tone])}>
          {state.signedOut ? (
            <Link href="/settings/accounts" className="underline-offset-2 hover:underline">
              {state.word}
            </Link>
          ) : (
            state.word
          )}
        </span>
      </div>
      {windows.map((w) => (
        <LimitRow key={w.name} window={w} plan={name} blocked={full(w)} stale={stale} />
      ))}
      {/* resetWords names the day and month for a time it reads as past */}
      {a.budget && windows.some((w) => w.kind === 'budget') && <p className="m-0 pl-[84px] text-[12px] text-fg-3 phone:text-[13px]">period ends {resetWords(a.budget.periodEnd, a.budget.periodEnd + 8 * DAY_MS)}</p>}
      {!windows.length && <p className="m-0 py-1 text-[12px] text-fg-3 phone:text-[13px]">not read yet{a.detail ? `. ${a.detail}` : ''}</p>}
      <ResetLine a={a} now={now} className="mt-1.5" />
      {(read || starter || skipped) && (
        <p className="m-0 mt-1.5 text-[12px] text-fg-3">
          {[
            read && (
              <span key="r" className={cn(stale && 'text-warn')}>
                {read}
              </span>
            ),
            starter && (
              <span key="s" className={TONE_WORD[starter.tone]}>
                starter: {starter.text}
              </span>
            ),
            skipped && <span key="p">passed over: {skipped.reason.toLowerCase().replace(/\.$/, '')}</span>,
          ]
            .filter(Boolean)
            .flatMap((x, i) => (i ? [' · ', x] : [x]))}
        </p>
      )}
    </article>
  );
}

/** Highest used percent of a limit (for sorting groups). */
export function limitPeak(l: LimitState): number {
  return l.blocked ? 100 : Math.max(0, ...l.windows.filter((w) => !isRateWindow(w)).map((w) => w.usedPercent ?? 0));
}
