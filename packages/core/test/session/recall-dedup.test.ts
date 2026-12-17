/**
 * Recalled memories go in once per active history (session/runner.ts): the
 * same question twice does not inject the same facts again, an edited fact
 * is shown again.
 *
 *   bun test packages/core/test/session/recall-dedup.test.ts
 */
import { afterEach, expect, test } from 'bun:test';
import { startTestEngine, type TestEngine } from '../engine/harness';

let t: TestEngine | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

test('the same question twice injects nothing new; an edit shows the fact again', async () => {
  t = await startTestEngine({ script: [[{ text: 'ok' }]], overrides: { memory: { enabled: true, autoExtract: false, autoInject: true, injectLimit: 5 } } as never });
  const { engine } = t;
  const fact = await engine.memory.save({ content: 'The owner keeps the zebra router in the attic.', kind: 'fact' } as never);
  const s = await engine.createSession({ kind: 'chat', title: 'x' } as never);
  const injected = async (text: string) => {
    const from = t!.requests.length;
    await t!.run(s.id, text);
    const last = engine.repos.messages.list(s.id).filter((m) => m.role === 'user').at(-1);
    return { sent: t!.requests.slice(from).join('\n').split('Relevant memories (from earlier sessions').length - 1, meta: last?.meta?.recalled };
  };
  const first = await injected('where is the zebra router');
  expect(first.meta).toEqual([fact.id]);
  const second = await injected('where is the zebra router');
  expect(second.meta).toBeUndefined();
  // the first injection is still in the history the request carries, only once
  expect(second.sent).toBe(1);
  await engine.memory.update(fact.id, { content: 'The owner keeps the zebra router in the garage now.' });
  expect((await injected('where is the zebra router')).meta).toEqual([fact.id]);
}, 60_000);
