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
});
