/**
 * Journal and resume: a hub restart mid-run, a 100% cache hit, an edited
 * call that reruns only itself and what depends on it, a worktree branch
 * deleted before replay, and a call parked on a usage limit.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { firstUserText, startTestEngine, until, type RequestBody, type Step, type TestEngine } from '../engine/harness';
import { afterToolResult, countRequests, lastUserText, reopen, runScript, svcOf, workingDir, noHarnesses } from './helpers';
import { tempDir, cleanup } from '../extensions/_helpers';

let t: TestEngine;
const answers = new Map<string, (body: RequestBody) => Step | number | { status: number; error?: string } | undefined>();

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
    approve: 'allow',
    overrides: { limits: { maxRetries: 0, autoResume: true, fallbacks: {}, resumePrompt: 'The usage limit has reset. Continue where you left off.' } } as never,
  });
  noHarnesses(t.engine);
});
afterAll(async () => t?.close());

const THREE = `export const meta = { name: 'three', description: 'three calls' }
const a = await agent('say one')
const b = await agent('say two')
const c = await agent('slow three')
return [a, b, c]`;

test('a run the hub stopped mid-way resumes at the next boot from the journal, then replays 100% from cache', async () => {
  let slow = true;
  answers.set('slow three', () => (slow ? { blocks: [{ text: 'three' }], delayMs: 4000 } : [{ text: 'three' }]));
  const svc = svcOf(t.engine);
  const s = await t.engine.createSession({ cwd: t.cwd });
  const run = await svc.startRun({ script: THREE, sessionId: s.id });
  // wait until the third call is in flight: marked running and its request at the model, so it is not counted after the restart
  expect(await until(() => svc.live.get(run.id)?.calls.get(3)?.state === 'running', 10_000)).toBe(true);
  expect(await until(() => t.requests.some((x) => x.includes('slow three')), 10_000)).toBe(true);
  await t.engine.shutdown();
  // as after a crash: the row says running
  const row = svc.store.getRun(run.id)!;
  expect(row.status).toBe('interrupted');
  svc.store.updateRun({ ...row, status: 'running' });
  slow = false;

  const before = t.requests.length;
  const e2 = await reopen(t);
  try {
    const svc2 = svcOf(e2);
    expect(await until(() => svc2.store.getRun(run.id)?.status === 'done', 15_000)).toBe(true);
    const done = svc2.store.getRun(run.id)!;
    expect(done.result).toEqual(['one', 'two', 'three']);
    // only the interrupted call ran again
    const live = t.requests.slice(before);
    expect(live.filter((x) => x.includes('say one') || x.includes('say two')).length).toBe(0);
    expect(live.filter((x) => x.includes('slow three')).length).toBe(1);
    const states = svc2.store.calls(run.id).map((c) => c.state);
    expect(states).toEqual(['cached', 'cached', 'done']);
    expect(done.autoResumes).toBe(1);

    // the same script again: every call replays, no model requests
    const n = t.requests.length;
    await svc2.resume(run.id);
    expect(await until(() => svc2.store.getRun(run.id)?.status === 'done' && !svc2.live.has(run.id), 10_000)).toBe(true);
    expect(t.requests.length).toBe(n);
    expect(svc2.store.calls(run.id).every((c) => c.state === 'cached')).toBe(true);
    expect(svc2.store.getRun(run.id)!.result).toEqual(['one', 'two', 'three']);
  } finally {
    await e2.shutdown();
    // the harness engine was shut down above; give the harness a live one to close
    t.engine = await reopen(t);
  }
});

test('an edited call reruns only it and the calls that depend on its answer', async () => {
  const svc = svcOf(t.engine);
  const s = await t.engine.createSession({ cwd: t.cwd });
  const v1 = `export const meta = { name: 'deps', description: 'deps' }
const a = await agent('say alpha')
const b = await agent('say beta')
const c = await agent('say ' + a + 'x')
return [a, b, c]`;
  const r1 = await svc.wait((await svc.startRun({ script: v1, sessionId: s.id })).id);
  expect(r1.result).toEqual(['alpha', 'beta', 'alphax']);

  // edit b: a and c replay
  const v2 = v1.replace("say beta'", "say gamma'");
  const step2 = await countRequests(t, async () => svc.wait((await svc.startRun({ script: v2, sessionId: s.id, resumeFromRunId: r1.id })).id));
  expect(step2.value.result).toEqual(['alpha', 'gamma', 'alphax']);
  expect(step2.requests).toBe(1);
  expect(svc.store.calls(step2.value.id).map((c) => c.state)).toEqual(['cached', 'done', 'cached']);

  // edit a: a and c (which uses a's answer) run, b replays
  const v3 = v2.replace("say alpha'", "say delta'");
  const step3 = await countRequests(t, async () => svc.wait((await svc.startRun({ script: v3, sessionId: s.id, resumeFromRunId: step2.value.id })).id));
  expect(step3.value.result).toEqual(['delta', 'gamma', 'deltax']);
  expect(step3.requests).toBe(2);
  expect(svc.store.calls(step3.value.id).map((c) => c.state)).toEqual(['done', 'cached', 'done']);

  // rerun from call 2 of the first run: call 1 replays, 2 and 3 run
  const step4 = await countRequests(t, async () => {
    await svc.rerun(r1.id, 2);
    await until(() => svc.store.getRun(r1.id)?.status === 'done' && !svc.live.has(r1.id), 10_000);
    return svc.store.getRun(r1.id)!;
  });
  expect(step4.requests).toBe(2);
  expect(svc.store.calls(r1.id).map((c) => c.state)).toEqual(['cached', 'done', 'done']);
});

test('a worktree call replays only while its branch still exists', async () => {
  const repo = tempDir('conclave-wf-repo-');
  const home = tempDir('conclave-wf-home-');
  try {
    const git = (cmd: string) => Bun.spawnSync(['bash', '-c', `git -c user.name=t -c user.email=t@t ${cmd}`], { cwd: repo });
    git('init -q -b main');
    writeFileSync(join(repo, 'README.md'), 'hello\n');
    git('add -A');
    git('commit -q -m init');
    // worktrees go under this home instead of the real one
    (t.engine as unknown as { homeCache: Map<string, string> }).homeCache.set('local', home);
    answers.set('write a note', (body) => {
      if (afterToolResult(body)) return [{ text: 'wrote it' }];
      const cwd = workingDir(body)!;
      return [{ tool: 'Write', input: { file_path: join(cwd, 'note.txt'), content: 'from the worktree\n' } }];
    });
    const script = `export const meta = { name: 'wt', description: 'worktree' }
return await agent('write a note', { isolation: 'worktree' })`;
    const svc = svcOf(t.engine);
    const s = await t.engine.createSession({ cwd: repo, permissionMode: 'acceptEdits' });
    const r1 = await svc.wait((await svc.startRun({ script, sessionId: s.id })).id);
    expect(r1.status).toBe('done');
    const call = svc.store.calls(r1.id)[0];
    expect(call.worktreeState).toBe('kept');
    expect(call.worktreeBranch).toBe(`conclave/wf/${r1.id}/1`);
    expect(call.worktreePath).toStartWith(join(home, '.conclave', 'worktrees'));
    expect(git(`show ${call.worktreeBranch}:note.txt`).stdout.toString()).toBe('from the worktree\n');
    // the worktree folder is gone, the branch stays; the owner's tree is untouched
    expect(Bun.file(join(repo, 'note.txt')).size).toBe(0);

    const replay = await countRequests(t, async () => svc.wait((await svc.startRun({ script, sessionId: s.id, resumeFromRunId: r1.id })).id));
    expect(replay.requests).toBe(0);

    git(`branch -D ${call.worktreeBranch}`);
    const live = await countRequests(t, async () => svc.wait((await svc.startRun({ script, sessionId: s.id, resumeFromRunId: r1.id })).id));
    expect(live.requests).toBeGreaterThan(0);
    expect(svc.store.logs(live.value.id).some((l) => l.text.includes('is gone or moved'))).toBe(true);

    // the owner's diff of the kept branch
    const d = await svc.worktree(live.value.id, 1, 'diff');
    expect(d.output).toContain('from the worktree');
    const discard = await svc.worktree(live.value.id, 1, 'discard');
    expect(discard.state).toBe('discarded');
  } finally {
    (t.engine as unknown as { homeCache: Map<string, string> }).homeCache.delete('local');
    cleanup(repo, home);
  }
});

test('a usage limit parks the call; the run waits and goes on when the limit resets', async () => {
  let limited = true;
  answers.set('say limited', (body) => {
    if (limited) return { status: 429, error: 'usage limit reached, try again in 30m' };
    return lastUserText(body).includes('usage limit has reset') ? [{ text: 'limited-done' }] : [{ text: 'limited-done' }];
  });
  const svc = svcOf(t.engine);
  const s = await t.engine.createSession({ cwd: t.cwd });
  const run = await svc.startRun({ script: `export const meta = { name: 'park', description: 'park' }\nreturn await agent('say limited')`, sessionId: s.id });
  expect(await until(() => svc.live.get(run.id)?.row.status === 'waiting_reset', 10_000)).toBe(true);
  expect(svc.live.get(run.id)!.calls.get(1)!.state).toBe('parked');
  expect(t.engine.repos.jobs.pending('workflow.resume').length).toBeGreaterThan(0);
  limited = false;
  await svc.resume(run.id);
  const done = await svc.wait(run.id);
  expect(done.status).toBe('done');
  expect(done.result).toBe('limited-done');
});

test('a usage limit the engine does not resume itself fails the call instead of parking it', async () => {
  // no reset time known: the session stops (session/limits.ts), so the workflow must not invent one
  answers.set('say noreset', () => 429);
  const svc = svcOf(t.engine);
  const s = await t.engine.createSession({ cwd: t.cwd });
  const run = await svc.startRun({ script: `export const meta = { name: 'noreset', description: 'x' }\nreturn await agent('say noreset')`, sessionId: s.id });
  const done = await svc.wait(run.id);
  expect(done.result).toBeNull();
  const call = svc.store.calls(run.id)[0];
  expect(call.state).toBe('failed');
  expect(call.error).toContain('no automatic resume');
  expect(t.engine.repos.jobs.pending('workflow.resume').some((j) => (j.payload as { runId?: string }).runId === run.id)).toBe(false);
});

test('calls parked to different resets wake each at its own time', async () => {
  let open = false;
  answers.set('say soon', () => (open ? [{ text: 'soon' }] : { status: 429, error: 'usage limit reached, try again in 10m' }));
  answers.set('say later', () => (open ? [{ text: 'later' }] : { status: 429, error: 'usage limit reached, try again in 3h' }));
  const svc = svcOf(t.engine);
  const s = await t.engine.createSession({ cwd: t.cwd });
  const run = await svc.startRun({ script: `export const meta = { name: 'two-resets', description: 'x' }\nreturn await Promise.all([agent('say soon'), agent('say later')])`, sessionId: s.id });
  const live = svc.live.get(run.id)!;
  expect(await until(() => live.calls.get(1)?.state === 'parked' && live.calls.get(2)?.state === 'parked', 10_000)).toBe(true);
  const job = () => t.engine.repos.jobs.pending('workflow.resume').find((j) => (j.payload as { runId?: string }).runId === run.id);
  // one job, at the earlier reset
  const soonAt = job()!.runAt;
  expect(soonAt - Date.now()).toBeLessThan(11 * 60_000);
  open = true;
  // the job fires at the earlier reset: only that call runs, the job comes back for the other
  const realNow = Date.now;
  Date.now = () => soonAt;
  try {
    void (svc as unknown as { onResumeJob(id: string): Promise<void> }).onResumeJob(run.id);
  } finally {
    Date.now = realNow;
  }
  expect(await until(() => live.calls.get(1)?.state === 'done', 10_000)).toBe(true);
  expect(live.calls.get(2)!.state).toBe('parked');
  expect(live.row.status).toBe('waiting_reset');
  expect(job()!.runAt - Date.now()).toBeGreaterThan(2 * 3600_000);
  await svc.resume(run.id);
  const done = await svc.wait(run.id);
  expect(done.result).toEqual(['soon', 'later']);
});

test('a Pause while a call waits for its reset holds the call after the reset', async () => {
  let open = false;
  answers.set('say pausedreset', () => (open ? [{ text: 'pausedreset' }] : { status: 429, error: 'usage limit reached, try again in 10m' }));
  const svc = svcOf(t.engine);
  const s = await t.engine.createSession({ cwd: t.cwd });
  const run = await svc.startRun({ script: `export const meta = { name: 'pause-reset', description: 'x' }\nreturn await agent('say pausedreset')`, sessionId: s.id });
  const live = svc.live.get(run.id)!;
  expect(await until(() => live.calls.get(1)?.state === 'parked', 10_000)).toBe(true);
  svc.pause(run.id);
  open = true;
  const asked = () => t.requests.filter((x) => x.includes('say pausedreset')).length;
  const before = asked();
  const hubBefore = svc.hubSemaphore.inUse;
  // the reset job fires while the run is paused
  const realNow = Date.now;
  Date.now = () => realNow() + 3600_000;
  try {
    void (svc as unknown as { onResumeJob(id: string): Promise<void> }).onResumeJob(run.id);
  } finally {
    Date.now = realNow;
  }
  await Bun.sleep(600);
  expect(asked()).toBe(before);
  expect(live.calls.get(1)!.state).toBe('parked');
  // a paused call holds no hub slot, so it blocks no other run
  expect(svc.hubSemaphore.inUse).toBe(hubBefore);
  await svc.resume(run.id);
  const done = await svc.wait(run.id);
  expect(done.result).toBe('pausedreset');
});

test('a refused child is a failed call that a resume runs again, not a cached answer', async () => {
  let refuse = true;
  answers.set('say refused', () => (refuse ? { blocks: [{ text: 'partial' }], stop: 'refusal' } : [{ text: 'whole' }]));
  const svc = svcOf(t.engine);
  const s = await t.engine.createSession({ cwd: t.cwd });
  const script = `export const meta = { name: 'refuse', description: 'x' }\nreturn await agent('say refused')`;
  const r1 = await svc.wait((await svc.startRun({ script, sessionId: s.id })).id);
  // a failed call is null to the script; the journal keeps the partial text and does not call it a success
  expect(r1.result).toBeNull();
  const call = svc.store.calls(r1.id)[0];
  expect(call.state).toBe('failed');
  expect(call.error).toBe('incomplete: refusal');
  expect(String(call.result)).toContain('partial');
  refuse = false;
  const again = await countRequests(t, async () => svc.wait((await svc.startRun({ script, sessionId: s.id, resumeFromRunId: r1.id })).id));
  expect(again.requests).toBeGreaterThan(0);
  expect(again.value.result).toBe('whole');
  expect(svc.store.calls(again.value.id)[0].state).toBe('done');
});

test("a child stopped by its call's maxSteps is a failed call; one that gave a valid StructuredOutput is done", async () => {
  let n = 0;
  answers.set('busy capped', () => [{ tool: 'Bash', input: { command: `echo ${n++}`, description: 'x' } }]);
  answers.set('quick shaped', () => [{ tool: 'StructuredOutput', input: { a: 'x' } }]);
  const svc = svcOf(t.engine);
  const s = await t.engine.createSession({ cwd: t.cwd });
  const script = `export const meta = { name: 'capped', description: 'x' }
return [await agent('busy capped', { conclave: { maxSteps: 1 } }), await agent('quick shaped', { conclave: { maxSteps: 1 }, schema: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] } })]`;
  const r1 = await svc.wait((await svc.startRun({ script, sessionId: s.id })).id);
  expect(r1.result).toEqual([null, { a: 'x' }]);
  const [capped, shaped] = svc.store.calls(r1.id);
  expect(capped.state).toBe('failed');
  expect(capped.error).toBe('incomplete: step_limit');
  expect(shaped.state).toBe('done');
  // a resume runs the capped call again and replays the finished one
  const again = await svc.wait((await svc.startRun({ script, sessionId: s.id, resumeFromRunId: r1.id })).id);
  expect(svc.store.calls(again.id).map((c) => c.state)).toEqual(['failed', 'cached']);
});

test('a refused child with a schema fails without a repair turn', async () => {
  answers.set('refuse shaped', () => ({ blocks: [{ text: 'no' }], stop: 'refusal' }));
  const svc = svcOf(t.engine);
  const s = await t.engine.createSession({ cwd: t.cwd });
  const script = `export const meta = { name: 'refuse-shaped', description: 'x' }\nreturn await agent('refuse shaped', { schema: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] } })`;
  const r = await svc.wait((await svc.startRun({ script, sessionId: s.id })).id);
  expect(r.result).toBeNull();
  expect(svc.store.calls(r.id)[0].error).toBe('incomplete: refusal');
  expect(t.requests.filter((x) => x.includes('refuse shaped')).length).toBe(1);
});

test('calls parked on usage limits keep their own resets across a hub restart', async () => {
  answers.set('say rsoon', () => ({ status: 429, error: 'usage limit reached, try again in 10m' }));
  answers.set('say rlater', () => ({ status: 429, error: 'usage limit reached, try again in 3h' }));
  const svc = svcOf(t.engine);
  const s = await t.engine.createSession({ cwd: t.cwd });
  const run = await svc.startRun({ script: `export const meta = { name: 'restart-resets', description: 'x' }\nreturn await Promise.all([agent('say rsoon'), agent('say rlater')])`, sessionId: s.id });
  const live = svc.live.get(run.id)!;
  expect(await until(() => live.calls.get(1)?.state === 'parked' && live.calls.get(2)?.state === 'parked', 10_000)).toBe(true);
  const resets = [live.calls.get(1)!.parkedUntil!, live.calls.get(2)!.parkedUntil!];
  expect(resets[1] - resets[0]).toBeGreaterThan(2 * 3600_000);
  await t.engine.shutdown();
  const asked = () => t.requests.filter((x) => x.includes('say rsoon') || x.includes('say rlater')).length;
  const before = asked();
  const e2 = await reopen(t);
  try {
    const svc2 = svcOf(e2);
    // the run resumes at boot, and each call waits again for its own reset instead of asking now
    expect(await until(() => svc2.live.get(run.id)?.calls.get(2)?.state === 'parked', 10_000)).toBe(true);
    const live2 = svc2.live.get(run.id)!;
    expect(await until(() => live2.calls.get(1)?.state === 'parked', 10_000)).toBe(true);
    expect([live2.calls.get(1)!.parkedUntil, live2.calls.get(2)!.parkedUntil]).toEqual(resets);
    expect(asked()).toBe(before);
    expect(svc2.store.getRun(run.id)!.status).toBe('waiting_reset');
  } finally {
    await e2.shutdown();
    t.engine = await reopen(t);
  }
}, 30_000);

test('a StructuredOutput repair turn gets a short step cap, not a new full loop', async () => {
  let n = 0;
  answers.set('loopy repair', (body) => (lastUserText(body).includes('StructuredOutput') ? [{ tool: 'Bash', input: { command: `echo ${n++}`, description: 'x' } }] : [{ text: 'no tool call' }]));
  const svc = svcOf(t.engine);
  const s = await t.engine.createSession({ cwd: t.cwd });
  const script = `export const meta = { name: 'repair', description: 'x' }\nreturn await agent('loopy repair', { schema: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] } })`;
  const r = await countRequests(t, async () => svc.wait((await svc.startRun({ script, sessionId: s.id })).id));
  expect(r.value.result).toBeNull();
  // the first turn, then 4 repairs of at most 3 model calls each (plus the final-answer turn a cap allows)
  expect(t.requests.filter((x) => x.includes('loopy repair')).length).toBeLessThanOrEqual(1 + 4 * 4);
}, 30_000);

test('a StructuredOutput repair offers only that tool, also after a usage limit cut it', async () => {
  let n = 0;
  let limited = true;
  const offered: string[][] = [];
  answers.set('parked repair', (body) => {
    if (n++ === 0) return [{ text: 'no tool call' }];
    offered.push((body.tools ?? []).map((x) => x.name));
    if (limited) return { status: 429, error: 'usage limit reached, try again in 10m' };
    return [{ tool: 'StructuredOutput', input: { a: 'x' } }];
  });
  const svc = svcOf(t.engine);
  const s = await t.engine.createSession({ cwd: t.cwd });
  const script = `export const meta = { name: 'parked-repair', description: 'x' }\nreturn await agent('parked repair', { schema: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] } })`;
  const run = await svc.startRun({ script, sessionId: s.id });
  expect(await until(() => svc.live.get(run.id)?.calls.get(1)?.state === 'parked', 10_000)).toBe(true);
  limited = false;
  await svc.resume(run.id);
  const done = await svc.wait(run.id);
  expect(done.result).toEqual({ a: 'x' });
  expect(offered.length).toBe(2);
  for (const tools of offered) expect(tools).toEqual(['StructuredOutput']);
}, 30_000);

test('nine worktree calls with eight worktrees finish after their usage limits reset', async () => {
  const repo = tempDir('conclave-wf-repo9-');
  const home = tempDir('conclave-wf-home9-');
  const cfg = t.engine.config.get();
  try {
    const git = (cmd: string) => Bun.spawnSync(['bash', '-c', `git -c user.name=t -c user.email=t@t ${cmd}`], { cwd: repo });
    git('init -q -b main');
    writeFileSync(join(repo, 'README.md'), 'hello\n');
    git('add -A');
    git('commit -q -m init');
    (t.engine as unknown as { homeCache: Map<string, string> }).homeCache.set('local', home);
    // one call at a time: the ninth call must not hold the run's only slot while it waits for a worktree
    t.engine.config.update({ workflows: { ...(cfg.workflows ?? {}), concurrency: 1 } } as never);
    let limited = true;
    answers.set('iso call', (body) => (limited ? { status: 429, error: 'usage limit reached, try again in 10m' } : [{ text: `ok ${/iso call (\d+)/.exec(firstUserText(body))?.[1]}` }]));
    const svc = svcOf(t.engine);
    const s = await t.engine.createSession({ cwd: repo });
    const script = `export const meta = { name: 'nine', description: 'x' }\nreturn await Promise.all([1,2,3,4,5,6,7,8,9].map((i) => agent('iso call ' + i, { isolation: 'worktree' })))`;
    const run = await svc.startRun({ script, sessionId: s.id });
    const live = svc.live.get(run.id)!;
    const parked = () => [...live.calls.values()].filter((c) => c.state === 'parked').length;
    expect(await until(() => parked() === 8 && live.calls.size === 9, 20_000)).toBe(true);
    await Bun.sleep(200);
    limited = false;
    await svc.resume(run.id);
    expect(await until(() => svc.store.getRun(run.id)?.status === 'done', 20_000)).toBe(true);
    expect((svc.store.getRun(run.id)!.result as string[]).length).toBe(9);
  } finally {
    t.engine.config.update({ workflows: cfg.workflows } as never);
    (t.engine as unknown as { homeCache: Map<string, string> }).homeCache.delete('local');
    cleanup(repo, home);
  }
}, 60_000);

test('stop aborts in-flight children; skip makes a call null', async () => {
  answers.set('very slow', () => ({ blocks: [{ text: 'late' }], delayMs: 5000 }));
  const svc = svcOf(t.engine);
  const s = await t.engine.createSession({ cwd: t.cwd });
  const run = await svc.startRun({ script: `export const meta = { name: 'skip', description: 'skip' }\nconst a = await agent('very slow')\nreturn { a, b: await agent('say after') }`, sessionId: s.id });
  expect(await until(() => svc.live.get(run.id)?.calls.get(1)?.state === 'running', 10_000)).toBe(true);
  svc.skip(run.id, 1);
  const done = await svc.wait(run.id);
  expect(done.result).toEqual({ a: null, b: 'after' });
  expect(svc.store.calls(run.id)[0].state).toBe('skipped');

  const run2 = await svc.startRun({ script: `export const meta = { name: 'stop', description: 'stop' }\nreturn await agent('very slow')`, sessionId: s.id });
  expect(await until(() => svc.live.get(run2.id)?.calls.get(1)?.state === 'running', 10_000)).toBe(true);
  svc.stop(run2.id);
  const stopped = await svc.wait(run2.id);
  expect(stopped.status).toBe('stopped');
});

test('lib.ask and lib.approve are journaled; an unattended plan stops with the plan', async () => {
  const svc = svcOf(t.engine);
  const s = await t.engine.createSession({ cwd: t.cwd });
  // nobody is watching: ask takes the first option, approve ends the run with the plan
  const run = await svc.startRun(
    { script: `export const meta = { name: 'askplan', description: 'x', runtime: 'conclave' }\nconst pick = await lib.ask('Which?', ['first', 'second'])\nconst ok = await lib.approve('the plan')\nreturn { pick, ok }`, sessionId: s.id },
    { unattended: true },
  );
  const done = await svc.wait(run.id);
  expect(done.status).toBe('done');
  expect(done.result).toMatchObject({ approved: false, plan: 'the plan' });
  const calls = svc.store.calls(run.id);
  expect(calls[0].kind).toBe('ask');
  expect(calls[0].result).toBe('first');
});

test('lib.capture refuses a URL that is not http(s) before any browser starts', async () => {
  const svc = svcOf(t.engine);
  const s = await t.engine.createSession({ cwd: t.cwd });
  const script = `export const meta = { name: 'cap', description: 'x', runtime: 'conclave' }
try { await lib.capture('file:///etc/passwd') } catch (e) { return String(e.message) }
return 'captured'`;
  const done = await svc.wait((await svc.startRun({ script, sessionId: s.id })).id);
  expect(String(done.result)).toContain('only http and https');
  expect(svc.store.calls(done.id).length).toBe(0);
});

test('lib.exec runs read-only commands without asking and journals them by the code they ran on', async () => {
  const dir = tempDir('conclave-wf-exec-');
  try {
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'src', 'a.ts'), 'export const x = 1;\nexport const y = 2;\n');
    const svc = svcOf(t.engine);
    const s = await t.engine.createSession({ cwd: dir });
    const script = `export const meta = { name: 'exec', description: 'x', runtime: 'conclave' }
const r = await lib.exec('ls src')
const c = await lib.checkCitations([{ file: 'src/a.ts', line: 2, quote: 'export const y = 2;', title: 't' }, { file: 'src/a.ts', line: 1, quote: 'not in the file', title: 'u' }])
return { out: r.stdout.trim(), kept: c.kept.length, dropped: c.dropped }`;
    const before = t.approvals.length;
    const r1 = await svc.wait((await svc.startRun({ script, sessionId: s.id })).id);
    expect(r1.result).toEqual({ out: 'a.ts', kept: 1, dropped: 1 });
    expect(t.approvals.length).toBe(before);
    expect(svc.store.logs(r1.id).some((l) => l.text.includes('citation check dropped 1 of 2'))).toBe(true);
  } finally {
    cleanup(dir);
  }
});
