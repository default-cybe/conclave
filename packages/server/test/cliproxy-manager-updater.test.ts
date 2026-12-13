import { afterEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CliproxyManager } from '../src/cliproxy';
import { cliproxyFiles, writeConfig } from '../src/cliproxy/config';
import { assetFor, type Pin } from '../src/cliproxy/release';
import type { CliSpawner } from '../src/cliproxy/runner';
import { createFakeEngine } from './fake-engine';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const versionOf = (path: string): string => readFileSync(path).subarray(4, 100).toString().split('\n')[0];
function binary(version: string): Uint8Array {
  const bytes = new Uint8Array(4 * 1024 * 1024 + 4096);
  for (let i = 0; i < bytes.length; i += 65536) crypto.getRandomValues(bytes.subarray(i, Math.min(i + 65536, bytes.length)));
  bytes.set([127, 69, 76, 70]);
  bytes.set(new TextEncoder().encode(version + '\n'), 4);
  return bytes;
}

async function rig() {
  const engine = createFakeEngine({ models: { cliproxy: { mode: 'builtin' } } } as any);
  const home = engine.home;
  const managers: CliproxyManager[] = [];
  const log: string[] = [];
  const starts: Array<{ version: string; port: number; auth: string; empty: boolean; env: Record<string, string>; config: string }> = [];
  const processes = new Map<number, { version: string; auth: string }>();
  const verifications: Array<{ name: string }> = [];
  const state = { failedVendor: false, lostModel: false, lostCredential: false, preflightV0: false, calls: 0 };
  const bin = join(home, 'bin', 'cli-proxy-api');
  mkdirSync(join(home, 'bin'), { recursive: true });
  writeFileSync(bin, binary('8.1.23'), { mode: 0o755 });
  writeFileSync(`${bin}.json`, JSON.stringify({ version: '8.1.23', asset: assetFor('8.1.23', 'linux', 'x64', '2.36')!.name, checks: { checksums: true, pin: true } }));
  const credentials = [
    { name: 'codex-a.json', provider: 'codex', status: 'active' },
    { name: 'codex-b.json', provider: 'codex', status: 'active' },
    { name: 'claude.json', provider: 'claude', status: 'active' },
    { name: 'disabled.json', provider: 'kiro4cpa', status: 'disabled', disabled: true },
  ];
  const spawn: CliSpawner = (cmd, opts) => {
    const version = versionOf(cmd[0]);
    if (cmd[1] === '-h') return { stdout: new Response(`CLIProxyAPI Version: ${version}, Commit: fake`).body!, stderr: null, exited: Promise.resolve(0), kill() {} };
    const config = readFileSync(cmd[2], 'utf8');
    const parsed = Bun.YAML.parse(config) as any;
    const auth = parsed.oauth['auth-dir'];
    const port = parsed.server.port;
    if ([...processes.values()].some((p) => p.auth === auth)) throw new Error('Two processes share one auth directory');
    starts.push({ version, port, auth, empty: readdirSync(auth).length === 0, env: opts.env, config });
    log.push(`start:${version}:${port}`);
    processes.set(port, { version, auth });
    let exit!: (code: number) => void;
    const exited = new Promise<number>((r) => { exit = r; });
    return { stdout: null, stderr: null, exited, kill() { log.push(`stop:${version}:${port}`); processes.delete(port); exit(0); } };
  };
  let releaseBytes: Uint8Array | undefined;
  let pin: Pin | undefined;
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    state.calls++;
    if (url.hostname !== '127.0.0.1') {
      if (url.pathname.endsWith('/checksums.txt')) return new Response(`${hash(releaseBytes!)}  ${Object.keys(pin!.assets)[0]}\n`);
      if (url.pathname.endsWith('.tar.gz')) return new Response(releaseBytes as BodyInit, { headers: { 'content-length': String(releaseBytes!.length) } });
      throw new Error(`Unexpected nonlocal request: ${url.pathname}`);
    }
    const proc = processes.get(Number(url.port));
    if (!proc) throw new Error('No fake process on this port');
    const sandbox = !proc.auth.startsWith(home);
    const updated = proc.version === '8.1.24';
    const path = url.pathname;
    if (path === '/healthz') return new Response('ok');
    if (path === '/v8/management/credentials') {
      if (sandbox && state.preflightV0) return new Response('', { status: 404 });
      return Response.json({ files: sandbox ? [] : state.lostCredential && updated ? credentials.slice(1) : credentials });
    }
    if (path === '/v0/management/auth-files') return Response.json({ files: [] });
    if (path.endsWith('/plugins')) return Response.json({ plugins: [] });
    if (path === '/v1/models') return Response.json({ data: sandbox ? [] : state.lostModel && updated ? [] : [{ id: 'gpt-test', owned_by: 'openai' }] });
    if (path.endsWith('/credentials/verify')) {
      if (sandbox) throw new Error('Preflight must never infer');
      verifications.push(JSON.parse(init!.body as string));
      return Response.json({ status: state.failedVendor ? 'error' : 'ok', verified: !state.failedVendor });
    }
    if (path.endsWith('/credentials/models')) return Response.json({ models: [] });
    return new Response('', { status: 404 });
  }) as typeof fetch;
  const options = { spawn, fetch: f, platform: 'linux', arch: 'x64', glibcVersion: '2.36', readyTimeoutMs: 100 };
  function make(member = false) {
    const memberHome = member ? mkdtempSync(join(home, 'member-')) : home;
    const memberEngine = member ? Object.assign(Object.create(engine), { config: Object.assign(Object.create(engine.config), { paths: { ...engine.config.paths, home: memberHome } }) }) : engine;
    const manager = new CliproxyManager({ ...options, engine: memberEngine, ...(member ? { binaryHome: home } : {}) });
    managers.push(manager);
    return manager;
  }
  const owner = make();
  async function start(manager: CliproxyManager) {
    const m = manager as any;
    m.attached = true;
    const keys = m.keys();
    const listener = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
    const port = listener.port;
    listener.stop(true);
    writeConfig(m.files, { port, managementHash: 'fake-hash', clientKey: keys.client, authDir: m.files.auth });
    writeFileSync(join(m.files.auth, 'synthetic.json'), 'synthetic-token-never-copy');
    await m.launch(m.gen, true);
  }
  async function release() {
    const pkg = mkdtempSync(join(home, 'package-'));
    writeFileSync(join(pkg, 'cli-proxy-api'), binary('8.1.24'), { mode: 0o755 });
    const archive = join(pkg, 'release.tar.gz');
    const result = await Bun.spawn(['tar', '-czf', archive, '-C', pkg, 'cli-proxy-api'], { stdout: 'ignore', stderr: 'pipe' }).exited;
    expect(result).toBe(0);
    releaseBytes = new Uint8Array(readFileSync(archive));
    const name = assetFor('8.1.24', 'linux', 'x64', '2.36')!.name;
    pin = { version: '8.1.24', tag: 'v8.1.24', providers: [], assets: { [name]: { sha256: hash(releaseBytes), size: releaseBytes.length } } };
    return pin;
  }
  cleanups.push(async () => { for (const manager of managers) await manager.close(); engine.cleanup(); });
  return { engine, owner, make, start, release, log, starts, verifications, state, home, bin, processes, marked: false };
}

describe('manager updater wiring with fake processes and fetch only', () => {
  test('owner methods preserve persisted state and reject member or override updates', async () => {
    const r = await rig();
    expect(r.owner.updateStatus().channel).toBe('off');
    expect(r.owner.setUpdateChannel('stable', true)).toMatchObject({ channel: 'stable', trusted: true });
    expect(JSON.parse(readFileSync(join(r.home, 'cliproxy', 'update.json'), 'utf8')).trusted).toBe(true);
    expect(() => r.make(true).updateStatus()).toThrow('Only the owner');
    expect(() => r.owner.setUpdateChannel('evil' as any)).toThrow('channel must');
    r.engine.config.update({ models: { cliproxy: { mode: 'builtin', binary: '/not-executed' } } } as any);
    await expect(r.owner.startUpdate('owner', 'v8.1.24')).rejects.toThrow('hub-managed');
    expect(r.starts).toHaveLength(0);
  });

  test('preflight uses fresh empty auth, isolates env and requires management v8', async () => {
    const r = await rig();
    await r.start(r.owner);
    await (r.owner as any).preflight(r.bin);
    const sandbox = r.starts.at(-1)!;
    expect(sandbox.empty).toBe(true);
    expect(sandbox.auth).not.toBe(cliproxyFiles(r.home).auth);
    expect(sandbox.env.HOME).toBe(join(sandbox.auth, '..'));
    expect(sandbox.config).not.toContain('synthetic-token');
    expect(existsSync(sandbox.auth)).toBe(false);
    expect(r.verifications).toEqual([]);
    r.state.preflightV0 = true;
    await expect((r.owner as any).preflight(r.bin)).rejects.toThrow('management API v8');
    expect(r.processes.size).toBe(1);
  });

  test('swap drains before stop, sequentially restarts owner/member, keeps ports and probes each ready vendor once', async () => {
    const r = await rig();
    const member = r.make(true);
    await r.start(r.owner);
    await r.start(member);
    const before = [r.owner, member].map((m) => readFileSync((m as any).files.config, 'utf8'));
    const ports = r.starts.map((s) => s.port);
    for (const manager of [r.owner, member]) {
      const m = manager as any;
      const pause = m.traffic.pause.bind(m.traffic);
      m.traffic.pause = async () => { r.log.push('drain'); await pause(); };
    }
    await (r.owner as any).installUpdate(await r.release(), async () => { r.log.push('persist-swap'); });
    const stops = r.log.filter((s) => s.startsWith('stop:8.1.23'));
    expect(stops).toHaveLength(2);
    // the disk marker is written only once every process is gone
    expect(r.log.indexOf('drain')).toBeLessThan(r.log.indexOf(stops[0]));
    expect(r.log.indexOf(stops[1])).toBeLessThan(r.log.indexOf('persist-swap'));
    const after = r.log.indexOf('persist-swap');
    // (the 8.1.24 start before the stops is the account-free preflight)
    expect(r.log.slice(0, after).filter((s) => s.startsWith('start:8.1.24')).length).toBeLessThan(r.log.filter((s) => s.startsWith('start:8.1.24')).length);
    expect(r.log.slice(after).find((s) => s.startsWith('start:'))).toMatch(/^start:8\.1\.24/);
    expect(r.starts.filter((s) => s.version === '8.1.24' && !s.empty).map((s) => s.port)).toEqual(ports);
    expect(r.verifications).toEqual([{ name: 'codex-a.json' }, { name: 'claude.json' }, { name: 'codex-a.json' }, { name: 'claude.json' }]);
    for (const [i, manager] of [r.owner, member].entries()) {
      expect(readFileSync((manager as any).files.config, 'utf8')).toBe(before[i]);
      expect(readFileSync(join((manager as any).files.auth, 'synthetic.json'), 'utf8')).toBe('synthetic-token-never-copy');
      const provider = (manager as any).engine.config.get().providers.cliproxy;
      expect(provider.baseUrl).not.toBe(`${(manager as any).root}/v1`);
      expect(provider.anthropicWire.baseUrl).toBe((manager as any).trafficRoot);
      expect(provider.geminiWire.baseUrl).toBe((manager as any).trafficRoot);
    }
    await (r.owner as any).restoreUpdate();
    expect(versionOf(r.bin)).toBe('8.1.23');
    expect(r.processes.size).toBe(2);
    for (const [i, manager] of [r.owner, member].entries()) expect(readFileSync((manager as any).files.config, 'utf8')).toBe(before[i]);
  });

  test.each(['failedVendor', 'lostModel', 'lostCredential'] as const)('post probe %s throws and rollback restores every member', async (failure) => {
    const r = await rig();
    const member = r.make(true);
    await r.start(r.owner);
    await r.start(member);
    r.state[failure] = true;
    await expect((r.owner as any).installUpdate(await r.release(), async () => { r.marked = true; })).rejects.toThrow();
    expect(r.marked).toBe(true);
    await (r.owner as any).restoreUpdate();
    expect(versionOf(r.bin)).toBe('8.1.23');
    expect(r.processes.size).toBe(2);
    expect((r.owner as any).group.busy).toBe(false);
  });

  test('a marker that cannot be written after the stops restarts the old program and resumes; nothing was renamed', async () => {
    const r = await rig();
    const member = r.make(true);
    await r.start(r.owner);
    await r.start(member);
    const ports = r.starts.map((s) => s.port);
    await expect((r.owner as any).installUpdate(await r.release(), async () => { throw new Error('disk full'); })).rejects.toThrow('disk full');
    expect(versionOf(r.bin)).toBe('8.1.23');
    expect((r.owner as any).group.busy).toBe(false);
    expect(r.starts.slice(-2).map((s) => `${s.version}@${s.port}`)).toEqual(ports.map((p) => `8.1.23@${p}`));
    for (const manager of [r.owner, member]) expect((manager as any).traffic.paused).toBe(false);
  });

  test('a failed stop restarts the ones already stopped and touches no file', async () => {
    const r = await rig();
    const member = r.make(true);
    await r.start(r.owner);
    await r.start(member);
    const strict = (r.owner as any).stopRunner.bind(r.owner);
    (r.owner as any).stopRunner = async (s: boolean) => { if (s) throw new Error('did not exit'); return strict(s); };
    let marked = false;
    await expect((r.owner as any).installUpdate(await r.release(), async () => { marked = true; })).rejects.toThrow('did not exit');
    expect(marked).toBe(false);
    expect(versionOf(r.bin)).toBe('8.1.23');
    expect((r.owner as any).runner).toBeDefined();
    expect((member as any).runner).toBeDefined();
    expect((r.owner as any).group.busy).toBe(false);
  });

  test('rollback drain timeout restarts earlier stopped processes without swapping', async () => {
    const r = await rig();
    const member = r.make(true);
    await r.start(r.owner);
    await r.start(member);
    const pause = (member as any).traffic.pause.bind((member as any).traffic);
    (member as any).traffic.pause = async () => { throw new Error('drain timed out'); };
    await expect((r.owner as any).restoreUpdate()).rejects.toThrow('drain timed out');
    expect(versionOf(r.bin)).toBe('8.1.23');
    expect((r.owner as any).runner).toBeDefined();
    expect((member as any).runner).toBeDefined();
    expect((r.owner as any).group.busy).toBe(false);
    (member as any).traffic.pause = pause;
  });

  test('rollback starts every member, and one member failing is retried without failing the rollback', async () => {
    const r = await rig();
    const a = r.make(true);
    const b = r.make(true);
    await r.start(r.owner);
    await r.start(a);
    await r.start(b);
    const launch = (b as any).launch.bind(b);
    let fail = true;
    (b as any).launch = async (gen: number, keep?: boolean) => { if (fail) throw new Error('port taken'); return launch(gen, keep); };
    await (r.owner as any).restoreUpdate();
    expect(versionOf(r.bin)).toBe('8.1.23');
    expect((r.owner as any).runner && (a as any).runner).toBeTruthy();
    expect((b as any).state).toBe('error');
    expect((r.owner as any).group.busy).toBe(false);
    fail = false;
    await (b as any).start();
    expect((b as any).runner).toBeDefined();
    // the hub's own program failing is a rollback that did not finish
    const own = (r.owner as any).launch.bind(r.owner);
    (r.owner as any).launch = async () => { throw new Error('broken'); };
    await expect((r.owner as any).restoreUpdate()).rejects.toThrow('CLIProxyAPI did not start again');
    (r.owner as any).launch = own;
  });

  test('a refused update is a 409 with the reason, and the reason stays in the state', async () => {
    const r = await rig();
    await r.start(r.owner);
    await expect(r.owner.startUpdate('owner', 'v8.1.24')).rejects.toThrow('one-time yes');
    try { await r.owner.startUpdate('owner', 'v8.1.24'); }
    catch (err) { expect((err as { status: number }).status).toBe(409); }
    expect(r.owner.updateStatus().lastError).toContain('one-time yes');
  });

  test('a failed startup recovery is not cached: the next launch asks again', async () => {
    const r = await rig();
    const files = cliproxyFiles(r.home);
    mkdirSync(files.dir, { recursive: true });
    writeFileSync(join(files.dir, 'update.json'), JSON.stringify({ swap: { tag: 'v8.1.24', mayRename: true } }));
    let recoveries = 0;
    const real = (r.owner as any).ensureUpdater();
    let broken = true;
    real.recover = async () => { recoveries++; return broken ? { ok: false, message: 'cannot read' } : undefined; };
    await expect((r.owner as any).recoverUpdate()).rejects.toThrow('cannot read');
    broken = false;
    await (r.owner as any).recoverUpdate();
    expect(recoveries).toBe(2);
  });

  test('rollback puts back a config that changed since the backup; a regenerated config drops the backup', async () => {
    const r = await rig();
    await r.start(r.owner);
    const files = (r.owner as any).files;
    const original = readFileSync(files.config, 'utf8');
    copyFileSync(files.config, `${files.config}.prev`);
    writeFileSync(files.config, 'changed since the backup');
    await (r.owner as any).restoreUpdate();
    expect(readFileSync(files.config, 'utf8')).toBe(original);
    expect(existsSync(`${files.config}.prev`)).toBe(true);
    await (r.owner as any).stopRunner();
    await (r.owner as any).launch((r.owner as any).gen);
    expect(existsSync(`${files.config}.prev`)).toBe(false);
    // a fresh config for the same port, with the real key hashes rather than the test's placeholder
    expect(readFileSync(files.config, 'utf8')).toContain(`port: ${(r.owner as any).port}`);
    expect(readFileSync(files.config, 'utf8')).not.toContain('fake-hash');
  });

  test('restarting the new binary keeps the previous config for a later rollback', async () => {
    const r = await rig();
    await r.start(r.owner);
    const m = r.owner as any;
    const original = readFileSync(m.files.config, 'utf8');
    await m.installUpdate(await r.release(), async () => {});
    await m.stopRunner();
    await m.launch(m.gen);
    expect(readFileSync(`${m.files.config}.prev`, 'utf8')).toBe(original);
    await m.restoreUpdate();
    expect(versionOf(r.bin)).toBe('8.1.23');
    expect(readFileSync(m.files.config, 'utf8')).toBe(original);
  });

  test('the updater catches a post-probe failure and rolls back the shared binary', async () => {
    const r = await rig();
    const member = r.make(true);
    await r.start(r.owner);
    await r.start(member);
    const pin = await r.release();
    r.owner.setUpdateChannel('stable', true);
    const updater = (r.owner as any).updater;
    updater.state.candidate = { tag: pin.tag, publishedAt: Date.now(), notes: '', sizes: {} };
    updater.state.verified = { pin, at: Date.now() };
    r.state.failedVendor = true;
    const state = await r.owner.startUpdate('owner', pin.tag);
    expect(state.phase).toBe('rolledback');
    expect(state.badTags).toContain(pin.tag);
    expect(versionOf(r.bin)).toBe('8.1.23');
    expect(r.processes.size).toBe(2);
    expect((r.owner as any).group.busy).toBe(false);
  });

  test('startup recovers binary/config before first process, including a member registered later', async () => {
    const r = await rig();
    const files = cliproxyFiles(r.home);
    writeConfig(files, { port: 41123, managementHash: 'fake', clientKey: 'fake', authDir: files.auth });
    const original = readFileSync(files.config, 'utf8');
    copyFileSync(files.config, `${files.config}.prev`);
    copyFileSync(r.bin, `${r.bin}.prev`);
    writeFileSync(r.bin, binary('8.1.24'));
    writeFileSync(files.config, 'broken config');
    writeFileSync(join(files.dir, 'update.json'), JSON.stringify({ channel: 'off', trusted: true, running: '8.1.24', phase: 'swapping', badTags: [], swap: { tag: 'v8.1.24', mayRename: true } }));
    // Constructor reads persisted state, exactly as a new hub does.
    await r.owner.close();
    const restarted = new CliproxyManager({ engine: r.engine, spawn: (r.owner as any).opts.spawn, fetch: (r.owner as any).opts.fetch, platform: 'linux', arch: 'x64', glibcVersion: '2.36' });
    cleanups.push(() => restarted.close());
    (restarted as any).attached = true;
    await (restarted as any).recoverUpdate();
    expect(r.starts).toHaveLength(0);
    await (restarted as any).launch((restarted as any).gen);
    expect(versionOf(r.bin)).toBe('8.1.23');
    expect(readFileSync(files.config, 'utf8')).toBe(original);
    expect(r.starts[0].version).toBe('8.1.23');
    expect(r.starts[0].port).toBe(41123);
    const late = r.make(true) as any;
    const keys = late.keys();
    writeConfig(late.files, { port: 41124, managementHash: 'fake', clientKey: keys.client, authDir: late.files.auth });
    const memberConfig = readFileSync(late.files.config, 'utf8');
    copyFileSync(late.files.config, `${late.files.config}.prev`);
    writeFileSync(late.files.config, 'broken member config');
    late.attached = true;
    await late.launch(late.gen);
    expect(readFileSync(late.files.config, 'utf8')).toBe(memberConfig);
    expect(r.starts.at(-1)!.version).toBe('8.1.23');
  });
});
