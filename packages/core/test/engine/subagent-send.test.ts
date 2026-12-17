/**
 * A subagent's direct run is its session's one writer: a message sent to the
 * child while that run streams waits, and runs as the next turn after it.
 */
import { describe, expect, test } from 'bun:test';
import { firstUserText, startTestEngine, until } from './harness';

const isChild = (body: { messages?: unknown[] }) => firstUserText(body).includes('CHILD-A');

describe('a send to a running subagent', () => {
  test('waits for its direct run, then runs after it: no second loop, no interleaved messages', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let childCalls = 0;
    const t = await startTestEngine({
      script: [[{ tool: 'Task', input: { description: 'job', prompt: 'CHILD-A: look around', subagent_type: 'general-purpose', run_in_background: true } }], [{ text: 'started' }]],
      // the child's first stream waits for the gate; later child calls answer at once
      route: (body) => (isChild(body) ? (++childCalls === 1 ? { blocks: [{ text: 'child first' }], gate } : [{ text: 'child second' }]) : undefined),
    });
    try {
      const s = await t.engine.createSession({ title: 'parent', cwd: t.cwd, agent: 'general-purpose' });
      await t.run(s.id, 'start a job');
      const child = () => t.engine.listSessions({ parentId: s.id })[0];
      expect(await until(() => childCalls === 1)).toBe(true);
      const r = await t.engine.send(child().id, { text: 'and also this' });
      expect(r.queued).toBe(true);
      await Bun.sleep(300);
      // no second stream on the same transcript while the first is open
      expect(childCalls).toBe(1);
      release();
      expect(await until(() => childCalls === 2 && t.engine.getSession(child().id)?.status === 'idle')).toBe(true);
      await t.engine.runnerFor(child().id).waitIdle();
      const kinds = t.engine
        .getMessages(child().id)
        .filter((m) => m.kind === 'normal')
        .map((m) => `${m.role}:${JSON.stringify(m.content).match(/CHILD-A|child first|and also this|child second/)?.[0]}`);
      expect(kinds).toEqual(['user:CHILD-A', 'assistant:child first', 'user:and also this', 'assistant:child second']);
    } finally {
      await t.close();
    }
  }, 30_000);

  test('a send queued during a direct run is not taken as its steering: the run answers its own prompt first', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let childCalls = 0;
    const t = await startTestEngine({
      script: [[{ text: 'idle' }]],
      // the child's first response calls Read and waits for the gate; later calls answer at once
      route: (body) =>
        isChild(body) ? (++childCalls === 1 ? { blocks: [{ tool: 'Read', input: { file_path: '/etc/hostname' } }], gate } : [{ text: childCalls === 2 ? 'child first' : 'child second' }]) : undefined,
    });
    try {
      const parent = await t.engine.createSession({ title: 'parent', cwd: t.cwd, agent: 'general-purpose' });
      const child = await t.engine.createSession({ title: 'child', cwd: t.cwd, agent: 'general-purpose', parentId: parent.id });
      const { continueSubagent } = await import('../../src/engine/subagent');
      const run = continueSubagent(t.engine, child.id, 'CHILD-A: look around');
      expect(await until(() => childCalls === 1)).toBe(true);
      expect((await t.engine.send(child.id, { text: 'and also this' })).queued).toBe(true);
      release();
      const r = await run;
      // the caller gets the answer to its own prompt, not one that also took the follow-up in
      expect(r.text).toBe('child first');
      await t.engine.runnerFor(child.id).waitIdle();
      expect(await until(() => childCalls === 3)).toBe(true);
      const steered = t.engine.getMessages(child.id).filter((m) => m.meta?.whenBusy === 'steer');
      expect(steered).toEqual([]);
    } finally {
      await t.close();
    }
  }, 30_000);

  test('a direct run that starts while a queued turn runs on the child waits for that turn', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let open = 0;
    let most = 0;
    let childCalls = 0;
    const t = await startTestEngine({
      script: [[{ text: 'idle' }]],
      route: (body) => {
        if (!JSON.stringify(body.messages ?? []).includes('CHILD-B')) return undefined;
        childCalls++;
        return childCalls === 1 ? { blocks: [{ text: 'queued turn done' }], gate } : [{ text: 'direct done' }];
      },
    });
    try {
      const parent = await t.engine.createSession({ title: 'parent', cwd: t.cwd, agent: 'general-purpose' });
      const child = await t.engine.createSession({ title: 'child', cwd: t.cwd, agent: 'general-purpose', parentId: parent.id });
      const runner = t.engine.runnerFor(child.id);
      const wrap = runner.agentLoop.bind(runner);
      runner.agentLoop = async (...args) => {
        most = Math.max(most, ++open);
        try {
          return await wrap(...args);
        } finally {
          open--;
        }
      };
      // the owner's send starts a queued turn on the child; then a TaskContinue-style direct run arrives
      await t.engine.send(child.id, { text: 'CHILD-B: owner asks' });
      expect(await until(() => childCalls === 1)).toBe(true);
      const { continueSubagent } = await import('../../src/engine/subagent');
      const run = continueSubagent(t.engine, child.id, 'CHILD-B: continue');
      await Bun.sleep(300);
      expect(childCalls).toBe(1);
      release();
      const r = await run;
      expect(r.text).toBe('direct done');
      expect(most).toBe(1);
    } finally {
      await t.close();
    }
  }, 30_000);
});
