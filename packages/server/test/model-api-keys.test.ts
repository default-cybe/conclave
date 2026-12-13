/**
 * Model API keys (SPEC §4, §12 row 7): owner and job keys on the gateway, with
 * a fake CLIProxyAPI upstream. No CLIProxyAPI runs.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import type { Server } from 'bun';
import { createHash, randomBytes } from 'node:crypto';
import type { ConclaveConfig } from '@conclave/core/config/index.ts';
import type { GatewayKey } from '@conclave/core/storage/repos.ts';
import { mintJobKey, revokeJobKeys } from '@conclave/core/gateway/jobKeys.ts';
import { checkStatic, currentPeriod, ownerKeyFields, peerAllowed } from '../src/gateway/keyPolicy';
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
        await Bun.sleep(5);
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
});
afterAll(async () => {
  await hub.stop();
  upstream.stop(true);
});
beforeEach(() => {
  util = 0.1;
  setWindow(10);
});

function setWindow(percent: number) {
  hub.engine.repos.usage.setLimit({ provider: 'cliproxy', label: 'plan', windows: [{ name: '5h', usedPercent: percent, resetsAt: Date.now() + 3_600_000 }], updatedAt: Date.now(), source: 'headers' });
}

/** A model API key straight in the table (owner kind, LAN by default); returns the secret. */
function mk(fields: Partial<GatewayKey> = {}): { key: string; id: string } {
  const key = `cgw_${randomBytes(20).toString('base64url')}`;
  const id = `gwk_t${randomBytes(6).toString('hex')}`;
  hub.engine.repos.gatewayKeys.insert({ id, name: 't', prefix: key.slice(0, 10), createdAt: Date.now(), revoked: false, kind: 'owner', network: ['lan'], keyHash: createHash('sha256').update(key).digest('hex'), ...fields });
  return { key, id };
}

const chat = (key: string, model = 'team/claude-opus', headers: Record<string, string> = {}) =>
  fetch(`${hub.url}/gw/p/cliproxy/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', ...headers }, body: JSON.stringify({ model, messages: [{ role: 'user', content: 'hi' }] }) });
const errOf = async (r: Response) => ((await r.json()) as { error: { message: string } }).error.message;

test('/gw/p/cliproxy end to end: an owner key made through the API reaches the plan and counts its use', async () => {
  const made = (await hub.api('/api/gateway/keys', { method: 'POST', json: { name: 'n8n', kind: 'owner', budget: { period: 'day', maxRequests: 50 } } }).then((r) => r.json())) as GatewayKey & { key: string };
  expect(made.key).toMatch(/^cgw_/);
  expect(made).toMatchObject({ kind: 'owner', network: ['tailscale', 'lan'], budgetPeriod: 'day', maxRequests: 50 });
  const res = await chat(made.key);
  expect(res.status).toBe(200);
  expect(got.at(-1)).toMatchObject({ path: '/cpa/v1/chat/completions', auth: 'Bearer cpa-local-key', model: 'team/claude-opus' });
  await res.text();
  await Bun.sleep(20);
  const row = hub.engine.repos.gatewayKeys.get(made.id)!;
  expect(row).toMatchObject({ usedRequests: 1, usedTokens: 15 });
  // only the hash is kept
  expect(JSON.stringify(hub.engine.repos.gatewayKeys.list())).not.toContain(made.key);
  const audit = hub.engine.repos.audit.list({ limit: 20 }).find((a) => a.action === 'gateway.key.use');
  expect(audit?.detail).toContain('team/claude-opus 15 tokens from 127.0.0.1');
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
  expect(currentPeriod(0, 'month', Date.UTC(1970, 2, 5)).start).toBe(Date.UTC(1970, 2, 1));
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

test('paid fallback: never for job keys, only when on and within max_usd', async () => {
  const paid = (key: string) =>
    fetch(`${hub.url}/gw/anthropic/v1/messages`, { method: 'POST', headers: { 'x-api-key': key, 'content-type': 'application/json', 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model: 'claude-x', max_tokens: 5, messages: [] }) });
  expect((await paid(mk().key)).status).toBe(403);
  const job = mintJobKey(hub.engine.repos, { jobId: 'wfr_paid', name: 'j', models: ['anthropic/claude-x'] });
  hub.engine.repos.db.query("UPDATE gateway_keys SET network = 'loopback,lan' WHERE id = ?").run(job.id);
  const j = await paid(job.key);
  expect(j.status).toBe(403);
  expect(await errOf(j)).toContain('job keys never use paid');
  const on = mk({ paidFallback: true, maxUsd: 1 });
  expect((await paid(on.key)).status).toBe(200);
  hub.engine.repos.gatewayKeys.addUse(on.id, 0, 1);
  const spent = await paid(on.key);
  expect(spent.status).toBe(429);
  expect(await errOf(spent)).toContain('spent its $1');
});

test('pause and resume through PATCH; expiry', async () => {
  const made = (await hub.api('/api/gateway/keys', { method: 'POST', json: { name: 'p', kind: 'owner' } }).then((r) => r.json())) as GatewayKey & { key: string };
  expect((await hub.api(`/api/gateway/keys/${made.id}`, { method: 'PATCH', json: { paused: true } })).status).toBe(200);
  const r = await chat(made.key);
  expect(r.status).toBe(403);
  expect(await errOf(r)).toContain('paused');
  await hub.api(`/api/gateway/keys/${made.id}`, { method: 'PATCH', json: { paused: false } });
  expect((await chat(made.key)).status).toBe(200);
  const old = mk({ expiresAt: Date.now() - 1000 });
  const e = await chat(old.key);
  expect(e.status).toBe(401);
  expect(await errOf(e)).toContain('expired');
});

test('network comes from the socket peer: forwarded headers never let a key in', async () => {
  // the test client is 127.0.0.1; a Tailscale-only key is refused whatever x-forwarded-for claims
  const ts = mk({ network: ['tailscale'] });
  expect((await chat(ts.key, undefined, { 'x-forwarded-for': '100.101.2.3' })).status).toBe(403);
  // headers can only make it stricter: a LAN key from a "remote" forwarded address is refused
  const lan = mk({ network: ['lan'] });
  expect((await chat(lan.key)).status).toBe(200);
  expect((await chat(lan.key, undefined, { 'x-forwarded-for': '203.0.113.9' })).status).toBe(403);
  expect(peerAllowed('100.64.0.1', ['tailscale'])).toBe(true);
  expect(peerAllowed('192.168.1.4', ['tailscale'])).toBe(false);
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

test("a key never reaches a member's plans", async () => {
  const m = mk();
  hub.engine.repos.db.query("UPDATE gateway_keys SET account_id = 'acc_member' WHERE id = ?").run(m.id);
  const r = await chat(m.key);
  expect(r.status).toBe(403);
  expect(await errOf(r)).toContain("only reach the owner's plans");
  const base = { now: 0, peer: '127.0.0.1', remoteCall: false, remoteOn: false, ownerId: 'owner', method: 'POST' };
  expect(checkStatic({ id: 'k', name: 'k', prefix: 'p', createdAt: 0, revoked: false, kind: 'owner', accountId: 'acc_x', network: ['lan'] }, base)?.status).toBe(403);
});

test('a legacy gateway key keeps today’s behaviour', async () => {
  const legacy = (await hub.api('/api/gateway/keys', { method: 'POST', json: { name: 'old' } }).then((r) => r.json())) as GatewayKey & { key: string };
  expect(legacy.kind).toBeUndefined();
  setWindow(95);
  expect((await chat(legacy.key, 'anything', { 'x-forwarded-for': '203.0.113.9' })).status).toBe(200);
});
