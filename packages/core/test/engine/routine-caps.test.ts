/**
 * A capped routine run in the assistant home thread waits behind the owner's
 * turn: its time cap counts from its own turn's start, and reaching it stops
 * that turn alone, never the owner's.
 */
import { describe, expect, test } from 'bun:test';
import { startTestEngine, until } from './harness';

describe('routine caps in the home thread', () => {
  test("a queued capped routine does not stop the owner's long turn; it is capped after its own turn starts", async () => {
    // the owner's turn takes 4 s, longer than the routine's 1.2 s cap; the routine's own turn never finishes in time
    const t = await startTestEngine({ script: [{ blocks: [{ text: 'owner done' }], delayMs: 4_000 }, { blocks: [{ text: 'routine done' }], delayMs: 8_000 }] });
    try {
      const { engine } = t;
      const home = await engine.assistantHome('owner');
      await engine.send(home.id, { text: 'long question' });
      expect(await until(() => t.requests.length >= 1)).toBe(true);
      const r = engine.routines.create({ name: 'Capped', schedule: '30 7 * * *', prompt: 'Quick check.', sessionPolicy: 'home', notify: 'never', timeoutMin: 0.02 });
      const ran = engine.routines.runNow(r.id, 'schedule');
      const run = await ran;
      const texts = engine.getMessages(home.id).map((m) => JSON.stringify(m.content));
      // the owner's turn ran to its end, not cut by the routine's timer
      expect(texts.some((x) => x.includes('owner done'))).toBe(true);
      // the routine's turn started and was stopped by its own cap
      expect(t.requests.length).toBe(2);
      expect(run.status).toBe('error');
      expect(run.error).toContain('Stopped after 0.02 min');
      expect(texts.some((x) => x.includes('routine done'))).toBe(false);
    } finally {
      await t.close();
    }
  }, 30_000);

  test("a capped routine reusing its session stops only its own turn: the owner's turns before and after it go on", async () => {
    // owner's turn (4 s), the routine's (never in time), then the owner's next turn
    const t = await startTestEngine({
      script: [{ blocks: [{ text: 'owner done' }], delayMs: 4_000 }, { blocks: [{ text: 'routine done' }], delayMs: 8_000 }, [{ text: 'owner after' }]],
    });
    try {
      const { engine } = t;
      const s = await engine.createSession({ title: 'Reused', cwd: t.cwd });
      const r = engine.routines.create({ name: 'Capped', schedule: '30 7 * * *', prompt: 'Quick check.', sessionPolicy: 'reuse', notify: 'never', timeoutMin: 0.02 });
      engine.repos.routines.upsert({ ...engine.repos.routines.get(r.id)!, sessionId: s.id });
      await engine.send(s.id, { text: 'long question' });
      expect(await until(() => t.requests.length >= 1)).toBe(true);
      const ran = engine.routines.runNow(r.id, 'schedule');
      // the owner's next message waits behind the routine's turn
      await Bun.sleep(200);
      await engine.send(s.id, { text: 'next question' });
      const run = await ran;
      expect(run.status).toBe('error');
      expect(run.error).toContain('Stopped after 0.02 min');
      expect(await until(() => engine.getMessages(s.id).some((m) => JSON.stringify(m.content).includes('owner after')))).toBe(true);
      const texts = engine.getMessages(s.id).map((m) => JSON.stringify(m.content));
      expect(texts.some((x) => x.includes('owner done'))).toBe(true);
      expect(texts.some((x) => x.includes('routine done'))).toBe(false);
    } finally {
      await t.close();
    }
  }, 30_000);
});
