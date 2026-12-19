/**
 * The progress row from the hub's parsed transfer (#571): rows, bars and the stack.
 *
 *   cd packages/web && bun test test/next-transfer.test.ts
 */
import { expect, test } from 'bun:test';
import { fillOf, metersOf, shownTransfers } from '../src/features/next/chat/progress';

const snap = (items: object[]) => ({ verb: 'Downloading', startedAt: 0, revision: 1, items: items as never });

test('a stated total fills the bar; the tool percent alone fills it as the tool said; nothing is indeterminate', () => {
  const [curl, rsync, cp] = metersOf(snap([{ id: 'curl', verb: 'Downloading', unit: 'bytes', done: 318, total: 640, ratePerSec: 21, etaSec: 15 }, { id: 'rsync', verb: 'Copying', unit: 'bytes', done: 1_048_576, percent: 25 }, { id: 'cp', verb: 'Copying' }]));
  expect(curl).toMatchObject({ key: 'curl', unit: 'B', done: 318, total: 640, rate: 21, eta: 15 });
  expect(fillOf(curl)).toBeCloseTo(318 / 640);
  expect(rsync.total).toBeUndefined();
  expect(fillOf(rsync)).toBe(0.25);
  expect(fillOf(cp)).toBeUndefined();
});

test('git objects are a count, not bytes', () => {
  expect(metersOf(snap([{ id: 'git', verb: 'Cloning', unit: 'objects', phase: 'Receiving objects', done: 42, total: 100 }]))[0]).toMatchObject({ unit: '', phase: 'Receiving objects' });
});

test('four transfers: unfinished first, three rows and +1 more; a row with no total is not finished', () => {
  const m = metersOf(snap([{ id: 'a', verb: 'D', done: 5, total: 5 }, { id: 'b', verb: 'D', done: 1, total: 5 }, { id: 'c', verb: 'D', done: 9 }, { id: 'd', verb: 'D' }]));
  const { shown, more } = shownTransfers(m);
  expect(shown.map((x) => x.key)).toEqual(['b', 'c', 'd']);
  expect(more).toBe(1);
});
