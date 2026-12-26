/**
 * When a lent plan is open (accounts/share.ts).
 *
 *   bun test packages/core/test/accounts/share.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { checkShare, lendable, shareState } from '../../src/accounts/share';
import type { PlanShare } from '../../src/client/accounts';
import type { LimitWindow } from '../../src/types';

const NOW = Date.UTC(2026, 11, 24);
const DAY = 86_400_000;
const week = (usedPercent: number, daysLeft: number): LimitWindow => ({ name: '7d', kind: 'weekly', usedPercent, resetsAt: NOW + daysLeft * DAY }) as LimitWindow;
const session = (usedPercent: number): LimitWindow => ({ name: '5h', kind: 'session', usedPercent, resetsAt: NOW + 3_600_000 }) as LimitWindow;
const end: PlanShare = { with: ['nihir'], mode: 'end', percent: 75, days: 2 };
const open: PlanShare = { with: ['nihir'], mode: 'open', percent: 60, days: 3 };
const is = (share: PlanShare, windows: LimitWindow[], more: { ready?: boolean } = {}) => shareState(share, { ready: true, windows, ...more }, NOW).open;

describe('a lent plan', () => {
  test('end: only in the last days of the week, while under the percentage', () => {
    expect([is(end, [week(40, 5)]), is(end, [week(40, 1.5)]), is(end, [week(75, 1.5)]), is(end, [week(74, 2)])]).toEqual([false, true, false, true]);
  });

  test('open: all week, shut while it is used fast with days left, open again near the reset', () => {
    expect([is(open, [week(10, 6)]), is(open, [week(60, 5)]), is(open, [week(60, 2)]), is(open, [week(59, 5)])]).toEqual([true, false, true, true]);
  });

  test('whatever the rule, the last tenth of the week and a busy 5 hour window stay the lender\'s', () => {
    expect([is(open, [week(90, 1)]), is(open, [week(89, 1)]), is(open, [week(10, 5), session(80)]), is(open, [week(10, 5), session(79)])]).toEqual([false, true, false, true]);
  });

  test('no reading, a reset that passed, a plan that is out: closed', () => {
    expect(is(open, [])).toBe(false);
    expect(is(open, [week(10, -1)])).toBe(false);
    // the week of one model says nothing about the plan
    expect(is(open, [{ ...week(10, 5), name: '7d opus' }])).toBe(false);
    expect(is(open, [week(10, 5)], { ready: false })).toBe(false);
  });

  test('a model that only runs on a cyber approval is never lent', () => {
    expect(['claude-opus-5-6', 'gpt-6-sol', 'gpt-6.3-astra', 'gpt-daybreak-blue-latest', 'gpt-daybreak-red-latest', 'gpt-5.6-cyber'].map(lendable)).toEqual([true, true, true, false, false, false]);
  });

  test('checkShare takes a whole rule only', () => {
    expect(checkShare({ ...end, with: ['a', 'a'], extra: 1 })).toEqual({ ...end, with: ['a'] });
    for (const bad of [null, [], { ...end, with: [] }, { ...end, mode: 'x' }, { ...end, percent: 0 }, { ...end, percent: 91 }, { ...end, days: 7 }, { ...end, days: 1.5 }]) expect(typeof checkShare(bad)).toBe('string');
  });
});
