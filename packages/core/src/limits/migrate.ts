/**
 * One-time #419 migration of the workflow caps. The old maximums (16 per run,
 * 64 on the hub) meant "as many as allowed"; with adaptive limits they are
 * cleared so the new meanings apply (no per-run cap, 128 live agents). Any
 * other value stays as a hard ceiling; perProvider and maxAgents are kept.
 * The cleared values are kept in kv for Undo (Settings > Workflows banner).
 * Runs at engine start, where both the config and the kv store exist.
 */
import { LIMITS_MIGRATION, LIMITS_MIGRATION_PREV } from '../workflows/limits';
import type { ConclaveConfig } from '../config/schema';

interface Host {
  config: { getUser(): Partial<ConclaveConfig>; update(patch: Partial<ConclaveConfig>): unknown };
  repos: { kv: { get<T>(key: string, fallback: T): T; set(key: string, value: unknown): void } };
}

/** The old ceilings that are cleared. */
const OLD_MAX = { concurrency: 16, hubMax: 64 } as const;

export interface LimitsMigration {
  /** Values cleared, for Undo; absent once dismissed or undone. */
  prev?: Partial<Record<keyof typeof OLD_MAX, number>>;
  done: boolean;
}

export function migrateLimits(engine: Host): void {
  if (engine.repos.kv.get<unknown>(LIMITS_MIGRATION, null)) return;
  const wf = (engine.config.getUser().workflows ?? {}) as Record<string, unknown>;
  const prev: Record<string, number> = {};
  for (const [k, max] of Object.entries(OLD_MAX)) if (wf[k] === max) prev[k] = max;
  if (Object.keys(prev).length) {
    engine.config.update({ workflows: Object.fromEntries(Object.keys(prev).map((k) => [k, null])) } as Partial<ConclaveConfig>);
    engine.repos.kv.set(LIMITS_MIGRATION_PREV, prev);
  }
  // the cleared values stay here for good: the kill switch (workflows.adaptive false) runs them again after a dismiss
  engine.repos.kv.set(LIMITS_MIGRATION, { at: Date.now(), cleared: prev });
}

/** The values the migration cleared, for the kill switch path; {} when none. */
export function clearedLimits(kv: Host['repos']['kv']): Record<string, number> {
  const v = kv.get<{ cleared?: Record<string, number> } | null>(LIMITS_MIGRATION, null);
  return v && typeof v === 'object' && v.cleared ? v.cleared : {};
}

export function limitsMigration(engine: Host): LimitsMigration {
  const prev = engine.repos.kv.get<Record<string, number> | null>(LIMITS_MIGRATION_PREV, null);
  return { done: !!engine.repos.kv.get<unknown>(LIMITS_MIGRATION, null), ...(prev && Object.keys(prev).length ? { prev } : {}) };
}

/** Undo: write the old values back and drop the banner. */
export function undoLimitsMigration(engine: Host): boolean {
  const prev = engine.repos.kv.get<Record<string, number> | null>(LIMITS_MIGRATION_PREV, null);
  if (!prev || !Object.keys(prev).length) return false;
  engine.config.update({ workflows: prev } as Partial<ConclaveConfig>);
  engine.repos.kv.set(LIMITS_MIGRATION_PREV, null);
  return true;
}

/** Dismiss the banner, keeping the new values. */
export function dismissLimitsMigration(engine: Host): void {
  engine.repos.kv.set(LIMITS_MIGRATION_PREV, null);
}
