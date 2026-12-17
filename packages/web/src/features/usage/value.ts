/**
 * What plan use is worth at API prices, in words (docs/DESIGN.md, Usage and
 * costs). A signed in plan bills $0 per call; the hub keeps what the same
 * tokens cost at the model's API prices beside it. For an API key the two
 * are the same. Pure, so test/usage-value.test.ts checks it.
 */
import { compact, usd } from '@/lib/format';

export interface Valued {
  costUsd: number;
  /** Missing from hubs before values were kept: then it is what was billed. */
  apiValueUsd?: number;
  /** The part priced on read from today's catalog. */
  estimatedUsd?: number;
}

/** Tokens in: fresh input plus cache reads and cache writes (older sessions and hubs leave the cache fields out). */
export function tokensIn(b: { inputTokens: number; cacheReadTokens?: number; cacheWriteTokens?: number }): number {
  return b.inputTokens + (b.cacheReadTokens ?? 0) + (b.cacheWriteTokens ?? 0);
}

/** "4K cache read, 307 written"; '' with no cache use or from a hub that leaves the fields out. */
export function cacheWords(b: { cacheReadTokens?: number; cacheWriteTokens?: number }): string {
  return b.cacheReadTokens || b.cacheWriteTokens ? `${compact(b.cacheReadTokens ?? 0)} cache read, ${compact(b.cacheWriteTokens ?? 0)} written` : '';
}

/** What the tokens are worth at API prices: never less than what was billed. */
export function worth(b: Valued): number {
  return Math.max(b.costUsd, b.apiValueUsd ?? b.costUsd);
}

/** What a plan saved on these calls: the API value less what was billed. */
export function saved(b: Valued): number {
  return Math.max(0, worth(b) - b.costUsd);
}

/** A plan served some of these calls (worth more than they billed, by half a cent or more). */
export function planServed(b: Valued): boolean {
  return saved(b) >= 0.005;
}

/** "Billed $0" and "Worth $41.20 at API prices"; the second only when a plan served the calls. */
export function billedWords(b: Valued): { billed: string; worth?: string } {
  return { billed: `Billed ${usd(b.costUsd)}`, ...(planServed(b) ? { worth: `Worth ${usd(worth(b))} at API prices` } : {}) };
}

/** "Your plans saved you about $212 this month", or nothing when they saved under a cent. */
export function savedSentence(b: Valued | undefined, when = 'this month'): string | undefined {
  if (!b || !planServed(b)) return undefined;
  return `Your plans saved you about ${usd(saved(b))} ${when}`;
}

/** The line under it: what the calls were worth, what was billed, and whether older calls are estimates. */
export function savedDetail(b: Valued): string {
  const est = (b.estimatedUsd ?? 0) >= 0.005 ? ' Calls from before the hub kept this are priced from today\'s list prices.' : '';
  return `Worth ${usd(worth(b))} at API prices, billed ${usd(b.costUsd)}.${est}`;
}

/** One chart column split in two: Paid (billed) under Plan (what plans served on top). Plan never goes below 0. */
export function stackOf(b: Valued): { paid: number; plan: number } {
  return { paid: b.costUsd, plan: Math.max(0, (b.apiValueUsd ?? b.costUsd) - b.costUsd) };
}

/** "up 12%", "down 5%", "same" against the range before; nothing when there is nothing to compare with. */
export function deltaWords(cur: number, prev: number | undefined): string | undefined {
  if (prev === undefined || prev <= 0 || cur <= 0) return undefined;
  const change = (cur - prev) / prev;
  if (Math.abs(change) < 0.005) return 'same as before';
  return `${change > 0 ? 'up' : 'down'} ${Math.round(Math.abs(change) * 100)}% on the range before`;
}

/** The first `n` rows, then one "Other (k)" row that sums the rest. */
export function topRows<T extends Valued & { key: string; calls: number; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }>(rows: T[], n = 8): Array<T & { other?: number }> {
  if (rows.length <= n + 1) return rows;
  const rest = rows.slice(n);
  const sum = (f: (r: T) => number) => rest.reduce((a, r) => a + f(r), 0);
  const est = sum((r) => r.estimatedUsd ?? 0);
  const other = {
    ...rest[0],
    key: '\u0000other',
    other: rest.length,
    calls: sum((r) => r.calls),
    inputTokens: sum((r) => r.inputTokens),
    outputTokens: sum((r) => r.outputTokens),
    cacheReadTokens: sum((r) => r.cacheReadTokens),
    cacheWriteTokens: sum((r) => r.cacheWriteTokens),
    costUsd: sum((r) => r.costUsd),
    apiValueUsd: sum((r) => worth(r)),
    ...(est ? { estimatedUsd: est } : { estimatedUsd: undefined }),
  };
  return [...rows.slice(0, n), other];
}

/** "worth $1.20 at API prices" beside a session's bill when a plan served it; else nothing. */
export function worthLine(b: Valued | undefined): string | undefined {
  return b && planServed(b) ? `worth ${usd(worth(b))} at API prices` : undefined;
}
