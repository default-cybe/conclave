/**
 * Tokens in counts cache reads and writes wherever a chat shows them (audit
 * u16): the context popover in Next and Classic, People's week and month, and
 * the chat cards that sum or share them by hand.
 *
 *   cd packages/web && bun test test/usage-totals.test.tsx
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Session } from '@conclave/core/types';
import { ContextRows } from '../src/features/conversation/ComposerParts';
import { periodWords, usageLine } from '../src/features/settings/people';

const text = (html: string) => html.split(/<[^>]*>/).join(' ').replace(/\s+/g, ' ');

describe('the context popover', () => {
  // 10K fresh, 80K read and 10K written this chat; a server render reads no messages, so no last reply
  const session = { id: 's_u16', model: 'x/y', status: 'idle', stats: { messages: 2, inputTokens: 10_000, outputTokens: 2_000, cacheReadTokens: 80_000, cacheWriteTokens: 10_000, costUsd: 0 } } as unknown as Session;

  test('Next says the last reply apart from the chat, and splits tokens in', () => {
    const t = text(renderToStaticMarkup(<ContextRows session={session} next />));
    expect(t).toContain('Last reply Nothing used yet');
    expect(t).toContain('This chat 100K in, 2K out');
    expect(t).toContain('Tokens in 10K fresh, 80K cache read, 10K written');
  });

  test('Classic keeps its rows, with writes in tokens in', () => {
    const t = text(renderToStaticMarkup(<ContextRows session={session} next={false} />));
    expect(t).toContain('Context Nothing used yet');
    expect(t).toContain('Tokens 100K in, 2K out');
    expect(t).not.toContain('cache read');
    expect(t).not.toContain('Last reply');
  });
});

describe('People usage', () => {
  test('input, output, cache reads, writes and calls beside the totals', () => {
    const p = { from: 0, tokens: 17, costUsd: 0.25, inputTokens: 11, outputTokens: 6, cacheReadTokens: 4050, cacheWriteTokens: 307, calls: 2 };
    expect(periodWords(p)).toBe('17 tokens, $0.25 (11 in, 6 out, 4K cache read, 307 written, 2 calls)');
    expect(usageLine({ week: p, month: p })).toContain('This week 17 tokens, $0.25 (11 in');
  });

  test('an older hub without the fields keeps the old words', () => {
    expect(periodWords({ from: 0, tokens: 17, costUsd: 0.25 })).toBe('17 tokens, $0.25');
  });
});

describe('chat cards count cache writes', () => {
  // ContextPanel's cache meter, the Cost sheet's "From cache" and a subagent line in the fan-out card
  const files = ['src/features/chat/ContextPanel.tsx', 'src/features/chat/sheets/SessionSheets.tsx', 'src/features/chat/FanOutCard.tsx'];
  test.each(files)('%s sums no tokens in without writes', (f) => {
    const src = readFileSync(join(import.meta.dir, '..', f), 'utf8');
    const bad = src.split('\n').filter((l) => /inputTokens \+ [\w.]*cacheReadTokens/.test(l) && !l.includes('cacheWriteTokens'));
    expect(bad).toEqual([]);
  });
});
