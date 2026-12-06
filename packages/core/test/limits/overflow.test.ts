/**
 * Cross-family overflow (limits/overflow.ts, #419): a tier agent whose route
 * is cooling starts on the same tier in another family; a named model, Same
 * model for all work, a pinned Delegate, overflow off and the kill switch
 * never move it; never a lower tier; the owner's family order and exclude
 * apply. The providers point at a closed port: nothing is called.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEngine } from '../../src/engine';
import type { Engine } from '../../src/engine/engine';
import { routesOf } from '../../src/limits/attached';
import { mayOverflow, overflowAtStart, sourceOf } from '../../src/limits/overflow';

let engine: Engine;
let home: string;
const DEAD = 'http://127.0.0.1:9/v1';

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'conclave-overflow-'));
  engine = await createEngine({
    home,
    noBackground: true,
    version: 'test',
    overrides: {
      defaultModel: 'anth/claude-opus-5-5',
      smallModel: 'anth/claude-haiku-5-5',
      providers: {
        anth: { type: 'openai', baseUrl: DEAD, apiKey: 'k', enabled: true, models: ['claude-opus-5-5', 'claude-haiku-5-5'] },
        oai: { type: 'openai', baseUrl: DEAD, apiKey: 'k', enabled: true, models: ['gpt-5.5', 'gpt-5.6'] },
        zai: { type: 'openai', baseUrl: DEAD, apiKey: 'k', enabled: true, models: ['glm-5.4', 'glm-5'] },
      },
      memory: { enabled: false, autoExtract: false, autoInject: false, injectLimit: 0 },
    } as never,
  });
});

afterAll(async () => {
  await engine.shutdown();
  rmSync(home, { recursive: true, force: true });
});

beforeEach(() => {
  engine.config.update({ models: { overflow: { mode: 'tier', metered: true, order: [], exclude: [] } }, workflows: { adaptive: true } } as never);
  // the home route (anth) is cooling for an hour: its rate headers said 0 requests left until then
  const r = routesOf(engine)!.route('anth', 1);
  r.reset();
  r.observe([{ name: 'requests', kind: 'rate', usedPercent: 100, remaining: 0, resetsAt: Date.now() + 3_600_000 }], 0);
});

const parent = async (extra: Record<string, unknown> = {}) => engine.createSession({ cwd: home, title: 'p', model: 'anth/claude-opus-5-5', ...extra } as never);
const start = async (p: { id: string }, source: ReturnType<typeof sourceOf>, more: Record<string, unknown> = {}) => overflowAtStart(engine, { parentSessionId: p.id, model: 'anth/claude-opus-5-5', tier: 'deep', source, ...more });

describe('overflow at start', () => {
  test('model source words', () => {
    expect([sourceOf('deep', false), sourceOf('opus', false), sourceOf('anth/claude-opus-5-5', false), sourceOf(undefined, false), sourceOf('deep', true)]).toEqual(['tier', 'tier', 'explicit', 'inherited', 'pin']);
  });

  test('a tier agent on a cooling route moves to the same tier in another family, with the record', async () => {
    const out = await start(await parent(), 'tier');
    expect(['oai/gpt-5.5', 'zai/glm-5.4']).toContain(out.model);
    expect(out.overflow).toMatchObject({ from: 'anth/claude-opus-5-5', to: out.model, reason: 'cooling' });
    expect(out.overflow!.until).toBeGreaterThan(Date.now());
  });

  test('family order wins, and never a lower tier (glm-5 is smart)', async () => {
    engine.config.update({ models: { overflow: { order: ['zai'] } } } as never);
    expect((await start(await parent(), 'tier')).model).toBe('zai/glm-5.4');
    engine.config.update({ models: { overflow: { order: [], exclude: ['zai'] } } } as never);
    expect((await start(await parent(), 'tier')).model).toBe('oai/gpt-5.5');
    engine.config.update({ models: { overflow: { exclude: ['zai', 'openai'] } } } as never);
    expect(await start(await parent(), 'tier')).toEqual({ model: 'anth/claude-opus-5-5' });
  });

  test('never moves: a named model, Same model for all work, a pinned Delegate, overflow off, the run toggle off, the kill switch', async () => {
    const stay = { model: 'anth/claude-opus-5-5' };
    expect(await start(await parent(), 'explicit')).toEqual(stay);
    expect(await start(await parent(), 'profile')).toEqual(stay);
    expect(await start(await parent({ chat: { webSearch: true, memory: true, sameModel: true } }), 'tier')).toEqual(stay);
    expect(await start(await parent(), 'tier', { pinnedModel: true })).toEqual(stay);
    expect(await start(await parent(), 'tier', { runToggle: false })).toEqual(stay);
    engine.config.update({ models: { overflow: { mode: 'off' } } } as never);
    expect(await start(await parent(), 'tier')).toEqual(stay);
    engine.config.update({ models: { overflow: { mode: 'tier' } }, workflows: { adaptive: false } } as never);
    expect(mayOverflow(engine, { source: 'tier' })).toBe(false);
    expect(await start(await parent(), 'tier')).toEqual(stay);
  });

  test('pay-per-token keys only when the owner allows them', async () => {
    engine.config.update({ models: { overflow: { metered: false } } } as never);
    expect(await start(await parent(), 'tier')).toEqual({ model: 'anth/claude-opus-5-5' });
  });

  test('a home route backing off past waitSec: full, and only to a route with a free slot', async () => {
    routesOf(engine)!.reset('anth');
    routesOf(engine)!.route('anth', 1).note('rate', { retryAfterMs: 60_000 });
    const out = await start(await parent(), 'tier');
    expect(out.overflow?.reason).toBe('full');
    expect(['oai/gpt-5.5', 'zai/glm-5.4']).toContain(out.model);
    // waitSec 600: a minute is short enough to wait at home
    engine.config.update({ models: { overflow: { waitSec: 600 } } } as never);
    expect(await start(await parent(), 'tier')).toEqual({ model: 'anth/claude-opus-5-5' });
    engine.config.update({ models: { overflow: { waitSec: 15 } } } as never);
  });

  test('a route that is fine keeps the agent home', async () => {
    routesOf(engine)!.reset('anth');
    routesOf(engine)!.route('anth', 1);
    expect(await start(await parent(), 'tier')).toEqual({ model: 'anth/claude-opus-5-5' });
  });
});
