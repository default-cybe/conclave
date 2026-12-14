/**
 * Model API keys (SPEC §4, §12 row 7): owner and job keys on the gateway, with
 * a fake CLIProxyAPI upstream. No CLIProxyAPI runs.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import type { Server } from 'bun';
import { createHash, randomBytes } from 'node:crypto';
import type { ConclaveConfig } from '@conclave/core/config/index.ts';
import type { GatewayKey } from '@conclave/core/storage/repos.ts';
import { computeCost } from '@conclave/core/providers/catalog.ts';
import { mintJobKey, revokeJobKeys } from '@conclave/core/gateway/jobKeys.ts';
import { currentPeriod, keyPeer, ownerKeyFields, peerAllowed } from '../src/gateway/keyPolicy';
import { startHub, type TestHub } from './helpers';

let upstream: Server<undefined>;
let hub: TestHub;
/** The 5h utilization the fake plan reports, 0..1. */
let util = 0.1;
const got: { path: string; auth: string | null; model?: string }[] = [];

beforeAll(() => {
  upstream = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const url = new URL(req.url);
      const body = JSON.parse((await req.text()) || '{}');
      got.push({ path: url.pathname, auth: req.headers.get('authorization') ?? req.headers.get('x-api-key'), model: body.model });
      const unified = { 'anthropic-ratelimit-unified-5h-utilization': String(util), 'anthropic-ratelimit-unified-5h-reset': String(Math.floor(Date.now() / 1000) + 3600) };
      if (url.pathname === '/cpa/v1/chat/completions') {
        await Bun.sleep(30);
        return Response.json({ id: 'c1', object: 'chat.completion', model: body.model, choices: [], usage: { prompt_tokens: 10, completion_tokens: 5 } }, { headers: unified });
      }
      if (url.pathname === '/v1/messages') return Response.json({ id: 'm1', model: body.model, usage: { input_tokens: 3, output_tokens: 4 } });
      return new Response('not found', { status: 404 });
    },
  });
  const base = `http://127.0.0.1:${upstream.port}`;
  hub = startHub({}, {
    providers: {
      cliproxy: { type: 'openai', baseUrl: `${base}/cpa/v1`, apiKey: 'cpa-local-key', enabled: true },
      anthropic: { type: 'anthropic', baseUrl: base, apiKey: 'sk-paid' },
    },
    defaultModel: 'cliproxy/team/claude-opus',
    gateway: { aliases: { opus: 'cliproxy/team/claude-opus' } },
  } as unknown as Partial<ConclaveConfig>);
  // the fake engine has no provider registry: one priced model, the rest unpriced
  const priced = { inputPrice: 3, outputPrice: 15, cacheReadPrice: 0.3, cacheWritePrice: 3.75 };
  const free = { inputPrice: 0, outputPrice: 0, cacheReadPrice: 0, cacheWritePrice: 0 };
  (hub.engine as unknown as { providersFor: () => unknown }).providersFor = () => ({
    resolve: (ref: string) => ({ info: ref === 'anthropic/claude-sonnet-4-5' ? priced : free }),
    costOf: (info: typeof priced, u: Parameters<typeof computeCost>[1]) => computeCost(info, u),
  });
});
afterAll(async () => {
  await hub.stop();
  upstream.stop(true);
});
beforeEach(() => {
  util = 0.1;
  setWindow(10);
});
afterEach(() => {
  delete process.env.CONCLAVE_REMOTE;
});

function setWindow(percent: number | undefined) {
  hub.engine.repos.usage.setLimit({ provider: 'cliproxy', label: 'plan', windows: percent === undefined ? [] : [{ name: '5h', usedPercent: percent, resetsAt: Date.now() + 3_600_000 }], updatedAt: Date.now(), source: 'headers' });
}

/** A model API key straight in the table (owner kind, this machine only by default); returns the secret. */
function mk(fields: Partial<GatewayKey> = {}): { key: string; id: string } {
  const key = `cgw_${randomBytes(20).toString('base64url')}`;
  const id = `gwk_t${randomBytes(6).toString('hex')}`;
  hub.engine.repos.gatewayKeys.insert({ id, name: 't', prefix: key.slice(0, 10), createdAt: Date.now(), revoked: false, kind: 'owner', network: ['loopback'], keyHash: createHash('sha256').update(key).digest('hex'), ...fields });
  return { key, id };
}

const chat = (key: string, model = 'team/claude-opus', headers: Record<string, string> = {}) =>
  fetch(`${hub.url}/gw/p/cliproxy/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', ...headers }, body: JSON.stringify({ model, messages: [{ role: 'user', content: 'hi' }] }) });
const errOf = async (r: Response) => ((await r.json()) as { error: { message: string } }).error.message;
/** Remote access on: the hub sits behind Tailscale serve, so a loopback peer's forwarded address is the caller. */
const behindProxy = () => (process.env.CONCLAVE_REMOTE = 'tailscale');

test('/gw/p/cliproxy end to end: an owner key made through the API reaches the plan and counts its use', async () => {
  behindProxy();
  const made = (await hub.api('/api/gateway/keys', { method: 'POST', json: { name: 'n8n', kind: 'owner', budget: { period: 'day', maxRequests: 50 } } }).then((r) => r.json())) as GatewayKey & { key: string };
  expect(made.key).toMatch(/^cgw_/);
  expect(made).toMatchObject({ kind: 'owner', network: ['tailscale', 'lan'], budgetPeriod: 'day', maxRequests: 50 });
  const res = await chat(made.key, undefined, { 'x-forwarded-for': '192.168.1.20' });
  expect(res.status).toBe(200);
  expect(got.at(-1)).toMatchObject({ path: '/cpa/v1/chat/completions', auth: 'Bearer cpa-local-key', model: 'team/claude-opus' });
  await res.text();
  await Bun.sleep(20);
  const row = hub.engine.repos.gatewayKeys.get(made.id)!;
  expect(row).toMatchObject({ usedRequests: 1, usedTokens: 15 });
  // only the hash is kept
  expect(JSON.stringify(hub.engine.repos.gatewayKeys.list())).not.toContain(made.key);
  const audit = hub.engine.repos.audit.list({ limit: 20 }).find((a) => a.action === 'gateway.key.use');
  expect(audit?.detail).toContain('team/claude-opus 15 tokens from 192.168.1.20');
  // a model API key is no key for /mcp
  const mcp = await fetch(`${hub.url}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${made.key}`, 'content-type': 'application/json' }, body: '{}' });
  expect(mcp.status).toBe(401);
});

test('job key: works for its model only, hidden from the list, refused once its job ends', async () => {
  const { id, key } = mintJobKey(hub.engine.repos, { jobId: 'wfr_test', name: 'workflow x', models: ['cliproxy/team/claude-opus'] });
  expect((await chat(key)).status).toBe(200);
  const other = await chat(key, 'team/other');
  expect(other.status).toBe(403);
  const listed = (await hub.api('/api/gateway/keys').then((r) => r.json())) as GatewayKey[];
  expect(listed.some((k) => k.id === id)).toBe(false);
  expect((await hub.api(`/api/gateway/keys/${id}`, { method: 'DELETE' })).status).toBe(404);
  revokeJobKeys(hub.engine.repos, 'wfr_test');
  expect((await chat(key)).status).toBe(401);
});

test('allowlist is checked after the alias step', async () => {
  const { key } = mk({ models: ['cliproxy/team/claude-opus'] });
  expect((await chat(key, 'opus')).status).toBe(200);
  expect(got.at(-1)?.model).toBe('team/claude-opus');
  const r = await chat(key, 'team/sonnet');
  expect(r.status).toBe(403);
  expect(await errOf(r)).toContain('may not use cliproxy/team/sonnet');
  const wild = mk({ models: ['cliproxy/team/*'] });
  expect((await chat(wild.key, 'team/sonnet')).status).toBe(200);
});

test('request cap is exact under concurrency', async () => {
  const { key, id } = mk({ maxRequests: 3 });
  const codes = await Promise.all(Array.from({ length: 12 }, () => chat(key).then(async (r) => (await r.text(), r.status))));
  expect(codes.filter((c) => c === 200)).toHaveLength(3);
  expect(codes.filter((c) => c === 429)).toHaveLength(9);
  expect(hub.engine.repos.gatewayKeys.get(id)!.usedRequests).toBe(3);
});

test('token cap stops the key after the reply that crossed it', async () => {
  const { key } = mk({ maxTokens: 10 });
  const first = await chat(key);
  await first.text();
  expect(first.status).toBe(200);
  await Bun.sleep(20);
  const r = await chat(key);
  expect(r.status).toBe(429);
  expect(await errOf(r)).toContain('used its 10 tokens');
});

test('period budget rolls over; refusal says when it frees up', async () => {
  const day = 86_400_000;
  const { key, id } = mk({ maxRequests: 1, budgetPeriod: 'day', periodStart: Date.now() - day - 60_000 });
  expect(hub.engine.repos.gatewayKeys.takeRequest(id)).toBe(true);
  // last period's request does not count: a new day
  expect((await chat(key)).status).toBe(200);
  const row = hub.engine.repos.gatewayKeys.get(id)!;
  expect(row.usedRequests).toBe(1);
  expect(row.periodStart!).toBeGreaterThan(Date.now() - day);
  const r = await chat(key);
  expect(r.status).toBe(429);
  expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0);
});

test('periods follow the hub zone: local midnight, Monday 00:00, calendar months clamped to the last day', () => {
  const at = (iso: string) => Date.parse(iso);
  // 01:30 on the 14th in Kolkata: the day started at 18:30Z on the 13th
  expect(currentPeriod(0, 'day', at('2026-12-13T20:00:00Z'), 'Asia/Kolkata')).toEqual({ start: at('2026-12-13T18:30:00Z'), end: at('2026-12-14T18:30:00Z') });
  // Saturday evening in New York: the week began Monday the 7th, local midnight
  expect(currentPeriod(0, 'week', at('2026-12-13T03:00:00Z'), 'America/New_York')).toEqual({ start: at('2026-12-07T05:00:00Z'), end: at('2026-12-14T05:00:00Z') });
  const jan31 = at('2026-01-31T10:00:00Z');
  expect(currentPeriod(jan31, 'month', at('2026-02-20T00:00:00Z'), 'UTC')).toEqual({ start: at('2026-01-31T00:00:00Z'), end: at('2026-02-28T00:00:00Z') });
  expect(currentPeriod(jan31, 'month', at('2026-03-05T00:00:00Z'), 'UTC')).toEqual({ start: at('2026-02-28T00:00:00Z'), end: at('2026-03-31T00:00:00Z') });
  expect(currentPeriod(jan31, 'month', at('2026-04-30T12:00:00Z'), 'UTC')).toEqual({ start: at('2026-04-30T00:00:00Z'), end: at('2026-05-31T00:00:00Z') });
});

test('window share refuses at the limit; a 90% full window lets the owner go first', async () => {
  const { key } = mk({ maxWindowShare: 0.2 });
  util = 0.35; // this reply moves the window from 10% to 35%
  const first = await chat(key);
  await first.text();
  expect(first.status).toBe(200);
  setWindow(35);
  const r = await chat(key);
  expect(r.status).toBe(429);
  expect(await errOf(r)).toContain('20% of the plan window');
  const plain = mk();
  setWindow(95);
  const full = await chat(plain.key);
  expect(full.status).toBe(429);
  expect(await errOf(full)).toContain("owner's own chats go first");
});

test('window share: no window reading refuses a capped key; parallel calls cannot overshoot', async () => {
  setWindow(undefined);
  const capped = mk({ maxWindowShare: 0.5 });
  const blind = await chat(capped.key);
  expect(blind.status).toBe(503);
  expect(await errOf(blind)).toContain('no plan window reading');
  // an uncapped key still runs without a reading
  expect((await chat(mk().key)).status).toBe(200);
  setWindow(10);
  util = 0.7; // one reply alone uses 60% of the window, more than the 50% cap
  const codes = await Promise.all(Array.from({ length: 6 }, () => chat(capped.key).then(async (r) => (await r.text(), r.status))));
  expect(codes.filter((c) => c === 200)).toHaveLength(1);
  expect(codes.filter((c) => c === 429)).toHaveLength(5);
  setWindow(70);
  expect((await chat(capped.key)).status).toBe(429);
});

test('paid fallback: never for job keys, only when on, priced and within max_usd', async () => {
  const paid = (key: string, model = 'claude-sonnet-4-5') =>
    fetch(`${hub.url}/gw/anthropic/v1/messages`, { method: 'POST', headers: { 'x-api-key': key, 'content-type': 'application/json', 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model, max_tokens: 5, messages: [] }) });
  expect((await paid(mk().key)).status).toBe(403);
  const job = mintJobKey(hub.engine.repos, { jobId: 'wfr_paid', name: 'j', models: ['anthropic/claude-sonnet-4-5'] });
  const j = await paid(job.key);
  expect(j.status).toBe(403);
  expect(await errOf(j)).toContain('job keys never use paid');
  const on = mk({ paidFallback: true, maxUsd: 1 });
  const unpriced = await paid(on.key, 'claude-x');
  expect(unpriced.status).toBe(403);
  expect(await errOf(unpriced)).toContain('has no price');
  expect((await paid(on.key)).status).toBe(200);
  await Bun.sleep(20);
  expect(hub.engine.repos.gatewayKeys.get(on.id)!.usedUsd).toBeCloseTo((3 * 3 + 4 * 15) / 1e6, 9);
  hub.engine.repos.gatewayKeys.addUse(on.id, 0, 1);
  const spent = await paid(on.key);
  expect(spent.status).toBe(429);
  expect(await errOf(spent)).toContain('spent its $1');
});

test('pause and resume through PATCH; expiry', async () => {
  const made = (await hub.api('/api/gateway/keys', { method: 'POST', json: { name: 'p', kind: 'owner', network: ['tailscale'] } }).then((r) => r.json())) as GatewayKey & { key: string };
  behindProxy();
  const ts = { 'x-forwarded-for': '100.101.2.3' };
  expect((await hub.api(`/api/gateway/keys/${made.id}`, { method: 'PATCH', json: { paused: true } })).status).toBe(200);
  const r = await chat(made.key, undefined, ts);
  expect(r.status).toBe(403);
  expect(await errOf(r)).toContain('paused');
  await hub.api(`/api/gateway/keys/${made.id}`, { method: 'PATCH', json: { paused: false } });
  expect((await chat(made.key, undefined, ts)).status).toBe(200);
  const old = mk({ expiresAt: Date.now() - 1000 });
  const e = await chat(old.key);
  expect(e.status).toBe(401);
  expect(await errOf(e)).toContain('expired');
});

test('a pause or revoke while the request body is still arriving stops that request', async () => {
  for (const act of ['pause', 'revoke'] as const) {
    const k = mk();
    const enc = new TextEncoder();
    let go!: () => void;
    const gate = new Promise<void>((r) => (go = r));
    const body = new ReadableStream<Uint8Array>({
      async start(c) {
        c.enqueue(enc.encode('{"model":"team/claude-opus",'));
        await gate;
        c.enqueue(enc.encode('"messages":[]}'));
        c.close();
      },
    });
    const pending = fetch(`${hub.url}/gw/p/cliproxy/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${k.key}`, 'content-type': 'application/json' }, body, duplex: 'half' } as RequestInit);
    await Bun.sleep(80);
    if (act === 'pause') hub.engine.repos.gatewayKeys.setPaused(k.id, true);
    else hub.engine.repos.gatewayKeys.revoke(k.id);
    go();
    const r = await pending;
    expect(r.status).toBe(act === 'pause' ? 403 : 401);
  }
});

test('network: forwarded addresses count only behind the hub own proxy, and only from a loopback peer', async () => {
  const ts = mk({ network: ['tailscale'] });
  const lan = mk({ network: ['lan'] });
  const local = mk({ network: ['loopback'] });
  // remote access off: no proxy in front, so a header is just a claim; the caller is this machine
  expect((await chat(ts.key, undefined, { 'x-forwarded-for': '100.101.2.3' })).status).toBe(403);
  expect((await chat(lan.key)).status).toBe(403);
  expect((await chat(lan.key, undefined, { 'x-forwarded-for': '192.168.1.4' })).status).toBe(403);
  expect((await chat(local.key)).status).toBe(200);
  // behind Tailscale serve every socket peer is 127.0.0.1: the forwarded address decides
  behindProxy();
  expect((await chat(ts.key, undefined, { 'x-forwarded-for': '100.101.2.3' })).status).toBe(200);
  expect((await chat(ts.key)).status).toBe(403);
  expect((await chat(lan.key, undefined, { 'x-forwarded-for': '100.101.2.3' })).status).toBe(403);
  expect((await chat(lan.key, undefined, { 'x-forwarded-for': '192.168.1.4' })).status).toBe(200);
  expect((await chat(lan.key, undefined, { 'x-forwarded-for': '203.0.113.9' })).status).toBe(403);
  // a non-loopback peer is the caller whatever it forwards
  expect(keyPeer('192.168.1.9', '100.64.0.1', true)).toBe('192.168.1.9');
  expect(keyPeer('127.0.0.1', '100.64.0.1', false)).toBe('127.0.0.1');
  expect(peerAllowed('127.0.0.1', ['lan', 'tailscale'])).toBe(false);
  expect(peerAllowed('100.64.0.1', ['lan'])).toBe(false);
  expect(peerAllowed('', ['lan'])).toBe(false);
});

test('"any" needs remote access on, at creation and on use', async () => {
  const res = await hub.api('/api/gateway/keys', { method: 'POST', json: { name: 'x', kind: 'owner', network: ['any'] } });
  expect(res.status).toBe(400);
  expect(await res.text()).toContain('needs remote access on');
  const any = mk({ network: ['any'] });
  const r = await chat(any.key);
  expect(r.status).toBe(403);
  expect(await errOf(r)).toContain('needs remote access on');
  expect(() => ownerKeyFields({ kind: 'job' }, true)).toThrow();
  expect(() => ownerKeyFields({ kind: 'owner', paidFallback: true }, true)).toThrow('maxUsd');
});

test('a legacy gateway key keeps today’s behaviour', async () => {
  const legacy = (await hub.api('/api/gateway/keys', { method: 'POST', json: { name: 'old' } }).then((r) => r.json())) as GatewayKey & { key: string };
  expect(legacy.kind).toBeUndefined();
  setWindow(95);
  expect((await chat(legacy.key, 'anything', { 'x-forwarded-for': '203.0.113.9' })).status).toBe(200);
});
