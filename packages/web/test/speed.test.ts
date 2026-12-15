/**
 * Generation speed words (src/lib/speed.ts): the live "42 tok/s" and a
 * finished reply's exact figure from the hub's usage (ttftMs, streamMs).
 *
 *   bun test packages/web/test/speed.test.ts
 */
import { describe, expect, test } from 'bun:test';
import type { Message, Usage } from '@conclave/core/types';
import { rateWords, secs, turnSpeed } from '../src/lib/speed';

const msg = (usage?: Partial<Usage>, role: Message['role'] = 'assistant'): Message => ({
  id: Math.random().toString(36),
  sessionId: 's',
  seq: 1,
  role,
  kind: 'normal',
  content: [],
  createdAt: 0,
  ...(usage ? { usage: { inputTokens: 0, outputTokens: 0, ...usage } } : {}),
});

describe('rateWords', () => {
  test('rounds, and says nothing below 1 tok/s', () => {
    expect(rateWords(41.6)).toBe('42 tok/s');
    expect(rateWords(1)).toBe('1 tok/s');
    expect(rateWords(0.4)).toBe('');
    expect(rateWords(0)).toBe('');
    expect(rateWords(Number.NaN)).toBe('');
    expect(rateWords(Infinity)).toBe('');
  });
});

describe('secs', () => {
  test('one decimal under 10 s, whole seconds after', () => {
    expect(secs(4200)).toBe('4.2');
    expect(secs(800)).toBe('0.8');
    expect(secs(12_400)).toBe('12');
  });
});

describe('turnSpeed', () => {
  test('output tokens over the time after the first token, summed over the calls', () => {
    const s = turnSpeed([msg({ outputTokens: 300, ttftMs: 1200, streamMs: 6200 }), msg(undefined, 'user'), msg({ outputTokens: 310, ttftMs: 800, streamMs: 5800 })]);
    expect(s?.tokens).toBe(610);
    expect(s?.genMs).toBe(10_000);
    expect(s?.rate).toBe(61);
    expect(rateWords(s!.rate)).toBe('61 tok/s');
    expect(s?.detail).toBe('610 output tokens in 10 s, first token after 1.2 s');
  });

  test('calls without the hub timing are left out, never estimated', () => {
    expect(turnSpeed([msg({ outputTokens: 500 })])).toBeUndefined();
    const s = turnSpeed([msg({ outputTokens: 500 }), msg({ outputTokens: 100, ttftMs: 500, streamMs: 2500 })]);
    expect(s?.tokens).toBe(100);
    expect(s?.rate).toBe(50);
  });

  test('a reply that came out in under 250 ms has no speed', () => {
    expect(turnSpeed([msg({ outputTokens: 20, ttftMs: 900, streamMs: 1100 })])).toBeUndefined();
    expect(turnSpeed([msg({ outputTokens: 0, ttftMs: 900, streamMs: 5000 })])).toBeUndefined();
  });
});
