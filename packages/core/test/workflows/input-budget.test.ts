/**
 * Workflow input and call budgets: fresh input plus cache writes and agent()
 * calls can be capped next to the output-token budget, which keeps counting
 * output only. Scripted engine only, no paid calls.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { firstUserText, startTestEngine, until, type Step, type TestEngine } from '../engine/harness';
import { runScript, svcOf, noHarnesses } from './helpers';

let t: TestEngine;
let slow = true;

beforeAll(async () => {
  t = await startTestEngine({
    script: [[{ text: 'fallback' }]],
    route: (body): Step | undefined => {
      const first = firstUserText(body);
      // every reply reads 1000 input tokens and writes 5 output tokens
      const m = /(slow )?big (\w+)/.exec(first);
      if (!m) return undefined;
      return m[1] && slow ? { blocks: [{ text: m[2] }], usage: { input: 1000 }, delayMs: 3000 } : { blocks: [{ text: m[2] }], usage: { input: 1000 } };
    },
    overrides: { limits: { maxRetries: 0, autoResume: true, fallbacks: {} } } as never,
  });
  noHarnesses(t.engine);
});
afterAll(async () => t?.close());

const loop = (name: string) => `export const meta = { name: '${name}', description: 'input budget' }
const got = []
let error = null
try { for (let i = 0; i < 8; i++) got.push(await agent('big b' + i)) } catch (e) { error = e.message }
return { n: got.length, error }`;

test('an input budget stops the run once fresh input passes it', async () => {
  const run = await runScript(t, loop('input-cap'), { budget: { inputTokens: 2500 } });
  const r = run.result as { n: number; error: string };
  // 1000 + 1000 + 1000 reach 2500: the fourth agent() throws
  expect(r.n).toBe(3);
  expect(r.error).toStartWith('Workflow budget reached');
  expect(r.error).toContain('input tokens of 2500');
  expect(run.status).toBe('budget');
});

test('a call budget stops the run after that many agent() calls', async () => {
  const run = await runScript(t, loop('call-cap'), { budget: { calls: 2 } });
  const r = run.result as { n: number; error: string };
  expect(r.n).toBe(2);
  expect(r.error).toContain('2 agent calls of 2');
  expect(run.status).toBe('budget');
});

test('an output-only budget still counts output tokens only', async () => {
  // 8 calls read 8000 input tokens but write 40 output: a 100-token output budget is never reached
  const run = await runScript(t, loop('output-only'), { budget: { tokens: 100 } });
  expect(run.result).toEqual({ n: 8, error: null });
  expect(run.status).toBe('done');
});

test('a resumed run counts the input earlier attempts spent once', async () => {
  const svc = svcOf(t.engine);
  const s = await t.engine.createSession({ cwd: t.cwd });
  slow = true;
  const run = await svc.startRun({
    sessionId: s.id,
    budget: { inputTokens: 2500 },
    script: `export const meta = { name: 'input-resume', description: 'input budget' }\nconst out = []\nlet error = null\ntry { for (let i = 0; i < 8; i++) out.push(await agent((i === 1 ? 'slow ' : '') + 'big q' + i)) } catch (e) { error = e.message }\nreturn { n: out.length, error }`,
  });
  expect(await until(() => svc.live.get(run.id)?.calls.get(2)?.state === 'running', 10_000)).toBe(true);
  svc.live.get(run.id)!.stop('interrupted');
  expect((await svc.wait(run.id)).status).toBe('interrupted');
  slow = false;
  await svc.resume(run.id, { auto: true });
  expect(await until(() => !svc.live.has(run.id) && ['done', 'budget'].includes(svc.store.getRun(run.id)!.status), 15_000)).toBe(true);
  const done = svc.store.getRun(run.id)!;
  // q0 (1000, first attempt, replayed now) + q1 + q2 reach 3000 of 2500: q3 throws, as without the restart
  expect(done.result).toMatchObject({ n: 3 });
  expect(done.status).toBe('budget');
}, 30_000);
