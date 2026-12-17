/**
 * Helper calls a tool makes through host.complete (Consult, WebFetch with a
 * prompt) count in the session's stats once, next to the main turn, so
 * session limits and workflow totals see them.
 */
import { expect, test } from 'bun:test';
import { EngineToolHost } from '../../src/engine/host';
import { startTestEngine } from './harness';

test('one helper call raises the session stats once; the main turn is not counted again', async () => {
  const t = await startTestEngine({
    script: [[{ text: 'hello' }]],
    chore: (_body, text) => (text.includes('HELPER') ? { blocks: [{ text: 'answer' }], usage: { input: 700, output: 30 } } : undefined),
  });
  try {
    const s = await t.engine.createSession({ title: 't', cwd: t.cwd });
    await t.run(s.id, 'hi');
    const before = t.engine.getSession(s.id)!.stats;
    // the main turn: 10 in, 5 out
    expect(before.inputTokens).toBe(10);
    expect(before.outputTokens).toBe(5);

    const host = new EngineToolHost(t.engine, t.engine.runnerFor(s.id));
    expect(await host.complete({ prompt: 'HELPER one', purpose: 'consult' })).toBe('answer');
    const after = t.engine.getSession(s.id)!.stats;
    expect(after.inputTokens).toBe(before.inputTokens + 700);
    expect(after.outputTokens).toBe(before.outputTokens + 30);

    // two helpers at once in the same session: each row once
    await Promise.all([host.complete({ prompt: 'HELPER a', purpose: 'consult' }), host.complete({ prompt: 'HELPER b', purpose: 'consult' })]);
    const both = t.engine.getSession(s.id)!.stats;
    expect(both.inputTokens).toBe(after.inputTokens + 1400);
    expect(both.outputTokens).toBe(after.outputTokens + 60);
  } finally {
    await t.close();
  }
}, 30_000);
