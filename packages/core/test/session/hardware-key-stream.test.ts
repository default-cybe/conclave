/**
 * Daybreak on a ChatGPT plan signed in without the account's hardware key
 * (session/stream.ts): the first failure names the plan and marks it; after
 * that no Daybreak call goes to that plan again (each failure can come after
 * ~100k tokens), whatever path asked for it. Standard calls still go.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEngine } from '../../src/engine';
import type { Engine } from '../../src/engine/engine';
import { accountsOf } from '../../src/accounts/attached';
import type { CliproxyCredentialFacts } from '../../src/accounts/service';
import { streamCompletion } from '../../src/session/stream';
import type { ProviderError } from '../../src/providers/types';
import type { CyberProgram } from '../../src/providers/access-programs';

const KEY_ERR = "You're approved for Daybreak Blue, but this response cannot be shown as this session was not authenticated with one of your authorized hardware keys.";

let hits = 0;
let fail = true;
const cpa = Bun.serve({
  port: 0,
  async fetch(req) {
    await req.text();
    hits++;
    if (fail) return new Response(JSON.stringify({ error: { type: 'invalid_request', message: KEY_ERR } }), { status: 500, headers: { 'content-type': 'application/json' } });
    const chunk = { id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
  },
});

const cred = (hardwareKey: boolean): CliproxyCredentialFacts => ({
  name: 'codex-me.json',
  provider: 'codex',
  email: 'me@example.test',
  prefix: 'personal',
  disabled: false,
  windows: [],
  cooldowns: [],
  models: [{ id: 'gpt-6-sol' }],
  authIndex: 'codex-me.json',
  ...(hardwareKey ? { hardwareKey: true } : {}),
});

let engine: Engine;
let home: string;
const marked: string[] = [];

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'conclave-hwkey-'));
  engine = await createEngine({
    home,
    noBackground: true,
    version: 'test',
    overrides: {
      defaultModel: 'cliproxy/personal/gpt-6-sol',
      smallModel: 'cliproxy/personal/gpt-6-sol',
      providers: { cliproxy: { type: 'openai', baseUrl: `http://127.0.0.1:${cpa.port}/v1`, apiKey: 'test-client-key', enabled: true, models: ['gpt-6-sol', 'personal/gpt-6-sol'], subscription: 'cliproxy' } },
      memory: { enabled: false, autoExtract: false, autoInject: false, injectLimit: 0 },
      limits: { maxRetries: 4, autoResume: true, fallbacks: {}, resumePrompt: 'go on' },
    } as never,
  });
  const accounts = accountsOf(engine)!;
  // what the cliproxy manager does (server/src/cliproxy/index.ts markHardwareKey): the plan's facts say it
  accounts.onHardwareKey((id) => {
    marked.push(id);
    accounts.setCliproxy({ provider: 'cliproxy', management: true, refreshedAt: Date.now(), credentials: [cred(true)] });
  });
});

afterAll(async () => {
  await engine.shutdown();
  cpa.stop(true);
  rmSync(home, { recursive: true, force: true });
});

beforeEach(() => {
  hits = 0;
  fail = true;
  marked.length = 0;
  accountsOf(engine)!.setCliproxy({ provider: 'cliproxy', management: true, refreshedAt: Date.now() - 1000, credentials: [cred(false)] });
});

const call = (cyber?: CyberProgram) =>
  streamCompletion(engine, 'cliproxy/personal/gpt-6-sol', { system: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], maxTokens: 100, ...(cyber ? { accessPrograms: { cyber } } : {}) }, { purpose: 'turn' });

describe('Daybreak without the hardware key', () => {
  test('the first failure is not retried, names the plan and marks it', async () => {
    const err = (await call('daybreak_blue').catch((e) => e)) as ProviderError;
    expect([err.kind, err.code]).toEqual(['auth', 'hardware_key']);
    expect(err.message).toBe('me@example.test is approved for Daybreak Blue, but its sign-in did not use your hardware key. Sign in to it again in Settings > AI connections > Subscriptions and use the hardware key on the ChatGPT page.');
    expect(hits).toBe(1);
    expect(marked).toEqual(['codex-me']);
  });

  test('a marked plan gets no Daybreak call on the wire; a standard call still goes', async () => {
    await call('daybreak_blue').catch(() => undefined);
    expect(hits).toBe(1);
    const err = (await call('daybreak_blue').catch((e) => e)) as ProviderError;
    expect([err.kind, err.code]).toEqual(['auth', 'hardware_key']);
    expect(hits).toBe(1);
    fail = false;
    await call('standard');
    expect(hits).toBe(2);
  });
});
