/**
 * Next tok/s averages: a ratio of sums over finished replies, never a mean of rates.
 *
 *   cd packages/web && bun test test/next-speed.test.ts
 */
import { describe, expect, test } from 'bun:test';
import type { Message } from '@conclave/core/types';
import { averageSpeed, rateWords1, replyTurns } from '../src/lib/speed';

let seq = 0;
const user = (text: string): Message => ({ id: `u${seq++}`, sessionId: 's', seq, role: 'user', kind: 'message', content: [{ type: 'text', text }], createdAt: seq });
const reply = (model: string, outputTokens: number, genMs: number): Message => ({
  id: `a${seq++}`,
  sessionId: 's',
  seq,
  role: 'assistant',
  kind: 'message',
  model,
  content: [{ type: 'text', text: 'x' }],
  usage: { inputTokens: 1, outputTokens, ttftMs: 100, streamMs: 100 + genMs } as Message['usage'],
  createdAt: seq,
});

describe('averageSpeed', () => {
  const log = [user('a'), reply('m/one', 1000, 10_000), user('b'), reply('m/one', 10, 250), user('c'), reply('m/two', 300, 3000)];
  test('splits replies at your messages', () => {
    expect(replyTurns(log)).toHaveLength(3);
  });
  test('ratio of sums', () => {
    const a = averageSpeed(replyTurns(log))!;
    expect(a.n).toBe(3);
    expect(a.rate).toBeCloseTo(1310 / 13.25, 5);
  });
  test('per model', () => {
    expect(averageSpeed(replyTurns(log), 'm/two')!.rate).toBeCloseTo(100, 5);
    expect(averageSpeed(replyTurns(log), 'm/none')).toBeUndefined();
  });
  test('one decimal', () => {
    expect(rateWords1(42.64)).toBe('42.6 tok/s');
    expect(rateWords1(0.4)).toBe('');
  });
});
