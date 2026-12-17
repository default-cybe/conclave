/**
 * Recalled memories go in once per active history (session/runner.ts): the
 * same question twice does not inject the same facts again, an edited fact
 * is shown again.
 *
 *   bun test packages/core/test/session/recall-dedup.test.ts
 */
import { afterEach, expect, test } from 'bun:test';
import { startTestEngine, type TestEngine } from '../engine/harness';
import { SUMMARY_HEADINGS } from '../../src/session/prompt';
import type { HarnessTurnOptions } from '../../src/acp/types';
import type { MemoryHit } from '../../src/types';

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

const hit = (id: string, content: string, updatedAt = 1): MemoryHit => ({ id, scope: 'global', kind: 'fact', content, tags: [], importance: 0.5, createdAt: 1, updatedAt, useCount: 0, score: 1 }) as MemoryHit;
const lastUser = (t: TestEngine, id: string) => t.engine.repos.messages.list(id).filter((m) => m.role === 'user' && m.kind === 'normal').at(-1)!;

test('an unchanged external note is not shown again; an edited one is', async () => {
  t = await startTestEngine({ script: [[{ text: 'ok' }]], overrides: { memory: { enabled: true, autoExtract: false, autoInject: true, injectLimit: 5 } } as never });
  let note = 'The zebra router sits in the attic.';
  // an external hit carries the lookup time as updatedAt (memory/store.ts rank)
  t.engine.memory.recall = async () => [hit('ext:notes:router', note, Date.now())];
  const s = await t.engine.createSession({ kind: 'chat', title: 'x' } as never);
  await t.run(s.id, 'where is the zebra router');
  expect(lastUser(t, s.id).meta?.recalled).toEqual(['ext:notes:router']);
  await Bun.sleep(5);
  await t.run(s.id, 'where is the zebra router');
  expect(lastUser(t, s.id).meta?.recalled).toBeUndefined();
  note = 'The zebra router sits in the garage now.';
  await t.run(s.id, 'where is the zebra router');
  expect(lastUser(t, s.id).meta?.recalled).toEqual(['ext:notes:router']);
}, 60_000);

test('an entry over the budget does not crowd out the ones after it', async () => {
  t = await startTestEngine({ script: [[{ text: 'ok' }]], overrides: { memory: { enabled: true, autoExtract: false, autoInject: true, injectLimit: 5 } } as never });
  t.engine.memory.recall = async () => [hit('mem_big', `The big note. ${'x'.repeat(5_000)}`), hit('mem_small', 'The zebra router sits in the attic.')];
  const s = await t.engine.createSession({ kind: 'chat', title: 'x' } as never);
  await t.run(s.id, 'where is the zebra router');
  expect(t.requests.at(-1)).toContain('zebra router sits in the attic');
  expect(lastUser(t, s.id).meta).toMatchObject({ recalled: ['mem_small'], recalledShown: [expect.stringMatching(/^mem_small@/)] });
  // the next turn: the small one is in front of the model, the big one goes cut
  await t.run(s.id, 'where is the zebra router');
  expect(lastUser(t, s.id).meta?.recalled).toEqual(['mem_big']);
  expect(lastUser(t, s.id).meta?.recalledShown).toBeUndefined();
}, 60_000);

test('a compaction that summarizes the turn that showed a memory shows it again in the same turn', async () => {
  const SUMMARIZE = 'Conversation to summarize';
  t = await startTestEngine({
    script: [[{ text: 'ok' }], [{ text: 'ok' }]],
    modelOverrides: { 'claude-sonnet-5-5': { contextWindow: 200_000 } },
    chore: (_b, text) => (text.includes(SUMMARIZE) ? [{ text: `short summary\n\n${SUMMARY_HEADINGS.map((h) => `## ${h}\nnone`).join('\n')}` }] : undefined),
    overrides: { memory: { enabled: true, autoExtract: false, autoInject: true, injectLimit: 5 }, limits: { maxRetries: 0 } } as never,
  });
  const { engine } = t;
  engine.memory.recall = async () => [hit('mem_router', 'The zebra router sits in the attic.')];
  const s = await engine.createSession({ kind: 'chat', title: 'x' } as never);
  await t.run(s.id, 'where is the zebra router');
  // a long stretch after it, then the next turn compacts on its first request
  for (let i = 0; i < 2; i++) {
    engine.addMessage(s.id, { role: 'user', kind: 'normal', content: [{ type: 'text', text: `more ${i} `.repeat(5_000) }] });
    engine.addMessage(s.id, { role: 'assistant', kind: 'normal', content: [{ type: 'text', text: 'noted' }] });
  }
  engine.config.update({ context: { compactAt: 0.00001 } } as never);
  await t.run(s.id, 'and where is the zebra router again');
  expect(engine.repos.messages.list(s.id).some((m) => m.kind === 'summary')).toBe(true);
  expect(t.requests.at(-1)).toContain('zebra router sits in the attic');
  expect(lastUser(t, s.id).meta?.recalled).toEqual(['mem_router']);
}, 60_000);

test('a harness session that starts fresh gets the memories held back as already shown', async () => {
  t = await startTestEngine({ script: [[{ text: 'ok' }]], overrides: { memory: { enabled: true, autoExtract: false, autoInject: true, injectLimit: 5 } } as never });
  const { engine } = t;
  const prompts: string[] = [];
  (engine as unknown as { acp: unknown }).acp = {
    async *runTurn(o: HarnessTurnOptions) {
      prompts.push(JSON.stringify(o.prompt));
      yield { type: 'done', stopReason: 'end_turn' } as const;
    },
    shutdown: async () => {},
  };
  engine.config.update({ providers: { 'claude-code': { enabled: true } } } as never);
  engine.memory.recall = async () => [hit('mem_router', 'The zebra router sits in the attic.')];
  const s = await engine.createSession({ cwd: t.cwd, model: 'claude-code/sonnet' } as never);
  await t.run(s.id, 'where is the zebra router');
  await t.run(s.id, 'where is the zebra router');
  expect(prompts).toHaveLength(2);
  expect(lastUser(t, s.id).meta?.recalled).toBeUndefined();
  // no resume id: the second prompt opens a new harness session, whose prior context has no reminders
  expect(prompts[1]).toContain('zebra router sits in the attic');
}, 60_000);
