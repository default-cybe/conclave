/**
 * The workflow runtime on the scripted engine: the script API, structured
 * output, budgets and caps, events. No paid calls.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { firstUserText, startTestEngine, type RequestBody, type Step, type TestEngine } from '../engine/harness';
import { afterToolResult, countRequests, hasTool, lastToolResult, lastUserText, runScript, svcOf, systemText, noHarnesses } from './helpers';

let t: TestEngine;
/** Per-test answers keyed by a word in the child's prompt. */
const answers = new Map<string, (body: RequestBody) => Step | number | undefined>();

beforeAll(async () => {
  t = await startTestEngine({
    script: [[{ text: 'fallback' }]],
    route: (body) => {
      const first = firstUserText(body);
      for (const [word, fn] of answers) if (first.includes(word)) return fn(body);
      const m = /say (\w+)/.exec(first);
      if (m) return [{ text: m[1] }];
      return undefined;
    },
    overrides: { limits: { maxRetries: 0, autoResume: true, fallbacks: {} } } as never,
  });
  noHarnesses(t.engine);
});
afterAll(async () => t?.close());

test('parallel turns a throwing thunk into null; pipeline drops an item that throws', async () => {
  const run = await runScript(
    t,
    `export const meta = { name: 'pp', description: 'parallel and pipeline' }
const p = await parallel([() => agent('say one'), () => { throw new Error('nope') }, () => agent('say two')])
const q = await pipeline(['a', 'b', 'c'], (x) => x.toUpperCase(), (prev, item, i) => { if (item === 'b') throw new Error('drop b'); return prev + i })
return { p, q }`,
  );
  expect(run.status).toBe('done');
  expect(run.result).toEqual({ p: ['one', null, 'two'], q: ['A0', null, 'C2'] });
  const logs = svcOf(t.engine).store.logs(run.id).map((l) => l.text);
  expect(logs.some((l) => l.includes('parallel item 1 failed: nope'))).toBe(true);
  expect(logs.some((l) => l.includes('pipeline item 1 dropped at stage 2'))).toBe(true);
});

test('agent() with a schema retries a bad StructuredOutput call and nudges a turn that ends without one', async () => {
  answers.set('structured-retry', (body) => {
    if (!hasTool(body, 'StructuredOutput')) return [{ text: 'no tool?' }];
    if (afterToolResult(body)) {
      const res = lastToolResult(body);
      if (res.includes('does not match')) return [{ tool: 'StructuredOutput', input: { count: 3, items: ['x'] } }];
      return [{ text: 'done' }];
    }
    // first try: count is a string and items is missing
    return [{ tool: 'StructuredOutput', input: { count: 'three' } }];
  });
  answers.set('structured-nudge', (body) => {
    if (afterToolResult(body)) return [{ text: 'done' }];
    if (lastUserText(body).includes('must go through the StructuredOutput tool')) return [{ tool: 'StructuredOutput', input: { count: 1, items: [] } }];
    return [{ text: 'I forgot the tool' }];
  });
  answers.set('structured-never', () => [{ text: 'never calling it' }]);
  const run = await runScript(
    t,
    `export const meta = { name: 'schema', description: 'structured output' }
const schema = { type: 'object', properties: { count: { type: 'integer' }, items: { type: 'array', items: { type: 'string' } } }, required: ['count', 'items'] }
const a = await agent('structured-retry', { schema })
const b = await agent('structured-nudge', { schema })
const c = await agent('structured-never', { schema })
let bad = null
try { await agent('x', { schema: { type: 'array' } }) } catch (e) { bad = e.message }
let bad2 = null
try { await agent('x', { schema: { type: 'object', properties: {}, required: ['missing'] } }) } catch (e) { bad2 = e.message }
return { a, b, c, bad, bad2 }`,
  );
  expect(run.status).toBe('done');
  const r = run.result as Record<string, unknown>;
  expect(r.a).toEqual({ count: 3, items: ["x"] });
  expect(r.b).toEqual({ count: 1, items: [] });
  expect(r.c).toBeNull();
  expect(String(r.bad)).toContain("schema root must be { type: 'object' }");
  expect(String(r.bad2)).toContain('required names properties it does not define: missing');
  // the rejected call listed each problem by path
  const retried = t.requests.find((x) => x.includes('structured-retry') && x.includes('$.count must be integer'));
  expect(retried).toBeDefined();
  expect(retried).toContain('$.items is required');
  const calls = svcOf(t.engine).store.calls(run.id);
  expect(calls.find((c) => c.prompt === 'structured-never')?.state).toBe('failed');
  expect(calls.find((c) => c.prompt === 'structured-never')?.error).toContain('no valid StructuredOutput');
});

test('a run whose every agent failed is failed, whatever its script returned; one that kept some is done', async () => {
  const head = `export const meta = { name: 'lost', description: 'agents that fail' }
const schema = { type: 'object', properties: { n: { type: 'integer' } }, required: ['n'] }
`;
  const lost = await runScript(t, `${head}return { built: await parallel([() => agent('structured-never', { schema }), () => agent('structured-never again', { schema })]) }`);
  expect(lost.status).toBe('failed');
  expect(lost.error).toContain('all 2 agents failed: no valid StructuredOutput');
  expect(lost.result).toEqual({ built: [null, null] });
  expect(svcOf(t.engine).resultText(lost)).toContain('Error: all 2 agents failed');
  // the script's own words never hide the reason
  expect(svcOf(t.engine).resultText({ ...lost, result: 'Error: no usable results' })).toContain('Error: all 2 agents failed');

  const some = await runScript(t, `${head}return { built: await parallel([() => agent('structured-never', { schema }), () => agent('say two')]) }`);
  expect([some.status, some.error]).toEqual(['done', undefined]);
  const none = await runScript(t, `export const meta = { name: 'quiet', description: 'no agents' }
return null`);
  expect(none.status).toBe('done');
});

test('the token budget is a hard ceiling: agent() throws once it is spent', async () => {
  const run = await runScript(
    t,
    `export const meta = { name: 'budget', description: 'budget stop' }
const got = []
let error = null
try {
  for (let i = 0; i < 20; i++) got.push(await agent('say b' + i))
} catch (e) { error = e.message }
return { n: got.length, error, total: budget.total, spent: budget.spent(), remaining: budget.remaining() }`,
    { budget: { tokens: 12 } },
  );
  const r = run.result as { n: number; error: string; total: number; spent: number; remaining: number };
  // each scripted reply spends 5 output tokens
  expect(r.n).toBe(3);
  expect(r.error).toStartWith('Workflow budget reached');
  expect(r.total).toBe(12);
  expect(r.spent).toBe(15);
  expect(r.remaining).toBe(0);
  expect(run.status).toBe('budget');
});

test('budget.total is null and remaining() Infinity without a target', async () => {
  const run = await runScript(t, `export const meta = { name: 'nobudget', description: 'x' }\nreturn { total: budget.total, inf: budget.remaining() === Infinity }`);
  expect(run.result).toEqual({ total: null, inf: true });
});

test('a new workflows.hubMax applies without a restart: a raise starts a waiting call', async () => {
  const hub = svcOf(t.engine).hubSemaphore;
  t.engine.config.update({ workflows: { hubMax: 1 } });
  try {
    const first = await hub.acquire();
    expect(hub.full).toBe(true);
    let started = false;
    const second = hub.acquire().then((r) => ((started = true), r));
    await Bun.sleep(0);
    expect(started).toBe(false);
    t.engine.config.update({ workflows: { hubMax: 2 } });
    (await second)();
    expect(started).toBe(true);
    first();
  } finally {
    t.engine.config.update({ workflows: { hubMax: null } } as never);
  }
  expect(hub.full).toBe(false);
});

test('the agent cap error starts with the text scan.js matches', async () => {
  t.engine.config.update({ workflows: { maxAgents: 3 } });
  try {
    const run = await runScript(
      t,
      `export const meta = { name: 'cap', description: 'agent cap' }
let error = null
let n = 0
try { for (;;) { await agent('say c' + n); n++ } } catch (e) { error = e.message }
return { n, error }`,
    );
    const r = run.result as { n: number; error: string };
    expect(r.n).toBe(3);
    expect(r.error).toStartWith('Workflow agent() call cap reached');
  } finally {
    t.engine.config.update({ workflows: {} });
  }
});

test('phases, logs and call events reach the bus; progress stays out of the replay buffer', async () => {
  const seen: string[] = [];
  const off = t.engine.bus.on((e) => {
    if (e.type.startsWith('workflow.')) seen.push(e.type);
  });
  const from = t.engine.bus.currentSeq;
  answers.set('use-a-tool', (body) => (afterToolResult(body) ? [{ text: 'listed' }] : [{ tool: 'Glob', input: { pattern: '*.md' } }]));
  const run = await runScript(
    t,
    `export const meta = { name: 'events', description: 'events', phases: [{ title: 'Find' }, { title: 'Check' }] }
phase('Find')
await agent('use-a-tool')
phase('Check')
console.log('checked', 2)
return 'ok'`,
  );
  off();
  expect(run.status).toBe('done');
  for (const type of ['workflow.run', 'workflow.phase', 'workflow.agent', 'workflow.log', 'workflow.progress']) expect(seen).toContain(type);
  const replay = t.engine.bus.since(from) ?? [];
  expect(replay.some((e) => e.type === 'workflow.progress')).toBe(false);
  expect(replay.some((e) => e.type === 'workflow.agent')).toBe(true);
  const detail = svcOf(t.engine).run(run.id);
  expect(detail.run.phaseIndex).toBe(1);
  expect(detail.calls[0].phase).toBe('Find');
  expect(detail.calls[0].lastTool).toContain('Glob');
  expect(detail.logs.map((l) => l.text)).toContain('checked 2');
});

test('workflow agents get the step note, no AskUserQuestion and no Workflow; effort reaches the request', async () => {
  let body: RequestBody | undefined;
  answers.set('inspect-me', (b) => {
    body = b;
    return [{ text: 'ok' }];
  });
  const run = await runScript(t, `export const meta = { name: 'inspect', description: 'x' }\nreturn await agent('inspect-me', { effort: 'xhigh' })`);
  expect(run.result).toBe('ok');
  expect(body).toBeDefined();
  expect(systemText(body!)).toContain('You are one step of a workflow');
  expect(hasTool(body!, 'AskUserQuestion')).toBe(false);
  expect(hasTool(body!, 'Workflow')).toBe(false);
  expect(hasTool(body!, 'WorkflowStatus')).toBe(false);
  expect(hasTool(body!, 'Task')).toBe(false);
  const child = svcOf(t.engine).store.calls(run.id)[0].childSessionId!;
  const s = t.engine.getSession(child)!;
  expect(s.tags).toEqual(['subagent', 'workflow']);
  expect((s.meta?.workflow as { effort?: string }).effort).toBe('xhigh');
});

test('conclave.tools: left out keeps the default tools, [] means none, a list means exactly that list', async () => {
  const seen = new Map<string, string[]>();
  for (const w of ['tools-omitted', 'tools-empty', 'tools-schema', 'tools-listed']) {
    answers.set(w, (b) => {
      if (!seen.has(w)) seen.set(w, (b.tools ?? []).map((x) => x.name));
      return w === 'tools-schema' ? (afterToolResult(b) ? [{ text: 'done' }] : [{ tool: 'StructuredOutput', input: { ok: true } }]) : [{ text: 'ok' }];
    });
  }
  const run = await runScript(
    t,
    `export const meta = { name: 'scoped', description: 'x', runtime: 'conclave' }
await agent('tools-omitted')
await agent('tools-empty', { conclave: { tools: [] } })
await agent('tools-schema', { schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] }, conclave: { tools: [] } })
let bad = null
try { await agent('x', { conclave: { tools: ['Read', 1] } }) } catch (e) { bad = e.message }
let bad2 = null
try { await agent('x', { conclave: { tools: 'Read' } }) } catch (e) { bad2 = e.message }
let bad3 = null
try { await agent('x', { conclave: { tools: null } }) } catch (e) { bad3 = e.message }
return { bad, bad2, bad3 }`,
  );
  expect(run.error).toBeUndefined();
  expect(run.status).toBe('done');
  expect(seen.get('tools-omitted')).toEqual(expect.arrayContaining(['Read', 'Bash', 'Edit']));
  // a request with no tools at all: the mock answers it as a chore, so look for it there
  expect(seen.has('tools-empty')).toBe(false);
  const empty = t.chores.find((c) => c.includes('tools-empty'));
  expect(empty).toBeDefined();
  expect(JSON.parse(empty!).tools ?? []).toEqual([]);
  expect(seen.get('tools-schema')).toEqual(['StructuredOutput']);
  // a second run: an earlier test leaves workflows.maxAgents at 3
  const listed = await runScript(t, `export const meta = { name: 'scoped2', description: 'x', runtime: 'conclave' }\nreturn await agent('tools-listed', { conclave: { tools: ['Read', 'Grep'] } })`);
  expect(listed.status).toBe('done');
  expect(seen.get('tools-listed')!.sort()).toEqual(['Grep', 'Read']);
  expect(run.result).toEqual({ bad: 'conclave.tools must be an array of tool names', bad2: 'conclave.tools must be an array of tool names', bad3: 'conclave.tools must be an array of tool names' });
});

test('a missing agentType falls back to general-purpose and the log says so', async () => {
  const run = await runScript(t, `export const meta = { name: 'fallback', description: 'x' }\nreturn await agent('say fine', { agentType: 'no-such-agent' })`);
  expect(run.result).toBe('fine');
  const logs = svcOf(t.engine).store.logs(run.id).map((l) => l.text);
  expect(logs.some((l) => l.includes('agent no-such-agent is not installed here'))).toBe(true);
});

test('nested workflow() shares the run; a second level throws', async () => {
  const svc = svcOf(t.engine);
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  mkdirSync(svc.registry.userDir, { recursive: true });
  writeFileSync(join(svc.registry.userDir, 'child-wf.js'), `export const meta = { name: 'child-wf', description: 'child' }
const x = await agent('say nested' + args.n)
let deeper = null
try { await workflow('child-wf', { n: 2 }) } catch (e) { deeper = e.message }
return { x, deeper }`);
  const run = await runScript(t, `export const meta = { name: 'parent-wf', description: 'parent' }\nreturn await workflow('child-wf', { n: 1 })`);
  expect(run.status).toBe('done');
  expect(run.result).toEqual({ x: 'nested1', deeper: 'workflow() nesting is one level only' });
  const calls = svc.store.calls(run.id);
  const wf = calls.find((c) => c.kind === 'workflow')!;
  expect(calls.find((c) => c.kind === 'agent')?.parentSeq).toBe(wf.seq);
});

test('the result of an inline run reaches the run row and the saved script path', async () => {
  const { value: run, requests } = await countRequests(t, () => runScript(t, `export const meta = { name: 'saved', description: 'x' }\nreturn 42`));
  expect(requests).toBe(0);
  expect(run.result).toBe(42);
  expect(run.scriptPath).toContain('/workflows/runs/');
});

test('an agent waiting on a tool approval shows as waiting, and stops waiting once it is answered', async () => {
  answers.set('write a note', (body) => (afterToolResult(body) ? [{ text: 'done' }] : [{ tool: 'Write', input: { file_path: `${t.cwd}/note.txt`, content: 'x\n' } }]));
  const seen: Array<{ lastTool: string; waiting?: 'approval' | false; callSeq: number }> = [];
  const off = t.engine.bus.on((e) => {
    if (e.type === 'workflow.progress' && e.waiting !== undefined) seen.push({ lastTool: e.lastTool, waiting: e.waiting, callSeq: e.callSeq });
  });
  try {
    const run = await runScript(t, `export const meta = { name: 'wait-approval', description: 'x' }
return await agent('write a note', { label: 'writer' })`);
    expect(run.status).toBe('done');
    // the harness denies the approval at once: waiting, then not
    expect(seen.map((s) => s.waiting)).toEqual(['approval', false]);
    // the call's number survives the event envelope, whose own seq counts events
    expect(seen.map((s) => s.callSeq)).toEqual([1, 1]);
    expect(seen[0].lastTool).toStartWith('needs approval: ');
    expect(seen[1].lastTool).not.toStartWith('needs approval: ');
  } finally {
    off();
    answers.delete('write a note');
  }
});
