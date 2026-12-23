/**
 * The scope check on a guarded Security session's pages (browser/scope-fence.ts)
 * and browser_capture, wired as the hub does it (attachScopeGuard). Real
 * Chromium, with every *.test host mapped to one local server that logs what
 * reached it. Skipped without playwright-core and a Chromium.
 *
 *   bun test packages/core/test/browser/scope-fence.test.ts
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigStore } from '../../src/config';
import { BrowserManager, browserTools, findBrowserExecutable } from '../../src/browser';
import { Hooks } from '../../src/extensions/hooks';
import { addGrant, grantsOf, type GrantKv } from '../../src/security/grants';
import { TrafficStore } from '../../src/security/traffic/store';
import { attachScopeGuard, scopeGuardCheck } from '../../src/session/scope-guard';
import type { Tool, ToolContext } from '../../src/tools/types';
import { EventBus } from '../../src/util/bus';
import { FakeMachine } from '../extensions/_helpers';

const exe = findBrowserExecutable({ headless: true, extraDirs: ['/var/lib/conclave/browser/ms-playwright'] });
let pw: typeof import('playwright-core') | undefined;
try {
  pw = await import('playwright-core');
} catch {
  pw = undefined;
}
const live = exe && pw && process.platform !== 'win32' ? describe : describe.skip;

/** Distinct fake secrets, one per position. The word ones look like names, so only the credential rule can catch them. */
const SECRETS = {
  bearer: 'tok_B3arerAa11Bb22Cc33',
  cookie: 'velvetharbourmoon',
  query: 'copperlanternfox',
  body: 'winterorchardowl',
  path: 'Zx9Kq2Lm7Pw4Rt8Vb1',
  answer: 'silverthicketjay',
};

live('scope check in the browser', () => {
  const home = mkdtempSync(join(tmpdir(), 'conclave-fence-'));
  const hits: string[] = [];
  let P = 0;
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req, s) {
      const u = new URL(req.url);
      const host = (req.headers.get('host') ?? '').split(':')[0];
      hits.push(`${host}${u.pathname}`);
      if (u.pathname === '/ws') return s.upgrade(req) ? (undefined as never) : new Response('no', { status: 400 });
      // no favicon: one the browser takes from its cache is counted and never arrives here
      const html = (b: string, headers: Record<string, string> = {}) => new Response(`<!doctype html><link rel="icon" href="data:,"><title>${host}</title>${b}`, { headers: { 'content-type': 'text/html', ...headers } });
      const to = u.searchParams.get('to');
      if (u.pathname === '/go') return new Response(null, { status: 302, headers: { location: `http://${to}:${P}/landed` } });
      if (u.pathname === '/links') {
        return html(
          `<a id="out" href="http://admin.test:${P}/x">out</a><a id="hop" href="/go?to=admin.test">hop</a><a id="pop" target="_blank" href="http://admin.test:${P}/pop">pop</a><a id="pophop" target="_blank" href="/go?to=admin.test">pophop</a><a id="popok" target="_blank" href="/popup">popok</a>
           <form id="f" method="post" action="http://admin.test:${P}/form"><button id="send">send</button></form>`,
        );
      }
      if (u.pathname === '/popup') {
        const body = `<!doctype html><link rel="icon" href="data:,"><title>pop</title><p>popup café</p><script>fetch('http://admin.test:${P}/from-popup').catch(()=>{});try{new WebSocket('ws://admin.test:${P}/ws')}catch{}</script>`;
        return new Response(Bun.gzipSync(Buffer.from(body)), { headers: { 'content-type': 'text/html; charset=utf-8', 'content-encoding': 'gzip', 'set-cookie': 'pop=1; Path=/' } });
      }
      if (u.pathname === '/cdn') return html(`<img src="http://cdn.test:${P}/logo.png"><script src="http://cdn.test:${P}/lib.js"></script><iframe src="http://cdn.test:${P}/frame"></iframe>`);
      if (u.pathname === '/worker') return html(`<script>new Worker('/worker.js')</script>`);
      if (u.pathname === '/worker.js') return new Response(`fetch('http://admin.test:${P}/from-worker').catch(()=>{});try{new WebSocket('ws://admin.test:${P}/ws')}catch{}`, { headers: { 'content-type': 'text/javascript' } });
      if (u.pathname === '/logo.png') return new Response(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), { headers: { 'content-type': 'image/png' } });
      if (u.pathname === '/lib.js') return new Response('window.lib = 1', { headers: { 'content-type': 'text/javascript' } });
      if (u.pathname === '/api/slow') return Bun.sleep(800).then(() => Response.json({ id: 2 })) as never;
      if (u.pathname.startsWith('/api/')) return Response.json({ id: 1, session_token: SECRETS.answer, [SECRETS.answer]: 1 });
      return html('<p>page</p>', u.pathname === '/login' ? { 'set-cookie': `sid=${SECRETS.cookie}; Path=/` } : {});
    },
    websocket: { message() {}, open() {} },
  });
  P = server.port!;

  // Chromium resolves *.test to the local server: a wrapper adds the flag
  const wrapped = join(home, 'chromium');
  writeFileSync(wrapped, `#!/bin/sh\nexec "${exe}" "$@" '--host-resolver-rules=MAP *.test 127.0.0.1, MAP *.sec-lab-acme 127.0.0.1'\n`);
  chmodSync(wrapped, 0o755);

  const store = new Map<string, unknown>();
  const kv: GrantKv = { get: <T>(k: string, f: T) => structuredClone((store.get(k) as T) ?? f), set: (k, v) => void store.set(k, structuredClone(v)) };
  const manager = new BrowserManager({ config: new ConfigStore(home, { browser: { headless: true, executablePath: wrapped } } as never) });
  const tools = new Map(browserTools(manager).map((t) => [t.name, t as Tool]));
  const bus = new EventBus();
  const machine = new FakeMachine();
  const guarded = new Set<string>();
  const hub = {
    browser: manager,
    bus,
    getSession: (id: string) => ({ id, agent: 'x', cwd: join(home, id), device: 'laptop', chat: { security: guarded.has(id) } }) as never,
    agentFor: () => ({ name: 'x', description: '', prompt: '' }) as never,
    machineFor: () => machine,
    isMemberSession: () => false,
    repos: { kv },
  };
  const SCOPE = 'program: acme\nin_scope: ["app.test"]\nout_of_scope: ["admin.test"]\nlab: ["sec-lab-acme"]\n';

  beforeAll(() => void attachScopeGuard(hub, new Hooks()));
  afterAll(async () => {
    await manager.close();
    server.stop(true);
    rmSync(home, { recursive: true, force: true });
  });

  /** A guarded session with its own hunt folder and a grant on app.test. */
  const hunt = async (id: string, budget: number | undefined = 100) => {
    guarded.add(id);
    await machine.writeFile(join(home, id, 'scope.yaml'), SCOPE);
    await machine.mkdir(join(home, id, 'targets', 'acme'));
    if (budget) addGrant(kv, id, { hosts: ['app.test'], accounts: [], requestBudget: budget, rateRps: 5 });
    return id;
  };
  const run = async (sid: string, name: string, input: Record<string, unknown> = {}) => {
    const out = await tools.get(name)!.run(input, { sessionId: sid, signal: new AbortController().signal, session: { id: sid }, host: {} } as unknown as ToolContext);
    return { error: !!out.isError, text: typeof out.content === 'string' ? out.content : JSON.stringify(out.content) };
  };
  const open = (sid: string, host: string, path: string) => run(sid, 'browser_navigate', { url: `http://${host}:${P}${path}` });
  const until = async (what: () => unknown) => {
    for (let i = 0; i < 100 && !(await what()); i++) await Bun.sleep(100);
    expect(await what()).toBeTruthy();
  };
  const click = async (sid: string, sel: string) => (await manager.page(sid)).click(sel, { noWaitAfter: true });
  /** Click a link that opens a tab, and wait until the session has it. */
  const clickTab = async (sid: string, sel: string) => {
    await click(sid, sel);
    await until(async () => (await manager.tabs(sid)).length === 2 && !(await manager.tabs(sid))[1].url.startsWith('about:'));
  };
  const reached = (what: string) => hits.filter((h) => h.startsWith(what));
  const used = (sid: string) => grantsOf(kv, sid).reduce((n, g) => n + (g.used ?? 0), 0);

  test('an out-of-scope click, form post, redirect and popup never leave the browser, and the result says why', async () => {
    const s = await hunt('click');
    expect((await open(s, 'app.test', '/links')).error).toBe(false);
    const blocked: string[] = [];
    const { check } = manager.scopeFor!(s)!;
    manager.scopeFor!(s)!.check = (h, p) => {
      const v = check(h, p);
      if (!v.allow) blocked.push(p);
      return v;
    };
    for (const [sel, path] of [['#out', '/x'], ['#send', '/form'], ['#hop', '/landed'], ['#pop', '/pop'], ['#pophop', '/landed']]) {
      const n = blocked.length;
      await click(s, sel);
      await until(() => blocked.length > n);
      expect(blocked.slice(n)).toEqual([path]);
      await Bun.sleep(300);
      if ((await manager.tabs(s)).length > 1) await manager.closeTab(s, 1);
    }
    expect(reached('admin.test')).toEqual([]);
    expect(reached('app.test/go').length).toBe(2);
    const notes = (await run(s, 'browser_snapshot')).text;
    expect(notes).toContain('Scope guard blocked');
    expect(notes).toContain('admin.test/landed is out of scope');
    const nav = await open(s, 'app.test', '/go?to=admin.test');
    expect(nav.error).toBe(true);
    expect(nav.text).toContain('admin.test/landed is out of scope');
    expect(reached('admin.test')).toEqual([]);
  }, 60_000);

  test("an allowed popup's own requests, a worker's and a WebSocket are checked too", async () => {
    const s = await hunt('popup');
    await open(s, 'app.test', '/links');
    await clickTab(s, '#popok');
    expect(reached('app.test/popup')).toHaveLength(1);
    const popup = (await run(s, 'browser_snapshot')).text;
    expect(popup).toContain('admin.test/from-popup is out of scope');
    expect(popup).toContain('popup café');
    expect(await (await manager.page(s)).evaluate('document.cookie')).toContain('pop=1');
    // the popup's first document has no WebSocket, its next one does
    for (let i = 0; i < 5; i++) {
      await open(s, 'app.test', '/worker');
      await until(() => reached('app.test/worker.js').length > i);
      await Bun.sleep(300);
    }
    const page = await manager.page(s);
    const ws = (h: string) => page.evaluate(`new Promise((r) => { const w = new WebSocket('ws://${h}:${P}/ws'); w.onopen = () => r('open'); w.onclose = () => r('closed'); })`);
    expect(await ws('admin.test')).toBe('closed');
    expect(await ws('app.test')).toBe('open');
    expect(reached('admin.test')).toEqual([]);
  }, 60_000);

  test('an unlisted CDN image and script load and are neither recorded nor counted; its document is blocked', async () => {
    const s = await hunt('cdn');
    await run(s, 'browser_capture', { action: 'start' });
    hits.length = 0;
    const out = await open(s, 'app.test', '/cdn');
    await until(() => reached('cdn.test').length >= 2);
    expect(reached('cdn.test').sort()).toEqual(['cdn.test/lib.js', 'cdn.test/logo.png']);
    expect(await (await manager.page(s)).evaluate('document.images[0].naturalWidth')).toBe(1);
    expect(out.text + (await run(s, 'browser_snapshot')).text).toContain('cdn.test is not in scope.yaml');
    expect(used(s)).toBe(reached('app.test').length);
    const list = (await run(s, 'browser_capture', { action: 'list' })).text;
    expect(list).toContain('/cdn');
    expect(list).not.toContain('cdn.test');
  }, 60_000);

  test('each live request counts once, popups and hops included; a spent budget blocks; lab counts nothing', async () => {
    const s = await hunt('budget', 12);
    hits.length = 0;
    await open(s, '127.0.0.1', '/lab');
    expect(reached('127.0.0.1/lab')).toHaveLength(1);
    expect(used(s)).toBe(0);
    await open(s, 'app.test', '/links');
    await clickTab(s, '#popok');
    expect(reached('app.test/popup')).toHaveLength(1);
    await open(s, 'app.test', '/go?to=app.test');
    expect(reached('app.test/landed')).toHaveLength(1);
    expect(used(s)).toBe(reached('app.test').length);
    await (await manager.page(s)).evaluate(`Promise.allSettled(Array.from({ length: 20 }, (_, i) => fetch('/api/n?i=' + i)))`);
    expect(used(s)).toBe(12);
    expect(reached('app.test')).toHaveLength(12);
    expect((await run(s, 'browser_snapshot')).text).toContain('spent its budget of 12 requests');
  }, 60_000);

  test('a lab app on a docker name keeps working: its popup and its worker call their own API', async () => {
    const s = await hunt('lab', 0);
    const lab = 'web.sec-lab-acme';
    await open(s, lab, '/links');
    await clickTab(s, '#popok');
    const page = await manager.page(s);
    expect(page.url()).toContain(`${lab}:${P}/popup`);
    expect(await page.evaluate(`fetch('/api/n').then((r) => r.status, String)`)).toBe(200);
    await open(s, lab, '/worker');
    await until(() => reached(`${lab}/worker.js`).length === 1);
    // known gap (scope-fence.ts, shortcut): a plain http lab popup or worker can still open a WebSocket at its start
    expect(reached('admin.test').filter((h) => h !== 'admin.test/ws')).toEqual([]);
  }, 60_000);

  test('no grant: a live host is blocked, and an edit of scope.yaml counts from the next guard check', async () => {
    const s = await hunt('nogrant', 0);
    hits.length = 0;
    const no = await open(s, 'app.test', '/a');
    expect(no.text).toContain('no approval grant covers it');
    addGrant(kv, s, { hosts: ['app.test'], accounts: [], requestBudget: 50, rateRps: 5 });
    expect((await open(s, 'app.test', '/b')).error).toBe(false);
    await machine.writeFile(join(home, s, 'scope.yaml'), SCOPE.replace('"admin.test"', '"admin.test", "app.test"'));
    await scopeGuardCheck(hub, { session_id: s, cwd: '/', hook_event_name: 'PreToolUse', tool_name: 'browser_snapshot', tool_input: {} });
    expect((await open(s, 'app.test', '/c')).text).toContain('out of scope');
    expect(reached('app.test/a')).toEqual([]);
    expect(reached('app.test/c')).toEqual([]);
  }, 60_000);

  test('a page left open and polling follows an edit of scope.yaml with no tool call', async () => {
    const s = await hunt('poll');
    await open(s, 'app.test', '/a');
    const poll = (await manager.page(s)).evaluate(`new Promise((r) => { const end = Date.now() + 15000; const go = () => fetch('/api/n').then(() => (Date.now() > end ? r('still open') : setTimeout(go, 200)), () => r('blocked')); go(); })`);
    await machine.writeFile(join(home, s, 'scope.yaml'), SCOPE.replace('"admin.test"', '"admin.test", "app.test"'));
    expect(await poll).toBe('blocked');
    // blocked by the scope, not by a spent budget
    expect(used(s)).toBeLessThan(100);
  }, 60_000);

  test("an unguarded session in the same browser is unchanged, while a guarded tab is open", async () => {
    const s = await hunt('beside');
    await open(s, 'app.test', '/links');
    hits.length = 0;
    const before = used(s);
    expect((await open('plain', 'admin.test', '/links')).error).toBe(false);
    await clickTab('plain', '#pophop');
    expect((await open('plain', 'cdn.test', '/worker')).error).toBe(false);
    await until(() => reached('admin.test/from-worker').length === 1);
    expect(reached('admin.test/landed')).toHaveLength(1);
    expect(await (await manager.page('plain')).evaluate('typeof SharedWorker + typeof WebSocket')).toBe('functionfunction');
    expect(used(s)).toBe(before);
    const cap = await run('plain', 'browser_capture', { action: 'start' });
    expect(cap).toEqual({ error: true, text: 'browser_capture works only in a Security session.' });
  }, 60_000);

  test('turning Security on and off guards and frees the open tab', async () => {
    const s = 'switch';
    await open(s, 'admin.test', '/before');
    await hunt(s);
    expect((await open(s, 'admin.test', '/during')).error).toBe(true);
    guarded.delete(s);
    expect((await open(s, 'admin.test', '/after')).error).toBe(false);
    expect(reached('admin.test/during')).toEqual([]);
    // the open tab follows the switch itself, before the session's next browser use
    const page = await manager.page(s);
    const load = () => page.evaluate(`fetch('/api/n').then(() => 'open', () => 'blocked')`);
    expect(await load()).toBe('open');
    guarded.add(s);
    bus.emit({ type: 'session.updated', session: { id: s } } as never);
    await until(async () => (await load()) === 'blocked');
    guarded.delete(s);
    bus.emit({ type: 'session.updated', session: { id: s } } as never);
    await until(async () => (await load()) === 'open');
  }, 60_000);

  test('the recorder keeps structure and no secret, writes the same to endpoints.json, and ends with the session', async () => {
    const s = await hunt('record');
    await open(s, 'app.test', '/login');
    expect((await run(s, 'browser_capture', { action: 'list' })).error).toBe(true);
    await run(s, 'browser_capture', { action: 'start' });
    await open(s, 'app.test', '/home');
    await (await manager.page(s)).evaluate(`(async () => {
      await fetch('/api/users/42?access_token=${SECRETS.query}&page=2', { headers: { authorization: 'Bearer ${SECRETS.bearer}' } });
      await fetch('/api/reset/${SECRETS.path}', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: '${SECRETS.body}', remember: true, ['${SECRETS.query}']: 1 }) });
      await fetch('/api/echo/${SECRETS.cookie}/${SECRETS.body}');
      await fetch('http://admin.test:${P}/api/out').catch(() => {});
      await new Promise((r) => { const w = new WebSocket('ws://app.test:${P}/ws?ticket=${SECRETS.query}'); w.onopen = r; });
    })()`);
    await run(s, 'browser_capture', { action: 'stop' });
    await (await manager.page(s)).evaluate(`fetch('/api/late')`);
    const { text } = await run(s, 'browser_capture', { action: 'list', folder: 'acme' });
    if (process.env.SHOW_LIST) console.log(text);
    const file = readFileSync(join(home, s, 'targets', 'acme', 'endpoints.json'), 'utf8');
    for (const out of [text, file]) for (const v of Object.values(SECRETS)) expect(out.toLowerCase()).not.toContain(v.toLowerCase());
    expect(text).toContain(`GET http://app.test:${P}/api/users/{id} | query access_token:string, page:integer | 200 application/json`);
    expect(text).toMatch(/\/api\/users\/\{id\}.*auth (cookie pop, )?cookie sid, bearer/);
    expect(text).toMatch(/POST .*\/api\/reset\/\{token\} \| json password:string, remember:boolean, \{field\}:integer .*no CSRF token field seen/);
    expect(text).toContain('/api/echo/{token}/{token}');
    expect(text).toMatch(/WS ws:\/\/app\.test:\d+\/ws \| query ticket:string/);
    expect(text).not.toContain('admin.test');
    expect(text).not.toContain('/api/late');
    expect(existsSync(join(home, s, 'targets', 'acme', 'openapi.json'))).toBe(false);
    expect((await run(s, 'browser_capture', { action: 'list', client: true })).error).toBe(true);
    await run(s, 'browser_capture', { action: 'list', folder: 'acme', client: true });
    for (const name of ['openapi.json', 'api_client.ts', 'api_client.py']) {
      const made = readFileSync(join(home, s, 'targets', 'acme', name), 'utf8');
      expect(made).toContain('/api/users/');
      for (const v of Object.values(SECRETS)) expect(made.toLowerCase()).not.toContain(v.toLowerCase());
    }
    expect((await run(s, 'browser_capture', { action: 'list', folder: '../up', client: true })).error).toBe(true);
    expect(existsSync(join(home, s, 'up'))).toBe(false);
    bus.emit({ type: 'session.deleted', sessionId: s } as never);
    expect(manager.captures.has(s)).toBe(false);
  }, 60_000);

  test("the browser's requests go to the traffic store under the role that made them, without a secret", async () => {
    const s = await hunt('traffic');
    const cwd = join(home, s);
    const at = join(cwd, 'findings', 'acme-traffic');
    mkdirSync(cwd, { recursive: true });
    const huntGate = async () => ({ traffic: async () => ({ cwd, at: () => ({ dir: at, covered: true }) }) });
    const cap = (input: Record<string, unknown>) => tools.get('browser_capture')!.run(input, { sessionId: s, signal: new AbortController().signal, session: { id: s }, host: { huntGate } } as unknown as ToolContext);
    expect((await cap({ action: 'start', role: 'id_x' })).isError).toBe(true);
    expect((await cap({ action: 'start', role: 'tenantA' })).content).toContain('their traffic as tenantA');
    const call = async () => (await manager.page(s)).evaluate(`fetch('/api/users/42', { method: 'POST', headers: { authorization: 'Bearer ${SECRETS.bearer}', 'content-type': 'application/json' }, body: JSON.stringify({ password: '${SECRETS.body}' }) }).then((r) => r.text())`);
    await open(s, 'app.test', '/home');
    await call();
    // a role is not switched under a running recording: what came between would have the wrong name
    expect((await cap({ action: 'start', role: 'tenantB' })).isError).toBe(true);
    await (await manager.page(s)).evaluate(`void fetch('/api/slow')`);
    await cap({ action: 'stop' });
    await call();
    expect((await cap({ action: 'start', role: 'tenantB' })).content).toContain('now as tenantB');
    await call();
    await Bun.sleep(1_200);
    expect((await cap({ action: 'list' })).content).not.toContain('was not stored');
    const kept = await new TrafficStore(cwd, at).all();
    expect(kept.filter((x) => x.method === 'POST').map((x) => [x.source, x.who, new URL(x.url).pathname, x.status])).toEqual([
      ['browser', 'tenantA', '/api/users/42', 200],
      ['browser', 'tenantB', '/api/users/42', 200],
    ]);
    // an answer that comes after the stop and the switch still belongs to who asked
    expect(kept.find((x) => x.url.endsWith('/api/slow'))?.who).toBe('tenantA');
    const text = readFileSync(join(at, 'exchanges.jsonl'), 'utf8');
    for (const k of ['bearer', 'cookie', 'body'] as const) expect(text).not.toContain(SECRETS[k]);
    const answer = kept.find((x) => x.method === 'POST')!.responseBody;
    expect(answer).toContain('session_token');
    expect(answer).not.toContain(`"session_token":"${SECRETS.answer}`);
  }, 60_000);

  test('no scope file: the recorder does not start', async () => {
    guarded.add('noscope');
    expect((await run('noscope', 'browser_capture', { action: 'start' })).text).toContain('the hunt folder has no scope.yaml');
  });
});
