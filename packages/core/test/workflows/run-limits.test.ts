/**
 * Workflow caps with adaptive limits (#419, workflows/service.ts and run.ts):
 * no per-run cap unless set, a run's own "At once" wins, a config change
 * resizes a running run, and workflows.adaptive false runs the fixed caps of
 * 0.4.116, including the values the one-time migration cleared.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import { startTestEngine, type TestEngine } from '../engine/harness';
import { noHarnesses, svcOf } from './helpers';
import { LIMITS_MIGRATION } from '../../src/workflows/limits';
import { routesOf } from '../../src/limits/attached';

let t: TestEngine;

beforeAll(async () => {
  t = await startTestEngine({ script: [[{ text: 'ok' }]], approve: 'allow' });
  noHarnesses(t.engine);
});
afterAll(async () => t?.close());

beforeEach(() => {
  t.engine.config.update({ workflows: { adaptive: true, concurrency: null, hubMax: null } } as never);
  t.engine.repos.kv.set(LIMITS_MIGRATION, null);
});

test('adaptive: hub guard 128, no per-run cap, the run setting wins, and a config change resizes a live run', async () => {
  const svc = svcOf(t.engine);
  expect(svc.hubLimit()).toBe(128);
  const s = await t.engine.createSession({ cwd: t.cwd });
  const run = await svc.startRun({ script: `export const meta = { name: 'w', description: 'w' }\nawait sleep(2000)\nreturn 1`, sessionId: s.id });
  const live = svc.live.get(run.id)!;
  expect(live.runLimit()).toBe(Number.MAX_SAFE_INTEGER);
  t.engine.config.update({ workflows: { concurrency: 3 } } as never);
  expect(live.runLimit()).toBe(3);
  expect((live as unknown as { semaphore: { full: boolean; inUse: number } }).semaphore).toBeDefined();
  live.row = { ...live.row, meta: { ...live.row.meta!, concurrency: 2 } as never };
  expect(live.runLimit()).toBe(2);
  svc.stop(run.id);
});

test('run controls: set live, shown on the run, null clears back to the hub; ahead() follows the line', async () => {
  const svc = svcOf(t.engine);
  const s = await t.engine.createSession({ cwd: t.cwd });
  const run = await svc.startRun({ script: `export const meta = { name: 'c', description: 'c' }\nawait sleep(2000)\nreturn 1`, sessionId: s.id });
  const live = svc.live.get(run.id)!;
  expect(svc.setControls(run.id, { overflow: false, priority: 'high', concurrency: 2 }).controls).toEqual({ overflow: false, priority: 'high', concurrency: 2 });
  expect(live.runLimit()).toBe(2);
  expect(routesOf(t.engine)!.weightOf(run.id)).toBe(2);
  expect(svc.setControls(run.id, { concurrency: null, priority: null } as never).controls).toEqual({ overflow: false });
  expect(live.runLimit()).toBe(Number.MAX_SAFE_INTEGER);
  // a call waiting on a route shows its place in line, and leaves the run when it gets the slot
  const g = routesOf(t.engine)!;
  const r = g.route('test:route', 1);
  const held = [await r.acquire({ cls: 2, fairKey: 'x' }), await r.acquire({ cls: 2, fairKey: 'x' }), await r.acquire({ cls: 2, fairKey: 'x' }), await r.acquire({ cls: 2, fairKey: 'x' })];
  const before = r.acquire({ cls: 2, fairKey: 'y' });
  const mine = r.acquire({ cls: 2, fairKey: run.id, tag: `${run.id}#1` });
  live.noteRouteWait(1, 'test:route', 'Test route');
  expect(live.dto().waits).toEqual([{ seq: 1, route: 'test:route', label: 'test:route', ahead: 1 }]);
  for (const h of held) h.release();
  (await before).release();
  (await mine).release();
  live.clearRouteWait(1);
  expect(live.dto().waits).toBeUndefined();
  svc.stop(run.id);
});

test('kill switch: the fixed caps of 0.4.116, the migrated values, and the old maximums', () => {
  const svc = svcOf(t.engine);
  t.engine.config.update({ workflows: { adaptive: false } } as never);
  expect([svc.legacyLimit('concurrency'), svc.legacyLimit('perProvider'), svc.hubLimit()]).toEqual([8, 6, 16]);
  // the owner was at 16 and 64 before the migration cleared them: the kill switch runs them again
  t.engine.repos.kv.set(LIMITS_MIGRATION, { at: 1, cleared: { concurrency: 16, hubMax: 64 } });
  expect([svc.legacyLimit('concurrency'), svc.hubLimit()]).toEqual([16, 64]);
  // values above the old maximums are held to them
  t.engine.config.update({ workflows: { perProvider: 200, hubMax: 500 } } as never);
  expect([svc.legacyLimit('perProvider'), svc.hubLimit()]).toEqual([32, 64]);
  t.engine.config.update({ workflows: { perProvider: null, hubMax: null } } as never);
  // back on: the guard again
  t.engine.config.update({ workflows: { adaptive: true } } as never);
  expect(svc.hubLimit()).toBe(128);
  expect(svc.hubSemaphore).toBeDefined();
});
