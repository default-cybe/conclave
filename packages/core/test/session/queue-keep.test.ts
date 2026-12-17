/**
 * No waiting message is lost (docs/design/CHAT-AND-MOTION.md 2.11): a turn
 * that fails runs the next one, Stop holds what waits until the owner sends
 * or removes it, and a hub restart keeps the list, in its order.
 */
import { describe, expect, test } from 'bun:test';
import { createEngine } from '../../src/engine';
import { QUEUE_KEY } from '../../src/session/runner';
import { startTestEngine, until, type Step, type TestEngine } from '../engine/harness';

const userTexts = (t: Pick<TestEngine, 'engine'>, id: string) =>
  t.engine
    .getMessages(id)
    .filter((m) => m.role === 'user' && m.content.some((b) => b.type === 'text' && !b.text.startsWith('<system-reminder>')))
    .map((m) => (m.content.find((b) => b.type === 'text' && !b.text.startsWith('<system-reminder>')) as { text: string }).text);

const slow = (text: string, delayMs = 1_000): Step => ({ blocks: [{ text }], delayMs });

async function startTurn(t: TestEngine, id: string) {
  await t.engine.send(id, { text: 'first' });
  expect(await until(() => t.engine.getSession(id)?.status === 'running' && t.requests.length >= 1)).toBe(true);
}

describe('waiting messages are kept', () => {
  test('a turn that fails leaves the queue whole: the next ones run, in order', async () => {
    let n = 0;
    // the first model call takes a while and then fails (400): a failed turn; the queued turns answer ok
    const t = await startTestEngine({ script: [[{ text: 'ok' }]], route: () => (++n === 1 ? { status: 400, error: 'scripted failure', delayMs: 800 } : undefined) });
    try {
      const s = await t.engine.createSession({ title: 'Fail', cwd: t.cwd });
      await startTurn(t, s.id);
      for (const text of ['a', 'b', 'c']) await t.engine.send(s.id, { text });
      await t.engine.runnerFor(s.id).waitIdle();
      // each ran as its own turn after the failed one
      expect(n).toBe(4);
      expect(userTexts(t, s.id)).toEqual(['first', 'a', 'b', 'c']);
      expect(t.engine.queue(s.id)).toEqual([]);
      expect(t.engine.repos.kv.keys(QUEUE_KEY)).toEqual([]);
    } finally {
      await t.close();
    }
  });

  test('Stop holds what waits; Send runs one, the x removes another', async () => {
    const t = await startTestEngine({ script: [slow('one', 1_500), [{ text: 'two' }]] });
    try {
      const s = await t.engine.createSession({ title: 'Stop', cwd: t.cwd });
      await startTurn(t, s.id);
      const a = await t.engine.send(s.id, { text: 'a' });
      const st = await t.engine.send(s.id, { text: 'steer', whenBusy: 'steer' });
      const b = await t.engine.send(s.id, { text: 'b' });
      t.engine.abort(s.id);
      await t.engine.runnerFor(s.id).waitIdle();
      // nothing ran, nothing is gone: all held, steering first as it would have joined first
      expect(userTexts(t, s.id)).toEqual(['first']);
      expect(t.engine.queue(s.id).map((q) => [q.id, q.held, q.whenBusy])).toEqual([
        [st.pendingId, true, 'queue'],
        [a.pendingId, true, 'queue'],
        [b.pendingId, true, 'queue'],
      ]);
      expect(t.engine.repos.kv.get<unknown[]>(QUEUE_KEY + s.id, [])).toHaveLength(3);
      t.engine.unqueue(s.id, st.pendingId!);
      t.engine.sendQueued(s.id, b.pendingId!);
      expect(await until(() => userTexts(t, s.id).length === 2)).toBe(true);
      await t.engine.runnerFor(s.id).waitIdle();
      expect(userTexts(t, s.id)).toEqual(['first', 'b']);
      // a stays held and listed until the owner sends or removes it
      expect(t.engine.queue(s.id).map((q) => [q.id, q.held])).toEqual([[a.pendingId, true]]);
      expect(() => t.engine.sendQueued(s.id, 'q_nothing')).toThrow('not waiting');
    } finally {
      await t.close();
    }
  });

  test('/btw answers from the transcript with one tool-less call, and changes neither the transcript nor the queue', async () => {
    const asked: string[] = [];
    const t = await startTestEngine({
      script: [slow('one', 1_200)],
      chore: (_body, text) => (text.includes('Side question') ? (asked.push(text), [{ text: 'it is about zq-topic' }]) : undefined),
    });
    try {
      const s = await t.engine.createSession({ title: 'Btw', cwd: t.cwd });
      await t.engine.send(s.id, { text: 'first about zq-topic' });
      expect(await until(() => t.requests.length >= 1)).toBe(true);
      const before = t.engine.getMessages(s.id).map((m) => m.id);
      expect(await t.engine.btw(s.id, 'what is this about?')).toEqual({ answer: 'it is about zq-topic' });
      expect(asked).toHaveLength(1);
      // the session's recent context went with it, and no tools
      expect(asked[0]).toContain('first about zq-topic');
      expect(JSON.parse(asked[0]).tools).toBeUndefined();
      expect(t.engine.getMessages(s.id).map((m) => m.id)).toEqual(before);
      expect(t.engine.queue(s.id)).toEqual([]);
      await t.engine.runnerFor(s.id).waitIdle();
      // the running turn never saw it
      expect(t.requests.some((r) => r.includes('what is this about?'))).toBe(false);
      await expect(t.engine.btw(s.id, '  ')).rejects.toThrow('Ask a question');
    } finally {
      await t.close();
    }
  });

  test('a send whose queue write fails is not acknowledged and does not wait', async () => {
    const t = await startTestEngine({ script: [slow('one'), [{ text: 'ok' }]] });
    try {
      const s = await t.engine.createSession({ title: 'Kv', cwd: t.cwd });
      await startTurn(t, s.id);
      const kv = t.engine.repos.kv;
      const set = kv.set.bind(kv);
      kv.set = () => {
        throw new Error('disk full');
      };
      await expect(t.engine.send(s.id, { text: 'lost?' })).rejects.toThrow('Nothing was queued');
      kv.set = set;
      expect(t.engine.queue(s.id)).toEqual([]);
      await t.engine.runnerFor(s.id).waitIdle();
      expect(userTexts(t, s.id)).toEqual(['first']);
    } finally {
      await t.close();
    }
  });

  test('a waiting message joins the transcript and leaves the stored queue together: a failed removal keeps it out of the transcript, held', async () => {
    const t = await startTestEngine({ script: [slow('one'), [{ text: 'ok' }]] });
    try {
      const s = await t.engine.createSession({ title: 'Handoff', cwd: t.cwd });
      await startTurn(t, s.id);
      const a = await t.engine.send(s.id, { text: 'a' });
      const kv = t.engine.repos.kv;
      const del = kv.delete.bind(kv);
      // the write that takes a off the stored queue fails once
      let failed = false;
      kv.delete = (key: string) => {
        if (key === QUEUE_KEY + s.id && !failed) {
          failed = true;
          throw new Error('disk full');
        }
        del(key);
      };
      await t.engine.runnerFor(s.id).waitIdle();
      kv.delete = del;
      expect(failed).toBe(true);
      // not stored as a message while it still waits stored: a restart cannot run it twice
      expect(userTexts(t, s.id)).toEqual(['first']);
      expect(t.engine.queue(s.id).map((q) => [q.id, q.held])).toEqual([[a.pendingId, true]]);
      expect(kv.get<unknown[]>(QUEUE_KEY + s.id, [])).toHaveLength(1);
    } finally {
      await t.close();
    }
  });

  test('a turn parked for a usage limit keeps its place: what was sent meanwhile runs after the continuation', async () => {
    const t = await startTestEngine({ script: [slow('one'), [{ text: 'ok' }]] });
    try {
      const s = await t.engine.createSession({ title: 'Parked', cwd: t.cwd });
      await startTurn(t, s.id);
      await t.engine.send(s.id, { text: 'second' });
      // the running turn hits a limit with nothing to fall back to (session/limits.ts handleLimit)
      t.engine.parkForReset(s.id, Date.now() + 3_600_000);
      await t.engine.runnerFor(s.id).waitIdle();
      expect(userTexts(t, s.id)).toEqual(['first']);
      expect(t.engine.getSession(s.id)?.status).toBe('waiting_reset');
      expect(t.engine.queue(s.id).map((q) => q.text)).toEqual(['second']);
      // the reset job continues the parked turn first
      const { resumeAfterReset } = await import('../../src/session/limits');
      await resumeAfterReset(t.engine, { sessionId: s.id });
      await t.engine.runnerFor(s.id).waitIdle();
      expect(userTexts(t, s.id)).toEqual(['first', t.engine.config.get().limits.resumePrompt, 'second']);
    } finally {
      await t.close();
    }
  });

  test('an automatic input that arrives after a turn parked waits for the continuation; an owner send behind the backlog is stored and wakes it', async () => {
    const t = await startTestEngine({ script: [slow('one'), [{ text: 'ok' }]] });
    try {
      const s = await t.engine.createSession({ title: 'Parked2', cwd: t.cwd });
      await startTurn(t, s.id);
      await t.engine.send(s.id, { text: 'second' });
      t.engine.parkForReset(s.id, Date.now() + 3_600_000);
      const runner = t.engine.runnerFor(s.id);
      await runner.waitIdle();
      // a routine's turn arrives while parked: it does not start a drain that runs the backlog
      expect(await runner.enqueue({ text: 'routine' }, { auto: true })).toEqual({ queued: true });
      await Bun.sleep(200);
      expect(userTexts(t, s.id)).toEqual(['first']);
      expect(t.engine.getSession(s.id)?.status).toBe('waiting_reset');
      // the owner sends behind the backlog: queued and stored, and it wakes the session in order
      const r = await t.engine.send(s.id, { text: 'third' });
      expect(r.queued).toBe(true);
      expect(t.engine.repos.kv.get<Array<{ pending: { id: string } }>>(QUEUE_KEY + s.id, []).map((x) => x.pending.id)).toContain(r.pendingId!);
      expect(await until(() => userTexts(t, s.id).length === 4)).toBe(true);
      await runner.waitIdle();
      expect(userTexts(t, s.id)).toEqual(['first', 'second', 'routine', 'third']);
    } finally {
      await t.close();
    }
  });

  test('removing a waiting message whose stored queue write fails keeps it waiting and says so', async () => {
    const t = await startTestEngine({ script: [slow('one'), [{ text: 'ok' }]] });
    try {
      const s = await t.engine.createSession({ title: 'Unq', cwd: t.cwd });
      await startTurn(t, s.id);
      const a = await t.engine.send(s.id, { text: 'a' });
      const kv = t.engine.repos.kv;
      const del = kv.delete.bind(kv);
      kv.delete = () => {
        throw new Error('disk full');
      };
      expect(() => t.engine.unqueue(s.id, a.pendingId!)).toThrow('still waits');
      kv.delete = del;
      expect(t.engine.queue(s.id).map((q) => q.id)).toEqual([a.pendingId!]);
      await t.engine.runnerFor(s.id).waitIdle();
      expect(userTexts(t, s.id)).toEqual(['first', 'a']);
    } finally {
      await t.close();
    }
  });

  test('steering joins the transcript and leaves the stored queue together: a failed write stores neither', async () => {
    const t = await startTestEngine({ script: [{ blocks: [{ tool: 'Read', input: { file_path: '/etc/hostname' } }], delayMs: 800 }, [{ text: 'one' }], [{ text: 'ok' }]] });
    try {
      const s = await t.engine.createSession({ title: 'Steer', cwd: t.cwd });
      await t.engine.send(s.id, { text: 'first' });
      expect(await until(() => t.requests.length >= 1)).toBe(true);
      const st = await t.engine.send(s.id, { text: 'steer', whenBusy: 'steer' });
      const kv = t.engine.repos.kv;
      const del = kv.delete.bind(kv);
      let failed = false;
      kv.delete = (key: string) => {
        if (key === QUEUE_KEY + s.id && !failed) {
          failed = true;
          throw new Error('disk full');
        }
        del(key);
      };
      await t.engine.runnerFor(s.id).waitIdle();
      kv.delete = del;
      expect(failed).toBe(true);
      // never in the transcript while still stored as waiting: no replay after a restart
      const steered = t.engine.getMessages(s.id).filter((m) => (m.meta?.pendingIds as string[] | undefined)?.includes(st.pendingId!));
      const stored = kv.get<Array<{ pending: { id: string } }>>(QUEUE_KEY + s.id, []).map((x) => x.pending.id);
      expect(steered.length > 0 && stored.includes(st.pendingId!)).toBe(false);
      expect(steered.length + (stored.includes(st.pendingId!) ? 1 : 0)).toBe(1);
    } finally {
      await t.close();
    }
  });

  test('a stored entry already in the transcript (from before the handoff was one transaction) does not run again after a restart', async () => {
    const t = await startTestEngine({ script: [[{ text: 'ok' }]] });
    try {
      const s = await t.engine.createSession({ title: 'Legacy', cwd: t.cwd });
      t.engine.addMessage(s.id, { role: 'user', kind: 'normal', content: [{ type: 'text', text: 'a' }], meta: { pendingIds: ['q_legacy1'] } });
      t.engine.runnerFor(s.id).restore([
        { input: { text: 'a' }, pending: { id: 'q_legacy1', text: 'a', at: 1, whenBusy: 'queue' } },
        { input: { text: 'b' }, pending: { id: 'q_legacy2', text: 'b', at: 2, whenBusy: 'queue' } },
      ]);
      await t.engine.runnerFor(s.id).waitIdle();
      expect(userTexts(t, s.id)).toEqual(['a', 'b']);
    } finally {
      await t.close();
    }
  });

  test('a send refused because its queue write failed keeps its upload, so the same upload sends again', async () => {
    const t = await startTestEngine({ script: [slow('one'), [{ text: 'ok' }]] });
    try {
      const { putUpload, getUpload } = await import('../../src/attachments/uploads');
      const home = t.engine.config.paths.home;
      const s = await t.engine.createSession({ title: 'Up', cwd: t.cwd });
      await startTurn(t, s.id);
      const up = await putUpload(home, undefined, { name: 'note.txt', mediaType: 'text/plain', body: new Blob(['hello']).stream(), max: 100 });
      const kv = t.engine.repos.kv;
      const set = kv.set.bind(kv);
      kv.set = () => {
        throw new Error('disk full');
      };
      await expect(t.engine.send(s.id, { text: 'file', attachments: [{ uploadId: up.id, name: 'note.txt', mediaType: 'text/plain' }] })).rejects.toThrow('Nothing was queued');
      kv.set = set;
      expect(getUpload(home, undefined, up.id)).toBeDefined();
      const r = await t.engine.send(s.id, { text: 'file', attachments: [{ uploadId: up.id, name: 'note.txt', mediaType: 'text/plain' }] });
      expect(r.queued).toBe(true);
      expect(getUpload(home, undefined, up.id)).toBeUndefined();
    } finally {
      await t.close();
    }
  });

  test('a hub restart keeps the queue: the new engine lists it and runs it in order', async () => {
    const t = await startTestEngine({ script: [slow('one', 1_500), [{ text: 'ok' }]] });
    let next: Awaited<ReturnType<typeof createEngine>> | undefined;
    try {
      const s = await t.engine.createSession({ title: 'Restart', cwd: t.cwd });
      await startTurn(t, s.id);
      const ids = [];
      for (const text of ['a', 'b', 'c']) ids.push((await t.engine.send(s.id, { text })).pendingId);
      const cfg = t.engine.config.get();
      await t.engine.shutdown();
      expect(t.engine.repos.kv.get<unknown[]>(QUEUE_KEY + s.id, [])).toHaveLength(3);

      next = await createEngine({
        home: t.home,
        noBackground: true,
        version: 'test',
        overrides: {
          defaultModel: cfg.defaultModel,
          smallModel: cfg.smallModel,
          providers: cfg.providers,
          permissions: cfg.permissions,
          memory: cfg.memory,
          models: cfg.models,
        } as never,
      });
      // listed at once after boot, in send order, none held
      expect(next.queue(s.id).map((q) => [q.id, q.held])).toEqual(ids.map((id) => [id, undefined]));
      await next.runnerFor(s.id).waitIdle();
      expect(userTexts({ engine: next }, s.id)).toEqual(['first', 'a', 'b', 'c']);
      // each took its bubble's place
      expect(next.getMessages(s.id).flatMap((m) => (m.meta?.pendingIds as string[] | undefined) ?? [])).toEqual(ids as string[]);
      expect(next.queue(s.id)).toEqual([]);
      expect(next.repos.kv.keys(QUEUE_KEY)).toEqual([]);
    } finally {
      await next?.shutdown();
      await t.close();
    }
  });
});
