/**
 * The one-time #419 cap migration (limits/migrate.ts): the old maximums
 * (concurrency 16, hubMax 64) are cleared, every other value stays, the
 * cleared values come back on Undo, and it runs once.
 */
import { describe, expect, test } from 'bun:test';
import { clearedLimits, dismissLimitsMigration, limitsMigration, migrateLimits, undoLimitsMigration } from '../../src/limits/migrate';
import { deepMerge } from '../../src/config';

function host(workflows: Record<string, number>) {
  const m = new Map<string, unknown>();
  let user: Record<string, any> = { workflows };
  return {
    config: { getUser: () => user, update: (p: unknown) => (user = deepMerge(user, p)) },
    repos: { kv: { get: <T>(k: string, f: T): T => (m.has(k) ? (m.get(k) as T) : f), set: (k: string, v: unknown) => void m.set(k, v) } },
    wf: () => user.workflows as Record<string, number | null>,
  };
}

describe('limits migration', () => {
  test("the owner's 16/32/64/10000: 16 and 64 cleared, perProvider 32 and maxAgents 10000 kept; Undo restores; runs once", () => {
    const h = host({ concurrency: 16, perProvider: 32, hubMax: 64, maxAgents: 10_000 });
    migrateLimits(h);
    expect(h.wf()).toEqual({ concurrency: null, perProvider: 32, hubMax: null, maxAgents: 10_000 });
    expect(limitsMigration(h)).toEqual({ done: true, prev: { concurrency: 16, hubMax: 64 } });
    expect(clearedLimits(h.repos.kv)).toEqual({ concurrency: 16, hubMax: 64 });
    expect(undoLimitsMigration(h)).toBe(true);
    expect(h.wf()).toEqual({ concurrency: 16, perProvider: 32, hubMax: 64, maxAgents: 10_000 });
    expect(limitsMigration(h)).toEqual({ done: true });
    expect(undoLimitsMigration(h)).toBe(false);
    // a second boot changes nothing
    migrateLimits(h);
    expect(h.wf()).toEqual({ concurrency: 16, perProvider: 32, hubMax: 64, maxAgents: 10_000 });
  });

  test('values below the old maximums stay as ceilings; dismiss keeps the new values and the kill switch still knows them', () => {
    const low = host({ concurrency: 4, hubMax: 20 });
    migrateLimits(low);
    expect(low.wf()).toEqual({ concurrency: 4, hubMax: 20 });
    expect(limitsMigration(low)).toEqual({ done: true });
    const h = host({ hubMax: 64 });
    migrateLimits(h);
    dismissLimitsMigration(h);
    expect(limitsMigration(h)).toEqual({ done: true });
    expect(h.wf().hubMax).toBeNull();
    expect(clearedLimits(h.repos.kv)).toEqual({ hubMax: 64 });
  });
});
