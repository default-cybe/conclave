/**
 * Workflow routes (docs/design/ROUND-IMPORT-PATHS-WORKFLOWS.md 3.17,
 * docs/WORKFLOWS.md): the library, runs and their controls, worktree
 * actions and verdicts on findings. The work is in
 * packages/core/src/workflows; these handlers validate and call it.
 */
import type { Hono } from 'hono';
import type { FindingVerdict, KeepWinnerHow, RunControls, StartWorkflowInput, WorkflowRunStatus, WorktreeAction } from '@conclave/core/client/workflows.ts';
import type { GraphEditField } from '@conclave/core/client/graph.ts';
import { INSERT_KINDS, type InsertKind } from '@conclave/core/workflows/graph.ts';
import { workflowsOf } from '@conclave/core/workflows/attached.ts';
import { adaptiveOn, hostOf, routesOf } from '@conclave/core/limits/attached.ts';
import { dismissLimitsMigration, limitsMigration, undoLimitsMigration } from '@conclave/core/limits/migrate.ts';
import { accountsOf } from '@conclave/core/accounts/attached.ts';
import type { WorkflowService } from '@conclave/core/workflows/service.ts';
import type { HonoEnv, ServerContext } from './context';
import { HttpError, badRequest, optString, qNum, readJson } from './http';
import type { AuditFn } from './routes-extensions';
import { accountOf, ownSession } from './scope';

const STATUSES: WorkflowRunStatus[] = ['queued', 'running', 'paused', 'waiting_reset', 'interrupted', 'done', 'failed', 'stopped', 'budget'];
const ACTIONS: WorktreeAction[] = ['diff', 'merge', 'cherry-pick', 'discard'];
const VERDICTS: FindingVerdict[] = ['fixed', 'dismissed', 'ignored'];
const KEEP: KeepWinnerHow[] = ['apply', 'pr'];
const GRAPH_FIELDS: GraphEditField[] = ['model', 'agentType', 'label', 'prompt'];

function optPositive(v: unknown, name: string): number | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) throw badRequest(`${name} must be a positive number`);
  return v;
}

/** A whole count (tokens, calls): fractions are cut, so one under 1 would end up as no limit. */
function optCount(v: unknown, name: string): number | undefined {
  const n = optPositive(v, name);
  if (n !== undefined && n < 1) throw badRequest(`${name} must be at least 1`);
  return n;
}

/** Validate a POST /api/workflows/runs body. */
export function startInput(body: Record<string, unknown>): StartWorkflowInput {
  const name = optString(body.name, 'name', 512);
  const script = optString(body.script, 'script', 256 * 1024);
  const scriptPath = optString(body.scriptPath, 'scriptPath', 4096);
  const resumeFromRunId = optString(body.resumeFromRunId, 'resumeFromRunId', 512);
  if (!name && !script && !scriptPath && !resumeFromRunId) throw badRequest('name, script, scriptPath or resumeFromRunId is required');
  let budget: StartWorkflowInput['budget'];
  if (body.budget !== undefined && body.budget !== null) {
    if (typeof body.budget !== 'object' || Array.isArray(body.budget)) throw badRequest('budget must be an object with tokens and costUsd');
    const b = body.budget as Record<string, unknown>;
    const tokens = optCount(b.tokens, 'budget.tokens');
    const costUsd = optPositive(b.costUsd, 'budget.costUsd');
    const inputTokens = optCount(b.inputTokens, 'budget.inputTokens');
    const calls = optCount(b.calls, 'budget.calls');
    if (tokens || costUsd || inputTokens || calls)
      budget = { ...(tokens ? { tokens: Math.floor(tokens) } : {}), ...(costUsd ? { costUsd } : {}), ...(inputTokens ? { inputTokens: Math.floor(inputTokens) } : {}), ...(calls ? { calls: Math.floor(calls) } : {}) };
  }
  if (body.background !== undefined && typeof body.background !== 'boolean') throw badRequest('background must be true or false');
  return {
    ...(name ? { name } : {}),
    ...(script ? { script } : {}),
    ...(scriptPath ? { scriptPath } : {}),
    ...(body.args !== undefined ? { args: body.args } : {}),
    ...(optString(body.sessionId, 'sessionId', 512) ? { sessionId: body.sessionId as string } : {}),
    ...(optString(body.device, 'device', 512) ? { device: body.device as string } : {}),
    ...(optString(body.cwd, 'cwd', 4096) ? { cwd: body.cwd as string } : {}),
    ...(budget ? { budget } : {}),
    ...(resumeFromRunId ? { resumeFromRunId } : {}),
    ...(body.background ? { background: true } : {}),
  };
}

export function registerWorkflowRoutes(app: Hono<HonoEnv>, ctx: ServerContext, audit: AuditFn): void {
  const { engine } = ctx;
  const svc = (): WorkflowService => {
    const s = workflowsOf(engine);
    if (!s) throw new HttpError(501, 'Workflows are not available on this hub.');
    return s;
  };
  const seqOf = (v: string): number => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1) throw badRequest('call number must be a positive integer');
    return n;
  };

  // a session in a query must be the caller's own: it picks the project whose workflows are listed
  const sessionQuery = (c: Parameters<typeof accountOf>[0]): string | undefined => {
    const id = c.req.query('sessionId') || undefined;
    return id ? ownSession(engine, c, id) : undefined;
  };

  app.get('/api/workflows', async (c) => c.json(await svc().library({ sessionId: sessionQuery(c), accountId: accountOf(c) })));

  // Canvas's New workflow: untitled-N with a meta and no steps, in the caller's own folder
  app.post('/api/workflows', async (c) => {
    const detail = await svc().createBlank();
    audit(c, 'workflow.create', detail.path ?? detail.id);
    return c.json(detail, 201);
  });

  // #419: route gates, hub load and the cap migration, for Settings > Workflows (live through the routes.updated event)
  app.get('/api/workflows/routes', (c) => {
    const s = workflowsOf(engine);
    return c.json({
      adaptive: adaptiveOn(engine.config.get()),
      routes: routesOf(engine)?.snapshot() ?? [],
      host: hostOf(engine)?.snapshot() ?? null,
      liveAgents: s?.hubSemaphore.inUse ?? 0,
      hubMax: s?.hubLimit() ?? 0,
      migration: limitsMigration(engine),
    });
  });

  // Reset: the learned limit back to its start, cooling cleared; a plan pool also gets CLIProxyAPI's Try now on each resting plan
  app.post('/api/workflows/routes/:key/reset', async (c) => {
    const key = c.req.param('key');
    if (!routesOf(engine)?.reset(key)) throw new HttpError(404, 'That route has not been used since the hub started.');
    const vendor = key.startsWith('cliproxy:') ? key.slice('cliproxy:'.length) : undefined;
    const accounts = accountsOf(engine);
    if (vendor && accounts) {
      for (const a of accounts.status().accounts) {
        if (a.vendor === vendor && a.kind === 'subscription' && (a.state === 'cooldown' || a.state === 'limited')) await ctx.cliproxy.tryNow(a.id).catch(() => {});
      }
      accounts.publish();
    }
    audit(c, 'workflows.routes.reset', key);
    return c.json({ routes: routesOf(engine)?.snapshot() ?? [] });
  });

  app.post('/api/workflows/limits-migration/undo', (c) => {
    if (!undoLimitsMigration(engine)) throw new HttpError(409, 'There is nothing to undo.');
    audit(c, 'workflows.limits.undo', 'concurrency, hubMax');
    return c.json(limitsMigration(engine));
  });

  app.post('/api/workflows/limits-migration/dismiss', (c) => {
    dismissLimitsMigration(engine);
    return c.json(limitsMigration(engine));
  });

  // runs first, so "runs" never reads as a workflow id
  app.get('/api/workflows/runs', (c) => {
    const status = c.req.query('status');
    if (status && !STATUSES.includes(status as WorkflowRunStatus)) throw badRequest(`status must be one of ${STATUSES.join(', ')}`);
    return c.json(
      svc().runs({
        ...(c.req.query('sessionId') ? { sessionId: sessionQuery(c) } : {}),
        accountId: accountOf(c),
        ...(status ? { status: status as WorkflowRunStatus } : {}),
        ...(c.req.query('name') ? { name: c.req.query('name') } : {}),
        ...(qNum(c.req.query('limit')) ? { limit: qNum(c.req.query('limit')) } : {}),
      }),
    );
  });

  app.post('/api/workflows/runs', async (c) => {
    const input = startInput(await readJson(c));
    if (input.sessionId) ownSession(engine, c, input.sessionId);
    if (input.device && input.device !== 'local' && !engine.devices.get(input.device)) throw new HttpError(409, `device ${input.device} is not connected`);
    const run = await svc().startRun(input, { accountId: accountOf(c) });
    audit(c, 'workflow.start', `${run.name} (${run.id})`);
    return c.json(run, 201);
  });

  app.get('/api/workflows/runs/:id', (c) => c.json(svc().run(c.req.param('id'))));

  app.post('/api/workflows/runs/:id/pause', (c) => c.json(svc().pause(c.req.param('id'))));
  app.post('/api/workflows/runs/:id/resume', async (c) => c.json(await svc().resume(c.req.param('id'))));
  app.post('/api/workflows/runs/:id/stop', (c) => {
    const run = svc().stop(c.req.param('id'));
    audit(c, 'workflow.stop', `${run.name} (${run.id})`);
    return c.json(run);
  });
  // fromSeq: that call and every later one run again; seqs: only those calls (Re-run this node), their dependents follow
  app.post('/api/workflows/runs/:id/rerun', async (c) => {
    const body = await readJson<{ fromSeq?: unknown; seqs?: unknown }>(c);
    if (body.seqs !== undefined) {
      if (!Array.isArray(body.seqs) || !body.seqs.length || body.seqs.length > 4096 || !body.seqs.every((s) => typeof s === 'number' && Number.isInteger(s) && s >= 1)) throw badRequest('seqs must be a list of call numbers');
      return c.json(await svc().rerun(c.req.param('id'), { seqs: body.seqs as number[] }));
    }
    if (typeof body.fromSeq !== 'number' || !Number.isInteger(body.fromSeq) || body.fromSeq < 1) throw badRequest('fromSeq must be a call number');
    return c.json(await svc().rerun(c.req.param('id'), body.fromSeq));
  });

  app.get('/api/workflows/runs/:id/graph', async (c) => c.json(await svc().runGraph(c.req.param('id'))));

  app.post('/api/workflows/runs/:id/calls/:seq/skip', (c) => c.json(svc().skip(c.req.param('id'), seqOf(c.req.param('seq')))));

  app.post('/api/workflows/runs/:id/calls/:seq/worktree', async (c) => {
    const body = await readJson<{ action?: unknown }>(c);
    const action = body.action as WorktreeAction;
    if (!ACTIONS.includes(action)) throw badRequest(`action must be one of ${ACTIONS.join(', ')}`);
    const res = await svc().worktree(c.req.param('id'), seqOf(c.req.param('seq')), action);
    if (action !== 'diff') audit(c, `workflow.worktree.${action}`, `${c.req.param('id')} call ${c.req.param('seq')}: ${res.ok ? 'ok' : 'failed'}`);
    return c.json(res);
  });

  // the owner keeps a race's winner; the losers' branches go only after it
  app.post('/api/workflows/runs/:id/keep', async (c) => {
    const body = await readJson<{ how?: unknown }>(c);
    const how = body.how as KeepWinnerHow;
    if (!KEEP.includes(how)) throw badRequest(`how must be one of ${KEEP.join(', ')}`);
    const res = await svc().keepWinner(c.req.param('id'), how);
    audit(c, 'workflow.race.keep', `${c.req.param('id')} ${how}: ${res.ok ? 'ok' : 'failed'}`);
    return c.json(res);
  });

  // #419: a run's own controls from the run view; null clears one back to the hub's setting
  app.patch('/api/workflows/runs/:id/controls', async (c) => {
    const body = await readJson<Record<string, unknown>>(c);
    const out: RunControls = {};
    if ('overflow' in body) {
      if (body.overflow !== null && typeof body.overflow !== 'boolean') throw badRequest('overflow must be true, false or null');
      (out as Record<string, unknown>).overflow = body.overflow;
    }
    if ('priority' in body) {
      if (body.priority !== null && !['low', 'normal', 'high'].includes(body.priority as string)) throw badRequest('priority must be low, normal, high or null');
      (out as Record<string, unknown>).priority = body.priority;
    }
    if ('concurrency' in body) {
      const n = body.concurrency;
      if (n !== null && !(Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 1000)) throw badRequest('concurrency must be a whole number from 1 to 1000, or null');
      (out as Record<string, unknown>).concurrency = n;
    }
    return c.json(svc().setControls(c.req.param('id'), out));
  });

  app.post('/api/workflows/runs/:id/findings/:findingId', async (c) => {
    const body = await readJson<{ verdict?: unknown; reason?: unknown }>(c);
    const verdict = body.verdict as FindingVerdict;
    if (!VERDICTS.includes(verdict)) throw badRequest(`verdict must be one of ${VERDICTS.join(', ')}`);
    const reason = optString(body.reason, 'reason', 2000);
    return c.json(svc().judgeFinding(c.req.param('id'), c.req.param('findingId'), verdict, reason));
  });

  // a workflow by id; plugin ids (plugin:name) arrive URL-encoded
  app.get('/api/workflows/:id', async (c) => {
    let id: string;
    try {
      // the raw segment, decoded once: Hono's param is decoded already, and decoding it again breaks a name with a %
      id = decodeURIComponent(new URL(c.req.url).pathname.slice('/api/workflows/'.length));
    } catch {
      throw badRequest('the workflow id is not a valid URL-encoded name');
    }
    return c.json(await svc().detail(id, sessionQuery(c)));
  });

  // the workflow as a node graph, and literal edits written back to its script (docs/design/VISUAL-PROGRAMMING.md 7)
  app.get('/api/workflows/:id/graph', async (c) => c.json(await svc().graph(c.req.param('id'), sessionQuery(c))));

  app.post('/api/workflows/:id/graph/edit', async (c) => {
    const body = await readJson<{ nodeId?: unknown; field?: unknown; value?: unknown; part?: unknown; baseSha?: unknown }>(c);
    const nodeId = optString(body.nodeId, 'nodeId', 100);
    const baseSha = optString(body.baseSha, 'baseSha', 100);
    if (!nodeId || !baseSha) throw badRequest('nodeId and baseSha are required');
    if (!GRAPH_FIELDS.includes(body.field as GraphEditField)) throw badRequest(`field must be one of ${GRAPH_FIELDS.join(', ')}`);
    if (typeof body.value !== 'string' || body.value.length > 20_000) throw badRequest('value must be text of at most 20,000 characters');
    if (body.part !== undefined && (typeof body.part !== 'number' || !Number.isInteger(body.part) || body.part < 0)) throw badRequest('part must be a part number');
    const res = await svc().editGraph(c.req.param('id'), { nodeId, field: body.field as GraphEditField, value: body.value, baseSha, ...(body.part !== undefined ? { part: body.part as number } : {}) }, sessionQuery(c));
    audit(c, 'workflow.graph.edit', `${c.req.param('id')} ${nodeId}.${body.field}`);
    return c.json(res);
  });

  // a new Agent, Parallel, Check, Approve or Ask node from the canvas's search, as a new statement in the script
  app.post('/api/workflows/:id/graph/insert', async (c) => {
    const body = await readJson<{ kind?: unknown; after?: unknown; baseSha?: unknown }>(c);
    const baseSha = optString(body.baseSha, 'baseSha', 100);
    const after = optString(body.after, 'after', 100);
    if (!baseSha) throw badRequest('baseSha is required');
    if (!INSERT_KINDS.includes(body.kind as InsertKind)) throw badRequest(`kind must be one of ${INSERT_KINDS.join(', ')}`);
    const res = await svc().insertGraph(c.req.param('id'), { kind: body.kind as InsertKind, baseSha, ...(after ? { after } : {}) }, sessionQuery(c));
    audit(c, 'workflow.graph.insert', `${c.req.param('id')} ${res.nodeId}`);
    return c.json(res);
  });

  // Delete in Canvas: a node's statement taken out of the script; undo is the restore route below
  app.post('/api/workflows/:id/graph/remove', async (c) => {
    const body = await readJson<{ nodeId?: unknown; baseSha?: unknown }>(c);
    const nodeId = optString(body.nodeId, 'nodeId', 100);
    const baseSha = optString(body.baseSha, 'baseSha', 100);
    if (!nodeId || !baseSha) throw badRequest('nodeId and baseSha are required');
    const res = await svc().removeGraph(c.req.param('id'), { nodeId, baseSha }, sessionQuery(c));
    audit(c, 'workflow.graph.remove', `${c.req.param('id')} ${nodeId}`);
    return c.json(res);
  });

  // undo and redo: put back a version of the script the hub wrote itself, if the file is still baseSha
  app.post('/api/workflows/:id/graph/restore', async (c) => {
    const body = await readJson<{ sha?: unknown; baseSha?: unknown }>(c);
    const sha = optString(body.sha, 'sha', 100);
    const baseSha = optString(body.baseSha, 'baseSha', 100);
    if (!sha || !baseSha) throw badRequest('sha and baseSha are required');
    const res = await svc().restoreGraph(c.req.param('id'), { sha, baseSha }, sessionQuery(c));
    audit(c, 'workflow.graph.restore', `${c.req.param('id')} ${sha.slice(0, 12)}`);
    return c.json(res);
  });

  // where the owner dragged the nodes, in the layout side file; the script is not touched
  app.put('/api/workflows/:id/graph/layout', async (c) => {
    const body = await readJson<{ nodes?: unknown }>(c);
    if (!body.nodes || typeof body.nodes !== 'object' || Array.isArray(body.nodes)) throw badRequest('nodes must be an object of { x, y } by node id');
    return c.json({ nodes: await svc().saveLayout(c.req.param('id'), body.nodes, sessionQuery(c)) });
  });

  // a built-in or plugin workflow copied into the caller's own folder, where the canvas can edit it
  app.post('/api/workflows/:id/copy', async (c) => {
    const detail = await svc().copyWorkflow(c.req.param('id'), sessionQuery(c));
    audit(c, 'workflow.copy', `${c.req.param('id')} to ${detail.path ?? detail.id}`);
    return c.json(detail, 201);
  });

  // saved launch presets for one workflow; the owner's phone reruns them
  app.get('/api/workflows/:id/presets', async (c) => c.json(await svc().listPresets(c.req.param('id'), accountOf(c))));

  app.post('/api/workflows/:id/presets', async (c) => {
    const body = await readJson<{ name?: unknown; args?: unknown }>(c);
    if (typeof body.name !== 'string' || !body.name.trim()) throw badRequest('name is required');
    if (body.args !== undefined && (typeof body.args !== 'object' || Array.isArray(body.args))) throw badRequest('args must be a JSON object');
    const preset = await svc().savePreset(c.req.param('id'), body.name.trim(), body.args, accountOf(c));
    audit(c, 'workflow.preset.save', `${preset.workflow}: ${preset.name}`);
    return c.json(preset, 201);
  });

  app.delete('/api/workflows/:id/presets/:presetId', async (c) => {
    await svc().deletePreset(c.req.param('id'), c.req.param('presetId'), accountOf(c));
    audit(c, 'workflow.preset.delete', `${c.req.param('id')}: ${c.req.param('presetId')}`);
    return c.body(null, 204);
  });
}
