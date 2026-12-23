/**
 * Settings > Advanced > Workflows and subagents (features/settings/workflows.tsx):
 * the four caps with their defaults, Reset only on a saved value, the range
 * check that keeps Save off, and a save that sends the hub's config PATCH.
 *
 *   cd packages/web && bun test test/workflows-settings.test.tsx
 */
import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { api, connectClient } from '../src/lib/api';
import { reloadConfig, updateConfig, useHub } from '../src/store/store';
import { familyOrder, limitValue, moveFamily, routeState, saveLimit, WorkflowsBody } from '../src/features/settings/workflows';
import { overflowWords, waitStrip, waitWord } from '../src/features/workflows/words';

describe('run limits words (#419)', () => {
  test('wait strip per route, wait word with named/pinned, overflow chip, family drag', () => {
    const w = (seq: number, route: string, label: string, ahead: number, pauseMs?: number) => ({ seq, route, label, ahead, ...(pauseMs ? { pauseMs } : {}) });
    expect(waitStrip([w(5, 'cliproxy:anthropic', 'Claude plans', 4, 40_000), w(6, 'cliproxy:anthropic', 'Claude plans', 6, 39_200), w(7, 'zai', 'Z.ai key', 0)])).toEqual(['2 waiting on Claude plans, backing off 40 s', '1 waiting on Z.ai key']);
    expect(waitStrip(undefined)).toEqual([]);
    expect(waitWord(w(5, 'k', 'Claude plans', 6), 'tier')).toBe('waiting for Claude plans (6 ahead)');
    expect(waitWord(w(5, 'k', 'Claude plans', 0), 'explicit')).toBe('waiting for Claude plans (0 ahead) (named)');
    expect(waitWord(w(5, 'k', 'Claude plans', 1), 'pin')).toBe('waiting for Claude plans (1 ahead) (pinned)');
    const o = { from: 'a/claude-opus-5-5', to: 'b/gpt-5.5', reason: 'full' as const, waitMs: 1, at: 0, fromLabel: 'Claude plans', queued: 14 };
    expect(overflowWords(o, 'deep', (r) => r.split('/')[1]).chip).toBe('deep · ran on gpt-5.5 · Claude plans full (14 waiting)');
    expect(overflowWords({ ...o, reason: 'quota' }, 'a/claude-opus-5-5', (r) => r).chip).toBe('ran on b/gpt-5.5 · Claude plans at its limit');
    expect(moveFamily(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveFamily(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
  });
});

describe('Settings > Workflows and subagents', () => {
  test('four caps with their defaults and ranges, the queue note, and Reset only on a saved one', () => {
    // a saved guard opens the group; none saved keeps it collapsed
    expect(renderToStaticMarkup(<WorkflowsBody values={{}} />)).not.toContain('Most agents one run can start');
    const html = renderToStaticMarkup(<WorkflowsBody values={{ hubMax: 24 }} />);
    expect(html).toContain('Runaway guards');
    for (const l of ['At once in one run', 'Most requests per plan or key', 'Most live agents on this hub', 'Most agents one run can start']) expect(html).toContain(l);
    // #419: the per-run cap has no default (blank = no cap); the others are runaway guards with higher ceilings
    for (const d of ['Blank: no cap', 'Default 8', 'Default 128', 'Default 1,000']) expect(html).toContain(d);
    for (const r of ['1 to 1,000.', '1 to 256.', '1 to 1,024.', '1 to 10,000.']) expect(html).toContain(r);
    expect(html).toContain('wait in a queue and still finish');
    expect(html).toContain('Blank: no cap, the routes decide');
    expect(html).toContain('Task subagent started from a chat is not held');
    expect(html).toContain('value="24"');
    expect(html.match(/>Reset</g)).toHaveLength(1);
  });

  test('only a whole number from 1 to the cap passes', () => {
    expect(limitValue('concurrency', '16')).toBe(16);
    expect(limitValue('concurrency', '1001')).toBeUndefined();
    // blank on the per-run cap means no cap: it saves null
    expect(limitValue('concurrency', ' ')).toBeNull();
    expect(limitValue('hubMax', ' 64 ')).toBe(64);
    expect(limitValue('hubMax', '1025')).toBeUndefined();
    for (const bad of ['0', '-1', '2.5', '', 'abc', '1e3']) expect(limitValue('perProvider', bad)).toBeUndefined();
    expect(limitValue('maxAgents', '10000')).toBe(10_000);
    expect(limitValue('maxAgents', '10001')).toBeUndefined();
  });

  test('route state words and family order', () => {
    const r = { key: 'zai', label: 'Z.ai key', limit: 4, ceiling: 32, ready: 1, inFlight: 4, queued: 6, p50Ms: 1000, p95Ms: 2000, waitMs: 0, rateLimitsHour: 1, overflowsHour: 0, retries: 0, retryBudget: 3 };
    expect(routeState({ ...r, state: 'backing_off', until: 40_000 }, 0)).toBe('backing off 40 s');
    expect(routeState({ ...r, state: 'ok' })).toBe('ok');
    expect(routeState({ ...r, state: 'cooling', until: new Date(2026, 0, 1, 14, 20).getTime() })).toMatch(/^cooling until \d{1,2}.20/); // the clock is the browser's locale: 14:20 or 02:20 PM
    expect(familyOrder(['zai', 'nope', 'openai']).slice(0, 3).map((f) => f.id)).toEqual(['zai', 'openai', 'anthropic']);
    expect(familyOrder(undefined)).toHaveLength(8);
  });

  test('saving sends workflows.<key> through PATCH /api/config and updates the store; Reset sends null', async () => {
    await connectClient({ baseUrl: 'http://hub.test', token: 't' });
    const sent: unknown[] = [];
    Object.assign(api(), { updateConfig: async (p: unknown) => void sent.push(p) });
    expect(await saveLimit('perProvider', 10)).toBe(true);
    expect(sent).toEqual([{ workflows: { perProvider: 10 } }]);
    expect((useHub.getState().config?.workflows as { perProvider?: number }).perProvider).toBe(10);
    expect(await saveLimit('perProvider', null)).toBe(true);
    expect(sent[1]).toEqual({ workflows: { perProvider: null } });
  });

  test('a slow reload does not undo a newer save, and the config is loaded again after it', async () => {
    await connectClient({ baseUrl: 'http://hub.test', token: 't' });
    let hub: Record<string, unknown> = { x: 1 };
    const waiting: Array<() => void> = [];
    Object.assign(api(), {
      // the hub reads its config when the call comes in; only the answer is slow
      config: () => {
        const config = { ...hub };
        return new Promise((done) => waiting.push(() => done({ config, secrets: {} })));
      },
      updateConfig: async (p: Record<string, unknown>) => {
        await Bun.sleep(5);
        hub = { ...hub, ...p };
      },
    });
    const x = () => (useHub.getState().config as unknown as { x: number }).x;
    const old = reloadConfig();
    const save = updateConfig({ x: 2 });
    waiting.shift()!();
    await old;
    expect(x()).toBe(2);
    await save;
    expect(waiting).toHaveLength(1);
    waiting.shift()!();
    await Bun.sleep(1);
    expect(x()).toBe(2);
    useHub.setState({ config: undefined });
  });
});
