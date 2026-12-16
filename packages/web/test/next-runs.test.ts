/**
 * The Next look's run rules (src/features/next/agents/runs.ts): child order,
 * View all truncation, summary words, timeline bars from real times.
 *
 *   cd packages/web && bun test test/next-runs.test.ts
 */
import { expect, test } from 'bun:test';
import type { WorkflowCall, WorkflowRun } from '@conclave/core/client';
import { childSummary, laneMatches, laneOf, ratePerSec, runAxis, sortChildren, visibleChildren, type ChildKey } from '../src/features/next/agents/runs';

const kids: Array<ChildKey & { id: string }> = [
  { id: 'a', state: 'done' },
  { id: 'b', state: 'running' },
  { id: 'c', state: 'failed' },
  { id: 'd', state: 'running', waiting: true },
  { id: 'e', state: 'limited' },
  { id: 'f', state: 'done' },
];

test('children sort needs you, failed, limited, running, done; ties keep start order', () => {
  expect(sortChildren(kids).map((k) => k.id)).toEqual(['d', 'c', 'e', 'b', 'a', 'f']);
});

test('expanded shows 3 and counts the rest; View all shows all', () => {
  const s = sortChildren(kids);
  expect(visibleChildren(s, false)).toEqual({ shown: s.slice(0, 3), more: 3 });
  expect(visibleChildren(s, true).more).toBe(0);
  expect(visibleChildren(s.slice(0, 3), false).more).toBe(0);
});

test('summary words', () => {
  expect(childSummary(kids)).toBe('2 of 6 done · 1 running · 1 failed · 1 at a limit · 1 needs you');
  expect(childSummary([{ state: 'done' }])).toBe('1 of 1 done');
});

const call = (seq: number, more: Partial<WorkflowCall>): WorkflowCall => ({ seq, kind: 'agent', state: 'done', attempt: 1, inputTokens: 0, outputTokens: 0, costUsd: 0, ...more }) as WorkflowCall;
const run = { startedAt: 1000, createdAt: 1000, finishedAt: 11_000 } as WorkflowRun;

test('lanes come from real start and stop times on one axis', () => {
  const calls = [call(1, { startedAt: 1000, finishedAt: 6000 }), call(2, { state: 'running', startedAt: 6000 }), call(3, { state: 'queued' })];
  const ended = runAxis(run, calls.slice(0, 1), 99_000, false);
  expect(ended).toEqual({ t0: 1000, t1: 11_000 });
  const live = runAxis(run, calls, 11_000, true);
  const [a, b, c] = calls.map((x) => laneOf(x, live, 11_000));
  expect([a.left, a.width, a.tone]).toEqual([0, 0.5, 'done']);
  expect([b.left, b.width, b.tone, b.ms]).toEqual([0.5, 0.5, 'run', 5000]);
  expect([c.width, c.tone]).toEqual([0, 'idle']);
  expect(laneMatches(b, 'running', '')).toBe(true);
  expect(laneMatches(a, 'failed', '')).toBe(false);
  expect(laneMatches({ ...a, call: { ...a.call, label: 'PDF export' } }, 'all', 'pdf')).toBe(true);
});

test('rate is a ratio, none below 1 s of generation', () => {
  expect(ratePerSec(200, 5000)).toBe(40);
  expect(ratePerSec(200, 500)).toBeUndefined();
});
