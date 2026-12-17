/**
 * Usage by chat on the Usage page: rows, shares, model mix and families.
 *
 *   bun test packages/web/test/usage-by-chat.test.tsx
 */
import { describe, expect, test } from 'bun:test';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Router } from 'wouter';
import type { UsageBucketDto, UsageByChat } from '@conclave/core/client';
import { ChatList, familiesOf, mixWords } from '../src/features/usage/ByChat';

const text = (html: string) => html.split(/<[^>]*>/).join('');
const render = (node: ReactNode) => text(renderToStaticMarkup(<Router ssrPath="/usage">{node}</Router>));
const row = (key: string, inputTokens: number): UsageBucketDto => ({ key, inputTokens, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0, calls: 1 });

const data: UsageByChat = {
  from: 0,
  to: Date.now(),
  totalTokens: 1_000_000,
  chats: [
    {
      id: 'chat1',
      kind: 'chat',
      title: 'Conclave Update',
      inputTokens: 600_000,
      outputTokens: 100_000,
      costUsd: 1.25,
      calls: 40,
      lastTs: Date.now() - 2 * 3_600_000,
      models: [
        { key: 'personal-gpt/gpt-6.1-sol', tokens: 400_000 },
        { key: 'backup-gpt/gpt-6.1-sol', tokens: 90_000 },
        { key: 'claude-opus-5-5', tokens: 210_000 },
      ],
      accounts: [{ key: 'gpt1', tokens: 700_000 }],
      children: [],
      sessions: 29,
    },
    { kind: 'incognito', title: 'Incognito', inputTokens: 300_000, outputTokens: 0, costUsd: 0, calls: 2, lastTs: Date.now(), models: [{ key: 'gpt-6.2-sol', tokens: 300_000 }], accounts: [], children: [], sessions: 1 },
  ],
};

describe('By chat', () => {
  test('rows show title, tokens, share, cost, plans and the model mix', () => {
    const t = render(<ChatList data={data} accountLabel={(id) => (id === 'gpt1' ? 'ChatGPT Plus 1' : id)} />);
    expect(t).toContain('Conclave Update');
    expect(t).toContain('700K 70%');
    expect(t).toContain('gpt-6.1-sol 70%, claude-opus-5-5 30%');
    expect(t).toContain('ChatGPT Plus 1');
    expect(t).toContain('29 sessions');
    expect(t).toContain('$1.25 billed');
    expect(t).toContain('2h ago');
    expect(t).toContain('Incognito');
    expect(t).toContain('titles not kept');
  });

  test('a free chat shows no billed amount; an empty list says so', () => {
    const free = { ...data, chats: [{ ...data.chats[0], costUsd: 0 }] };
    expect(render(<ChatList data={free} accountLabel={(x) => x} />)).not.toContain('billed');
    expect(render(<ChatList data={{ ...data, chats: [] }} accountLabel={(x) => x} />)).toContain('No chat used these models');
  });

  test('cache reads and writes show beside a chat; an older hub without them shows none', () => {
    const cached = { ...data, chats: [{ ...data.chats[0], cacheReadTokens: 4_000_000, cacheWriteTokens: 300_000 }] };
    expect(render(<ChatList data={cached} accountLabel={(x) => x} />)).toContain('4M cache read, 300K written');
    expect(render(<ChatList data={data} accountLabel={(x) => x} />)).not.toContain('cache read');
  });

  test('families group plan-prefixed models, most used first', () => {
    const f = familiesOf([row('claude-opus-5-5', 10), row('personal-gpt/gpt-6.1-sol', 50), row('gpt-6.2-sol', 20), row('glm-5.3', 5)]);
    expect([...f.keys()]).toEqual(['GPT', 'Opus', 'GLM']);
    expect(f.get('GPT')).toEqual(['personal-gpt/gpt-6.1-sol', 'gpt-6.2-sol']);
  });

  test('mix words cap at three models', () => {
    expect(mixWords([{ key: 'a', tokens: 4 }, { key: 'b', tokens: 3 }, { key: 'c', tokens: 2 }, { key: 'd', tokens: 1 }])).toBe('a 40%, b 30%, c 20%, +1');
  });
});
