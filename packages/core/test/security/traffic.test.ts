/**
 * HttpSend, HttpRace, HttpRaw and Traffic (security/traffic/, tools/http.ts,
 * tools/traffic.ts) against servers this file starts. 127.0.0.1 is the lab.
 * 0.0.0.0 reaches the same servers but is no loopback name to the gateway, so
 * it plays the live host that needs a grant.
 *
 *   bun test packages/core/test/security/traffic.test.ts
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createSecureServer, type ServerHttp2Stream } from 'node:http2';
import { createServer as createTcp, type AddressInfo, type Server as TcpServer } from 'node:net';
import { join } from 'node:path';
import { EngineToolHost } from '../../src/engine/host';
import { builtinAgents } from '../../src/extensions/builtin-agents';
import type { AgentDef } from '../../src/extensions/types';
import { LocalMachine } from '../../src/machine/local';
import { isHubPrivatePath } from '../../src/machine/private';
import { addGrant, checkGrant, grantsOf } from '../../src/security/grants';
import { SecurityProjects } from '../../src/security/projects';
import { parseScope } from '../../src/security/scope';
import { TargetLogins } from '../../src/security/target-logins';
import { check } from '../../src/security/traffic/checks';
import { readRaw } from '../../src/security/traffic/raw';
import type { RoleSource } from '../../src/security/traffic/roles';
import { MAX_EXCHANGES, TrafficStore, redactExchange, type Exchange, type RawExchange } from '../../src/security/traffic/store';
import { huntGate, stopEgress, type EgressHost } from '../../src/session/egress';
import { builtinTools, filterTools } from '../../src/tools';
import { HttpRaceTool, HttpRawTool, HttpSendTool } from '../../src/tools/http';
import { TrafficTool } from '../../src/tools/traffic';
import type { Tool } from '../../src/tools/types';
import type { Session } from '../../src/types';
import { startTestEngine } from '../engine/harness';
import { fakeHost, makeCtx, tempDir } from '../tools/helpers';

const SCOPE = 'program: acme\nin_scope: ["0.0.0.0", "app.acme.com"]\nout_of_scope: ["admin.acme.com", "0.0.0.0/billing/**"]\nrate_limit_rps: 100\nrequest_budget: 300\n';
const TOKENS: Record<string, string> = { alice: 'alice-tok-Zq81xWv02', bob: 'bob-tok-Lm55sPr93' };
// made for this file: CN=lab.test, no other use
const KEY = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgpDwJPL7Z3aZE3+jC
ryIKSBM8pVxVmZal8/djT6/xefWhRANCAATeHWrAETTY0E/vPHdiUOLGAi9AI2ud
JN4BMxAg5u94tPU5so34EZosLPgG9povyPCUw6wKxMdCOLXWAFfRKDxo
-----END PRIVATE KEY-----`;
const CERT = `-----BEGIN CERTIFICATE-----
MIIBkDCCATagAwIBAgIUK6bhzDGYTwu7vJFFFddnrEa8fcQwCgYIKoZIzj0EAwIw
EzERMA8GA1UEAwwIbGFiLnRlc3QwHhcNMjYxMjIzMDE1MTAzWhcNMzYxMjIwMDE1
MTAzWjATMREwDwYDVQQDDAhsYWIudGVzdDBZMBMGByqGSM49AgEGCCqGSM49AwEH
A0IABN4dasARNNjQT+88d2JQ4sYCL0Aja50k3gEzECDm73i09TmyjfgRmiws+Ab2
mi/I8JTDrArEx0I4tdYAV9EoPGijaDBmMB0GA1UdDgQWBBQILb5KJqDWCdb18zRG
7JWd6+0SbzAfBgNVHSMEGDAWgBQILb5KJqDWCdb18zRG7JWd6+0SbzAPBgNVHRMB
Af8EBTADAQH/MBMGA1UdEQQMMAqCCGxhYi50ZXN0MAoGCCqGSM49BAMCA0gAMEUC
IDB7lJD0XTz0lSoCiejRVuy6CyFcL0RiQdPS8gBrM8ypAiEAtYd27c0zkl/Ng/Sw
PQcZnorY74LJRKCssbevsrmHIdc=
-----END CERTIFICATE-----`;

let dir: { dir: string; cleanup: () => void };
/** The hub's home, where the store's key and the egress log go: never the real one. */
let home: { dir: string; cleanup: () => void };
const realHome = process.env.CONCLAVE_HOME;
let host: EgressHost;
let session: Session;
let member: boolean;
let app: Server;
let port: number;
let hits: Array<{ method: string; url: string; headers: Record<string, unknown>; body: string; at: number }>;
let closers: Array<() => void>;
let coupons: number;

/** Two tenants. Notes check their owner, invoices do not: that is the planted bug. /about is public. */
const OWNED: Record<string, Record<string, string>> = { notes: { 'note-1001': 'alice', 'note-2002': 'bob' }, invoices: { 'inv-7101': 'alice', 'inv-8202': 'bob' } };

const listen = (s: { listen(port: number, host: string, cb: () => void): unknown; address(): unknown; close(): unknown }) =>
  new Promise<number>((resolve) => {
    closers.push(() => s.close());
    s.listen(0, '0.0.0.0', () => resolve((s.address() as AddressInfo).port));
  });

beforeEach(async () => {
  member = false;
  hits = [];
  closers = [];
  coupons = 1;
  dir = tempDir();
  home = tempDir();
  process.env.CONCLAVE_HOME = home.dir;
  mkdirSync(join(dir.dir, 'targets', 'acme'), { recursive: true });
  writeFileSync(join(dir.dir, 'targets', 'acme', 'scope.yaml'), SCOPE);
  const kv = new Map<string, unknown>();
  session = { id: 'hunt', cwd: dir.dir, agent: 'security', device: 'local', chat: { security: true } } as unknown as Session;
  const machine = new LocalMachine();
  host = {
    getSession: (id) => (id === 'hunt' ? session : undefined),
    agentFor: () => ({ name: 'security', description: '', prompt: '' }) as AgentDef,
    machineFor: () => machine,
    isMemberSession: () => member,
    repos: { kv: { get: <T>(k: string, f: T) => (kv.has(k) ? (structuredClone(kv.get(k)) as T) : f), set: (k: string, v: unknown) => void kv.set(k, structuredClone(v)) } },
    config: { paths: { home: home.dir } },
  };
  app = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (d) => chunks.push(d));
    req.on('end', async () => {
      const body = Buffer.concat(chunks).toString();
      hits.push({ method: req.method!, url: req.url!, headers: req.headers, body, at: performance.now() });
      const send = (status: number, data: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(status, { 'content-type': typeof data === 'string' ? 'text/html' : 'application/json', ...headers });
        res.end(typeof data === 'string' ? data : JSON.stringify(data));
      };
      const path = req.url!.split('?')[0];
      if (path === '/about') return send(200, '<h1>About us</h1><p>We keep notes and invoices for small shops.</p>');
      if (path === '/moved') return send(302, '', { location: '/elsewhere?token=redirect-secret-5512' });
      if (path === '/echo') return send(200, { you: req.headers.authorization, session_token: 'server-made-9931x', body });
      const who = Object.keys(TOKENS).find((n) => req.headers.authorization === `Bearer ${TOKENS[n]}`);
      if (!who) return send(401, { error: 'log in' });
      if (path === '/api/coupon') {
        const left = coupons;
        // the race: checked, then used later
        await Bun.sleep(30);
        if (left < 1) return send(409, { used: true });
        coupons = left - 1;
        return send(200, { discount: 10 });
      }
      const [, , kind, id] = path.split('/');
      if (!OWNED[kind]) return send(404, { error: 'no' });
      if (!id) return send(200, Object.keys(OWNED[kind]).filter((k) => OWNED[kind][k] === who).map((k) => ({ id: k })));
      const owner = OWNED[kind][id];
      if (!owner || (kind === 'notes' && owner !== who)) return send(403, { error: 'not yours' });
      return send(200, { id, owner, text: `the private ${kind} text of ${owner}` });
    });
  });
  port = await listen(app);
});

afterEach(async () => {
  await stopEgress(host);
  app.closeAllConnections();
  for (const c of closers) c();
  dir.cleanup();
  home.cleanup();
  if (realHome === undefined) delete process.env.CONCLAVE_HOME;
  else process.env.CONCLAVE_HOME = realHome;
});

const roles: RoleSource = async (label) => (label === undefined ? undefined : TOKENS[label] ? { label, headers: { Authorization: `Bearer ${TOKENS[label]}`, 'X-Tenant-Pass': `${label}-pass-4410` } } : { error: `role ${label} is not logged in` });

const call = async (tool: Tool<any>, input: Record<string, unknown>) => {
  const ctx = makeCtx({ cwd: dir.dir, host: fakeHost({ huntGate: () => huntGate(host, session), targetRole: roles, targetSecret: (_, name) => (name === 'app-key' ? 'plain-app-key-7788' : undefined) }) });
  const r = await tool.run(input as never, ctx);
  return { text: r.content as string, isError: !!r.isError };
};
const send = (path: string, role?: string, over: Record<string, unknown> = {}) => call(HttpSendTool, { url: `http://127.0.0.1:${port}${path}`, ...(role ? { role } : {}), ...over });
const live = (path: string) => `http://0.0.0.0:${port}${path}`;
const grant = (requestBudget: number, over: Record<string, unknown> = {}) => {
  const c = checkGrant({ hosts: ['0.0.0.0'], requestBudget, ...over }, [parseScope(SCOPE)]);
  if (!c.ok) throw new Error(c.why);
  addGrant(host.repos.kv, 'hunt', c.grant);
};
const used = () => grantsOf(host.repos.kv, 'hunt')[0].used ?? 0;
const folder = () => join(dir.dir, 'findings', 'acme-traffic');
const stored = () => new TrafficStore(dir.dir, folder()).all();
/** Every file of the hunt: the store, exports and the egress log. */
const everything = () =>
  [join(dir.dir, 'findings'), join(home.dir, 'egress')]
    .filter((d) => existsSync(d))
    .flatMap((d) => (readdirSync(d, { recursive: true }) as string[]).map((f) => join(d, f)))
    .filter((f) => statSync(f).isFile())
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');

describe('the gate', () => {
  test('ungranted, out-of-scope and unlisted hosts are refused before a byte leaves, by every sending tool', async () => {
    let connections = 0;
    app.on('connection', () => connections++);
    const raw = 'GET / HTTP/1.1\r\nHost: 0.0.0.0\r\n\r\n';
    expect(await call(HttpSendTool, { url: live('/about') })).toMatchObject({ isError: true, text: expect.stringContaining('no approval grant') });
    expect(await call(HttpRaceTool, { url: live('/about'), count: 2 })).toMatchObject({ isError: true, text: expect.stringContaining('no approval grant') });
    expect(await call(HttpRawTool, { host: '0.0.0.0', port, raw })).toMatchObject({ isError: true, text: expect.stringContaining('no approval grant') });
    grant(5);
    expect((await call(HttpSendTool, { url: live('/billing/1') })).text).toContain('out of scope');
    expect((await call(HttpSendTool, { url: live('/%62illing/1') })).text).toContain('out of scope');
    expect((await call(HttpRawTool, { host: '0.0.0.0', port, raw: 'GET /a/../billing/1 HTTP/1.1\r\nHost: 0.0.0.0\r\n\r\n' })).text).toContain('out of scope');
    expect((await call(HttpSendTool, { url: 'https://example.org/' })).text).toContain('not in scope.yaml');
    expect(connections).toBe(0);
    expect(used()).toBe(0);
    expect(existsSync(folder())).toBe(false);
  });

  test('each request counts, a spent budget refuses, and a race larger than the budget left is refused whole', async () => {
    grant(4);
    expect((await call(HttpSendTool, { url: live('/about') })).text).toContain('3 left');
    expect((await call(HttpRaceTool, { url: live('/about'), count: 4 })).text).toContain('3 requests left, fewer than the 4');
    expect(hits).toHaveLength(1);
    expect((await call(HttpRaceTool, { url: live('/about'), count: 3 })).isError).toBe(false);
    expect(used()).toBe(4);
    expect(hits).toHaveLength(4);
    expect((await call(HttpSendTool, { url: live('/about') })).text).toContain('spent its budget');
    expect(hits).toHaveLength(4);
  });

  test('the rate holds, and a race takes its tokens before it is let go', async () => {
    grant(50, { rateRps: 5 });
    const start = performance.now();
    await call(HttpRaceTool, { url: live('/about'), count: 8 });
    // 5 tokens at once, 3 more at 5 per second
    expect(performance.now() - start).toBeGreaterThan(550);
    expect(hits).toHaveLength(8);
    expect(hits[7].at - hits[0].at).toBeLessThan(100);
  });

  test('a grant that names accounts covers only those roles', async () => {
    grant(5, { accounts: ['alice'] });
    expect((await call(HttpSendTool, { url: live('/api/notes'), role: 'bob' })).text).toContain('not bob');
    expect((await call(HttpSendTool, { url: live('/api/notes'), role: 'alice' })).text).toContain('status 200');
  });

  test('an account may say more than the login label it stands for', async () => {
    const c = checkGrant({ hosts: ['0.0.0.0'], requestBudget: 5, accounts: ['Alice (test tenant)'] }, [parseScope(`${SCOPE}accounts: ["Alice (test tenant)", "bob"]\n`)]);
    if (!c.ok) throw new Error(c.why);
    addGrant(host.repos.kv, 'hunt', c.grant);
    expect((await call(HttpSendTool, { url: live('/api/notes'), role: 'alice' })).text).toContain('status 200');
    expect((await call(HttpSendTool, { url: live('/api/notes'), role: 'bob' })).text).toContain('not bob');
    expect((await call(HttpSendTool, { url: live('/api/notes'), role: 'test' })).text).toContain('not test');
  });

  test("the program's own headers go on every live request and on no lab request; raw bytes must hold them", async () => {
    writeFileSync(join(dir.dir, 'targets', 'acme', 'scope.yaml'), `${SCOPE}headers:\n  X-Bug-Bounty: kaivo\n`);
    grant(10);
    await call(HttpSendTool, { url: live('/about'), headers: { 'x-bug-bounty': 'someone else' } });
    await call(HttpRaceTool, { url: live('/about'), count: 2 });
    expect(hits.map((h) => h.headers['x-bug-bounty'])).toEqual(['kaivo', 'kaivo', 'kaivo']);
    await send('/about');
    expect(hits[3].headers['x-bug-bounty']).toBeUndefined();
    const raw = (extra = '') => call(HttpRawTool, { host: '0.0.0.0', port, raw: `GET /about HTTP/1.1\r\nHost: 0.0.0.0\r\n${extra}Connection: close\r\n\r\n` });
    expect(await raw()).toMatchObject({ isError: true, text: expect.stringContaining('wants the header X-Bug-Bounty: kaivo') });
    expect(hits).toHaveLength(4);
    expect((await raw('x-bug-bounty: kaivo\r\n')).isError).toBe(false);
  });

  test('a grant covers its requests without another question, but never a DELETE, a lab host or a path out of scope', async () => {
    const covered = (tool: Tool<any>, input: Record<string, unknown>) => tool.granted!(input, fakeHost({ huntGate: () => huntGate(host, session) }));
    expect(await covered(HttpSendTool, { url: live('/about') })).toBe(false);
    grant(5);
    expect(await covered(HttpSendTool, { url: live('/about') })).toBe(true);
    expect(await covered(HttpRaceTool, { url: live('/api/coupon'), method: 'POST', count: 3 })).toBe(true);
    for (const input of [{ url: live('/api/notes/note-1001'), method: 'DELETE' }, { url: live('/billing/1') }, { url: `http://127.0.0.1:${port}/about` }, { url: 'https://example.org/' }, { exchange: 'x9' }]) {
      expect(await covered(HttpSendTool, input), JSON.stringify(input)).toBe(false);
    }
    expect(await covered(HttpRaceTool, { url: live('/about'), variants: [{}, { method: 'DELETE' }] })).toBe(false);
    // asking counts nothing, and raw bytes are always shown to the owner
    expect([used(), hits.length, HttpRawTool.granted]).toEqual([0, 0, undefined]);
  });

  test('a member is refused, and so is a session outside a hunt', async () => {
    member = true;
    for (const [tool, input] of [[HttpSendTool, { url: live('/') }], [HttpRaceTool, { url: live('/') }], [HttpRawTool, { host: '127.0.0.1', port, raw: 'x' }], [TrafficTool, { action: 'list' }]] as Array<[Tool<any>, any]>) {
      expect(await call(tool, input)).toMatchObject({ isError: true, text: expect.stringContaining("owner's sessions only") });
    }
    member = false;
    session = { ...session, chat: {}, agent: 'coder' } as unknown as Session;
    host.agentFor = () => ({ name: 'coder', description: '', prompt: '' }) as AgentDef;
    expect(await call(TrafficTool, { action: 'list' })).toMatchObject({ isError: true, text: expect.stringContaining('only in a Security session') });
    expect(hits).toEqual([]);
  });
});

describe('HttpSend', () => {
  test('sends as a role, and no role value or secret is in the output, a file or an error', async () => {
    const out = [
      await send('/echo?api_key=query-secret-6612', 'alice', { method: 'POST', body: JSON.stringify({ user: 'al', password: 'hunter2!' }), headers: { 'x-api-key': '${secret:app-key}' } }),
      await send('/moved', 'alice'),
      await call(HttpSendTool, { url: 'http://127.0.0.1:1/', role: 'alice' }),
      await send('/', 'carol'),
      await send('/', undefined, { headers: { 'x-api-key': '${secret:nope}' } }),
    ];
    expect(hits[0].headers).toMatchObject({ authorization: `Bearer ${TOKENS.alice}`, 'x-api-key': 'plain-app-key-7788', 'x-tenant-pass': 'alice-pass-4410' });
    expect(hits[0].body).toContain('hunter2!');
    expect(out[0].text).toContain('sent as alice');
    expect(out[1].text).toContain('A redirect, not followed');
    expect(hits.map((h) => h.url)).not.toContain('/elsewhere');
    expect(out[2].isError).toBe(true);
    expect(out[3].text).toContain('role carol is not logged in');
    expect(out[4].text).toContain('${secret:nope} is not set');
    const har = await call(TrafficTool, { action: 'export' });
    const text = [...out.map((o) => o.text), har.text, (await call(TrafficTool, { action: 'list' })).text, (await call(TrafficTool, { action: 'get', id: 'x1' })).text, everything()].join('\n');
    for (const secret of [TOKENS.alice, 'alice-pass-4410', 'plain-app-key-7788', 'hunter2!', 'query-secret-6612', 'server-made-9931x', 'redirect-secret-5512', Buffer.from(TOKENS.alice).toString('base64').replace(/=+$/, '')]) {
      expect({ secret, leaked: text.includes(secret) }).toEqual({ secret, leaked: false });
    }
    expect(text).toMatch(/authorization: Bearer secret_[0-9a-f]{12}/i);
  });

  test('replays a stored exchange with changes, and leaves out what it only has a hash of', async () => {
    await send('/api/notes/note-1001', 'alice', { headers: { 'x-trace': 'one' } });
    const bob = await call(HttpSendTool, { exchange: 'x1', role: 'bob' });
    expect(bob.text).toContain('status 403');
    expect(hits[1]).toMatchObject({ url: '/api/notes/note-1001', headers: { authorization: `Bearer ${TOKENS.bob}`, 'x-trace': 'one' } });
    const anon = await call(HttpSendTool, { exchange: 'x1' });
    expect(anon.text).toContain('Not sent, since their stored values are only hashes: authorization');
    expect(hits[2].headers.authorization).toBeUndefined();
    expect((await stored()).map((x) => x.who)).toEqual(['alice', 'bob', 'anon']);
    expect((await call(HttpSendTool, { exchange: 'x99' })).text).toContain('no stored exchange x99');
  });

  test('a Host header and a secret in the url are refused', async () => {
    expect((await send('/', undefined, { headers: { Host: 'admin.acme.com' } })).text).toContain('header Host cannot be set');
    expect((await send('/?k=${secret:app-key}')).text).toContain('a secret cannot go in the url');
    expect(hits).toEqual([]);
  });

  test('TLS is checked, except on a lab host', async () => {
    const s = createSecureServer({ key: KEY, cert: CERT, allowHTTP1: true }, (_req, res) => res.end('ok'));
    const p = await listen(s);
    grant(5);
    expect((await call(HttpSendTool, { url: `https://127.0.0.1:${p}/` })).text).toContain('status 200');
    const r = await call(HttpSendTool, { url: `https://0.0.0.0:${p}/` });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/SELF_SIGNED|CERT/);
    expect((await call(HttpRaceTool, { url: `https://0.0.0.0:${p}/`, count: 2 })).text).toMatch(/did not start.*(SELF_SIGNED|CERT)/);
  });
});

describe('HttpRace', () => {
  const spread = () => Math.max(...hits.map((h) => h.at)) - Math.min(...hits.map((h) => h.at));

  test('HTTP/1.1: 20 requests complete together, and a coupon that is checked too early is used twice', async () => {
    const r = await call(HttpRaceTool, { url: `http://127.0.0.1:${port}/api/coupon`, method: 'POST', body: '{"code":"TEN"}', role: 'alice', count: 20 });
    expect(r.text).toContain('Raced 20 requests over HTTP/1.1');
    expect(hits).toHaveLength(20);
    console.log(`HTTP/1.1 spread at the server, 20 requests: ${spread().toFixed(2)} ms. ${/Release:.*/.exec(r.text)![0]}`);
    expect(spread()).toBeLessThan(30);
    expect((await stored()).filter((x) => x.status === 200).length).toBeGreaterThan(1);
    expect(r.text).not.toContain(TOKENS.alice);
    // the control, one after another
    coupons = 1;
    const one = [await send('/api/coupon', 'alice'), await send('/api/coupon', 'alice')];
    expect(one.map((x) => /status (\d+)/.exec(x.text)![1])).toEqual(['200', '409']);
  });

  test('HTTP/2: one write finishes every request', async () => {
    const s = createSecureServer({ key: KEY, cert: CERT });
    s.on('stream', (st: ServerHttp2Stream, h) => {
      let body = '';
      st.on('data', (d) => (body += d));
      st.on('error', () => {});
      st.on('end', () => {
        hits.push({ method: String(h[':method']), url: String(h[':path']), headers: h, body, at: performance.now() });
        st.respond({ ':status': 200, 'content-type': 'application/json' });
        st.end(`{"path":"${h[':path']}"}`);
      });
    });
    const p = await listen(s);
    const r = await call(HttpRaceTool, { url: `https://127.0.0.1:${p}/a`, count: 20, role: 'alice', variants: [{}, { url: `https://127.0.0.1:${p}/b`, method: 'POST', body: '{"n":1}' }] });
    expect(r.text).toContain('Raced 20 requests over HTTP/2');
    expect(r.text).toContain('one write of');
    expect(hits).toHaveLength(20);
    expect(hits.filter((h) => h.body === '{"n":1}')).toHaveLength(10);
    console.log(`HTTP/2 spread at the server, 20 requests: ${spread().toFixed(2)} ms. ${/Release:.*/.exec(r.text)![0]}`);
    expect(spread()).toBeLessThan(30);
    expect(r.text).toContain('2 different answers');
    expect(r.text).toContain('10 x 200');
  });

  test('2 to 30 requests, all to one origin', async () => {
    for (const count of [1, 31]) expect((await call(HttpRaceTool, { url: `http://127.0.0.1:${port}/`, count })).text).toContain('2 to 30');
    expect((await call(HttpRaceTool, { url: `http://127.0.0.1:${port}/`, variants: [{}, { url: 'http://127.0.0.1:1/' }] })).text).toContain('one origin');
    expect(hits).toEqual([]);
  });
});

describe('HttpRaw', () => {
  const CLTE = 'POST / HTTP/1.1\r\nHost: HOST\r\nContent-Length: 6\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\nX';
  let got: string;
  let tcp: number;
  beforeEach(async () => {
    got = '';
    const s: TcpServer = createTcp((c) => {
      c.on('error', () => {});
      c.on('data', (d) => {
        got += d.toString('latin1');
        c.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nSet-Cookie: sid=first-cookie-771\r\n\r\nokHTTP/1.1 404 Not Found\r\nSet-Cookie: sid=second-cookie-882\r\nContent-Length: 0\r\n\r\n');
      });
    });
    tcp = await listen(s);
  });

  test('unclear framing goes to a lab byte for byte, and never to a live host', async () => {
    const lab = CLTE.replace('HOST', '127.0.0.1');
    const r = await call(HttpRawTool, { host: '127.0.0.1', port: tcp, raw: lab });
    expect(got).toBe(lab);
    expect(r.text).toContain('2 answers');
    expect(r.text).toContain('both Content-Length and Transfer-Encoding');
    expect(r.text + everything()).not.toMatch(/first-cookie-771|second-cookie-882/);

    got = '';
    grant(5);
    const refused = await call(HttpRawTool, { host: '0.0.0.0', port: tcp, raw: CLTE.replace('HOST', '0.0.0.0') });
    expect(refused).toMatchObject({ isError: true, text: expect.stringContaining('lab hosts only') });
    expect(got).toBe('');
    expect(used()).toBe(0);
    const plain = 'GET /a%20b HTTP/1.1\r\nHost: 0.0.0.0\r\nConnection: close\r\n\r\n';
    expect((await call(HttpRawTool, { host: '0.0.0.0', port: tcp, raw: plain })).isError).toBe(false);
    expect(got).toBe(plain);
    expect(used()).toBe(1);
  });

  test('what counts as unclear', () => {
    const req = (head: string, body = '', first = 'POST / HTTP/1.1') => readRaw(`${first}\r\nHost: a.test\r\n${head}\r\n${body}`, 'a.test').unclear;
    expect(req('Content-Length: 3\r\n', 'abc')).toBeUndefined();
    expect(req('Transfer-Encoding: chunked\r\n', '3\r\nabc\r\n0\r\n\r\n')).toBeUndefined();
    expect(req('', '', 'GET /x?y=1 HTTP/1.1')).toBeUndefined();
    for (const [head, body, first] of [
      ['Content-Length: 3\r\nContent-Length: 3\r\n', 'abc'],
      ['Content-Length: +3\r\n', 'abc'],
      ['Content-Length: 3, 3\r\n', 'abc'],
      ['Content-Length: 3\r\n', 'abcd'],
      ['Content-Length: 5\r\n', 'abc'],
      ['Content-Length : 3\r\n', 'abc'],
      ['Content_Length: 3\r\n', 'abc'],
      ['Transfer-Encoding: xchunked\r\n', '0\r\n\r\n'],
      ['Transfer-Encoding: chunked\r\n', '0\r\n\r\nGET / HTTP/1.1\r\n\r\n'],
      ['Transfer-Encoding: chunked\r\n', '3;x\r\nabc\r\n0\r\n\r\n'],
      ['X: a\r\n folded\r\n', ''],
      ['X: a\nContent-Length: 3\r\n', ''],
      ['', 'abc', 'GET / HTTP/1.1'],
      ['Content-Length: 18\r\n', 'GET /x HTTP/1.1\r\n\r'],
      ['', '', 'GET  / HTTP/1.1'],
      ['Host: b.test\r\n', ''],
      ['Connection: Content-Length\r\n', ''],
    ] as Array<[string, string, string?]>) expect({ head, body, unclear: !!req(head, body, first) }).toEqual({ head, body, unclear: true });
    expect(readRaw('GET / HTTP/1.1\r\nHost: a.test', 'a.test').unclear).toContain('no end');
  });

  test('a Host header that names another host is refused unless that host is granted too', async () => {
    const raw = (h: string) => `GET / HTTP/1.1\r\nHost: ${h}\r\n\r\n`;
    for (const h of ['example.org', 'admin.acme.com', 'app.acme.com']) {
      expect(await call(HttpRawTool, { host: '127.0.0.1', port: tcp, raw: raw(h) })).toMatchObject({ isError: true, text: expect.stringContaining('name another host') });
    }
    expect((await call(HttpRawTool, { host: '127.0.0.1', port: tcp, raw: 'GET http://example.org/ HTTP/1.1\r\n\r\n' })).text).toContain('name another host');
    expect(got).toBe('');
    grant(5, { hosts: ['0.0.0.0', 'app.acme.com'] });
    expect((await call(HttpRawTool, { host: '0.0.0.0', port: tcp, raw: raw('app.acme.com') })).isError).toBe(false);
    expect(got).toBe(raw('app.acme.com'));
    // a lab address with a live Host is not a lab request
    expect((await call(HttpRawTool, { host: '127.0.0.1', port: tcp, raw: CLTE.replace('HOST', 'app.acme.com') })).text).toContain('lab hosts only');
  });

  test('a named secret is sent and not kept, and not allowed in the request line', async () => {
    const raw = 'GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Thing: ${secret:app-key}\r\n\r\n';
    const r = await call(HttpRawTool, { host: '127.0.0.1', port: tcp, raw });
    expect(got).toContain('X-Thing: plain-app-key-7788');
    expect(r.text + everything()).not.toContain('plain-app-key-7788');
    expect((await call(HttpRawTool, { host: '127.0.0.1', port: tcp, raw: 'GET /${secret:app-key} HTTP/1.1\r\n\r\n' })).text).toContain('request line');
  });
});

describe('store and HAR', () => {
  const raw = (over: Partial<RawExchange> = {}): RawExchange => ({ source: 'har', method: 'GET', url: 'https://app.acme.com/', requestHeaders: [], status: 200, responseHeaders: [], ms: 1, ...over });

  test('files are private, the same secret gives the same hash, and the oldest go when it is full', async () => {
    const store = new TrafficStore(dir.dir, folder());
    const cookie = (v: string) => raw({ requestHeaders: [['Cookie', `sid=${v}`]] });
    const [a, b, c] = await store.add([cookie('session-aaa-1'), cookie('session-aaa-1'), cookie('session-bbb-2')]);
    expect(a.requestHeaders).toEqual(b.requestHeaders);
    expect(a.who).toBe(b.who);
    expect(a.who).not.toBe(c.who);
    for (const f of readdirSync(folder())) expect(statSync(join(folder(), f)).mode & 0o777).toBe(0o600);
    await Promise.all([store.add(Array.from({ length: MAX_EXCHANGES - 3 }, () => raw())), store.add([raw({ url: 'https://app.acme.com/last' })])]);
    const all = await store.all();
    expect(all.length).toBeLessThanOrEqual(MAX_EXCHANGES);
    expect(all.at(-1)!.url).toBe('https://app.acme.com/last');
    expect(all.at(-1)!.id).toBe(`x${MAX_EXCHANGES + 1}`);
    expect(new Set(all.map((x) => x.id)).size).toBe(all.length);
    expect(statSync(join(folder(), 'exchanges.jsonl')).mode & 0o777).toBe(0o600);
  });

  test('a line the hub did not write is no traffic: made up, changed or copied from another store', async () => {
    const [real] = await new TrafficStore(dir.dir, folder()).add([raw({ source: 'send', status: 403 })]);
    const file = join(folder(), 'exchanges.jsonl');
    const line = readFileSync(file, 'utf8');
    const other = join(dir.dir, 'findings', 'other-traffic');
    await new TrafficStore(dir.dir, other).add([raw({ source: 'send' }), raw({ source: 'send' })]);
    writeFileSync(
      file,
      [
        line,
        `${JSON.stringify({ ...real, id: 'x2', status: 200 })}\n`,
        line.replace('"status":403', '"status":200'),
        `${JSON.stringify({ ...JSON.parse(line), sig: 'é'.repeat(64) })}\n`,
        readFileSync(join(other, 'exchanges.jsonl'), 'utf8'),
      ].join(''),
    );
    expect(await stored()).toEqual([real]);
    // the next one is written and counted as if the others were not there
    expect((await new TrafficStore(dir.dir, folder()).add([raw()]))[0].id).toBe('x2');
    expect((await stored()).map((e) => e.id)).toEqual(['x1', 'x2']);
  });

  test('an id is given out once, also after the hunt emptied the file', async () => {
    const store = new TrafficStore(dir.dir, folder());
    await store.add([raw({ url: 'https://app.acme.com/one' })]);
    const file = join(folder(), 'exchanges.jsonl');
    const old = readFileSync(file, 'utf8');
    writeFileSync(file, '');
    expect((await store.add([raw({ url: 'https://app.acme.com/two' })]))[0].id).toBe('x2');
    writeFileSync(file, old + readFileSync(file, 'utf8'));
    expect((await stored()).map((e) => [e.id, e.url])).toEqual([['x1', 'https://app.acme.com/one'], ['x2', 'https://app.acme.com/two']]);
  });

  test('a one-time code is a secret under its name, and an error code is not', async () => {
    const [x] = await new TrafficStore(dir.dir, folder()).add([
      raw({ method: 'POST', requestBody: JSON.stringify({ verificationCode: '482913', sms_code: 730154, code: 'E1234' }), responseBody: JSON.stringify({ backupCodes: ['aaaa-1111'], error_code: 'bad_input', echo: '482913' }) }),
    ]);
    const [y] = await new TrafficStore(dir.dir, folder()).add([raw({ method: 'POST', requestBody: '{"code":"493817"}', responseBody: '{"code":10042,"echo":"493817"}' })]);
    expect(JSON.stringify(y)).not.toContain('493817');
    expect(y.responseBody).toContain('10042');
    for (const v of ['482913', '730154', 'aaaa-1111']) expect(JSON.stringify(x)).not.toContain(v);
    for (const v of ['E1234', 'bad_input']) expect(JSON.stringify(x)).toContain(v);
  });

  test('the key is in the hub home and nowhere in the hunt', async () => {
    const cookie = () => new TrafficStore(dir.dir, folder()).add([raw({ requestHeaders: [['Cookie', 'sid=session-aaa-1']] })]);
    const [x] = await cookie();
    const [name, ...rest] = readdirSync(join(home.dir, 'traffic-keys')).sort();
    expect(rest).toEqual([`${name}.last`]);
    const file = join(home.dir, 'traffic-keys', name);
    const key = readFileSync(file, 'utf8');
    expect(key).toMatch(/^[0-9a-f]{48}$/);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(everything()).not.toContain(key);
    expect((await cookie())[0].who).toBe(x.who);
    // the agent's own file tools are not in the sandbox
    expect(isHubPrivatePath(file)).toBe(true);
    await expect(new LocalMachine().readFile(file)).rejects.toThrow('Refused');
  });

  test('a link the hunt plants sends no write of the store or an export out of the folder, and no read', async () => {
    const out = join(home.dir, 'out');
    mkdirSync(out);
    writeFileSync(join(out, 'rc'), 'mine\n');
    const store = new TrafficStore(dir.dir, folder());
    mkdirSync(folder(), { recursive: true });
    symlinkSync(join(out, 'rc'), join(folder(), 'exchanges.jsonl'));
    await expect(store.add([raw()])).rejects.toMatchObject({ code: 'EACCES' });
    symlinkSync(join(out, 'rc'), join(dir.dir, 'a.har'));
    expect((await call(TrafficTool, { action: 'import', path: 'a.har' })).text).toContain('only files inside the hunt folder');
    rmSync(folder(), { recursive: true });
    symlinkSync(out, folder());
    await expect(store.add([raw()])).rejects.toMatchObject({ code: 'EACCES' });
    writeFileSync(join(out, 'exchanges.jsonl'), `${JSON.stringify({ id: 'x1', ...redactExchange(raw(), 'k'.repeat(48)) })}\n`);
    await expect(call(TrafficTool, { action: 'export' })).rejects.toMatchObject({ code: 'EACCES' });
    expect(readdirSync(out).sort()).toEqual(['exchanges.jsonl', 'rc']);
    expect(readFileSync(join(out, 'rc'), 'utf8')).toBe('mine\n');
  });

  test('a secret is taken out in every shape a body has', () => {
    const jwt = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from('{"sub":"alice@acme.com"}').toString('base64url')}.c2lnbmF0dXJlLXZhbHVl`;
    const forms: Array<[string, string]> = [
      ['application/json', '{"data":{"accessToken":"tok-4471-aa","password":"pw!1"}}'],
      ['application/x-www-form-urlencoded', 'user=al&password=pw%211&csrf_token=tok-4471-aa'],
      ['multipart/form-data; boundary=b', '--b\r\nContent-Disposition: form-data; name="password"\r\n\r\npw!1-long\r\n--b--'],
      ['text/html', '<input type="hidden" name="csrf_token" value="tok-4471-aa">'],
      ['text/plain', `see ${jwt}`],
      ['text/plain', '-----BEGIN RSA PRIVATE KEY-----\ntok-4471-aa\n-----END RSA PRIVATE KEY-----'],
      ['application/json', '{"pem":"-----BEGIN PRIVATE KEY-----\\ntok-4471-aa\\n'],
    ];
    for (const [type, requestBody] of forms) {
      const x = JSON.stringify(redactExchange(raw({ requestHeaders: [['content-type', type]], requestBody, responseBody: requestBody }), 'k'.repeat(48)));
      expect({ type, leaked: /tok-4471-aa|pw!1|pw%211|c2lnbmF0dXJl/.test(x) }).toEqual({ type, leaked: false });
      expect(x).toContain('secret_');
    }
  });

  test('import hashes secrets and drops what is out of scope, and export reads back the same', async () => {
    const entry = (url: string) => ({
      startedDateTime: '2026-12-01T10:00:00.000Z',
      time: 12,
      request: { method: 'POST', url, headers: [{ name: 'Cookie', value: 'sid=har-session-3321' }, { name: ':path', value: '/x' }], postData: { mimeType: 'application/json', text: '{"password":"har-pass-1","n":2}' } },
      response: { status: 200, headers: [{ name: 'Set-Cookie', value: 'sid=har-session-4432; Path=/' }], content: { mimeType: 'application/json', text: Buffer.from('{"id":"note-1001"}').toString('base64'), encoding: 'base64' } },
    });
    writeFileSync(join(dir.dir, 'a.har'), JSON.stringify({ log: { entries: [entry('https://app.acme.com/api/x'), entry('https://cdn.example.net/t.js'), entry('https://admin.acme.com/'), entry('https://0.0.0.0/billing/2'), { request: { url: 'data:x' } }] } }));
    const r = await call(TrafficTool, { action: 'import', path: 'a.har', role: 'alice' });
    expect(r.text).toContain('Imported 1 exchanges');
    expect(r.text).toContain('Dropped 3 out of scope and 1');
    const [x] = await stored();
    expect(x).toMatchObject({ who: 'alice', method: 'POST', status: 200, responseBody: '{"id":"note-1001"}', at: '2026-12-01T10:00:00.000Z' });
    expect(everything()).not.toMatch(/har-session-3321|har-session-4432|har-pass-1/);

    const file = /(\S+\.har)$/.exec((await call(TrafficTool, { action: 'export' })).text)![1];
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, 'utf8')).not.toMatch(/har-session|har-pass-1/);
    await call(TrafficTool, { action: 'import', path: file });
    const [first, second] = await stored();
    expect({ ...second, id: '' }).toEqual({ ...first, id: '' });

    expect((await call(TrafficTool, { action: 'import', path: '/etc/hostname' })).text).toContain('inside the hunt folder');
    writeFileSync(join(dir.dir, 'b.har'), 'nope');
    expect((await call(TrafficTool, { action: 'import', path: 'b.har' })).text).toContain('not a HAR');
  });
});

describe('check', () => {
  const kinds = (all: Exchange[], kind: string) => check(all).leads.filter((l) => l.kind === kind);

  test('the two-tenant app: the planted bug leads, the checked route and the public page do not', async () => {
    for (const who of ['alice', 'bob']) for (const p of ['/about', '/api/notes', '/api/invoices']) await send(p, who);
    await send('/about');
    await send('/api/notes/note-1001', 'alice');
    await send('/api/invoices/inv-7101', 'alice');
    let all = await stored();

    const gaps = kinds(all, 'access-gap').filter((l) => l.why.includes('bob never tried'));
    expect(gaps.map((l) => l.route.replace(/^.*\/api/, '/api')).sort()).toEqual(['/api/invoices/{segment}', '/api/notes/{segment}']);
    const flow = kinds(all, 'object-flow');
    expect(flow).toHaveLength(2);
    const lead = flow.find((l) => l.route.includes('invoices'))!;
    expect(lead.exchanges).toEqual(['x3', 'x9']);
    expect(lead.why).toContain('gave alice the id inv-7101');
    expect(lead.test).toBe('HttpSend {"exchange":"x9","role":"bob"}');
    expect(kinds(all, 'identity-diff')).toEqual([]);

    // send the one request each lead names
    const before = hits.length;
    expect((await call(TrafficTool, { action: 'check' })).text).toContain('leads, not findings');
    expect(hits).toHaveLength(before);
    for (const l of flow) await call(HttpSendTool, JSON.parse(l.test.slice('HttpSend '.length)));
    all = await stored();
    const same = kinds(all, 'identity-diff');
    expect(same).toHaveLength(1);
    expect(same[0].route).toContain('/api/invoices/{segment}');
    expect(same[0].why).toContain('to alice, never to bob');
    expect(kinds(all, 'object-flow')).toEqual([]);
    expect(kinds(all, 'access-gap').find((l) => l.why.includes('bob got 403'))?.route).toContain('/api/notes/{segment}');
    expect(check(all).leads.filter((l) => l.route.includes('/about'))).toEqual([]);
  });

  const signal = (over: Partial<RawExchange>) =>
    check([{ id: 'x1', ...redactExchange({ source: 'har', method: 'GET', url: 'https://app.acme.com/s?q=needle77', requestHeaders: [], status: 200, responseHeaders: [['content-type', 'text/html']], ms: 1, ...over }, 'k'.repeat(48)) }]).leads.filter((l) => l.kind === 'signal').map((l) => l.why);
  const token = (head: object, body: object) => `${Buffer.from(JSON.stringify(head)).toString('base64url')}.${Buffer.from(JSON.stringify(body)).toString('base64url')}.sig`;
  const cors = (origin: string): Partial<RawExchange> => ({ requestHeaders: [['origin', origin]], responseHeaders: [['access-control-allow-origin', origin], ['access-control-allow-credentials', 'true']] });
  const cases: Array<[string, string, Partial<RawExchange>, Partial<RawExchange>]> = [
    ['reflected input', 'comes back in the page', { responseBody: '<p>needle77</p>' }, { responseBody: '<p>nothing</p>' }],
    ['stack trace', 'stack trace', { status: 500, responseBody: 'Error: x\n    at run (/srv/app.js:10:5)' }, { status: 500, responseBody: 'Meet us at noon (room 5)' }],
    ['CORS', 'foreign origin', cors('https://evil.example'), cors('https://www.acme.com')],
    ['cookie flags', 'without HttpOnly, Secure, SameSite', { responseHeaders: [['set-cookie', 'sid=abc123456; Path=/']] }, { responseHeaders: [['set-cookie', 'sid=abc123456; HttpOnly; Secure; SameSite=Lax'], ['set-cookie', 'theme=dark']] }],
    ['JWT alg none', 'alg none', { responseBody: token({ alg: 'none' }, { exp: 1 }) }, { responseBody: token({ alg: 'HS256' }, { exp: 1 }) }],
    ['JWT without expiry', 'no expiry', { responseBody: token({ alg: 'HS256' }, { sub: 'a' }) }, { responseBody: token({ alg: 'HS256' }, { sub: 'a', exp: 1 }) }],
    ['source map', 'source map', { responseHeaders: [['content-type', 'text/javascript']], responseBody: 'x()\n//# sourceMappingURL=app.js.map' }, { responseHeaders: [['content-type', 'text/javascript']], responseBody: 'x()' }],
    ['secret in a response', 'AWS access key', { responseBody: 'k = AKIAABCDEFGHIJKLMNOP' }, { responseBody: 'k = AKIA' }],
  ];
  for (const [name, words, yes, no] of cases) {
    test(`signal: ${name}`, () => {
      const got = signal(yes);
      expect(got.some((w) => w.includes(words))).toBe(true);
      expect(got.join()).not.toContain('AKIAABCDEFGHIJKLMNOP');
      expect(signal(no).filter((w) => w.includes(words))).toEqual([]);
    });
  }
});

describe('wiring', () => {
  const NAMES = ['HttpSend', 'HttpRace', 'HttpRaw', 'Traffic'];

  test('the validator has all four, hunters only Traffic, others deferred, an untrusted agent none', () => {
    const agent = (n: string) => builtinAgents().find((a) => a.name === n)!;
    const has = (n: string) => NAMES.filter((t) => agent(n).tools!.includes(t));
    expect(has('sec-validator')).toEqual(NAMES);
    expect(has('sec-hunter')).toEqual(['Traffic']);
    for (const n of ['coder', 'general-purpose', 'workflow']) expect(agent(n).deferTools).toEqual(expect.arrayContaining(NAMES));
    expect(filterTools(builtinTools(), { untrusted: true, allow: NAMES }).map((x) => x.name).filter((n) => NAMES.includes(n))).toEqual([]);
  });

  test('offered in a Security chat, hidden in a normal chat and a coder session', async () => {
    const t = await startTestEngine({ script: [[{ text: 'ok' }]] });
    try {
      const has = async (over: Record<string, unknown>) => {
        const s = t.engine.getSession((await t.engine.createSession({ title: 's', cwd: t.cwd, ...over } as never)).id)!;
        return t.engine.toolsFor(s, t.engine.agentFor(s), 'default', 0).map((x) => x.name).filter((n) => NAMES.includes(n));
      };
      expect(await has({ chat: { security: true } })).toEqual(NAMES);
      expect(await has({ kind: 'chat' })).toEqual([]);
      expect(await has({ agent: 'coder' })).toEqual([]);
      const s = t.engine.getSession((await t.engine.createSession({ title: 's', cwd: t.cwd })).id)!;
      expect(await new EngineToolHost(t.engine, { session: s } as never).targetRole('alice', 'app.acme.com')).toBeUndefined();
    } finally {
      await t.close();
    }
  });

  test.each([
    ['the approved grant is the only question, but a DELETE asks', [], ['GET'], 1],
    ["the owner's ask rule still asks for every request", ['HttpSend'], [], 2],
  ] as Array<[string, string[], string[], number]>)('in a session: %s', async (_, ask, sent, asked) => {
    const step = (input: Record<string, unknown>) => [{ tool: 'HttpSend', input }];
    const t = await startTestEngine({
      script: [step({ url: live('/about') }), step({ url: live('/api/notes/note-1001'), method: 'DELETE' }), [{ text: 'done' }]],
      overrides: { permissions: { mode: 'default', allow: [], deny: [], ask, additionalDirectories: [] } } as never,
    });
    try {
      mkdirSync(join(t.cwd, 'targets', 'acme'), { recursive: true });
      writeFileSync(join(t.cwd, 'targets', 'acme', 'scope.yaml'), SCOPE);
      const s = await t.engine.createSession({ title: 'x', cwd: t.cwd, agent: 'security', chat: { security: true } } as never);
      const c = checkGrant({ hosts: ['0.0.0.0'], requestBudget: 5 }, [parseScope(SCOPE)]);
      if (!c.ok) throw new Error(c.why);
      addGrant(t.engine.repos.kv, s.id, c.grant);
      await t.run(s.id, 'go');
      // the harness says no to every question
      expect(hits.map((h) => h.method)).toEqual(sent);
      expect(t.approvals).toHaveLength(asked);
      expect(t.approvals.at(-1)).toContain('DELETE');
    } finally {
      await t.close();
    }
  });

  test("a role is the project's saved login, for its hosts only, also in a subagent of the hunt", async () => {
    const t = await startTestEngine({ script: [[{ text: 'ok' }]] });
    try {
      const db = t.engine.repos.db;
      const make = async (cwd: string, over: Record<string, unknown> = {}) => t.engine.getSession((await t.engine.createSession({ title: 's', cwd: join(t.cwd, cwd), chat: { security: true }, ...over } as never)).id)!;
      const as = (s: Session, label: string | undefined, h = 'app.acme.com') => new EngineToolHost(t.engine, { session: s } as never).targetRole(label, h);
      const hunt = await make('acme');
      const other = await make('other');
      const logins = new TargetLogins(db, 'owner', new SecurityProjects(db, 'owner').ofSession(hunt.id)!.id, t.home);
      logins.save({ label: 'alice', hosts: ['app.acme.com'], username: 'al@acme.test', password: 'pw-only-1', headers: { Cookie: 'sid=alice-1' } });
      logins.save({ label: 'carol', hosts: ['app.acme.com'], password: 'pw-only-2' });
      const sub = { ...(await make('acme')), chat: undefined, agent: 'sec-tester', parentId: hunt.id } as Session;
      for (const s of [hunt, sub]) expect(await as(s, 'Alice')).toEqual({ label: 'alice', headers: { Cookie: 'sid=alice-1' } });
      expect(await as(hunt, undefined)).toBeUndefined();
      const refused = [await as(hunt, 'alice', 'evil.example'), await as(hunt, 'mallory'), await as(hunt, 'carol'), await as(other, 'alice')];
      for (const [i, why] of ['is not for evil.example', 'no login mallory', 'only a password', 'no login alice'].entries()) expect((refused[i] as { error: string }).error).toContain(why);
      expect(JSON.stringify(refused)).not.toMatch(/alice-1|pw-only/);
    } finally {
      await t.close();
    }
  });
});
