/**
 * Workflow routes (routes-workflows.ts): input checks, the calls they make,
 * and the 501 without a workflow service. The service runs real workflows
 * in packages/core/test/workflows; here a stub stands in for it.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { setWorkflows } from '@conclave/core/workflows/attached.ts';
import type { WorkflowService } from '@conclave/core/workflows/service.ts';
import { startHub, type TestHub } from './helpers';

let hub: TestHub;
const calls: Array<{ method: string; args: unknown[] }> = [];
const run = { id: 'wfr_1', name: 'review-changes', status: 'running' };

beforeAll(() => {
  hub = startHub();
});
afterAll(() => hub.stop());

function stub(): void {
  const rec =
    (method: string, out: unknown = run) =>
    (...args: unknown[]) => (calls.push({ method, args }), out);
  const svc = {
    library: rec('library', [{ id: 'review-changes' }]),
    detail: rec('detail', { id: 'claude-security:scan', script: 'x' }),
    runs: rec('runs', [run]),
    startRun: async (...args: unknown[]) => rec('startRun')(...args),
    run: rec('run', { run, calls: [], logs: [], findings: [] }),
    pause: rec('pause'),
    resume: async (...args: unknown[]) => rec('resume')(...args),
    stop: rec('stop'),
    rerun: async (...args: unknown[]) => rec('rerun')(...args),
    skip: rec('skip'),
    worktree: async (...args: unknown[]) => rec('worktree', { ok: true, state: 'kept', output: 'diff' })(...args),
    keepWinner: async (...args: unknown[]) => rec('keepWinner', { ok: true, output: 'Applied the winner.', discarded: 2 })(...args),
    judgeFinding: rec('judgeFinding', { id: 'wff_1', verdict: 'dismissed' }),
    listPresets: rec('listPresets', [{ id: 'wfp_1', workflow: 'review-changes', name: 'main', args: { base: 'main' }, createdAt: 1 }]),
    savePreset: async (...args: unknown[]) => rec('savePreset', { id: 'wfp_2', workflow: 'review-changes', name: 'nightly', args: {}, createdAt: 2 })(...args),
    deletePreset: rec('deletePreset'),
    graph: async (...args: unknown[]) => rec('graph', { graph: { nodes: [] }, sha: 'abc', editable: false })(...args),
    runGraph: async (...args: unknown[]) => rec('runGraph', { graph: { nodes: [] }, sha: 'abc', editable: false })(...args),
    editGraph: async (...args: unknown[]) => rec('editGraph', { sha: 'def', diff: '', view: {} })(...args),
    copyWorkflow: async (...args: unknown[]) => rec('copyWorkflow', { id: 'fix-until-green', path: '/x/fix-until-green.js' })(...args),
    saveLayout: async (...args: unknown[]) => rec('saveLayout', { 'agent-1': { x: 8, y: 16 } })(...args),
    insertGraph: async (...args: unknown[]) => rec('insertGraph', { sha: 'n', diff: '', view: {}, nodeId: 'check-1' })(...args),
    restoreGraph: async (...args: unknown[]) => rec('restoreGraph', { sha: 'old', diff: '', view: {} })(...args),
    removeGraph: async (...args: unknown[]) => rec('removeGraph', { sha: 'r', diff: '', view: {} })(...args),
  };
  setWorkflows(hub.engine, svc as unknown as WorkflowService);
}

describe('without a workflow service', () => {
  test('the routes answer 501', async () => {
    const r = await hub.api('/api/workflows');
    expect(r.status).toBe(501);
  });
});

describe('with a workflow service', () => {
  beforeAll(() => stub());

  test('library, one workflow by an encoded plugin id, and runs', async () => {
    expect((await hub.api('/api/workflows')).status).toBe(200);
    const one = await hub.api(`/api/workflows/${encodeURIComponent('claude-security:scan')}`);
    expect(one.status).toBe(200);
    expect(calls.find((c) => c.method === 'detail')?.args[0]).toBe('claude-security:scan');
    // a session in the query must be the caller's own
    expect((await hub.api('/api/workflows/runs?sessionId=ses_x')).status).toBe(404);
    const s = await hub.engine.createSession({ title: 'Runs' });
    const runs = await hub.api(`/api/workflows/runs?status=running&limit=5&sessionId=${s.id}`);
    expect(runs.status).toBe(200);
    expect(calls.find((c) => c.method === 'runs')?.args[0]).toEqual({ sessionId: s.id, accountId: 'owner', status: 'running', limit: 5 });
    expect((await hub.api('/api/workflows/runs?status=sleeping')).status).toBe(400);
  });

  test('starting a run checks its body', async () => {
    expect((await hub.api('/api/workflows/runs', { method: 'POST', json: {} })).status).toBe(400);
    expect((await hub.api('/api/workflows/runs', { method: 'POST', json: { name: 'x', budget: { tokens: -5 } } })).status).toBe(400);
    // a fraction under 1 would be cut to 0 and drop the limit
    for (const k of ['tokens', 'inputTokens', 'calls']) expect((await hub.api('/api/workflows/runs', { method: 'POST', json: { name: 'x', budget: { [k]: 0.5 } } })).status).toBe(400);
    expect((await hub.api('/api/workflows/runs', { method: 'POST', json: { name: 'x', background: 'yes' } })).status).toBe(400);
    expect((await hub.api('/api/workflows/runs', { method: 'POST', json: { name: 'x', device: 'nope' } })).status).toBe(409);
    const ok = await hub.api('/api/workflows/runs', { method: 'POST', json: { name: 'review-changes', args: { base: 'main' }, budget: { tokens: 500000.7, costUsd: 3 }, background: true } });
    expect(ok.status).toBe(201);
    expect(calls.find((c) => c.method === 'startRun')?.args[0]).toEqual({ name: 'review-changes', args: { base: 'main' }, budget: { tokens: 500000, costUsd: 3 }, background: true });
  });

  test('launch presets: list, save (a bad body is a 400), delete', async () => {
    calls.length = 0;
    const list = await hub.api('/api/workflows/review-changes/presets');
    expect(list.status).toBe(200);
    expect(calls.find((c) => c.method === 'listPresets')?.args).toEqual(['review-changes', 'owner']);
    expect((await hub.api('/api/workflows/review-changes/presets', { method: 'POST', json: { name: '' } })).status).toBe(400);
    expect((await hub.api('/api/workflows/review-changes/presets', { method: 'POST', json: { args: { base: 'main' } } })).status).toBe(400);
    expect((await hub.api('/api/workflows/review-changes/presets', { method: 'POST', json: { name: 'nightly', args: [1, 2] } })).status).toBe(400);
    const saved = await hub.api('/api/workflows/review-changes/presets', { method: 'POST', json: { name: ' nightly ', args: { base: 'main' } } });
    expect(saved.status).toBe(201);
    expect(calls.find((c) => c.method === 'savePreset')?.args).toEqual(['review-changes', 'nightly', { base: 'main' }, 'owner']);
    expect((await hub.api('/api/workflows/review-changes/presets/wfp_1', { method: 'DELETE' })).status).toBe(204);
    expect(calls.find((c) => c.method === 'deletePreset')?.args).toEqual(['review-changes', 'wfp_1', 'owner']);
    const actions = hub.engine.repos.audit.list({ limit: 20 }).map((a) => `${a.action} ${a.detail}`);
    expect(actions).toContain('workflow.preset.save review-changes: nightly');
    expect(actions).toContain('workflow.preset.delete review-changes: wfp_1');
    // a plugin id with a colon goes through encoded, like the detail route
    const one = await hub.api(`/api/workflows/${encodeURIComponent('claude-security:scan')}/presets`);
    expect(one.status).toBe(200);
    expect(calls.filter((c) => c.method === 'listPresets').at(-1)?.args[0]).toBe('claude-security:scan');
  });

  test('controls, skip, rerun, worktree actions and verdicts', async () => {
    for (const a of ['pause', 'resume', 'stop']) expect((await hub.api(`/api/workflows/runs/wfr_1/${a}`, { method: 'POST' })).status).toBe(200);
    expect((await hub.api('/api/workflows/runs/wfr_1/rerun', { method: 'POST', json: { fromSeq: 0 } })).status).toBe(400);
    expect((await hub.api('/api/workflows/runs/wfr_1/rerun', { method: 'POST', json: { fromSeq: 3 } })).status).toBe(200);
    expect(calls.find((c) => c.method === 'rerun')?.args).toEqual(['wfr_1', 3]);
    expect((await hub.api('/api/workflows/runs/wfr_1/calls/x/skip', { method: 'POST' })).status).toBe(400);
    expect((await hub.api('/api/workflows/runs/wfr_1/calls/2/skip', { method: 'POST' })).status).toBe(200);
    expect((await hub.api('/api/workflows/runs/wfr_1/calls/2/worktree', { method: 'POST', json: { action: 'rebase' } })).status).toBe(400);
    const wt = await hub.api('/api/workflows/runs/wfr_1/calls/2/worktree', { method: 'POST', json: { action: 'merge' } });
    expect(wt.status).toBe(200);
    expect(calls.find((c) => c.method === 'worktree')?.args).toEqual(['wfr_1', 2, 'merge']);
    expect((await hub.api('/api/workflows/runs/wfr_1/keep', { method: 'POST', json: { how: 'merge' } })).status).toBe(400);
    const kept = await hub.api('/api/workflows/runs/wfr_1/keep', { method: 'POST', json: { how: 'apply' } });
    expect(kept.status).toBe(200);
    expect(calls.find((c) => c.method === 'keepWinner')?.args).toEqual(['wfr_1', 'apply']);
    expect((await hub.api('/api/workflows/runs/wfr_1/findings/wff_1', { method: 'POST', json: { verdict: 'maybe' } })).status).toBe(400);
    const v = await hub.api('/api/workflows/runs/wfr_1/findings/wff_1', { method: 'POST', json: { verdict: 'dismissed', reason: 'intended' } });
    expect(v.status).toBe(200);
    expect(calls.find((c) => c.method === 'judgeFinding')?.args).toEqual(['wfr_1', 'wff_1', 'dismissed', 'intended']);
  });

  test('graph routes: library graph, run graph, edit validation, copy, and rerun by seqs', async () => {
    calls.length = 0;
    expect((await hub.api(`/api/workflows/${encodeURIComponent('fix-until-green')}/graph`)).status).toBe(200);
    expect(calls.find((c) => c.method === 'graph')?.args[0]).toBe('fix-until-green');
    // the graph route is not read as GET /api/workflows/:id
    expect(calls.some((c) => c.method === 'detail')).toBe(false);
    expect((await hub.api('/api/workflows/runs/wfr_1/graph')).status).toBe(200);
    expect(calls.find((c) => c.method === 'runGraph')?.args[0]).toBe('wfr_1');

    const edit = (json: unknown) => hub.api('/api/workflows/mine/graph/edit', { method: 'POST', json });
    expect((await edit({ field: 'model', value: 'deep', baseSha: 'abc' })).status).toBe(400);
    expect((await edit({ nodeId: 'agent-1', field: 'schema', value: 'x', baseSha: 'abc' })).status).toBe(400);
    expect((await edit({ nodeId: 'agent-1', field: 'model', value: 5, baseSha: 'abc' })).status).toBe(400);
    expect((await edit({ nodeId: 'agent-1', field: 'prompt', value: 'x', part: -1, baseSha: 'abc' })).status).toBe(400);
    expect((await edit({ nodeId: 'agent-1', field: 'model', value: 'x'.repeat(20_001), baseSha: 'abc' })).status).toBe(400);
    const ok = await edit({ nodeId: 'agent-1', field: 'prompt', value: 'hi', part: 1, baseSha: 'abc' });
    expect(ok.status).toBe(200);
    expect(calls.find((c) => c.method === 'editGraph')?.args.slice(0, 2)).toEqual(['mine', { nodeId: 'agent-1', field: 'prompt', value: 'hi', baseSha: 'abc', part: 1 }]);

    expect((await hub.api('/api/workflows/fix-until-green/copy', { method: 'POST' })).status).toBe(201);

    const ins = (json: unknown) => hub.api('/api/workflows/mine/graph/insert', { method: 'POST', json });
    expect((await ins({ kind: 'pipeline', baseSha: 'abc' })).status).toBe(400);
    expect((await ins({ kind: 'agent' })).status).toBe(400);
    expect((await ins({ kind: 'check', after: 'agent-1', baseSha: 'abc' })).status).toBe(200);
    expect(calls.find((c) => c.method === 'insertGraph')?.args.slice(0, 2)).toEqual(['mine', { kind: 'check', after: 'agent-1', baseSha: 'abc' }]);

    const rm = (json: unknown) => hub.api('/api/workflows/mine/graph/remove', { method: 'POST', json });
    expect((await rm({ baseSha: 'abc' })).status).toBe(400);
    expect((await rm({ nodeId: 'agent-1' })).status).toBe(400);
    expect((await rm({ nodeId: 'agent-1', baseSha: 'abc' })).status).toBe(200);
    expect(calls.find((c) => c.method === 'removeGraph')?.args.slice(0, 2)).toEqual(['mine', { nodeId: 'agent-1', baseSha: 'abc' }]);

    const restore = (json: unknown) => hub.api('/api/workflows/mine/graph/restore', { method: 'POST', json });
    expect((await restore({ sha: 'old' })).status).toBe(400);
    expect((await restore({ sha: 'old', baseSha: 'def' })).status).toBe(200);
    expect(calls.find((c) => c.method === 'restoreGraph')?.args.slice(0, 2)).toEqual(['mine', { sha: 'old', baseSha: 'def' }]);

    const lay = (json: unknown) => hub.api('/api/workflows/mine/graph/layout', { method: 'PUT', json });
    expect((await lay({})).status).toBe(400);
    expect((await lay({ nodes: [1] })).status).toBe(400);
    const laid = await lay({ nodes: { 'agent-1': { x: 7, y: 15 } } });
    expect(laid.status).toBe(200);
    expect(await laid.json()).toEqual({ nodes: { 'agent-1': { x: 8, y: 16 } } });
    expect(calls.find((c) => c.method === 'saveLayout')?.args.slice(0, 2)).toEqual(['mine', { 'agent-1': { x: 7, y: 15 } }]);

    const rr = (json: unknown) => hub.api('/api/workflows/runs/wfr_1/rerun', { method: 'POST', json });
    expect((await rr({ seqs: [] })).status).toBe(400);
    expect((await rr({ seqs: [1, 'two'] })).status).toBe(400);
    expect((await rr({ seqs: [0] })).status).toBe(400);
  });

  test('the routes need the owner token', async () => {
    expect((await hub.api('/api/workflows', { token: null })).status).toBe(401);
  });
});

describe('malformed input (QA)', () => {
  beforeAll(() => stub());

  test('a workflow id with a broken percent escape is a 400, not a 500', async () => {
    const r = await hub.api('/api/workflows/%E0%A4%A');
    expect(r.status).toBe(400);
  });

  test('a workflow named with a % is decoded once', async () => {
    calls.length = 0;
    const r = await hub.api(`/api/workflows/${encodeURIComponent('100% tests')}`);
    expect(r.status).toBe(200);
    expect(calls.find((c) => c.method === 'detail')?.args[0]).toBe('100% tests');
  });
});
