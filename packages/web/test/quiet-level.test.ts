/**
 * The phone's quiet row steps down one level per render while it overflows,
 * and starts over when its width changes (src/features/conversation/quietLevel.ts).
 *
 *   bun test packages/web/test/quiet-level.test.ts
 */
import { expect, test } from 'bun:test';
import { nextQuietLevel, QUIET } from '../src/features/conversation/quietLevel';

test('steps down while the row overflows, up to the model truncating', () => {
  let level = 0;
  for (let i = 0; i < 9; i++) level = nextQuietLevel(level, false, true);
  expect(level).toBe(QUIET.MODEL_SHORT);
});

test('stays when it fits', () => {
  expect(nextQuietLevel(0, false, false)).toBe(0);
  expect(nextQuietLevel(QUIET.BYPASS_ICON, false, false)).toBe(QUIET.BYPASS_ICON);
});

test('a new width starts over, the first measure at level 0 steps on', () => {
  expect(nextQuietLevel(QUIET.LIMITS_SHORT, true, true)).toBe(0);
  expect(nextQuietLevel(0, true, true)).toBe(QUIET.OPTIONS_ICON);
});
