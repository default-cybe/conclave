import { describe, expect, test } from 'bun:test';
import { CpaTraffic, DrainTimeout, type CpaTrafficOptions } from '../src/cliproxy/traffic';

const KEY = 'client-key-12345678';
/** The part of fetch the relay uses; tests answer by URL. */
type FakeFetch = (url: URL, init: RequestInit) => Promise<Response>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const enc = (s: string) => new TextEncoder().encode(s);

/** A relay whose "upstream" is a fake fetch; upstream answers by target name. */
function relay(fetchImpl: FakeFetch, extra: Partial<CpaTrafficOptions> = {}) {
  let target: string | undefined = 'http://cpa-old';
  const seen: Array<[string, Headers]> = [];
  const inits: RequestInit[] = [];
  const notes: Array<[boolean, string | undefined]> = [];
  const traffic = new CpaTraffic({
    target: () => target,
    key: () => KEY,
    observe: (ok, reason) => notes.push([ok, reason]),
    queueMs: 15_000,
    drainMs: 10 * 60_000,
    ...extra,
    fetch: ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const full = init ?? {};
      seen.push([url.host + url.pathname + url.search, full.headers as Headers]);
      inits.push(full);
      return fetchImpl(url, full);
    }) as unknown as typeof fetch,
  });
  const root = traffic.start();
  const send = (path: string, headers: Record<string, string>, rest: RequestInit = {}) =>
    fetch(root + path, { method: 'POST', body: 'hi', ...rest, headers });
  const call = (path = '/v1/chat/completions', key: string | null = KEY, signal?: AbortSignal) =>
    send(path, key ? { authorization: `Bearer ${key}`, 'content-type': 'text/plain' } : {}, { signal });
  return { traffic, root, call, send, seen, inits, notes, swap: () => { target = 'http://cpa-new'; }, stop: () => traffic.close() };
}

/** A stream that sent its first chunk and then stays open. */
const openStream = () => new ReadableStream<Uint8Array>({ start(c) { c.enqueue(enc('first\n')); } });

describe('CpaTraffic', () => {
  test('a request queued during a pause is forwarded to the target after the swap', async () => {
    const { traffic, call, seen, notes, stop, swap } = relay(async (url) => new Response(`from ${url.host}`));
    await traffic.pause();
    const pending = call('/v1/messages');
    await sleep(20);
    expect(seen).toEqual([]);
    swap();
    traffic.resume();
    const res = await pending;
    expect([res.status, await res.text()]).toEqual([200, 'from cpa-new']);
    expect(seen).toEqual([['cpa-new/v1/messages', expect.any(Headers)]]);
    expect(seen[0][1].get('authorization')).toBe(`Bearer ${KEY}`);
    expect(notes).toEqual([[true, undefined]]);
    stop();
  });

  test('pause waits for a whole streamed answer', async () => {
    // Bun sends a stream's headers with its first chunk, so start the answer first.
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({ start(c) { controller = c; } });
    const { traffic, call, notes, stop } = relay(async () => new Response(stream, { headers: { 'content-type': 'text/event-stream' } }));
    const opening = call();
    await sleep(10);
    controller.enqueue(enc('first\n'));
    const reader = (await opening).body!.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('first\n');
    let drained = false;
    const pause = traffic.pause().then(() => { drained = true; });
    await sleep(20);
    expect(drained).toBe(false);
    controller.enqueue(enc('last\n'));
    controller.close();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('last\n');
    expect((await reader.read()).done).toBe(true);
    await pause;
    expect(drained).toBe(true);
    expect(notes).toEqual([[true, undefined]]);
    // Nothing in flight: the next pause returns at once.
    await traffic.pause();
    stop();
  });

  test('pause throws DrainTimeout after drainMs, lets requests through, and never kills the open answer', async () => {
    let upstreamCancelled = false;
    const { traffic, call, seen, notes, stop } = relay(async () =>
      new Response(new ReadableStream<Uint8Array>({ start(c) { c.enqueue(enc('first\n')); }, cancel() { upstreamCancelled = true; } })), { drainMs: 40 });
    const res = await call();
    const reader = res.body!.getReader();
    await reader.read();
    await expect(traffic.pause()).rejects.toBeInstanceOf(DrainTimeout);
    // Resumed by the throw: a new request is not queued.
    expect((await call('/v1/models')).status).toBe(200);
    expect(seen.length).toBe(2);
    // The old answer was not killed and its end is not yet reported.
    expect(upstreamCancelled).toBe(false);
    expect(notes).toEqual([]);
    await reader.cancel();
    stop();
  });

  test('a cancelled stream is released, no longer counted, and not reported', async () => {
    const { traffic, call, notes, stop } = relay(async () => new Response(openStream()));
    const abort = new AbortController();
    const pending = call('/v1/chat/completions', KEY, abort.signal).then((r) => r.text()).catch(() => 'aborted');
    await sleep(20);
    abort.abort();
    expect(await pending).toBe('aborted');
    await sleep(10);
    expect(notes).toEqual([]);
    const t0 = Date.now();
    await traffic.pause();
    expect(Date.now() - t0).toBeLessThan(30);
    stop();
  });

  test('the client abort reaches the upstream fetch signal while headers are pending', async () => {
    let upstreamAborted = false;
    const { call, notes, stop } = relay(async (_url, init) => {
      init.signal?.addEventListener('abort', () => { upstreamAborted = true; });
      return new Promise<Response>(() => { /* headers never come */ });
    });
    const abort = new AbortController();
    const pending = call('/v1/chat/completions', KEY, abort.signal).catch(() => undefined);
    await sleep(20);
    abort.abort();
    await pending;
    await sleep(10);
    expect(upstreamAborted).toBe(true);
    // The client leaving is not an upstream outcome.
    expect(notes).toEqual([]);
    stop();
  });

  test('wrong or missing client key is refused before anything is queued', async () => {
    const { call, seen, notes, stop } = relay(async () => new Response('x'));
    expect((await call('/v1/models', null)).status).toBe(401);
    expect((await call('/v1/models', 'wrong-key')).status).toBe(401);
    expect(seen).toEqual([]);
    expect(notes).toEqual([]);
    stop();
  });

  test('Bearer, x-api-key (Anthropic) and x-goog-api-key (Gemini) all pass with their own headers', async () => {
    const { send, seen, stop } = relay(async () => new Response('{"ok":1}'));
    const cases: Array<[string, Record<string, string>]> = [
      ['/v1/messages', { 'x-api-key': KEY, 'anthropic-version': '2023-06-01' }],
      ['/v1beta/models/gemini-x:generateContent', { 'x-goog-api-key': KEY }],
      ['/v1beta/models/gemini-x:streamGenerateContent?alt=sse', { 'x-goog-api-key': KEY }],
      ['/v1/chat/completions', { authorization: `Bearer ${KEY}` }],
    ];
    for (const [path, headers] of cases) expect((await send(path, headers)).status).toBe(200);
    expect(seen.map(([p]) => p)).toEqual(cases.map(([p]) => `cpa-old${p}`));
    expect(seen[0][1].get('x-api-key')).toBe(KEY);
    expect(seen[0][1].get('anthropic-version')).toBe('2023-06-01');
    expect(seen[1][1].get('x-goog-api-key')).toBe(KEY);
    // Bearer text in the wrong header is not a key.
    expect((await send('/v1/models', { 'x-api-key': `Bearer ${KEY}` })).status).toBe(401);
    stop();
  });

  test('management, other paths and other methods never reach upstream; /v1/models passes', async () => {
    const { traffic, send, call, seen, notes, stop } = relay(async () => new Response('{"data":[]}'));
    for (const path of ['/v8/management/credentials', '/v0/management/auth-files', '/v0/management/config', '/', '/health', '/v1x', '/v10/chat', '/v1alpha/models', '/v1betax/models', '/V1/models']) {
      expect((await call(path)).status).toBe(404);
    }
    for (const method of ['PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
      expect((await send('/v1/chat/completions', { authorization: `Bearer ${KEY}` }, { method, body: undefined })).status).toBe(404);
    }
    expect((await send('/v1/models?key=1', { authorization: `Bearer ${KEY}` }, { method: 'GET', body: undefined })).status).toBe(200);
    expect(seen.map(([p]) => p)).toEqual(['cpa-old/v1/models?key=1']);
    expect(notes).toEqual([[true, undefined]]);
    traffic.close();
    stop();
  });

  test('a queued request times out to 503 after queueMs, then works again', async () => {
    const { traffic, call, seen, notes, stop } = relay(async () => new Response('ok'), { queueMs: 40 });
    await traffic.pause();
    const res = await call();
    expect(res.status).toBe(503);
    expect(seen).toEqual([]);
    expect(notes).toEqual([]);
    traffic.resume();
    expect((await call()).status).toBe(200);
    stop();
  });

  test('a queued request whose client goes away is released', async () => {
    const { traffic, call, seen, notes, stop } = relay(async () => new Response('ok'));
    await traffic.pause();
    const abort = new AbortController();
    const pending = call('/v1/chat/completions', KEY, abort.signal).catch(() => undefined);
    await sleep(15);
    abort.abort();
    await pending;
    traffic.resume();
    await sleep(15);
    expect(seen).toEqual([]);
    expect(notes).toEqual([]);
    stop();
  });

  test('upstream failures are classified and their text is not passed to observe', async () => {
    const answers: Record<string, Response> = {
      auth: new Response('{"error":{"message":"auth_unavailable: no auth available"}}', { status: 503 }),
      model: new Response('{"error":{"message":"unknown provider for model x-secret"}}', { status: 400 }),
      boom: new Response('private upstream text', { status: 500 }),
      bad: new Response('{"error":{"message":"bad request"}}', { status: 400 }),
      ok: new Response('{"data":[]}'),
    };
    const { call, notes, stop } = relay(async (url) => answers[url.pathname.split('/').pop()!]);
    for (const name of ['auth', 'model', 'boom', 'bad', 'ok']) await call(`/v1/models/${name}`);
    expect(notes).toEqual([
      [false, 'auth_unavailable'],
      [false, 'unknown_provider'],
      [false, 'http_5xx'],
      [true, undefined],
    ]);
    expect(JSON.stringify(notes)).not.toContain('secret');
    stop();
  });

  test('an error keeps its status, body and rate-limit headers, and upstream redirects are not followed', async () => {
    let asked: string | undefined;
    const { call, inits, seen, notes, stop } = relay(async (url) => {
      asked = url.href;
      return new Response('{"error":"slow down"}', {
        status: 429,
        headers: { 'content-type': 'application/json', 'retry-after': '7', 'x-ratelimit-remaining-requests': '0', location: 'https://evil.example/next' },
      });
    });
    const res = await call();
    expect([res.status, await res.text()]).toEqual([429, '{"error":"slow down"}']);
    expect(res.headers.get('retry-after')).toBe('7');
    expect(res.headers.get('x-ratelimit-remaining-requests')).toBe('0');
    expect(res.headers.get('content-type')).toBe('application/json');
    expect(res.headers.get('location')).toBeNull();
    expect(inits.map((i) => i.redirect)).toEqual(['manual']);
    expect(asked).toMatch(/^http:\/\/cpa-old\/v1\//);
    // A rate limit is not the provider's health either.
    expect(notes).toEqual([]);
    stop();
  });

  test('the client key and hop headers go to the upstream host only', async () => {
    const { call, seen, stop } = relay(async () => new Response('ok'));
    await call();
    const [path, headers] = seen[0];
    expect(path).toBe('cpa-old/v1/chat/completions');
    expect(headers.get('host')).toBeNull();
    expect(headers.get('authorization')).toBe(`Bearer ${KEY}`);
    stop();
  });

  test('an error body larger than the cap is classified from its head and streamed whole', async () => {
    const big = 'x'.repeat(70 * 1024) + 'TAIL';
    const { call, notes, stop } = relay(async () => new Response(big, { status: 503 }));
    const res = await call();
    expect(res.status).toBe(503);
    expect((await res.text()).length).toBe(big.length);
    expect(notes).toEqual([[false, 'http_5xx']]);
    stop();
  });

  test('an unreachable upstream is a 502 and stops being counted', async () => {
    const { traffic, call, notes, stop } = relay(async () => { throw new Error('ECONNREFUSED secret'); });
    expect((await call()).status).toBe(502);
    expect(notes).toEqual([[false, 'upstream_unreachable']]);
    await traffic.pause();
    stop();
  });
});
