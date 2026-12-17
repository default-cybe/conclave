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
import { KeyListError, liveMark, memoryMeta } from '../../src/providers/key-pool';
import { editProviderKeys, PooledProvider, providerKeyDtos } from '../../src/providers/pooled';
import { editKeys as editSearchKeys } from '../../src/tools/search-keys';
import { ProviderRegistry } from '../../src/providers/registry';
import { OpenAIProvider } from '../../src/providers/openai';
import { ProviderError, type ChatRequest, type Provider, type StreamEvent } from '../../src/providers/types';

const HOUR = 3_600_000;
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

  test("the hub rotates, a member's registry stays on the member's own key and never marks the hub's", async () => {
    answers[KEYS[0]!] = { status: 401, body: '{"error":{"message":"invalid api key"}}' };
    answers['member-own-key-1234'] = { status: 401, body: '{"error":{"message":"invalid api key"}}' };
    const hub = registry();
    expect(await run(hub.get('acme')!)).toBe('ok');
    expect(seen).toEqual([KEYS[0], KEYS[1]]);
    const marks = () => hub.keyPool().list('acme').map((k) => k.mark?.status ?? 'working');
    expect(marks()).toEqual(['rejected', 'working', 'working']);
    seen = [];
    const member = hub.withKeys({ apiKey: () => 'member-own-key-1234', allowed: () => true });
    expect(((await run(member.get('acme')!).catch((e) => e)) as ProviderError).kind).toBe('auth');
    expect(seen).toEqual(['member-own-key-1234']);
    expect(marks()).toEqual(['rejected', 'working', 'working']);
  });

  test('one key fails as before; a second key saved later is used by the same registry', async () => {
    config.setSecret('providers', 'acme#3', undefined);
    config.setSecret('providers', 'acme#2', undefined);
    answers[KEYS[0]!] = { status: 401, body: '{"error":{"message":"invalid api key"}}' };
    const r = registry();
    expect(r.get('acme')).not.toBeInstanceOf(PooledProvider);
    expect(((await run(r.get('acme')!).catch((e) => e)) as ProviderError).kind).toBe('auth');
    config.setSecret('providers', 'acme#2', KEYS[1]);
    seen = [];
    expect(await run(r.get('acme')!)).toBe('ok');
    expect(seen).toEqual([KEYS[0], KEYS[1]]);
  });

  test('a 403 that is not about the key (region) fails the call and marks nothing', async () => {
    answers[KEYS[0]!] = { status: 403, body: '{"error":{"code":"unsupported_country_region_territory","message":"Country, region, or territory not supported","type":"request_forbidden"}}' };
    const r = registry();
    const err = await run(r.get('acme')!).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(seen).toEqual([KEYS[0]]);
    expect(r.keyPool().list('acme').every((k) => !k.mark)).toBe(true);
  });

  test('a 403 that says the key is revoked marks it rejected', async () => {
    answers[KEYS[0]!] = { status: 403, body: '{"error":{"message":"This API key has been revoked."}}' };
    const r = registry();
    expect(await run(r.get('acme')!)).toBe('ok');
    expect(r.keyPool().list('acme')[0]!.mark?.status).toBe('rejected');
  });

  test('rejected lasts 1 h, then the key is tried again; Try again clears it at once', async () => {
    answers[KEYS[0]!] = { status: 401, body: '{"error":{"message":"invalid api key"}}' };
    const r = registry();
    const before = Date.now();
    await run(r.get('acme')!);
    const m = r.keyPool().list('acme')[0]!.mark!;
    expect(m.until! - before).toBeGreaterThanOrEqual(HOUR - 1000);
    expect(m.until! - before).toBeLessThanOrEqual(HOUR + 1000);
    expect(liveMark(m, m.until! - 1)?.status).toBe('rejected');
    expect(liveMark(m, m.until! + 1)).toBeUndefined();
    editProviderKeys(r.keySlots(), r.keyMeta, 'acme', { index: 0, retry: true });
    expect(r.keyPool().list('acme')[0]!.mark).toBeUndefined();
  });

  test("a 429's wait is capped at 24 h", async () => {
    answers[KEYS[0]!] = { status: 429, body: '{"error":{"message":"Rate limit reached for requests","type":"requests"}}', headers: { 'retry-after': String(10 * 86_400) } };
    const r = registry();
    const before = Date.now();
    await run(r.get('acme')!);
    const m = r.keyPool().list('acme')[0]!.mark!;
    expect(m.status).toBe('cooloff');
    expect(m.until! - before).toBeLessThanOrEqual(24 * HOUR + 1000);
  });
});

describe('web search wording is unchanged', () => {
  test('refusals name an engine', () => {
    const slots = new Map<string, string>();
    const s = { get: (n: string) => slots.get(n), set: (n: string, v: string | undefined) => void (v ? slots.set(n, v) : slots.delete(n)) };
    expect(() => editSearchKeys(s, memoryMeta(), 'brave', { remove: 5 })).toThrow('There is no key 6; this engine has 0.');
    for (let i = 0; i < 20; i++) editSearchKeys(s, memoryMeta(), 'brave', { add: `brave-key-${i}-xxxxxxxx` });
    expect(() => editSearchKeys(s, memoryMeta(), 'brave', { add: 'one-too-many-xxxxxxxx' })).toThrow('An engine takes up to 20 keys.');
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

  test('a blank key or an add without a key is refused and removes nothing; only key null removes', () => {
    const r = new ProviderRegistry(config, { keyMeta: memoryMeta() });
    for (const u of [{ key: '' }, { key: '   ' }, { key: '', index: 1 }, { key: ' ', add: true }, { key: null, add: true }] as any[]) {
      expect(() => editProviderKeys(r.keySlots(), r.keyMeta, 'acme', u)).toThrow(KeyListError);
      expect(r.keyPool().list('acme').map((k) => k.key)).toEqual(KEYS);
    }
    editProviderKeys(r.keySlots(), r.keyMeta, 'acme', { key: null, index: 1 });
    expect(r.keyPool().list('acme').map((k) => k.key)).toEqual([KEYS[0], KEYS[2]]);
  });
});

describe('PooledProvider one-shot calls', () => {
  const pool = (fail: Record<string, unknown>) => {
    const used: string[] = [];
    const marks: Array<[string, string | undefined]> = [];
    const make = (key: string): Provider => ({
      id: 'acme',
      type: 'openai',
      listModels: async () => {
        used.push(key);
        if (fail[key]) throw fail[key];
        return [{ id: key } as any];
      },
      model: () => ({}) as any,
      async *stream(): AsyncIterable<StreamEvent> {},
      embed: async () => {
        used.push(key);
        if (fail[key]) throw fail[key];
        return [[1]];
      },
      generateImage: async () => {
        used.push(key);
        if (fail[key]) throw fail[key];
        return { images: [] } as any;
      },
    });
    const p = new PooledProvider(() => KEYS.map((key) => ({ key })), (k, m) => void marks.push([k, m?.status]), make);
    return { p, used, marks };
  };

  test('a refused key moves embeddings, images and listings to the next key and marks it', async () => {
    const rejected = new ProviderError('auth', 'acme 401', { status: 401, body: 'invalid api key' });
    const { p, used, marks } = pool({ [KEYS[0]!]: rejected });
    expect(await p.embed!(['x'])).toEqual([[1]]);
    expect(used).toEqual([KEYS[0], KEYS[1]]);
    expect(marks[0]).toEqual([KEYS[0]!, 'rejected']);
    used.length = 0;
    expect((await p.listModels()).map((m) => m.id)).toEqual([KEYS[1]]);
    await p.generateImage!({ model: 'img', prompt: 'cat' } as any);
  });

  test('an image timeout (no status) never retries on another key', async () => {
    const timeout = new ProviderError('network', 'acme timed out');
    const { p, used, marks } = pool({ [KEYS[0]!]: timeout });
    expect(await p.generateImage!({ model: 'img', prompt: 'cat' } as any).catch((e) => e)).toBe(timeout);
    expect(used).toEqual([KEYS[0]]);
    expect(marks).toEqual([]);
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

describe('PooledProvider one-shot calls on the real adapter', () => {
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const adapter = (fetch: typeof fetchImpl, config: Record<string, unknown> = {}) => {
    const marks: Array<[string, string | undefined]> = [];
    const p = new PooledProvider(
      () => KEYS.map((key) => ({ key })),
      (k, m) => void marks.push([k, m?.status]),
      (key) => new OpenAIProvider({ id: 'acme', config: { type: 'openai', baseUrl: 'https://api.acme.test/v1', ...config } as any, apiKey: key, fetch }),
    );
    return { p, marks };
  };

  test('a made image whose download fails is never made again on another key, and marks no key', async () => {
    const posts: string[] = [];
    const fetch = async (input: string | URL | Request, init?: RequestInit) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      if (u.pathname.endsWith('/images/generations')) {
        posts.push(new Headers(init?.headers).get('authorization') ?? '');
        return Response.json({ data: [{ url: 'https://cdn.acme.test/img.png' }] });
      }
      return new Response('{"error":{"message":"invalid api key"}}', { status: 401, headers: { 'content-type': 'application/json' } });
    };
    const { p, marks } = adapter(fetch);
    const err = await p.generateImage!({ model: 'gpt-image-2', prompt: 'cat' }).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(posts).toEqual([`Bearer ${KEYS[0]}`]);
    expect(marks).toEqual([]);
    // a downloaded image still comes back
    const ok = adapter(async (input) => (String(input instanceof Request ? input.url : input).includes('cdn.') ? new Response(PNG) : Response.json({ data: [{ url: 'https://cdn.acme.test/img.png' }] })));
    expect((await ok.p.generateImage!({ model: 'gpt-image-2', prompt: 'cat' })).images).toHaveLength(1);
  });

  test('a refused key on the model list moves to the next key, which answers, and the list clears no mark', async () => {
    answers[KEYS[0]!] = { status: 401, body: '{"error":{"message":"Incorrect API key provided"}}' };
    const fetch = async (input: string | URL | Request, init?: RequestInit) => {
      const key = new Headers(init?.headers).get('authorization')?.replace(/^Bearer /, '') ?? '';
      seen.push(key);
      const a = answers[key];
      if (a) return new Response(a.body, { status: a.status, headers: { 'content-type': 'application/json' } });
      return Response.json({ data: [{ id: 'listed-model' }] });
    };
    const { p, marks } = adapter(fetch);
    expect((await p.listModels()).map((m) => m.id)).toEqual(['listed-model']);
    expect(seen).toEqual([KEYS[0], KEYS[1]]);
    expect(marks).toEqual([[KEYS[0]!, 'rejected']]);
  });
});

describe('PooledProvider embeddings and token counts', () => {
  test('a refusal on a later batch sends only that batch again, on the next key, in order', async () => {
    const calls: Array<[string, string]> = [];
    const marks: Array<[string, string | undefined]> = [];
    const make = (key: string): Provider => ({
      id: 'acme',
      type: 'openai',
      listModels: async () => [],
      model: () => ({}) as any,
      async *stream(): AsyncIterable<StreamEvent> {},
      embed: async (texts) => {
        calls.push([key, texts[0]!]);
        if (key === KEYS[0] && texts[0] !== 't0') throw new ProviderError('quota', 'acme 402', { status: 402 });
        return texts.map((t) => [Number(t.slice(1))]);
      },
      countTokens: async () => {
        calls.push([key, 'count']);
        if (key === KEYS[0]) throw new ProviderError('rate_limit', 'acme 429', { status: 429 });
        return 7;
      },
    });
    const p = new PooledProvider(() => KEYS.map((key) => ({ key })), (k, m) => void marks.push([k, m?.status]), make);
    const texts = Array.from({ length: 257 }, (_, i) => `t${i}`);
    const out = await p.embed!(texts);
    expect(out.map((v) => v[0])).toEqual(texts.map((_, i) => i));
    // the first batch ran once on key 1; the refused second batch went to key 2, and the third stayed there
    expect(calls).toEqual([[KEYS[0]!, 't0'], [KEYS[0]!, 't100'], [KEYS[1]!, 't100'], [KEYS[0]!, 't200'], [KEYS[1]!, 't200']]);
    expect(marks.filter(([, m]) => m)).toEqual([[KEYS[0]!, 'credit'], [KEYS[0]!, 'credit']]);

    calls.length = 0;
    marks.length = 0;
    expect(await p.countTokens!({ model: 'm1', system: [], messages: [] })).toBe(7);
    expect(calls).toEqual([[KEYS[0]!, 'count'], [KEYS[1]!, 'count']]);
    expect(marks[0]).toEqual([KEYS[0]!, 'cooloff']);
  });
});
