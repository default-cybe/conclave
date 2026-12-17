/**
 * One paid send per answer, and the plan and limit checks at dispatch
 * (session/stream.ts, session/runner.ts): a failed local usage write never
 * sends the request again; a route takes a 429's pause before its slot goes to
 * the next waiter; an answer that began is retried once at most and every
 * begun attempt leaves a partial usage row; an API key's budget is read again
 * once a queued call is admitted; an automatic retry onto another model is
 * checked against the task's fallback policy; the final-answer call honours a
 * hard limit.
 */
import { afterEach, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEngine } from '../../src/engine';
import type { Engine } from '../../src/engine/engine';
import { accountsOf } from '../../src/accounts/attached';
import { routesOf } from '../../src/limits/attached';
import { routeOf } from '../../src/limits/overflow';
import { streamCompletion } from '../../src/session/stream';
import { ProviderError, type ChatRequest, type StreamEvent } from '../../src/providers/types';
import { startTestEngine } from '../engine/harness';

const done: StreamEvent = { type: 'done', content: [{ type: 'text', text: 'answer' }], stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 } };

let cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanup) await c();
  cleanup = [];
});

/** An engine with one API-key provider whose stream the test writes; `sent` counts the sends. */
async function engineWith(stream: (n: number, req: ChatRequest) => AsyncGenerator<StreamEvent>, maxRetries = 4): Promise<{ engine: Engine; sent: number[] }> {
  const home = mkdtempSync(join(tmpdir(), 'conclave-admission-'));
  const engine = await createEngine({
    home,
    noBackground: true,
    version: 'test',
    overrides: {
      defaultModel: 'fake/m',
      smallModel: 'fake/m',
      providers: { fake: { type: 'openai', baseUrl: 'http://127.0.0.1:1/v1', apiKey: 'k', enabled: true, models: ['m'] } },
      memory: { enabled: false, autoExtract: false, autoInject: false, injectLimit: 0 },
      limits: { maxRetries, autoResume: false, fallbacks: {}, resumePrompt: 'go on' },
    } as never,
  });
  cleanup.push(async () => {
    await engine.shutdown();
    rmSync(home, { recursive: true, force: true });
  });
  const sent: number[] = [];
  engine.providers.get('fake')!.stream = (req) => {
    sent.push(Date.now());
    return stream(sent.length, req);
  };
  return { engine, sent };
}

const ask = (engine: Engine) => streamCompletion(engine, 'fake/m', { system: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], maxTokens: 100 }, { purpose: 'test' });
const rows = (engine: Engine) => engine.repos.db.query('SELECT purpose, cost_usd AS cost, output_tokens AS out FROM usage ORDER BY ts').all() as Array<{ purpose: string; cost: number; out: number }>;
/** The route a call on fake/m waits at, down to one slot. */
function oneSlot(engine: Engine) {
  const r = routeOf(engine, 'fake', 'm', undefined, false);
  const route = routesOf(engine)!.route(r.key, r.ready, r.label);
  route.limit = 1;
  return route;
}

test('a usage write that fails after the answer came never sends the request again', async () => {
  const { engine, sent } = await engineWith(async function* () {
    yield { type: 'text_delta', index: 0, text: 'answer' };
    yield done;
  });
  const insert = spyOn(engine.repos.usage, 'insert');
  // once: the write is tried again locally with the same row, and lands
  insert.mockImplementationOnce(() => {
    throw new Error('database is locked');
  });
  const first = await ask(engine);
  expect(first.content).toEqual([expect.objectContaining({ text: 'answer' })]);
  expect(sent).toHaveLength(1);
  expect(rows(engine).filter((r) => r.purpose === 'test')).toHaveLength(1);
  // always: the answer still comes back, from one send
  insert.mockImplementation(() => {
    throw new Error('disk I/O error');
  });
  const second = await ask(engine);
  expect(second.content).toEqual([expect.objectContaining({ text: 'answer' })]);
  expect(sent).toHaveLength(2);
  insert.mockRestore();
});

test('a 429 pauses the route before its slot goes to the next waiting call', async () => {
  let failedAt = 0;
  const { engine, sent } = await engineWith(async function* (n) {
    if (n === 1) {
      await Bun.sleep(50);
      failedAt = Date.now();
      throw new ProviderError('rate_limit', 'slow down', { status: 429, retryAfterMs: 1000 });
    }
    yield done;
  });
  oneSlot(engine);
  const [a, b] = await Promise.all([ask(engine), ask(engine)]);
  expect(a.content).toEqual(done.type === 'done' ? done.content : []);
  expect(b.content).toEqual(done.type === 'done' ? done.content : []);
  expect(sent).toHaveLength(3);
  // the waiting call went out only after the pause the 429 asked for
  expect(sent[1] - failedAt).toBeGreaterThanOrEqual(900);
}, 10_000);

test('route pacing counts cache writes as input and output on its own side', async () => {
  const { engine } = await engineWith(async function* () {
    yield { type: 'done', content: [{ type: 'text', text: 'ok' }], stopReason: 'end_turn', usage: { inputTokens: 1000, outputTokens: 2000, cacheReadTokens: 0, cacheWriteTokens: 40_000 } };
  });
  const route = oneSlot(engine);
  route.limit = 4;
  await ask(engine);
  const held = await Promise.all([1, 2, 3].map(() => route.acquire({ cls: 0, fairKey: 'k' })));
  // 50K input tokens left is under three calls of 41K input: the route holds at what is in flight
  route.observe([{ name: 'input-tokens', kind: 'rate', usedPercent: 90, remaining: 50_000, resetsAt: Date.now() + 60_000 }], 0);
  expect(route.limit).toBe(3);
  // 10K output tokens left is over three calls of 2K output: no hold from the output side
  route.limit = 4;
  route.observe([{ name: 'output-tokens', kind: 'rate', usedPercent: 50, remaining: 10_000, resetsAt: Date.now() + 60_000 }], 0);
  expect(route.limit).toBe(4);
  for (const s of held) s.release();
});

test('an answer that broke off after output is retried once, and each begun attempt leaves a partial row', async () => {
  const { engine, sent } = await engineWith(async function* () {
    yield { type: 'text_delta', index: 0, text: 'x'.repeat(400) };
    throw new ProviderError('network', 'connection reset');
  });
  const err = await ask(engine).catch((e) => e);
  expect(err).toBeInstanceOf(ProviderError);
  expect(sent).toHaveLength(2);
  const partial = rows(engine).filter((r) => r.purpose === 'test (partial, estimated)');
  expect(partial).toHaveLength(2);
  // estimated tokens, no invented bill
  expect(partial.every((r) => r.out === 100 && r.cost === 0)).toBe(true);
}, 10_000);

test("a call queued behind the one that spends the key's budget is refused at admission", async () => {
  let spent = false;
  const { engine, sent } = await engineWith(async function* () {
    await Bun.sleep(30);
    spent = true;
    yield done;
  });
  spyOn(accountsOf(engine)!, 'budgetStop').mockImplementation(() => (spent ? { account: 'api-fake', label: 'Fake key', usd: 1, until: Date.now() + 86_400_000 } : undefined));
  oneSlot(engine);
  const [a, b] = await Promise.allSettled([ask(engine), ask(engine)]);
  expect(a.status).toBe('fulfilled');
  expect(b).toMatchObject({ status: 'rejected', reason: { kind: 'quota', code: 'budget' } });
  expect(sent).toHaveLength(1);
});

test("an automatic retry onto another model is checked against the task's fallback rules: nothing goes to a denied one", async () => {
  const calls: string[] = [];
  const t = await startTestEngine({
    script: [],
    extraProviders: { other: ['claude-sonnet-5-5'] },
    overrides: { limits: { maxRetries: 0, fallbacks: { 'mock/claude-sonnet-5-5': ['other/claude-sonnet-5-5'] } } } as never,
    route: (_body, _text, provider) => {
      calls.push(provider);
      return provider === 'mock' ? { status: 500, error: 'boom', type: 'api_error' } : [{ text: 'answered by other' }];
    },
  });
  cleanup.push(() => t.close());
  const s = await t.engine.createSession({ cwd: t.cwd, model: 'mock/claude-sonnet-5-5' });
  t.engine.patchMeta(s.id, { limits: { fallback: { providers: ['mock'] } } });
  await t.run(s.id, 'answer');
  expect(calls).toEqual(['mock']);
  expect(JSON.stringify(t.engine.getMessages(s.id))).not.toContain('answered by other');
}, 30_000);

test('the final-answer call at the step cap is not sent past a hard limit', async () => {
  const t = await startTestEngine({
    script: [[{ tool: 'Read', input: { file_path: '/etc/hostname' } }], [{ text: 'final report' }]],
    overrides: { limits: { maxSteps: 1 } } as never,
  });
  cleanup.push(() => t.close());
  const s = await t.engine.createSession({ cwd: t.cwd, agent: 'general-purpose', permissionMode: 'bypass' });
  t.engine.patchMeta(s.id, { limits: { turns: 1 } });
  await t.run(s.id, 'read it');
  expect(t.requests).toHaveLength(1);
  const text = JSON.stringify(t.engine.getMessages(s.id));
  expect(text).not.toContain('final report');
  expect(text).toContain('reached its limit of 1 model calls');
}, 30_000);
