/**
 * The Next usage line under the composer (r7 DESIGN.md §3.4): the tightest
 * plan across the chat and its agents; unknown is not 0; ties go to the
 * earlier reset; a plan that is out ranks first.
 *
 *   cd packages/web && bun test test/next-limits.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { modeModels, tightest, usageWords, type UsageUse } from '../src/features/next/chat/Limits';

const u = (id: string, left: number | undefined, resetsAt?: number, blocked = false): UsageUse => ({ id, vendor: 'anthropic', vendorName: 'Anthropic', left, resetsAt, blocked });

describe('tightest', () => {
  test('least room left wins', () => expect(tightest([u('a', 60), u('b', 18), u('c', 40)])?.id).toBe('b'));
  test('unknown is not 0', () => expect(tightest([u('a', undefined), u('b', 90)])?.id).toBe('b'));
  test('ties go to the earlier reset', () => expect(tightest([u('a', 20, 2000), u('b', 20, 1000)])?.id).toBe('b'));
  test('a blocked plan ranks first', () => expect(tightest([u('a', 5), u('b', 0, 10, true)])?.id).toBe('b'));
  test('empty list', () => expect(tightest([])).toBeUndefined());
});

describe('usageWords', () => {
  test('left with reset', () => expect(usageWords(u('a', 18, 0), 0)).toEqual({ text: 'Anthropic 18% left', tone: 'warn' }));
  test('unknown', () => expect(usageWords(u('a', undefined), 0).text).toBe('Anthropic usage unknown'));
  test('reached', () => expect(usageWords(u('a', 0, undefined, true), 0)).toEqual({ text: 'Anthropic limit reached', tone: 'fault' }));
  test('plenty is neutral', () => expect(usageWords(u('a', 62), 0).tone).toBe('neutral'));
  test('a full first plan is named, not hidden behind the stand-in', () => {
    const k = { ...u('key', 62), label: 'API key', full: ['personal'] };
    expect(usageWords(k, 0)).toEqual({ text: 'Anthropic personal full · API key 62% left', tone: 'warn' });
    expect(tightest([u('team', 40), k])?.id).toBe('key');
  });
});

describe('modeModels', () => {
  test('debaters and judge count, once each', () => expect(modeModels({ modeConfig: { debate: { a: 'openai/gpt-5.5', b: 'anthropic/claude-opus-5-5', rounds: 2, judge: 'openai/gpt-5.5' } } })).toEqual(['openai/gpt-5.5', 'anthropic/claude-opus-5-5']));
  test('jurors; agent names are skipped', () => expect(modeModels({ modeConfig: { jury: { jurors: ['google/gemini-3-pro', '@coder'], strategy: 'vote', anonymize: false } } })).toEqual(['google/gemini-3-pro']));
  test('a plain chat has none', () => expect(modeModels({})).toEqual([]));
});
