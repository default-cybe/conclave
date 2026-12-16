/**
 * The live progress row's parser (#571): explicit amounts only, ETA after 3 s.
 *
 *   cd packages/web && bun test test/next-progress.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { etaSeconds, leftWords, parseProgress, progressVerb } from '../src/features/next/chat/progress';

describe('parseProgress', () => {
  test('bytes pair with unit on the total', () => {
    const p = parseProgress('Downloading model 318/640 MB 21.0 MB/s');
    expect(p).toMatchObject({ done: 318e6, total: 640e6, unit: 'B', rate: 21e6 });
  });
  test('x of y bytes', () => {
    expect(parseProgress('1.5 GiB of 3 GiB')).toMatchObject({ done: 1.5 * 1024 ** 3, total: 3 * 1024 ** 3, unit: 'B' });
  });
  test('counts', () => {
    expect(parseProgress('[12/40] compiling')).toMatchObject({ done: 12, total: 40, unit: '' });
    expect(parseProgress('copied 7 of 9 files')).toMatchObject({ done: 7, total: 9 });
  });
  test('newest line wins, carriage-return redraws count', () => {
    expect(parseProgress('(1/10)\r(5/10)\r(9/10)')).toMatchObject({ done: 9 });
  });
  test('no explicit total: nothing, never a bare percent or a path', () => {
    expect(parseProgress('42% done')).toBeUndefined();
    expect(parseProgress('cd src/lib && ls')).toBeUndefined();
    expect(parseProgress('done 12/4')).toBeUndefined();
  });
});

describe('eta', () => {
  test('needs 3 s of positive throughput', () => {
    expect(etaSeconds([{ t: 0, done: 10 }, { t: 2000, done: 30 }], 100)).toBeUndefined();
    expect(etaSeconds([{ t: 0, done: 10 }, { t: 4000, done: 50 }], 100)).toBe(5);
    expect(etaSeconds([{ t: 0, done: 10 }, { t: 4000, done: 10 }], 100)).toBeUndefined();
  });
  test('words and verbs', () => {
    expect(leftWords(15)).toBe('15s left');
    expect(leftWords(130)).toBe('2m 10s left');
    expect(progressVerb('curl -O https://x')).toBe('Downloading');
    expect(progressVerb('rsync -a a b')).toBe('Copying');
    expect(progressVerb('bun install')).toBe('Installing');
  });
});
