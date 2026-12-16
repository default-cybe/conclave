/**
 * Generation speed words. Live: the estimate from streamed text
 * (features/home/live.ts). After a reply: the hub's exact output tokens over
 * its stream time (Usage.ttftMs, streamMs), never an estimate.
 */
import type { Message } from '@conclave/core/types';

/** "42 tok/s", or "" below 1 tok/s. */
export function rateWords(rate: number): string {
  return Number.isFinite(rate) && rate >= 1 ? `${Math.round(rate)} tok/s` : '';
}

/** "4.2" under 10 s, "12" from there. */
export function secs(ms: number): string {
  return ms < 10_000 ? (ms / 1000).toFixed(1) : String(Math.round(ms / 1000));
}

export interface TurnSpeed {
  rate: number;
  tokens: number;
  genMs: number;
  ttftMs: number;
  /** "812 output tokens in 13 s, first token after 1.2 s" */
  detail: string;
}

/** A reply's real speed over its model calls: output tokens over the time after each call's first token. */
export function turnSpeed(messages: Message[]): TurnSpeed | undefined {
  let tokens = 0;
  let genMs = 0;
  let ttftMs: number | undefined;
  for (const m of messages) {
    const u = m.role === 'assistant' ? m.usage : undefined;
    if (!u || u.ttftMs === undefined || u.streamMs === undefined || !(u.outputTokens > 0)) continue;
    tokens += u.outputTokens;
    genMs += Math.max(0, u.streamMs - u.ttftMs);
    ttftMs ??= u.ttftMs;
  }
  // a reply that came out all at once has no speed worth saying
  if (ttftMs === undefined || genMs < 250) return undefined;
  const rate = tokens / (genMs / 1000);
  return { rate, tokens, genMs, ttftMs, detail: `${tokens} output tokens in ${secs(genMs)} s, first token after ${secs(ttftMs)} s` };
}

/** "42.6 tok/s": one decimal (the Next look's live and average figures), or "" below 1 tok/s. */
export function rateWords1(rate: number): string {
  return Number.isFinite(rate) && rate >= 1 ? `${rate.toFixed(1)} tok/s` : '';
}

/** A log's replies: the assistant messages between two of your messages, each list one reply. */
export function replyTurns(messages: readonly Message[]): Message[][] {
  const out: Message[][] = [];
  let cur: Message[] = [];
  for (const m of messages) {
    // a tool result rides in a user message: it is part of the reply, not a new prompt
    if (m.role === 'user' && m.content.some((b) => b.type !== 'tool_result')) {
      if (cur.length) out.push(cur);
      cur = [];
    } else if (m.role === 'assistant' && m.kind !== 'aside' && !m.group) cur.push(m);
  }
  if (cur.length) out.push(cur);
  return out;
}

export interface AverageSpeed {
  rate: number;
  /** Replies that had a measured speed. */
  n: number;
  tokens: number;
  genMs: number;
}

/**
 * The average over finished replies as a ratio of sums (all their output
 * tokens over all their generation time), never a mean of rates, so one short
 * fast reply does not pull it up. `model` keeps only that model's replies.
 */
export function averageSpeed(turns: readonly Message[][], model?: string): AverageSpeed | undefined {
  let tokens = 0;
  let genMs = 0;
  let n = 0;
  for (const t of turns) {
    if (model && (t[0]?.model ?? undefined) !== model) continue;
    const s = turnSpeed(t);
    if (!s) continue;
    tokens += s.tokens;
    genMs += s.genMs;
    n++;
  }
  return n ? { rate: tokens / (genMs / 1000), n, tokens, genMs } : undefined;
}
