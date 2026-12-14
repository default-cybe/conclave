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
