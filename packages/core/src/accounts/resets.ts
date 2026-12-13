/**
 * Saved (banked) limit resets (SPEC cliproxy-polish §5).
 *
 * ChatGPT: read and used through CLIProxyAPI's api-call (management.ts
 * USAGE_CALLS codex-reset-credits and codex-reset-consume), shapes from
 * openai/codex backend-client types.rs. Claude and Antigravity: a link
 * only; neither has a documented API for them.
 *
 * Policy: ask by default. Spend one by itself only when every enabled
 * ChatGPT plan has a fresh, confirmed quota block of 2 hours or more, then
 * read again before any other (autoPick).
 */
import type { AccountDto, ResetCredit } from '../client/accounts';

/** Where the owner uses a reset by hand. Claude: support.claude.com/en/articles/17007452 ("Reset for free" in Settings > Usage). */
export const RESET_LINKS = {
  claude: 'https://claude.ai/settings/usage',
  chatgpt: 'https://chatgpt.com/codex/settings/usage',
} as const;

/** The approval card's warning (help.openai.com/en/articles/11369540). */
export const CHATGPT_RESET_WARNING = 'Using a full saved reset refreshes your 5-hour and weekly Codex usage windows and changes your weekly reset date.';

/** A block shorter than this never spends a reset by itself. */
export const AUTO_MIN_BLOCK_MS = 2 * 3_600_000;
/** Usage read longer ago than this is stale and never counts for auto. */
export const AUTO_STALE_MS = 15 * 60_000;
/** A redeem id older than this is not reused: that attempt is over either way. */
export const REDEEM_TTL_MS = 24 * 3_600_000;

export type ConsumeCode = 'reset' | 'nothing_to_reset' | 'no_credit' | 'already_redeemed';
const CODES: ConsumeCode[] = ['reset', 'nothing_to_reset', 'no_credit', 'already_redeemed'];

export const REDEEM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CREDIT_ID = /^[\w.:-]{1,128}$/;

function time(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v > 1e12 ? v : v * 1000;
  if (typeof v !== 'string') return undefined;
  const t = new Date(v).getTime();
  return Number.isFinite(t) && t > 0 ? t : undefined;
}

/** wham/usage: rate_limit_reset_credits.available_count, or undefined when it does not say. */
export function availableResets(usage: unknown): number | undefined {
  const n = (usage as { rate_limit_reset_credits?: { available_count?: unknown } } | undefined)?.rate_limit_reset_credits?.available_count;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : undefined;
}

/** wham/rate-limit-reset-credits: the usable credits, soonest expiry first. */
export function parseResetCredits(json: unknown): { available: number; credits: ResetCredit[] } | undefined {
  const j = json as { credits?: unknown; available_count?: unknown } | undefined;
  if (!j || !Array.isArray(j.credits)) return undefined;
  const credits: ResetCredit[] = [];
  for (const c of j.credits) {
    if (!c || typeof c !== 'object') continue;
    const r = c as Record<string, unknown>;
    if (typeof r.id !== 'string' || !CREDIT_ID.test(r.id)) continue;
    // status is a free string upstream (types.rs RateLimitResetCreditDetails); drop only the plainly spent ones
    if (typeof r.status === 'string' && /^(used|redeemed|consumed|expired|revoked)$/i.test(r.status)) continue;
    const expiresAt = time(r.expires_at);
    const title = typeof r.title === 'string' && r.title.length <= 80 ? r.title : undefined;
    credits.push({ id: r.id, ...(title ? { title } : {}), ...(expiresAt ? { expiresAt } : {}) });
  }
  credits.sort((a, b) => (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity));
  const n = typeof j.available_count === 'number' && Number.isInteger(j.available_count) ? j.available_count : credits.length;
  return { available: Math.min(n, credits.length), credits };
}

/** The consume answer's code, or undefined for anything unexpected (the caller falls back to the link). */
export function consumeCode(status: number, json: unknown): ConsumeCode | undefined {
  if (status < 200 || status >= 300) return undefined;
  const code = (json as { code?: unknown } | undefined)?.code;
  return CODES.find((c) => c === code);
}

/** One redeem attempt, kept before the call so a retry sends the same id and cannot spend a second credit. */
export interface RedeemEntry {
  id: string;
  creditId: string;
  at: number;
}

/** The redeem id for this credential and credit: the saved one when it is the same credit and recent, else a new one. */
export function redeemFor(saved: RedeemEntry | undefined, creditId: string, now: number, uuid: () => string): { entry: RedeemEntry; reused: boolean } {
  if (saved && saved.creditId === creditId && REDEEM_ID.test(saved.id) && now - saved.at < REDEEM_TTL_MS) return { entry: saved, reused: true };
  return { entry: { id: uuid(), creditId, at: now }, reused: false };
}

/** What autoPick needs of a ChatGPT plan. */
export type AutoInput = Pick<AccountDto, 'id' | 'enabled' | 'state' | 'until' | 'observedAt'> & { credits?: ResetCredit[] };

/**
 * The plan and credit to spend by itself, or why not. Every enabled plan
 * must be at its limit (a quota block, not a cooldown, error or unknown)
 * for at least AUTO_MIN_BLOCK_MS more, read within AUTO_STALE_MS and after
 * the last attempt (so one credit is used, then everything read again).
 * Then: the plan with the longest block that has a credit, and its credit
 * that expires first.
 */
export function autoPick(plans: AutoInput[], now: number, lastAttempt = 0): { pick?: { id: string; creditId: string }; why: string } {
  const on = plans.filter((p) => p.enabled);
  if (!on.length) return { why: 'no enabled plan' };
  for (const p of on) {
    if (p.state !== 'limited') return { why: `${p.id} is ${p.state}` };
    if (!p.until || p.until - now < AUTO_MIN_BLOCK_MS) return { why: `${p.id} frees up within 2 hours` };
    if (!p.observedAt || now - p.observedAt > AUTO_STALE_MS) return { why: `${p.id} usage is stale` };
    if (p.observedAt <= lastAttempt) return { why: `${p.id} not read since the last attempt` };
  }
  const best = on.filter((p) => p.credits?.some((c) => !c.expiresAt || c.expiresAt > now)).sort((a, b) => b.until! - a.until!)[0];
  if (!best) return { why: 'no saved reset' };
  const credit = best.credits!.filter((c) => !c.expiresAt || c.expiresAt > now).sort((a, b) => (a.expiresAt ?? Infinity) - (b.expiresAt ?? Infinity))[0];
  return { pick: { id: best.id, creditId: credit.id }, why: 'every plan blocked 2 hours or more' };
}
