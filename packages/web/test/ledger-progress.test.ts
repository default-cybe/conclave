/**
 * #571 in v3: several transfers in one call, the file name, the settle words.
 *
 *   cd packages/web && bun test test/ledger-progress.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { parseTransfers, pastVerb, shownTransfers, transferName, verbNoun } from '../src/features/next/chat/progress';

describe('parseTransfers', () => {
  test('docker layers stack, newest amount each, first-seen order', () => {
    const out = ['a1b2c3d4e5f6: Downloading  10MB/40MB', '0f9e8d7c6b5a: Downloading  1MB/5MB', 'a1b2c3d4e5f6: Downloading  30MB/40MB'].join('\n');
    const t = parseTransfers(out);
    expect(t.map((x) => x.name)).toEqual(['a1b2c3d4e5f6', '0f9e8d7c6b5a']);
    expect(t[0]).toMatchObject({ done: 30e6, total: 40e6 });
  });
  test('lines that name no file are one transfer', () => {
    expect(parseTransfers('(1/10)\r(5/10)\r(9/10)')).toHaveLength(1);
  });
  test('named files keep apart', () => {
    const t = parseTransfers('a.whl 1/4 MB\nb.whl 2/8 MB\na.whl 3/4 MB');
    expect(t.map((x) => [x.name, x.done])).toEqual([
      ['a.whl', 3e6],
      ['b.whl', 2e6],
    ]);
  });
  test('nothing stated, nothing', () => {
    expect(parseTransfers('Resolving host...\n42%')).toEqual([]);
  });
});

describe('shownTransfers', () => {
  const t = (name: string, done: number) => ({ name, done, total: 10, unit: '' as const, line: '' });
  test('unfinished first, three at most, then +N', () => {
    const r = shownTransfers([t('a', 10), t('b', 1), t('c', 2), t('d', 3), t('e', 10)]);
    expect(r.shown.map((x) => x.name)).toEqual(['b', 'c', 'd']);
    expect(r.more).toBe(2);
  });
});

describe('transferName', () => {
  test('from the output first', () => {
    expect(transferName('wget https://x/y', "Saving to: 'model.gguf'\n 10%")).toBe('model.gguf');
    expect(transferName('pip install torch', 'Downloading torch-2.1.0-cp311-linux.whl (800 MB)')).toBe('torch-2.1.0-cp311-linux.whl');
  });
  test('then curl -o, then the URL file', () => {
    expect(transferName('curl -L -o out/weights.bin https://h/f', '')).toBe('weights.bin');
    expect(transferName('curl -LO https://h.example/dl/qwen.gguf?x=1', '')).toBe('qwen.gguf');
    expect(transferName('curl https://h.example/api/list', '')).toBeUndefined();
  });
});

describe('words', () => {
  test('past verb and what Stop cancels', () => {
    expect(pastVerb('Downloading')).toBe('Downloaded');
    expect(pastVerb('Working')).toBe('Done');
    expect(verbNoun('Installing')).toBe('install');
    expect(verbNoun('Working')).toBe('command');
  });
});
