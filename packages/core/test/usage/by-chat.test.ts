/**
 * Usage by chat (usage/service.ts byChat): roll-up through nested parents,
 * range bounds, model and plan filters, member scoping, incognito.
 *
 *   bun test packages/core/test/usage/by-chat.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { openDb } from '../../src/storage/db';
import { Repos } from '../../src/storage/repos';
import { EventBus } from '../../src/util/bus';
import { UsageService, byChatSql } from '../../src/usage/service';
import { usageSummary } from '../../src/people/access';
import type { Session } from '../../src/types';

function session(id: string, extra: Partial<Session> = {}): Session {
  return { id, title: `T ${id}`, agent: 'assistant', model: 'x/y', mode: 'agent', permissionMode: 'default', cwd: '/', device: 'local', status: 'idle', tags: [], pinned: false, archived: false, createdAt: 1, updatedAt: 1, stats: { messages: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costUsd: 0 }, ...extra } as Session;
}

function setup() {
  const repos = new Repos(openDb(':memory:'));
  const svc = new UsageService({ repos, bus: new EventBus(), priceOf: () => 0 });
  // chat > subagent > grandchild; a second chat; a member's chat; an incognito chat
  repos.sessions.insert(session('chat1', { title: 'Conclave Update' }));
  repos.sessions.insert(session('sub1', { title: 'CPA polish PR 2', parentId: 'chat1' }));
  repos.sessions.insert(session('deep1', { title: 'judge', parentId: 'sub1' }));
  repos.sessions.insert(session('chat2', { title: 'Study' }));
  repos.sessions.insert(session('mchat', { title: 'Member chat', accountId: 'acc_m' }));
  repos.sessions.insert(session('inc', { title: 'secret', incognito: true }));
  repos.sessions.insert(session('incsub', { title: 'secret sub', parentId: 'inc' }));
  const add = (sessionId: string | undefined, model: string, tokens: number, ts = 1000, extra: Record<string, unknown> = {}) =>
    svc.record({ source: 'api', provider: 'p', model, inputTokens: tokens, outputTokens: 0, ts, ...(sessionId ? { sessionId } : {}), ...extra } as any);
  add('chat1', 'claude-opus-5-5', 100, 1000, { account: 'claude1', accountId: 'owner' });
  add('sub1', 'personal-gpt/gpt-6.1-sol', 300, 1500, { account: 'gpt1', accountId: 'owner' });
  add('deep1', 'personal-gpt/gpt-6.1-sol', 200, 1800, { account: 'gpt2', costUsd: 0.5, accountId: 'owner' });
  add('chat2', 'gpt-6.2-sol', 50, 1200, { account: 'gpt1', accountId: 'owner' });
  add('mchat', 'claude-opus-5-5', 999, 1300, { accountId: 'acc_m' });
  add('incsub', 'gpt-6.2-sol', 70, 1400, { accountId: 'owner' });
  add(undefined, 'gpt-6.2-sol', 5, 1100, { accountId: 'owner' });
  add('chat1', 'claude-opus-5-5', 1_000, 5000, { accountId: 'owner' }); // outside the range below
  return { repos, svc };
}

describe('UsageService.byChat', () => {
  test('rolls subagents and their children into the top-level chat, ranked by tokens', () => {
    const { svc } = setup();
    const r = svc.byChat({ from: 0, to: 2000, accountId: 'owner' });
    expect(r.chats.map((c) => c.title)).toEqual(['Conclave Update', 'Incognito', 'Study', 'Not in a chat']);
    const c = r.chats[0];
    expect(c).toMatchObject({ id: 'chat1', kind: 'chat', inputTokens: 600, costUsd: 0.5, calls: 3, lastTs: 1800, sessions: 3 });
    expect(c.models).toEqual([
      { key: 'personal-gpt/gpt-6.1-sol', tokens: 500 },
      { key: 'claude-opus-5-5', tokens: 100 },
    ]);
    expect(c.accounts.map((a) => a.key)).toEqual(['gpt1', 'gpt2', 'claude1']);
    expect(c.children.map((k) => [k.id, k.title, k.inputTokens])).toEqual([
      ['sub1', 'CPA polish PR 2', 300],
      ['deep1', 'judge', 200],
      ['chat1', 'Conclave Update', 100],
    ]);
    expect(r.totalTokens).toBe(600 + 70 + 50 + 5);
    expect(r.chats.find((x) => x.kind === 'other')).toMatchObject({ sessions: 0, children: [] });
  });

  test('reads the range through usage_ts; no extra index is built at open', () => {
    const { repos } = setup();
    expect(repos.db.query("SELECT 1 FROM sqlite_master WHERE name = 'usage_chat'").get()).toBeNull();
  });

  test('one person’s range reads usage_person_ts, everyone’s reads usage_ts', () => {
    const { repos } = setup();
    const plan = (scoped: boolean) => {
      const st = repos.db.prepare(`EXPLAIN QUERY PLAN ${byChatSql(scoped)}`);
      try {
        return (st.all({ from: 0, to: 2000, acct: scoped ? 'owner' : null, models: null, plan: null } as any) as { detail: string }[]).map((r) => r.detail).join('\n');
      } finally {
        st.finalize();
      }
    };
    expect(plan(true)).toMatch(/SEARCH usage USING INDEX usage_person_ts \(account_id=\? AND ts>\? AND ts<\?\)/);
    expect(plan(false)).toMatch(/SEARCH usage USING INDEX usage_ts \(ts>\? AND ts<\?\)/);
  });

  test('period bounds: from is in, to is out', () => {
    const { svc } = setup();
    expect(svc.byChat({ from: 1500, to: 1800, accountId: 'owner' }).chats.map((c) => [c.title, c.inputTokens])).toEqual([['Conclave Update', 300]]);
    expect(svc.byChat({ from: 4000, to: 6000, accountId: 'owner' }).chats[0]).toMatchObject({ id: 'chat1', inputTokens: 1000 });
  });

  test('model and plan filters', () => {
    const { svc } = setup();
    const gpt = svc.byChat({ from: 0, to: 2000, accountId: 'owner', models: ['personal-gpt/gpt-6.1-sol', 'gpt-6.2-sol'] });
    expect(gpt.chats.map((c) => [c.title, c.inputTokens])).toEqual([
      ['Conclave Update', 500],
      ['Incognito', 70],
      ['Study', 50],
      ['Not in a chat', 5],
    ]);
    expect(gpt.totalTokens).toBe(625);
    const plan = svc.byChat({ from: 0, to: 2000, accountId: 'owner', account: 'gpt1' });
    expect(plan.chats.map((c) => [c.title, c.inputTokens])).toEqual([
      ['Conclave Update', 300],
      ['Study', 50],
    ]);
  });

  test('a member sees only their own chats; the owner never sees theirs in an owner-scoped read', () => {
    const { svc } = setup();
    const m = svc.byChat({ from: 0, to: 2000, accountId: 'acc_m' });
    expect(m.chats.map((c) => c.title)).toEqual(['Member chat']);
    expect(m.totalTokens).toBe(999);
    expect(svc.byChat({ from: 0, to: 2000, accountId: 'owner' }).chats.some((c) => c.title === 'Member chat')).toBe(false);
  });

  test('a member row in an owner chat tree shows no owner title', () => {
    const { svc } = setup();
    svc.record({ source: 'api', provider: 'p', model: 'm', inputTokens: 9, outputTokens: 0, ts: 1000, sessionId: 'sub1', accountId: 'acc_m' } as any);
    const m = svc.byChat({ from: 0, to: 2000, accountId: 'acc_m' });
    expect(m.chats.find((c) => c.inputTokens === 9)).toMatchObject({ kind: 'other', title: 'Not in a chat', children: [] });
    expect(JSON.stringify(m)).not.toContain('Conclave Update');
  });

  test('incognito chats are one line with no titles or sessions', () => {
    const { svc } = setup();
    const inc = svc.byChat({ from: 0, to: 2000, accountId: 'owner' }).chats.find((c) => c.kind === 'incognito')!;
    expect(inc).toMatchObject({ title: 'Incognito', inputTokens: 70, children: [] });
    expect(inc.id).toBeUndefined();
    expect(JSON.stringify(inc)).not.toContain('secret');
  });

  test('cache reads and writes are summed per chat and per session, beside input and output', () => {
    const { svc } = setup();
    svc.record({ source: 'api', provider: 'p', model: 'm', inputTokens: 10, outputTokens: 5, cacheReadTokens: 4000, cacheWriteTokens: 300, ts: 1100, sessionId: 'sub1', accountId: 'owner' } as any);
    svc.record({ source: 'api', provider: 'p', model: 'm', inputTokens: 1, outputTokens: 1, cacheReadTokens: 50, cacheWriteTokens: 7, ts: 1200, sessionId: 'chat1', accountId: 'owner' } as any);
    const c = svc.byChat({ from: 0, to: 2000, accountId: 'owner' }).chats.find((x) => x.id === 'chat1')!;
    expect(c).toMatchObject({ cacheReadTokens: 4050, cacheWriteTokens: 307, inputTokens: 611, outputTokens: 6, calls: 5 });
    expect(c.children.find((k) => k.id === 'sub1')).toMatchObject({ cacheReadTokens: 4000, cacheWriteTokens: 300 });
    expect(c.children.find((k) => k.id === 'deep1')).toMatchObject({ cacheReadTokens: 0, cacheWriteTokens: 0 });
  });
});

describe('usageSummary (People)', () => {
  test('one person’s week and month carry cache reads, writes and calls beside tokens (in + out)', () => {
    const { repos, svc } = setup();
    // a fixed local midday, so both calls sit in the same week and month whenever the test runs
    const now = new Date(2026, 11, 16, 12).getTime();
    svc.record({ source: 'api', provider: 'p', model: 'm', inputTokens: 10, outputTokens: 5, cacheReadTokens: 4000, cacheWriteTokens: 300, costUsd: 0.25, ts: now - 1000, accountId: 'acc_m' } as any);
    svc.record({ source: 'api', provider: 'p', model: 'm', inputTokens: 1, outputTokens: 1, cacheReadTokens: 50, cacheWriteTokens: 7, ts: now - 500, accountId: 'acc_m' } as any);
    // someone else's call is not theirs
    svc.record({ source: 'api', provider: 'p', model: 'm', inputTokens: 99, outputTokens: 0, cacheReadTokens: 99, cacheWriteTokens: 99, ts: now - 500, accountId: 'owner' } as any);
    const u = usageSummary(repos.db, 'acc_m', now);
    expect(u.week).toMatchObject({ tokens: 17, inputTokens: 11, outputTokens: 6, cacheReadTokens: 4050, cacheWriteTokens: 307, calls: 2, costUsd: 0.25 });
    expect(u.month).toMatchObject({ tokens: 17, inputTokens: 11, outputTokens: 6, cacheReadTokens: 4050, cacheWriteTokens: 307, calls: 2 });
  });
});
