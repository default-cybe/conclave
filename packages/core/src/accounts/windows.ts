/**
 * Limit windows by name: how long each is, what kind it is, and which
 * models it limits. "5h" is the rolling session window, "7d" the weekly one
 * for every model, "7d opus", "7d sonnet" and "7d fable" weekly windows for
 * one model family, "budget" a money budget, requests and tokens per-minute
 * API rates.
 */
import type { LimitState, LimitWindow, LimitWindowKind } from '../types';

/** True when an account's error text says its sign-in ended; any other error is a failure, not a sign-out. Here because the web reads it too. */
export const isSignIn = (text: string): boolean => /sign.?in|signed out|log.?in|expired|unauthori[sz]ed|\b401\b|refresh token|invalid_grant|re-?auth|auth_unavailable/i.test(text);

const HOUR = 3_600_000;

/** Where a limit state is kept: its provider, or provider:account for one account's windows. */
export function limitKey(l: Pick<LimitState, 'provider' | 'account'>): string {
  return l.account ? `${l.provider}:${l.account}` : l.provider;
}
const DAY = 24 * HOUR;

/** Model families a weekly window may be scoped to. Other scopes (oauth apps, cowork) only inform. */
export const MODEL_SCOPES = ['opus', 'sonnet', 'fable', 'haiku', 'gemini'];
/** Scopes that cover models by other names: Antigravity's "3p" quota limits its Claude and GPT models. */
const SCOPE_MODELS: Record<string, RegExp> = { '3p': /claude|gpt/ };

const RATE = /^(requests|tokens|input-tokens|output-tokens)$|\/\s*(min|minute)\b|per[- ]minute/i;

/** "7d opus" -> "opus"; "5h" -> undefined. */
export function windowScope(name: string): string | undefined {
  const m = /^\s*\d+[hdm]\s+(.+)$/i.exec(name);
  return m ? m[1].trim().toLowerCase() : undefined;
}

/** What a window is, from its name, when the reader did not say. */
export function windowKind(name: string): LimitWindowKind | undefined {
  const n = name.trim().toLowerCase();
  if (n === 'budget') return 'budget';
  if (n === 'extra usage' || n === 'extra') return 'extra';
  if (RATE.test(n)) return 'rate';
  const m = /^(\d+)([hdm])\b/.exec(n);
  if (m) {
    const ms = Number(m[1]) * (m[2] === 'h' ? HOUR : m[2] === 'd' ? DAY : 60_000);
    if (ms <= 6 * HOUR) return 'session';
    if (ms <= 8 * DAY) return 'weekly';
    return 'monthly';
  }
  if (/week/.test(n)) return 'weekly';
  if (/month/.test(n)) return 'monthly';
  return undefined;
}

/** Length of a window from its name ("5h", "7d opus", "30d"), when it says. */
export function windowLength(name: string): number | undefined {
  const m = /^(\d+)([hdm])\b/.exec(name.trim().toLowerCase());
  if (m) return Number(m[1]) * (m[2] === 'h' ? HOUR : m[2] === 'd' ? DAY : 60_000);
  if (RATE.test(name)) return 60_000;
  return undefined;
}

/** Fill kind, windowMs, source and observedAt where a reader left them out. */
export function annotateWindow(w: LimitWindow, extra: { source?: LimitWindow['source']; observedAt?: number } = {}): LimitWindow {
  const out: LimitWindow = { ...w };
  out.kind ??= windowKind(w.name);
  out.windowMs ??= windowLength(w.name);
  if (extra.source && !out.source) out.source = extra.source;
  if (extra.observedAt && !out.observedAt) out.observedAt = extra.observedAt;
  for (const k of Object.keys(out) as Array<keyof LimitWindow>) if (out[k] === undefined) delete out[k];
  return out;
}

/**
 * ChatGPT Codex credits on the owner's own plan (wham/usage `credits`:
 * has_credits, unlimited, balance), kept as a window by this name with the
 * balance as remaining (none: has credits, amount not said; 0: none left).
 * The backend draws on them by itself once the 5h or weekly window is full,
 * so a full window does not block while some are left. Not a paid API key.
 */
export const CODEX_CREDITS = 'codex credits';

/** The plan's Codex credits window when some are left, else undefined. */
export function creditsLeft(windows: LimitWindow[]): LimitWindow | undefined {
  return windows.find((w) => w.name === CODEX_CREDITS && w.remaining !== 0);
}

/** "using credits, 2,500 left" when a full plan runs on its Codex credits, else undefined. */
export function creditsWords(windows: LimitWindow[], now: number, model?: string): string | undefined {
  const c = creditsLeft(windows);
  if (!c || !governing(windows, model).some((w) => windowFull(w, now))) return undefined;
  return c.remaining === undefined ? 'using credits' : `using credits, ${Math.floor(c.remaining).toLocaleString('en-US')} left`;
}

/** Whether a window limits calls to this model. Without a model, only windows for every model do. */
export function windowApplies(w: LimitWindow, model?: string): boolean {
  if (w.kind === 'extra' || creditPool(w) || w.name === CODEX_CREDITS) return false;
  const scope = windowScope(w.name);
  if (!scope) return true;
  if (SCOPE_MODELS[scope]) return !!model && SCOPE_MODELS[scope].test(model.toLowerCase());
  if (!MODEL_SCOPES.includes(scope)) return false;
  return !!model && model.toLowerCase().includes(scope);
}

/** The model family a scoped window limits ("claude-opus-5-5" -> "opus"), if any. */
export function modelFamily(model: string): string | undefined {
  const m = model.toLowerCase();
  return MODEL_SCOPES.find((s) => m.includes(s));
}

/** Paid extra credits ("fable credits": a limit and what remains, no window kind): spent credits never block, the plan's windows do. */
export function creditPool(w: LimitWindow): boolean {
  return !w.kind && w.limit !== undefined && /credits/i.test(w.name);
}

/**
 * Families whose own weekly window replaces the general one for their models
 * ("7d fable" at 0% while "7d" is full: Fable still answers). Opus and Sonnet
 * windows cap on top of the general one, so they are not here.
 * shortcut: Fable only, from the owner's plan; add a family when its plan shows the same split.
 */
const OWN_WEEKLY = ['fable'];

/** The windows that limit this model: a family's own weekly window stands in for the general weekly one (OWN_WEEKLY). */
export function governing(windows: LimitWindow[], model?: string): LimitWindow[] {
  const applies = windows.filter((w) => windowApplies(w, model));
  const own = applies.some((w) => w.kind === 'weekly' && OWN_WEEKLY.includes(windowScope(w.name) ?? ''));
  return own ? applies.filter((w) => !(w.kind === 'weekly' && !windowScope(w.name))) : applies;
}

/** Full now: at 100% with a reset still ahead. A full window whose reset passed is unknown again. */
export function windowFull(w: LimitWindow, now: number): boolean {
  if ((w.usedPercent ?? 0) < 100 && !(w.limit && w.remaining === 0)) return false;
  return w.resetsAt === undefined || w.resetsAt > now;
}

/** Merge newer windows over older ones by name. */
export function mergeWindows(old: LimitWindow[], fresh: LimitWindow[]): LimitWindow[] {
  const by = new Map(old.map((w) => [w.name, w]));
  for (const w of fresh) {
    const prev = by.get(w.name);
    if (!prev || (w.observedAt ?? 0) >= (prev.observedAt ?? 0)) by.set(w.name, w);
  }
  return [...by.values()];
}

/**
 * How far through its window a limit is, and when it fills at the pace since
 * the window started (Usage page, chat limits, Android). `elapsed` places the
 * pace tick; `fullAt` is a linear estimate, shown only when there is enough
 * of the window behind it to mean something.
 */
export function windowPace(w: LimitWindow, now: number): { elapsed?: number; fullAt?: number } {
  if (!w.windowMs || !w.resetsAt) return {};
  const start = w.resetsAt - w.windowMs;
  const elapsed = Math.min(1, Math.max(0, (now - start) / w.windowMs));
  const used = w.usedPercent ?? 0;
  const kind = w.kind ?? windowKind(w.name);
  if (elapsed < 0.1 || used < 20 || used >= 100 || kind === 'rate' || kind === 'budget' || kind === 'extra') return { elapsed };
  const fullAt = start + ((now - start) * 100) / used;
  // an even pace drifts a few seconds either way: a run-out within 2% of the window before the reset says nothing new
  return fullAt < w.resetsAt - w.windowMs * 0.02 ? { elapsed, fullAt } : { elapsed };
}

/** The fullest window that limits this model on an account, from the windows a row shows. */
export function tightestWindow(windows: LimitWindow[], model?: string): LimitWindow | undefined {
  let best: LimitWindow | undefined;
  for (const w of windows) if (windowApplies(w, model) && w.usedPercent !== undefined && (!best || w.usedPercent > (best.usedPercent ?? 0))) best = w;
  return best;
}

/** Display order: 5h, 7d, then model weeks, budget, the rest, rates last. */
export function windowOrder(w: LimitWindow): number {
  const kind = w.kind ?? windowKind(w.name);
  const n = w.name.toLowerCase();
  if (kind === 'session') return 0;
  if (kind === 'weekly') return n === '7d' ? 1 : 2;
  if (kind === 'monthly') return 3;
  if (kind === 'budget') return 4;
  if (kind === 'extra') return 6;
  if (kind === 'rate') return 7;
  return 5;
}
