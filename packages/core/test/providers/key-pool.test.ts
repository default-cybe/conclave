/**
 * Several API keys per provider (providers/key-pool.ts, pooled.ts, spec 7):
 * rotation on 401, 429 and 402 before output, never after; a member's
 * registry stays on its own key.
 *
 *   bun test packages/core/test/providers/key-pool.test.ts
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigStore } from '../../src/config';
import { KeyListError, memoryMeta } from '../../src/providers/key-pool';
import { editProviderKeys, PooledProvider, providerKeyDtos } from '../../src/providers/pooled';
import { ProviderRegistry } from '../../src/providers/registry';
import { ProviderError, type ChatRequest, type Provider, type StreamEvent } from '../../src/providers/types';

const KEYS = ['sk-test-key-one-aaaa', 'sk-test-key-two-bbbb', 'sk-test-key-three-cc'];
const OK = [
  `data: ${JSON.stringify({ id: 'c1', choices: [{ index: 0, delta: { content: 'ok' } }] })}\n\n`,
  `data: ${JSON.stringify({ id: 'c1', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`,
  'data: [DONE]\n\n',
].join('');

let home = '';
let config: ConfigStore;
/** status to answer per key; a key not listed works */
let answers: Record<string, { status: number; body: string; headers?: Record<string, string> }> = {};
let seen: string[] = [];

const fetchImpl = async (_input: string | URL | Request, init?: RequestInit) => {
  const key = new Headers(init?.headers).get('authorization')?.replace(/^Bearer /, '') ?? '';
  seen.push(key);
  const a = answers[key];
  if (a) return new Response(a.body, { status: a.status, headers: { 'content-type': 'application/json', ...a.headers } });
  return new Response(OK, { headers: { 'content-type': 'text/event-stream' } });
};

const req = (): ChatRequest => ({ model: 'm1', system: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], maxTokens: 8 });

async function run(p: Provider): Promise<string> {
  let text = '';
  for await (const ev of p.stream(req())) if (ev.type === 'text_delta') text += ev.text;
  return text;
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'conclave-keypool-'));
  config = new ConfigStore(home);
  config.update({ providers: { acme: { type: 'openai', baseUrl: 'https://api.acme.test/v1', models: ['m1'] } } as any });
  KEYS.forEach((k, i) => config.setSecret('providers', i ? `acme#${i + 1}` : 'acme', k));
  answers = {};
  seen = [];
});

afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('provider key pool', () => {
  const registry = () => new ProviderRegistry(config, { fetch: fetchImpl, keyMeta: memoryMeta() });

  test('a 401 marks the key rejected and the request runs on the next', async () => {
    answers[KEYS[0]!] = { status: 401, body: '{"error":{"message":"Incorrect API key provided","type":"invalid_request_error"}}' };
    const r = registry();
    expect(await run(r.get('acme')!)).toBe('ok');
    expect(seen).toEqual([KEYS[0], KEYS[1]]);
    expect(r.keyPool().list('acme').map((k) => k.mark?.status ?? 'working')).toEqual(['rejected', 'working', 'working']);
    // the next request skips the rejected key
    seen = [];
    await run(r.get('acme')!);
    expect(seen).toEqual([KEYS[1]]);
  });

  test('a 429 cools the key off until Retry-After', async () => {
    answers[KEYS[0]!] = { status: 429, body: '{"error":{"message":"Rate limit reached for requests","type":"requests"}}', headers: { 'retry-after': '120' } };
    const r = registry();
    const before = Date.now();
    expect(await run(r.get('acme')!)).toBe('ok');
    const m = r.keyPool().list('acme')[0]!.mark!;
    expect(m.status).toBe('cooloff');
    expect(m.until! - before).toBeGreaterThanOrEqual(119_000);
  });

  test('a 402 marks the key out of credit', async () => {
    answers[KEYS[0]!] = { status: 402, body: '{"error":{"message":"Insufficient balance"}}' };
    answers[KEYS[1]!] = { status: 402, body: '{"error":{"message":"Insufficient balance"}}' };
    const r = registry();
    expect(await run(r.get('acme')!)).toBe('ok');
    expect(seen).toEqual(KEYS);
    expect(r.keyPool().list('acme').map((k) => k.mark?.status ?? 'working')).toEqual(['credit', 'credit', 'working']);
  });

  test('every key down: the last error goes up as it was', async () => {
    for (const k of KEYS) answers[k] = { status: 401, body: '{"error":{"message":"invalid api key"}}' };
    const err = await run(registry().get('acme')!).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).kind).toBe('auth');
    expect(seen).toEqual(KEYS);
  });

  test('a bad request or a server error never rotates', async () => {
    answers[KEYS[0]!] = { status: 400, body: '{"error":{"message":"messages: field required"}}' };
    const err = await run(registry().get('acme')!).catch((e) => e);
    expect((err as ProviderError).kind).toBe('bad_request');
    expect(seen).toEqual([KEYS[0]]);
  });

  test("a member's registry stays on the member's own key", async () => {
    answers['member-own-key-1234'] = { status: 401, body: '{"error":{"message":"invalid api key"}}' };
    const member = registry().withKeys({ apiKey: () => 'member-own-key-1234', allowed: () => true });
    await run(member.get('acme')!).catch(() => {});
    expect(seen).toEqual(['member-own-key-1234']);
  });

  test('one key: the provider is the plain one, as before', () => {
    config.setSecret('providers', 'acme#2', undefined);
    expect(registry().get('acme')).not.toBeInstanceOf(PooledProvider);
  });
});

describe('Settings edits of provider keys', () => {
  test('add with a label, reorder, remove all; the list shows only the last 4 characters', () => {
    const r = new ProviderRegistry(config, { keyMeta: memoryMeta() });
    editProviderKeys(r.keySlots(), r.keyMeta, 'acme', { key: 'sk-test-key-four-dddd', add: true, label: 'card 2' });
    editProviderKeys(r.keySlots(), r.keyMeta, 'acme', { order: [3, 0, 1, 2] });
    const dtos = providerKeyDtos(r.keyPool(), 'acme');
    expect(dtos[0]).toEqual({ label: 'card 2', last4: 'dddd', status: 'working' });
    expect(JSON.stringify(dtos)).not.toContain('sk-test');
    expect(config.storedKey('acme')).toBe('sk-test-key-four-dddd');
    expect(() => editProviderKeys(r.keySlots(), r.keyMeta, 'acme', { key: 'has space', add: true })).toThrow(KeyListError);
    editProviderKeys(r.keySlots(), r.keyMeta, 'acme', { key: null });
    expect(config.secretNames().providers.filter((n) => n.startsWith('acme'))).toEqual([]);
  });
});

describe('PooledProvider after output', () => {
  test('a failure after text never rotates to another key', async () => {
    const used: string[] = [];
    const make = (key: string): Provider => ({
      id: 'acme',
      type: 'openai',
      listModels: async () => [],
      model: () => ({}) as any,
      async *stream(): AsyncIterable<StreamEvent> {
        used.push(key);
        yield { type: 'text_delta', index: 0, text: 'partial' };
        throw new ProviderError('rate_limit', 'acme 429', { status: 429 });
      },
    });
    const marks: string[] = [];
    const p = new PooledProvider(() => KEYS.map((key) => ({ key })), (_k, m) => void (m && marks.push(m.status)), make);
    const err = await run(p).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(used).toEqual([KEYS[0]]);
    expect(marks).toEqual([]);
  });
});
