/**
 * The retry loop (session/stream.ts) sleeps only on a short retry-after. A
 * 529 that says come back in 12 hours (CLIProxyAPI with the plan's credits
 * spent) ends at once as a limit with resetAt, so the runner's handleLimit
 * fails over or parks instead of the call sleeping for hours.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { accountsOf } from '../../src/accounts/attached';
import { routesOf } from '../../src/limits/attached';
import { kiroTiming } from '../../src/session/stream';
import { currentLogTap, setLogTap } from '../../src/util/log';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEngine } from '../../src/engine';
import type { Engine } from '../../src/engine/engine';
import { streamCompletion } from '../../src/session/stream';
import { ProviderError } from '../../src/providers/types';

const hits = new Map<string, number>();
const overloaded = (retryAfterS: number) => Response.json({ error: { type: 'overloaded_error', message: 'Overloaded' } }, { status: 529, headers: { 'retry-after': String(retryAfterS) } });

const server = Bun.serve({
  port: 0,
  async fetch(req) {
    if (new URL(req.url).pathname === '/v1/models') return Response.json({ object: 'list', data: [] });
    const body = (await req.json().catch(() => ({}))) as any;
    const n = (hits.get(body.model) ?? 0) + 1;
    hits.set(body.model, n);
    if (body.model === 'long') return overloaded(43_199);
    // past the 60s cap but under the 90s a classified limit needs: only the stream cap stops this one
    if (body.model === 'mid') return overloaded(75);
    if (body.model === 'short' && n === 1) return overloaded(1);
    const events = [{ id: 'c1', choices: [{ index: 0, delta: { content: 'ok' }, finish_reason: 'stop' }] }, '[DONE]'];
    return new Response(events.map((e) => `data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } });
  },
});

let engine: Engine;
let home: string;

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'conclave-stream-retry-'));
  engine = await createEngine({
    home,
    noBackground: true,
    version: 'test',
    overrides: {
      defaultModel: 'fake/short',
      smallModel: 'fake/short',
      providers: { fake: { type: 'openai', baseUrl: `http://127.0.0.1:${server.port}/v1`, apiKey: 'k', enabled: true, models: ['long', 'mid', 'short'] } },
      memory: { enabled: false, autoExtract: false, autoInject: false, injectLimit: 0 },
      limits: { maxRetries: 4, autoResume: true, fallbacks: {}, resumePrompt: 'go on' },
    } as never,
  });
});

afterAll(async () => {
  await engine.shutdown();
  server.stop(true);
  rmSync(home, { recursive: true, force: true });
});

const call = (model: string) => streamCompletion(engine, `fake/${model}`, { system: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], maxTokens: 100 }, { purpose: 'chore' });

for (const [model, waitS] of [['long', 43_199], ['mid', 75]] as const) {
  test(`a ${waitS}s retry-after is not slept on: the call ends at once as a limit with resetAt`, async () => {
    const started = Date.now();
    const err = (await call(model).catch((e) => e)) as ProviderError;
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.kind).toBe('rate_limit');
    expect(err.resetAt! - started).toBeGreaterThan((waitS - 5) * 1000);
    expect(hits.get(model)).toBe(1);
  }, 10_000);
}

test('a 1s retry-after still retries, then answers', async () => {
  const res = await call('short');
  expect(res.content).toEqual([expect.objectContaining({ type: 'text', text: 'ok' })]);
  expect(hits.get('short')).toBe(2);
}, 10_000);

for (const mode of ['headers', 'silent', 'partial', 'ok', 'other'] as const) {
  test(`Kiro lifecycle and deadlines: ${mode}`, async () => {
    const oldTiming = { ...kiroTiming };
    const oldTap = currentLogTap();
    const lines: Array<{ msg: string; extra: unknown }> = [];
    const sent: string[] = [];
    let cancelled = false;
    let aborted = false;
    const account = mode === 'other' ? 'claude-test' : 'kiro-test';
    const credential = mode === 'other' ? 'claude' : 'kiro4cpa';
    const model = 'claude-sonnet-5-5';
    const dir = mkdtempSync(join(tmpdir(), 'conclave-kiro-'));
    const e = await createEngine({
      home: dir, noBackground: true, version: 'test',
      overrides: {
        providers: { cliproxy: { type: 'openai', baseUrl: 'http://127.0.0.1:1/v1', enabled: true, models: [model], subscription: 'cliproxy' } },
        memory: { enabled: false, autoExtract: false, autoInject: false, injectLimit: 0 },
        limits: { maxRetries: 3, autoResume: false, fallbacks: {}, resumePrompt: 'go on' },
      } as never,
    });
    kiroTiming.firstTokenMs = 500;
    kiroTiming.idleMs = 600;
    accountsOf(e)!.setCliproxy({ provider: 'cliproxy', management: true, credentials: [
      { name: `${account}.json`, provider: credential, pluginVersion: '0.2.3-test', prefix: 'test-plan', disabled: false, windows: [], cooldowns: [], models: [{ id: mode === 'other' ? model : 'claude-sonnet-5.5' }] },
      ...(mode === 'other' ? [] : [{ name: 'claude-backup.json', provider: 'claude', disabled: false, windows: [], cooldowns: [], models: [{ id: model }] }]),
    ] });
    accountsOf(e)!.setOrder({ vendor: 'anthropic', match: model, order: mode === 'other' ? [account] : [account, 'claude-backup'] });
    const provider = e.providers.get('cliproxy')!;
    const chunk = (text: string) => new TextEncoder().encode(`data: ${JSON.stringify({ id: 'c1', choices: [{ index: 0, delta: { content: text }, finish_reason: null }] })}\n\n`);
    // Inject only the HTTP transport; exercise real provider parsing and route release.
    (provider as unknown as { opts: { fetch: import('../../src/providers/http').FetchFn } }).opts.fetch = async (_url, init) => {
      const wire = JSON.parse(init!.body as string);
      sent.push(wire.model);
      expect(wire.onHeaders).toBeUndefined();
      expect(wire.idleTimeoutMs).toBeUndefined();
      init!.signal!.addEventListener('abort', () => { aborted = true; }, { once: true });
      if (mode === 'headers' && sent.length === 1) {
        return new Promise<Response>((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), { once: true }));
      }
      const first = sent.length === 1;
      if (first && (mode === 'silent' || mode === 'partial')) {
        // Headers consume most of the first-token budget. A start event is not output.
        await Bun.sleep(300);
        return new Response(new ReadableStream<Uint8Array>({
          start(c) { c.enqueue(chunk(mode === 'partial' ? 'private-output' : '')); },
          cancel() { cancelled = true; },
        }), { headers: { 'content-type': 'text/event-stream' } });
      }
      if (mode === 'other') await Bun.sleep(650);
      return new Response(new ReadableStream<Uint8Array>({ start(c) { c.enqueue(chunk('private-output')); c.enqueue(new TextEncoder().encode('data: [DONE]\n\n')); c.close(); } }), { headers: { 'content-type': 'text/event-stream' } });
    };
    setLogTap((_level, scope, msg, extra) => { if (scope === 'stream' && msg.startsWith('kiro ')) lines.push({ msg, extra }); });
    try {
      const start = Date.now();
      const result = await streamCompletion(e, `cliproxy/${model}`, { system: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'private-prompt' }] }] }, { purpose: 'test' }).catch((err) => err);
      expect(routesOf(e)!.snapshot().every((r) => r.inFlight === 0)).toBe(true);
      if (mode === 'partial') {
        expect(result).toBeInstanceOf(ProviderError);
        expect(sent).toHaveLength(1);
        expect(cancelled).toBe(true);
        expect(lines.map((l) => l.msg)).toEqual(['kiro sent', 'kiro headers', 'kiro first-token', 'kiro error']);
      } else {
        expect(result.content).toEqual([expect.objectContaining({ text: 'private-output' })]);
        expect(sent).toHaveLength(mode === 'headers' || mode === 'silent' ? 2 : 1);
      }
      if (mode === 'headers' || mode === 'silent') {
        expect(Date.now() - start).toBeLessThan(750);
        if (mode === 'headers') expect(aborted).toBe(true);
        if (mode === 'silent') expect(cancelled).toBe(true);
        expect(lines.some((l) => l.msg === 'kiro stalled before first token')).toBe(true);
        expect(lines.some((l) => l.msg === 'kiro first-token')).toBe(false);
      }
      if (mode === 'ok') expect(lines.map((l) => l.msg)).toEqual(['kiro sent', 'kiro headers', 'kiro first-token', 'kiro end']);
      if (mode === 'other') expect(lines).toEqual([]);
      for (const l of lines) expect(l.extra).toMatchObject({ account, pluginVersion: '0.2.3-test' });
      expect(JSON.stringify(lines)).not.toContain('private-prompt');
      expect(JSON.stringify(lines)).not.toContain('private-output');
    } finally {
      setLogTap(oldTap);
      Object.assign(kiroTiming, oldTiming);
      await e.shutdown();
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
