/**
 * Subscription sign-in through CLIProxyAPI, against a fake CLIProxyAPI
 * (fixtures/fake-cliproxy.ts) and a fake release served from 127.0.0.1 with
 * its own checksums file. Nothing here reaches GitHub or a provider.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SubscriptionsStatus } from '@conclave/core/client/index.ts';
import { ProviderRegistry } from '@conclave/core/providers/registry.ts';
import { httpRequest } from '@conclave/core/providers/http.ts';
import { READ_GAP_MS } from '../src/cliproxy/updater';
import { CliproxyManager, cleanRoot, pastedCallback } from '../src/cliproxy';
import { cliproxyEnv, cliproxyFiles, renderConfig, writeConfig } from '../src/cliproxy/config';
import { Management, SUBSCRIPTION_PLUGINS } from '../src/cliproxy/management';
import { ReleaseError, assetFor, compareVersions, installRelease, newestPin, parseChecksums, parseVersion, pinFor, pluginHostProblem, ensureManagedBinary, type Pin } from '../src/cliproxy/release';
import { isProblem, message, scrub, type CliProcess, type CliSpawner } from '../src/cliproxy/runner';
import { PidFile, processMatches } from '../src/remote/pids';
import { OWNER, startHub, type TestHub } from './helpers';
import { createFakeEngine } from './fake-engine';

const FAKE = join(import.meta.dir, 'fixtures', 'fake-cliproxy.ts');
const BUN = process.execPath;
const scratch = mkdtempSync(join(tmpdir(), 'conclave-cpa-test-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

async function until<T>(fn: () => T | undefined | false | Promise<T | undefined | false>, ms = 8000, what = 'condition'): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v as T;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await Bun.sleep(25);
  }
}

function freePort(): number {
  const l = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
  const p = l.port;
  l.stop(true);
  return p;
}

// ---------------------------------------------------------------------------
// A fake release: ELF-headed "programs" whose JSON says which fake to be
// ---------------------------------------------------------------------------

const SIZE = 4 * 1024 * 1024 + 4096;
interface Meta {
  version: string;
  crash?: boolean;
}

function program(meta: Meta, elf = true): Uint8Array {
  // random filler: a real build does not compress to nothing, and the hub checks the archive size
  const b = new Uint8Array(SIZE);
  for (let i = 0; i < SIZE; i += 65_536) crypto.getRandomValues(b.subarray(i, Math.min(SIZE, i + 65_536)));
  b.set(elf ? [0x7f, 0x45, 0x4c, 0x46] : [0x3c, 0x21, 0x44, 0x4f]);
  b.set(new TextEncoder().encode(`${JSON.stringify(meta)}\n`), 4);
  return b;
}

function readMeta(path: string): Meta {
  const head = readFileSync(path).subarray(4, 512);
  return JSON.parse(new TextDecoder().decode(head).split('\n')[0]) as Meta;
}

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const asset = (v: string) => assetFor(v, 'linux', 'x64')!.name;

/** A tar.gz with cli-proxy-api in it. */
async function archive(meta: Meta, elf = true): Promise<Uint8Array> {
  const dir = mkdtempSync(join(scratch, 'pkg-'));
  writeFileSync(join(dir, 'cli-proxy-api'), program(meta, elf), { mode: 0o755 });
  writeFileSync(join(dir, 'LICENSE'), 'MIT\n');
  const out = join(dir, 'a.tar.gz');
  const p = Bun.spawn(['tar', '-czf', out, '-C', dir, 'cli-proxy-api', 'LICENSE'], { stdout: 'ignore', stderr: 'ignore' });
  await p.exited;
  const bytes = new Uint8Array(readFileSync(out));
  rmSync(dir, { recursive: true, force: true });
  return bytes;
}

/** Serves /<tag>/<asset> and /<tag>/checksums.txt from `files`; checksums can be overridden. */
function releaseServer() {
  const files = new Map<string, Uint8Array>();
  const sums = new Map<string, string>();
  const seen: string[] = [];
  // the GitHub API's release list (cliproxy/updater.ts)
  const releases: Array<{ tag_name: string; published_at: string; assets: Array<{ name: string; size: number }> }> = [];
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname;
      seen.push(path);
      if (path === '/repos/router-for-me/CLIProxyAPI/releases') return Response.json(releases);
      const m = /^\/(v[^/]+)\/(.+)$/.exec(path);
      if (!m) return new Response('no', { status: 404 });
      if (m[2] === 'checksums.txt') {
        if (sums.has(m[1])) return new Response(sums.get(m[1]));
        const lines = [...files.entries()].filter(([k]) => k.startsWith(`${m[1]}/`)).map(([k, v]) => `${sha(v)}  ${k.slice(m[1].length + 1)}`);
        return new Response(lines.join('\n') + '\n');
      }
      const b = files.get(`${m[1]}/${m[2]}`);
      return b ? new Response(b as unknown as BodyInit, { headers: { 'content-length': String(b.byteLength) } }) : new Response('no', { status: 404 });
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, files, sums, seen, releases, stop: () => server.stop(true) };
}

async function publish(rel: ReturnType<typeof releaseServer>, meta: Meta, opts: { elf?: boolean } = {}): Promise<Pin> {
  const bytes = await archive(meta, opts.elf ?? true);
  const name = asset(meta.version);
  rel.files.set(`v${meta.version}/${name}`, bytes);
  rel.releases.splice(0, rel.releases.length, ...rel.releases.filter((r) => r.tag_name !== `v${meta.version}`), { tag_name: `v${meta.version}`, published_at: new Date(Date.now() - 2 * 86_400_000).toISOString(), assets: [{ name, size: bytes.byteLength }] });
  return { version: meta.version, tag: `v${meta.version}`, providers: ['claude', 'codex', 'antigravity', 'xai', 'kimi', 'meta'], assets: { [name]: { sha256: sha(bytes), size: bytes.byteLength } } };
}

/** Runs the fake CLIProxyAPI for any "program" the hub starts; records each start. */
function fakeSpawner(extra: () => Record<string, string>) {
  const starts: Array<{ cmd: string[]; env: Record<string, string> }> = [];
  const spawn: CliSpawner = (cmd, opts) => {
    starts.push({ cmd, env: opts.env });
    const meta = readMeta(cmd[0]);
    const proc = Bun.spawn([BUN, FAKE, ...cmd.slice(1)], {
      cwd: opts.cwd,
      env: { ...opts.env, ...extra(), FAKE_CPA_VERSION: meta.version, FAKE_CPA_CRASH: meta.crash ? '1' : '' },
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    return proc as unknown as CliProcess;
  };
  return { spawn, starts };
}

// ---------------------------------------------------------------------------
// Pure pieces
// ---------------------------------------------------------------------------

const OFFICIAL_STORE_URL = 'https://raw.githubusercontent.com/router-for-me/CLIProxyAPI-Plugins-Store/main/registry.json';
const storeListing = () => ({ sources: [{ id: 'official', url: OFFICIAL_STORE_URL }], plugins: [
  { id: 'github-copilot', source_id: 'official', source_url: OFFICIAL_STORE_URL, repository: 'https://github.com/syepes/CLIProxyAPI-plugin-github-copilot' },
  { id: 'kiro4cpa', source_id: 'official', source_url: OFFICIAL_STORE_URL, repository: 'https://github.com/AkkunYo/kiro4cpa-plugin' },
] });

describe('plugin review regressions', () => {
  test('unsupported Linux hosts keep the static subscription binary', () => {
    for (const libc of [null, '2.17', '2.33']) {
      expect(assetFor('8.0.32', 'linux', 'x64', libc)?.name).toBe('CLIProxyAPI_8.0.32_linux_amd64_no-plugin.tar.gz');
    }
    expect(assetFor('8.0.32', 'linux', 'arm64', '2.34')?.name).toBe('CLIProxyAPI_8.0.32_linux_aarch64.tar.gz');
  });

  test('fresh owner and member cards include installable subscriptions', async () => {
    const hub = startHub({ cliproxy: { platform: 'linux', arch: 'x64', glibcVersion: '2.36' } as any });
    try {
      const owner = await hub.api('/api/subscriptions').then((r) => r.json());
      expect(owner.accounts).toEqual([]);
      expect(owner.providers.map((p: any) => p.id)).toContain('copilot');
      expect(owner.providers.map((p: any) => p.id)).toContain('kiro4cpa');
      const made = await hub.api('/api/people', { method: 'POST', json: { name: 'fresh-plugin-member', password: 'correct horse battery staple' } }).then((r) => r.json());
      const member = (hub.engine.access.plans as any).status(made.person.id);
      expect(member.providers.map((p: any) => p.id)).toContain('copilot');
      expect(member.providers.map((p: any) => p.id)).toContain('kiro4cpa');
    } finally { await hub.stop(); }
  }, 10_000);

  test('member-first startup upgrades the shared static receipt once', async () => {
    const rel = releaseServer();
    const pin = await publish(rel, { version: '8.0.32' });
    const fake = fakeSpawner(() => ({}));
    const hub = startHub({ cliproxy: { spawn: fake.spawn, pins: [pin], releaseBase: rel.url, platform: 'linux', arch: 'x64', glibcVersion: '2.36' } as any });
    try {
      const bin = join(hub.engine.home, 'bin', 'cli-proxy-api');
      mkdirSync(join(hub.engine.home, 'bin'), { recursive: true });
      writeFileSync(bin, program({ version: '8.0.32' }));
      writeFileSync(`${bin}.json`, JSON.stringify({ version: '8.0.32', asset: 'CLIProxyAPI_8.0.32_linux_amd64_no-plugin.tar.gz', checks: { checksums: true, pin: true } }));
      const ids: string[] = [];
      for (const name of ['upgrade-one', 'upgrade-two']) {
        const made = await hub.api('/api/people', { method: 'POST', json: { name, password: 'correct horse battery staple' } }).then((r) => r.json());
        ids.push(made.person.id);
      }
      const plans = hub.engine.access.plans as any;
      await Promise.all(ids.map((id) => plans.start(id)));
      await until(() => ids.every((id) => plans.status(id).state === 'on'), 8000, 'member-first start');
      expect(JSON.parse(readFileSync(`${bin}.json`, 'utf8')).asset).toBe(asset(pin.version));
      expect(rel.seen.filter((p) => p.endsWith(`/${asset(pin.version)}`))).toHaveLength(1);
      expect((await hub.api('/api/subscriptions').then((r) => r.json())).mode).toBe('off');
      for (const id of ids) expect(plans.status(id).accounts).toEqual([]);
    } finally { await hub.stop(); rel.stop(); }
  }, 15_000);

  test('offline migration keeps running the working static binary', async () => {
    const home = mkdtempSync(join(scratch, 'offline-migrate-'));
    mkdirSync(join(home, 'bin'), { recursive: true });
    const bin = join(home, 'bin', 'cli-proxy-api');
    writeFileSync(bin, program({ version: '8.0.32' }));
    writeFileSync(`${bin}.json`, JSON.stringify({ version: '8.0.32', asset: 'CLIProxyAPI_8.0.32_linux_amd64_no-plugin.tar.gz', checks: { checksums: true, pin: true } }));
    const pin = pinFor('8.0.32')!;
    const got = await ensureManagedBinary({ home, pin, platform: 'linux', arch: 'x64', glibcVersion: '2.36', probe: async () => pin.version, fetch: (async () => { throw new Error('offline'); }) as unknown as typeof fetch });
    expect(got.path).toBe(bin);
    expect(got.version).toBe('8.0.32');
  });

  test('explicit owner binary overrides remain untouched for owner and member', async () => {
    const explicit = join(scratch, 'explicit-binary');
    writeFileSync(explicit, program({ version: '8.0.32' }));
    const bytes = readFileSync(explicit);
    const fake = fakeSpawner(() => ({}));
    const hub = startHub({ cliproxy: { spawn: fake.spawn, platform: 'linux', arch: 'x64', glibcVersion: '2.36' } }, { models: { cliproxy: { binary: explicit } } } as any);
    try {
      const made = await hub.api('/api/people', { method: 'POST', json: { name: 'override-member', password: 'correct horse battery staple' } }).then((r) => r.json());
      const plans = hub.engine.access.plans as any;
      expect(plans.status(made.person.id).providers.some((p: any) => p.id === 'kiro4cpa')).toBe(false);
      await Promise.all([hub.api('/api/subscriptions', { method: 'PUT', json: { mode: 'builtin' } }), plans.start(made.person.id)]);
      await until(async () => (await hub.api('/api/subscriptions').then((r) => r.json())).state === 'on' && plans.status(made.person.id).state === 'on', 8000);
      expect(fake.starts.filter((s) => s.cmd.includes('-config')).every((s) => s.cmd[0] === explicit)).toBe(true);
      expect(readFileSync(explicit)).toEqual(bytes);
      expect(existsSync(join(hub.engine.home, 'bin', 'cli-proxy-api'))).toBe(false);
      const denied = await hub.api('/api/subscriptions/signin', { method: 'POST', json: { provider: 'copilot' } });
      expect(denied.status).toBe(400);
      expect((await denied.json()).error).toContain('explicit binary override');
    } finally { await hub.stop(); }
  }, 12_000);

  test('pins the reviewed store version and official source', async () => {
    let request: { body: unknown; source: string | null } | undefined;
    let installed = false;
    const f = (async (input: URL | string, init?: RequestInit) => {
      const url = new URL(input);
      if (url.pathname.endsWith('/credentials')) return Response.json({ files: [] });
      if (url.pathname.endsWith('/plugins')) return Response.json({ plugins: installed ? [{ id: 'github-copilot', supports_oauth: true, effective_enabled: true, oauth_provider: 'copilot' }] : [] });
      if (url.pathname.endsWith('/plugin-store')) return Response.json(storeListing());
      if (url.pathname.endsWith('/install')) {
        request = { body: JSON.parse(init!.body as string), source: url.searchParams.get('source') };
        installed = true;
        return Response.json({ status: 'installed', id: 'github-copilot', version: '0.1.1', source_id: 'official', source_url: 'https://raw.githubusercontent.com/router-for-me/CLIProxyAPI-Plugins-Store/main/registry.json' });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;
    await new Management('http://localhost:8317', 'key', f).ensureSubscriptionPlugin('copilot');
    expect(request).toEqual({ body: { version: '0.1.1' }, source: 'official' });
  }, 3000);
});

describe('subscription store plugins', () => {
  test('keeps store entries after rewriting config without preserving listener settings', () => {
    const files = cliproxyFiles(mkdtempSync(join(scratch, 'plugin-config-')));
    const c = { port: 41001, managementHash: '$2b$10$hash', clientKey: 'client', authDir: files.auth };
    writeConfig(files, c);
    const previous = Bun.YAML.parse(readFileSync(files.config, 'utf8')) as any;
    previous.plugins.configs = { 'github-copilot': { enabled: true, model_prefix: 'copilot/', store: { version: '0.1.1' } } };
    previous.server.host = '0.0.0.0';
    writeFileSync(files.config, Bun.YAML.stringify(previous));
    writeConfig(files, c);
    const next = Bun.YAML.parse(readFileSync(files.config, 'utf8')) as any;
    expect(next.plugins).toEqual(previous.plugins);
    expect(next.server.host).toBe('127.0.0.1');
    expect(statSync(files.config).mode & 0o777).toBe(0o600);
  });

  test('plugin capability is a ceiling: saved global off survives restarts and static hosts', () => {
    const base = { port: 41002, managementHash: '$2b$10$hash', clientKey: 'client', authDir: '/data/cliproxy/auth' };
    // Fresh config: nothing saved yet, so plugins load.
    expect((Bun.YAML.parse(renderConfig(base)) as any).plugins).toEqual({ enabled: true });
    // Upgrade: the old hub's bare `enabled: false` is its default, not a choice.
    const old = cliproxyFiles(mkdtempSync(join(scratch, 'plugin-legacy-')));
    writeConfig(old, { ...base, authDir: old.auth });
    const legacy = Bun.YAML.parse(readFileSync(old.config, 'utf8')) as any;
    legacy.plugins = { enabled: false };
    writeFileSync(old.config, Bun.YAML.stringify(legacy));
    writeConfig(old, { ...base, authDir: old.auth, pluginsEnabled: true });
    expect((Bun.YAML.parse(readFileSync(old.config, 'utf8')) as any).plugins.enabled).toBe(true);
    // A saved global off with an individually enabled plugin stays off across a
    // restart on a plugin-capable host: capability is a ceiling, not permission.
    const files = cliproxyFiles(mkdtempSync(join(scratch, 'plugin-ceiling-')));
    writeConfig(files, { ...base, authDir: files.auth });
    const saved = Bun.YAML.parse(readFileSync(files.config, 'utf8')) as any;
    saved.plugins = { enabled: false, entries: { 'github-copilot': { enabled: true }, custom: { arbitrary: 'field' } } };
    writeFileSync(files.config, Bun.YAML.stringify(saved));
    writeConfig(files, { ...base, authDir: files.auth, pluginsEnabled: true });
    let next = Bun.YAML.parse(readFileSync(files.config, 'utf8')) as any;
    expect(next.plugins.enabled).toBe(false);
    expect(next.plugins.entries).toEqual(saved.plugins.entries);
    // The same saved block stays off under a static ceiling too.
    writeConfig(files, { ...base, authDir: files.auth, pluginsEnabled: false });
    next = Bun.YAML.parse(readFileSync(files.config, 'utf8')) as any;
    expect(next.plugins.enabled).toBe(false);
    expect(next.plugins.entries).toEqual(saved.plugins.entries);
    // A saved global on stays on for a capable host, and a static ceiling only lowers it.
    saved.plugins.enabled = true;
    writeFileSync(files.config, Bun.YAML.stringify(saved));
    writeConfig(files, { ...base, authDir: files.auth, pluginsEnabled: true });
    next = Bun.YAML.parse(readFileSync(files.config, 'utf8')) as any;
    expect(next.plugins.enabled).toBe(true);
    writeConfig(files, { ...base, authDir: files.auth, pluginsEnabled: false });
    next = Bun.YAML.parse(readFileSync(files.config, 'utf8')) as any;
    expect(next.plugins.enabled).toBe(false);
    expect(next.plugins.entries).toEqual(saved.plugins.entries);
  });

  test('installs the known store ID once and waits for its OAuth provider', async () => {
    const calls: string[] = [];
    let installed = false;
    const f = (async (input: URL | string, init?: RequestInit) => {
      const path = new URL(input).pathname;
      calls.push(`${init?.method} ${path}`);
      if (path === '/v8/management/credentials') return Response.json({ files: [] });
      if (path === '/v8/management/plugins') return Response.json({ plugins: installed ? [{ id: 'github-copilot', supports_oauth: true, effective_enabled: true, oauth_provider: 'copilot' }] : [] });
      if (path === '/v0/management/plugin-store') return Response.json(storeListing());
      if (path === '/v0/management/plugin-store/github-copilot/install') { installed = true; return Response.json({ status: 'installed', id: 'github-copilot', version: '0.1.1', source_id: 'official', source_url: OFFICIAL_STORE_URL, restart_required: false }); }
      return new Response('', { status: 404 });
    }) as typeof fetch;
    const mgmt = new Management('http://localhost:8317', 'key', f);
    await Promise.all([mgmt.ensureSubscriptionPlugin('copilot'), mgmt.ensureSubscriptionPlugin('copilot')]);
    await mgmt.ensureSubscriptionPlugin('copilot');
    expect(calls.filter((p) => p.includes('/install'))).toEqual(['POST /v0/management/plugin-store/github-copilot/install']);
    await expect(mgmt.ensureSubscriptionPlugin('arbitrary')).rejects.toThrow(/no supported store plugin/);
  });

  test('preserves disabled, foreign and deliberately installed local plugins', async () => {
    for (const existing of [
      { id: 'github-copilot', enabled: false, effective_enabled: false },
      { id: 'different-copilot', supports_oauth: true, oauth_provider: 'copilot', effective_enabled: false },
    ]) {
      const calls: string[] = [];
      const f = (async (input: URL | string) => {
        const path = new URL(input).pathname; calls.push(path);
        return Response.json(path.endsWith('/credentials') ? { files: [] } : { plugins: [existing] });
      }) as typeof fetch;
      await expect(new Management('http://localhost:8317', 'key', f).ensureSubscriptionPlugin('copilot')).rejects.toThrow(/will not overwrite/);
      expect(calls.some((p) => p.endsWith('/install'))).toBe(false);
    }
    const f = (async (input: URL | string) => Response.json(new URL(input).pathname.endsWith('/credentials') ? { files: [] } : { plugins: [{ id: 'deliberate-other-plugin', supports_oauth: true, effective_enabled: true, oauth_provider: 'copilot' }] })) as typeof fetch;
    await new Management('http://localhost:8317', 'key', f).ensureSubscriptionPlugin('copilot');
  });

  test('does not overwrite an unregistered store-managed plugin or trust another registry', async () => {
    for (const kind of ['installed', 'configured', 'wrong-source', 'wrong-repository']) {
      const calls: string[] = [];
      const listing = storeListing();
      if (kind === 'wrong-source') listing.sources[0].url = 'https://other.example/registry.json';
      if (kind === 'wrong-repository') listing.plugins[0].repository = 'https://github.com/other/plugin';
      if (kind === 'installed' || kind === 'configured') Object.assign(listing.plugins[0], { [kind]: true });
      const f = (async (input: URL | string) => {
        const path = new URL(input).pathname; calls.push(path);
        return Response.json(path.endsWith('/credentials') ? { files: [] } : path.endsWith('/plugin-store') ? listing : { plugins: [] });
      }) as typeof fetch;
      await expect(new Management('http://localhost:8317', 'key', f).ensureSubscriptionPlugin('copilot')).rejects.toThrow(/will not overwrite|official store/);
      expect(calls.some((p) => p.endsWith('/install'))).toBe(false);
    }
  });

  test('adapts real Copilot and Kiro login response shapes without exposing management resources', async () => {
    const bodies: unknown[] = [];
    const f = (async (input: URL | string, init?: RequestInit) => {
      const url = new URL(input);
      if (url.pathname.endsWith('/credentials')) return Response.json({ files: [] });
      if (url.pathname.endsWith('/auth-url')) return Response.json(url.searchParams.get('provider') === 'copilot'
        ? { url: 'https://github.com/login/device?user_code=WXYZ-1234', state: 'copilot-state' }
        : { url: '/v0/resource/plugins/kiro4cpa/connect#state=kiro-state', state: 'kiro-state' });
      if (url.pathname === '/v0/management/plugins/kiro4cpa/login/device') {
        bodies.push(JSON.parse(init!.body as string));
        return Response.json({ verificationUri: 'https://view.awsapps.com/start', userCode: 'AWS-CODE', expiresIn: 600 });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;
    const mgmt = new Management('http://localhost:8317', 'management-secret', f);
    expect(await mgmt.authUrl('copilot')).toMatchObject({ flow: 'device', userCode: 'WXYZ-1234', state: 'copilot-state' });
    const kiro = await mgmt.authUrl('kiro4cpa');
    expect(kiro).toEqual({ url: 'https://view.awsapps.com/start', state: 'kiro-state', flow: 'device', userCode: 'AWS-CODE', expiresIn: 600 });
    expect(bodies).toEqual([{ state: 'kiro-state', kind: 'builder' }]);
    expect(JSON.stringify(kiro)).not.toContain('management-secret');
  });

  test('Kiro with Google or GitHub: the portal address, then the pasted address goes to the plugin', async () => {
    const calls: Array<{ path: string; body: unknown }> = [];
    let portal = 'https://app.kiro.dev/signin?state=social-1&redirect_uri=http%3A%2F%2F127.0.0.1%3A3128';
    let complete: [number, unknown] = [200, { ok: true }];
    const f = (async (input: URL | string, init?: RequestInit) => {
      const url = new URL(input);
      if (url.pathname.endsWith('/credentials')) return Response.json({ files: [] });
      if (url.pathname.endsWith('/auth-url')) return Response.json({ url: '/v0/resource/plugins/kiro4cpa/connect#state=kiro-state', state: 'kiro-state', provider: url.searchParams.get('provider') });
      calls.push({ path: url.pathname, body: JSON.parse(init!.body as string) });
      if (url.pathname === '/v0/management/plugins/kiro4cpa/login/social/start') return Response.json({ url: portal, redirectUri: 'http://127.0.0.1:3128' });
      if (url.pathname === '/v0/management/plugins/kiro4cpa/login/social/complete') return Response.json(complete[1], { status: complete[0] });
      return new Response('', { status: 404 });
    }) as typeof fetch;
    const mgmt = new Management('http://localhost:8317', 'management-secret', f);
    const start = await mgmt.authUrl('kiro4cpa-social');
    expect(start).toEqual({ url: portal, state: 'kiro-state', flow: 'redirect' });
    expect(calls).toEqual([{ path: '/v0/management/plugins/kiro4cpa/login/social/start', body: { state: 'kiro-state' } }]);
    // only Kiro's https portal goes to the browser
    for (const bad of ['http://app.kiro.dev/signin', 'https://evil.example/signin', '/v0/resource/plugins/kiro4cpa/connect#state=x', 'http://127.0.0.1:3128/']) {
      portal = bad;
      await expect(mgmt.authUrl('kiro4cpa-social')).rejects.toThrow(/no valid sign-in address/);
    }
    calls.length = 0;
    const pasted = 'http://127.0.0.1:3128/oauth/callback?code=c&state=social-1&login_option=google';
    await mgmt.callback('kiro4cpa-social', 'kiro-state', pasted);
    expect(calls).toEqual([{ path: '/v0/management/plugins/kiro4cpa/login/social/complete', body: { state: 'kiro-state', callbackUrl: pasted } }]);
    await expect(mgmt.callback('kiro4cpa-social', 'kiro-state', 'http://127.0.0.1:3128/other?code=c&state=social-1')).rejects.toThrow(/\/oauth\/callback/);
    complete = [400, { error: '回调地址的 state 与本次登录不匹配，请重新打开 Kiro 登录页' }];
    await expect(mgmt.callback('kiro4cpa-social', 'kiro-state', pasted)).rejects.toThrow(/another sign-in/);
    complete = [404, { error: '登录会话不存在或已过期，请回到面板重新发起登录' }];
    await expect(mgmt.callback('kiro4cpa-social', 'kiro-state', pasted)).rejects.toThrow(/ended/);
  });

  test('does not advertise a plugin that is configured but ineffective', async () => {
    const f = (async (input: URL | string) => Response.json(new URL(input).pathname.endsWith('/credentials') ? { files: [] } : { plugins: [{ supports_oauth: true, enabled: true, effective_enabled: false, oauth_provider: 'copilot' }] })) as typeof fetch;
    expect(await new Management('http://localhost:8317', 'key', f).oauthPlugins()).toEqual([]);
  });
});

describe('release names, checksums and versions', () => {
  test('picks the release archive for each OS and CPU', () => {
    expect(assetFor('8.1.31', 'linux', 'x64')?.name).toBe('CLIProxyAPI_8.1.31_linux_amd64.tar.gz');
    expect(assetFor('8.1.31', 'linux', 'arm64')?.name).toBe('CLIProxyAPI_8.1.31_linux_aarch64.tar.gz');
    expect(assetFor('8.1.31', 'darwin', 'arm64')?.name).toBe('CLIProxyAPI_8.1.31_darwin_aarch64.tar.gz');
    expect(assetFor('8.1.31', 'win32', 'x64')).toEqual({ name: 'CLIProxyAPI_8.1.31_windows_amd64.zip', kind: 'zip', binary: 'cli-proxy-api.exe' });
    expect(assetFor('8.1.31', 'freebsd', 'x64')).toBeUndefined();
    expect(assetFor('8.1.31', 'linux', 'ia32')).toBeUndefined();
  });

  test('the hub installs 8.1.35, pinned for every archive it can pick', () => {
    const pin = newestPin();
    expect([pin.version, pin.tag]).toEqual(['8.1.35', 'v8.1.35']);
    expect(pin.providers).toContain('copilot');
    const names: string[] = [];
    for (const [platform, arch, libc] of [['linux', 'x64', null], ['linux', 'arm64', null], ['linux', 'x64', '2.36'], ['linux', 'arm64', '2.36'], ['darwin', 'x64'], ['darwin', 'arm64'], ['win32', 'x64'], ['win32', 'arm64']] as const)
      names.push(assetFor(pin.version, platform, arch, libc)!.name);
    expect(names.sort()).toEqual(Object.keys(pin.assets).sort());
    for (const a of Object.values(pin.assets)) expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(pin.assets['CLIProxyAPI_8.1.35_linux_amd64_no-plugin.tar.gz']).toEqual({ sha256: '914dc534a929a1c23d0886a963a41cfd25b46daf4540ffeb65879dcfc7d2773e', size: 30348016 });
    // an external CLIProxyAPI between the pins keeps the older pin's sign-in list
    expect(pinFor('8.0.63').version).toBe('8.0.32');
    expect(pinFor('8.0.70').version).toBe('8.0.64');
    expect(pinFor('8.0.70').providers).not.toContain('copilot');
    expect(pinFor('8.1.34').version).toBe('8.1.31');
    expect(pinFor('8.1.40').version).toBe('8.1.35');
  });

  test('reads checksums.txt, the version line and compares versions', () => {
    const sums = parseChecksums(`${'a'.repeat(64)}  CLIProxyAPI_8.0.64_linux_amd64.tar.gz\n${'B'.repeat(64)}  checksums-of-something.zip\ngarbage line\n`);
    expect(sums.get('CLIProxyAPI_8.0.64_linux_amd64.tar.gz')).toBe('a'.repeat(64));
    expect(sums.get('checksums-of-something.zip')).toBe('b'.repeat(64));
    expect(sums.size).toBe(2);
    expect(parseVersion('CLIProxyAPI Version: 8.0.32, Commit: 911f49c, BuiltAt: 2026-10-17')).toBe('8.0.32');
    expect(parseVersion('Usage of cli-proxy-api')).toBeUndefined();
    expect(compareVersions('8.0.10', '8.0.9')).toBe(1);
    expect(compareVersions('v8.0.32', '8.0.32')).toBe(0);
    const pins = [{ version: '8.0.31' }, { version: '8.0.32' }] as Pin[];
    expect(pinFor('8.0.40', pins).version).toBe('8.0.32');
    expect(pinFor('8.0.31', pins).version).toBe('8.0.31');
    expect(pinFor(undefined, pins).version).toBe('8.0.32');
  });

  test('the config listens on 127.0.0.1, keeps management local and holds only the hash of its key', () => {
    const yaml = renderConfig({ port: 41001, managementHash: '$2b$10$abcdefghijklmnopqrstuuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ012', clientKey: 'cpk-client', authDir: '/data/cliproxy/auth' });
    const parsed = Bun.YAML.parse(yaml) as any;
    expect(parsed.server).toEqual({ host: '127.0.0.1', port: 41001, discovery: { enabled: false } });
    expect(parsed.management['allow-remote']).toBe(false);
    expect(parsed.management['secret-key']).toStartWith('$2b$10$');
    expect(parsed.management['disable-control-panel']).toBe(true);
    expect(parsed.access['api-keys']).toEqual(['cpk-client']);
    expect(parsed.oauth['auth-dir']).toBe('/data/cliproxy/auth');
    expect(parsed.plugins.enabled).toBe(true);
    expect(parsed.observability.logs['request-log']).toBe(false);
  });

  test('its environment has none of the hub in it', () => {
    const env = cliproxyEnv({ PATH: '/usr/bin', HTTPS_PROXY: 'http://proxy:3128', LC_ALL: 'C', CONCLAVE_TOKEN: 't', ANTHROPIC_API_KEY: 'k', MANAGEMENT_PASSWORD: 'p', DEPLOY: 'cloud', GITHUB_TOKEN: 'g', HOME: '/root' }, '/h/cliproxy');
    expect(env).toEqual({ PATH: '/usr/bin', HTTPS_PROXY: 'http://proxy:3128', LC_ALL: 'C', HOME: '/h/cliproxy', USERPROFILE: '/h/cliproxy', APPDATA: '/h/cliproxy', LOCALAPPDATA: '/h/cliproxy' });
  });

  test('log lines lose keys and tokens', () => {
    expect(scrub('auth with mgmt-key-1234567890 ok', ['mgmt-key-1234567890'])).toBe('auth with [key] ok');
    expect(scrub('Authorization: Bearer abcdefghijklmnop', [])).toBe('Authorization: Bearer [key]');
    expect(scrub('{"refresh_token":"rt-xyz"}', [])).toBe('{"refresh_token":"[key]"}');
  });

  test('reads CLIProxyAPI 8 log lines (as the real 8.0.32 prints them) and logrus lines', () => {
    const real = '[2026-10-18 07:44:25] [--------] [info ] [gin_logger.go:108] 200 |          77ms |       127.0.0.1 | GET     "/v8/management/plugins"';
    expect(message(real)).toStartWith('200 |');
    expect(isProblem(real)).toBe(false);
    const bad = '[2026-10-18 07:44:25] [--------] [error] [server.go:40] failed to bind 127.0.0.1:8317: address already in use';
    expect(isProblem(bad)).toBe(true);
    expect(message(bad)).toBe('failed to bind 127.0.0.1:8317: address already in use');
    expect(message('time="x" level=fatal msg="failed to start: fake crash"')).toBe('failed to start: fake crash');
    expect(isProblem('time="x" level=fatal msg="y"')).toBe(true);
  });

  test('a pasted address must be the localhost one with a code', () => {
    expect(pastedCallback('localhost:54545/callback?code=abc&state=s1', 's1')).toBe('http://localhost:54545/callback?code=abc&state=s1');
    expect(pastedCallback('http://127.0.0.1:1455/auth/callback?code=x', 's1')).toBe('http://127.0.0.1:1455/auth/callback?code=x');
    expect(() => pastedCallback('https://evil.example/callback?code=x', 's1')).toThrow(/evil\.example/);
    expect(() => pastedCallback('http://localhost:54545/callback', 's1')).toThrow(/no sign-in code/);
    expect(() => pastedCallback('http://localhost:54545/callback?code=x&state=other', 's1')).toThrow(/another sign-in/);
    expect(() => pastedCallback('', 's1')).toThrow(/Paste/);
    // Kiro's social address carries the plugin's own state; the plugin checks it
    expect(pastedCallback('127.0.0.1:3128/oauth/callback?code=x&state=plugin-own', undefined)).toBe('http://127.0.0.1:3128/oauth/callback?code=x&state=plugin-own');
  });

  test('an external address is cut to its base', () => {
    expect(cleanRoot('http://192.168.1.10:8317/v1/')).toBe('http://192.168.1.10:8317');
    expect(cleanRoot('cpa.lan:8317')).toBe('http://cpa.lan:8317');
    expect(cleanRoot('https://cpa.example.com/proxy')).toBe('https://cpa.example.com/proxy');
    expect(cleanRoot('http://x:1/?a=b')).toBeUndefined();
    expect(cleanRoot('ftp://x')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Download and checks
// ---------------------------------------------------------------------------

describe('installing the pinned release', () => {
  const rel = releaseServer();
  afterAll(() => rel.stop());
  const probe = async (p: string) => readMeta(p).version;
  let n = 0;
  const home = () => mkdtempSync(join(scratch, `home-${n++}-`));

  test('downloads into <home>/bin, checks size and SHA-256 against checksums.txt and the pin, and keeps a receipt', async () => {
    const pin = await publish(rel, { version: '8.0.40' });
    const h = home();
    const ran: string[] = [];
    const info = await installRelease({ home: h, pin, base: rel.url, platform: 'linux', arch: 'x64', probe: async (p) => (ran.push(p), probe(p)) });
    expect(info).toMatchObject({ path: join(h, 'bin', 'cli-proxy-api'), version: '8.0.40', managed: true, verified: true });
    expect(statSync(info.path).mode & 0o111).toBeTruthy();
    expect(readdirSync(join(h, 'bin')).sort()).toEqual(['cli-proxy-api', 'cli-proxy-api.json']);
    expect(JSON.parse(readFileSync(join(h, 'bin', 'cli-proxy-api.json'), 'utf8'))).toMatchObject({ version: '8.0.40', checks: { checksums: true, pin: true } });
    // it ran only from next to its final place, never from a temp folder
    expect(ran).toEqual([join(h, 'bin', 'cli-proxy-api.new')]);
    expect(rel.seen).toContain('/v8.0.40/checksums.txt');
  });

  test('refuses an archive the checksums file does not vouch for, and leaves nothing', async () => {
    const pin = await publish(rel, { version: '8.0.41' });
    rel.sums.set('v8.0.41', `${'c'.repeat(64)}  ${asset('8.0.41')}\n`);
    const h = home();
    const err = await installRelease({ home: h, pin: { ...pin, assets: {} }, base: rel.url, platform: 'linux', arch: 'x64', probe }).catch((e) => e);
    expect(err).toBeInstanceOf(ReleaseError);
    expect(err.message).toContain('does not match the checksum its release publishes');
    expect(readdirSync(join(h, 'bin'))).toEqual([]);
  });

  test('refuses a checksums file that disagrees with the pin', async () => {
    const pin = await publish(rel, { version: '8.0.42' });
    rel.sums.set('v8.0.42', `${'d'.repeat(64)}  ${asset('8.0.42')}\n`);
    const err = await installRelease({ home: home(), pin, base: rel.url, platform: 'linux', arch: 'x64', probe }).catch((e) => e);
    expect(err.message).toContain('does not match the checksum this hub pins');
  });

  test('refuses the wrong size, something that is not a program, and the wrong version', async () => {
    const pin = await publish(rel, { version: '8.0.43' });
    const wrongSize = { ...pin, assets: { [asset('8.0.43')]: { ...pin.assets[asset('8.0.43')], size: 999 } } };
    expect((await installRelease({ home: home(), pin: wrongSize, base: rel.url, platform: 'linux', arch: 'x64', probe }).catch((e) => e)).message).toContain('bytes');

    const page = await publish(rel, { version: '8.0.44' }, { elf: false });
    const h = home();
    expect((await installRelease({ home: h, pin: page, base: rel.url, platform: 'linux', arch: 'x64', probe }).catch((e) => e)).message).toContain('not a program');
    expect(readdirSync(join(h, 'bin'))).toEqual([]);

    const liar = await publish(rel, { version: '8.0.45' });
    expect((await installRelease({ home: home(), pin: liar, base: rel.url, platform: 'linux', arch: 'x64', probe: async () => '9.9.9' }).catch((e) => e)).message).toContain('says it is CLIProxyAPI 9.9.9');

    const dead = await publish(rel, { version: '8.0.46' });
    expect((await installRelease({ home: home(), pin: dead, base: rel.url, platform: 'linux', arch: 'x64', probe: async () => undefined }).catch((e) => e)).message).toContain('does not start');
  });

  test('without the checksums file nothing is installed', async () => {
    const pin = await publish(rel, { version: '8.0.47' });
    rel.sums.set('v8.0.47', '');
    const err = await installRelease({ home: home(), pin, base: rel.url, platform: 'linux', arch: 'x64', probe }).catch((e) => e);
    expect(err.message).toContain('does not list');
  });
});

describe('orphans', () => {
  test('a CLIProxyAPI a killed hub left behind is stopped; other processes in the file are not', async () => {
    const dir = mkdtempSync(join(scratch, 'orph-'));
    const config = join(dir, 'cliproxy', 'config.yaml');
    const keep = 'setInterval(() => {}, 1000)';
    const ours = Bun.spawn([BUN, '-e', keep, '--', '-config', config], { stdout: 'ignore', stderr: 'ignore' });
    const other = Bun.spawn([BUN, '-e', keep, '--', '-config', join(dir, 'elsewhere.yaml')], { stdout: 'ignore', stderr: 'ignore' });
    try {
      await until(() => processMatches(ours.pid, (c) => c.includes(config)), 3000, 'the stray to start');
      mkdirSync(join(dir, 'cliproxy'), { recursive: true });
      writeFileSync(join(dir, 'cliproxy', 'pids'), `${ours.pid}\n${other.pid}\n`);
      const pids = new PidFile(join(dir, 'cliproxy', 'pids'));
      const stopped = pids.reap({ isOurs: (pid) => processMatches(pid, (c) => c.includes(config)) });
      expect(stopped).toEqual([ours.pid]);
      expect(await Promise.race([ours.exited.then(() => 'gone'), Bun.sleep(3000).then(() => 'alive')])).toBe('gone');
      expect(processMatches(other.pid, () => true)).toBe(true);
    } finally {
      ours.kill('SIGKILL');
      other.kill('SIGKILL');
    }
  });
});

// ---------------------------------------------------------------------------
// The hub runs it
// ---------------------------------------------------------------------------

const KEYS = /cpk-[A-Za-z0-9_-]{20,}|SECRET/;

describe('builtin: the hub runs CLIProxyAPI', () => {
  const rel = releaseServer();
  const cbPort = freePort();
  const callLog = join(scratch, 'calls.jsonl');
  const pins: Pin[] = [];
  let verifyFail = '';
  const fake = fakeSpawner(() => ({ FAKE_CPA_CALLBACK_PORT: String(cbPort), FAKE_CPA_LOG: callLog, FAKE_CPA_DEVICE_MS: '200', FAKE_CPA_VERIFY_FAIL: verifyFail }));
  let hub: TestHub;
  let events: SubscriptionsStatus[] = [];
  const savedPw = process.env.MANAGEMENT_PASSWORD;
  const api = async (path: string, init: RequestInit & { json?: unknown; token?: string | null } = {}) => {
    const res = await hub.api(path, init);
    const text = await res.text();
    // keys and tokens never reach a client
    expect(text).not.toMatch(KEYS);
    const secrets = [hub.engine.config.expand('${secret:cliproxy.managementKey}'), hub.engine.config.expand('${secret:cliproxy.clientKey}')].filter(Boolean);
    for (const s of secrets) expect(text).not.toContain(s);
    return { status: res.status, body: text ? JSON.parse(text) : undefined };
  };
  const remote = { 'x-forwarded-for': '203.0.113.9' };
  const status = async (headers: Record<string, string> = {}) => (await api('/api/subscriptions', { headers })).body as SubscriptionsStatus;

  beforeAll(async () => {
    process.env.MANAGEMENT_PASSWORD = 'must-not-reach-cliproxy';
    pins.push(await publish(rel, { version: '8.0.31' }));
    hub = startHub({ cliproxy: { spawn: fake.spawn, pins, releaseBase: rel.url, githubApi: rel.url, platform: 'linux', arch: 'x64', backoffMs: [50, 100, 200], readyTimeoutMs: 15_000, credentialsMs: 500, usageMs: [200, 400], drainMs: 2000 } }, { models: { cliproxy: { mode: 'builtin' } } } as any);
    hub.engine.bus.on((e) => {
      if (e.type === 'subscriptions.updated') events.push(e.status);
    });
    await until(async () => (await status()).state === 'on', 20_000, 'CLIProxyAPI on');
  }, 30_000);

  afterAll(async () => {
    if (savedPw === undefined) delete process.env.MANAGEMENT_PASSWORD;
    else process.env.MANAGEMENT_PASSWORD = savedPw;
    await hub.stop();
    rel.stop();
  });

  test('downloads the pin, writes its own config and folders, and runs it on 127.0.0.1', async () => {
    const st = await status();
    expect(st).toMatchObject({ mode: 'builtin', state: 'on', version: '8.0.31', provider: 'cliproxy', management: true, local: true });
    expect(st.binary).toMatchObject({ path: join(hub.engine.home, 'bin', 'cli-proxy-api'), managed: true, verified: true });
    const dir = join(hub.engine.home, 'cliproxy');
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(join(dir, 'auth')).mode & 0o777).toBe(0o700);
    expect(statSync(join(dir, 'config.yaml')).mode & 0o777).toBe(0o600);
    const yaml = readFileSync(join(dir, 'config.yaml'), 'utf8');
    const mk = hub.engine.config.expand('${secret:cliproxy.managementKey}');
    expect(mk.length).toBeGreaterThan(30);
    // only the bcrypt hash of the management key is on disk
    expect(yaml).not.toContain(mk);
    expect(yaml).toMatch(/secret-key: "\$2b\$10\$/);
    expect(yaml).toContain('host: "127.0.0.1"');
    // the program started with the hub's own config and a clean environment
    const start = fake.starts.find((s) => s.cmd.includes('-config'))!;
    expect(start.cmd).toEqual([join(hub.engine.home, 'bin', 'cli-proxy-api'), '-config', join(dir, 'config.yaml')]);
    expect(start.env.HOME).toBe(dir);
    for (const k of ['MANAGEMENT_PASSWORD', 'CONCLAVE_TOKEN', 'ANTHROPIC_API_KEY', 'CONCLAVE_HOME']) expect(start.env[k]).toBeUndefined();
    // the provider entry points at it, Claude over the Anthropic wire
    const p = hub.engine.config.get().providers.cliproxy;
    expect(p.enabled).toBe(true);
    expect(p.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
    expect(p.anthropicWire).toEqual({ baseUrl: p.baseUrl!.replace(/\/v1$/, ''), models: ['claude-*', '*/claude-*'] });
    // GPT over Responses, Gemini over its own wire, at the same root and key
    expect(p.responsesWire).toEqual({ models: ['gpt-*', '*/gpt-*'] });
    expect(p.geminiWire).toEqual({ baseUrl: p.baseUrl!.replace(/\/v1$/, ''), models: ['gemini-*'] });
    expect(p.apiKey).toBe('${secret:cliproxy.clientKey}');
    // none of it went into config.json
    expect(JSON.stringify(hub.engine.config.getUser())).not.toContain('127.0.0.1:');
    expect(events.some((e) => e.state === 'installing')).toBe(true);
    // the cards come from the running version's pin
    expect(st.providers.map((x) => x.id)).toEqual(['claude', 'codex', 'antigravity', 'xai', 'kimi', 'meta', 'copilot', 'kiro4cpa', 'kiro4cpa-social']);
  });

  test('the management API is not reachable through the hub', async () => {
    const port = Number(new URL(hub.engine.config.get().providers.cliproxy.baseUrl!).port);
    // the hub answers 404, or its web page when packages/web/dist is built; never CLIProxyAPI's JSON
    const viaHub = await hub.api('/v8/management/credentials');
    if (viaHub.status !== 404) {
      expect(viaHub.headers.get('content-type') ?? '').toContain('text/html');
      expect(await viaHub.text()).not.toContain('"files"');
    }
    expect((await hub.api('/gw/p/cliproxy/v8/management/credentials', { token: null })).status).toBe(401);
    // and it answers only with its key, even on 127.0.0.1
    expect((await fetch(`http://127.0.0.1:${port}/v8/management/credentials`)).status).toBe(401);
    expect((await fetch(`http://127.0.0.1:${port}/v8/management/credentials`, { headers: { authorization: `Bearer ${hub.engine.config.expand('${secret:cliproxy.clientKey}')}` } })).status).toBe(401);
  });

  let claudeState = '';
  test('remote browser: sign in to Claude by pasting the address from the browser bar', async () => {
    const st = await status(remote);
    expect(st.local).toBe(false);
    const start = await api('/api/subscriptions/signin', { method: 'POST', headers: remote, json: { provider: 'claude' } });
    expect(start.status).toBe(200);
    expect(start.body).toMatchObject({ provider: 'claude', flow: 'redirect', caught: false, callbackHost: `localhost:${cbPort}` });
    expect(start.body.url).toStartWith('https://claude.example.test/oauth/authorize?');
    claudeState = start.body.state;
    expect((await api(`/api/subscriptions/signin/${claudeState}`)).body.status).toBe('wait');
    // a wrong paste says what is wrong and changes nothing
    const wrong = await api(`/api/subscriptions/signin/${claudeState}/callback`, { method: 'POST', json: { url: `https://claude.ai/done?code=x` } });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toContain('claude.ai');
    // the browser bar shows it without http://
    const done = await api(`/api/subscriptions/signin/${claudeState}/callback`, { method: 'POST', json: { url: `localhost:${cbPort}/callback?code=ok:me@example.test&state=${claudeState}` } });
    expect(done.body.status).toBe('ok');
    expect(done.body.account).toMatchObject({ provider: 'claude', providerName: 'Claude', label: 'me@example.test', state: 'active' });
    const after = await status();
    expect(after.accounts.map((a) => a.label)).toEqual(['me@example.test']);
    expect(after.providers.find((x) => x.id === 'claude')?.accounts).toBe(1);
    expect(after.models).toEqual([
      {
        account: '',
        label: 'Main accounts',
        models: [
          { id: 'claude-haiku-5-5', ref: 'cliproxy/claude-haiku-5-5', name: 'Claude Haiku 5.5', wire: 'anthropic', ownedBy: 'anthropic' },
          { id: 'claude-opus-5-5', ref: 'cliproxy/claude-opus-5-5', name: 'Claude Opus 5.5', wire: 'anthropic', ownedBy: 'anthropic' },
          { id: 'claude-sonnet-5-5', ref: 'cliproxy/claude-sonnet-5-5', name: 'Claude Sonnet 5.5', wire: 'anthropic', ownedBy: 'anthropic' },
        ],
      },
    ]);
    expect([...(hub.engine.config.get().providers.cliproxy.models ?? [])].sort()).toEqual(['claude-haiku-5-5', 'claude-opus-5-5', 'claude-sonnet-5-5']);
    const audit = hub.engine.repos.audit.list({ limit: 20 });
    expect(audit.find((a) => a.action === 'subscriptions.signin')).toMatchObject({ actor: 'owner', detail: 'Claude me@example.test' });
    // pasting again after it finished is harmless
    expect((await api(`/api/subscriptions/signin/${claudeState}/callback`, { method: 'POST', json: { url: `localhost:${cbPort}/callback?code=ok:x&state=${claudeState}` } })).body.status).toBe('ok');
  });

  test('same computer: the hub catches the localhost redirect itself (a second ChatGPT account under neu/)', async () => {
    const start = await api('/api/subscriptions/signin', { method: 'POST', json: { provider: 'codex' } });
    expect(start.body).toMatchObject({ provider: 'codex', caught: true, callbackHost: `localhost:${cbPort}` });
    const state = start.body.state;
    // the provider sends the browser here; only this path with this state is taken
    expect((await fetch(`http://127.0.0.1:${cbPort}/other`)).status).toBe(404);
    expect((await fetch(`http://127.0.0.1:${cbPort}/auth/callback?code=ok:x&state=forged`)).status).toBe(400);
    const page = await fetch(`http://127.0.0.1:${cbPort}/auth/callback?code=ok:you@example.test:neu&state=${state}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Signed in');
    const done = await until(async () => {
      const r = await api(`/api/subscriptions/signin/${state}`);
      return r.body.status !== 'wait' && r.body;
    });
    expect(done).toMatchObject({ status: 'ok', account: { provider: 'codex', label: 'you@example.test' } });
    // the listener is gone once the sign-in finished
    expect(await fetch(`http://127.0.0.1:${cbPort}/auth/callback`).then(() => 'open', () => 'closed')).toBe('closed');
    const st = await status();
    expect(st.models.map((g) => g.label)).toEqual(['Main accounts', 'neu']);
    expect(st.models[1].models.map((m) => [m.id, m.name, m.wire])).toEqual([
      ['neu/gpt-6-astra', 'neu/gpt-6-astra', 'openai'],
      ['neu/gpt-6.1-sol', 'neu/gpt-6.1-sol', 'openai'],
    ]);
  });

  test('the hub runs it with fill-first routing and session affinity, and writes each account its priority', async () => {
    const yaml = Bun.YAML.parse(readFileSync(join(hub.engine.home, 'cliproxy', 'config.yaml'), 'utf8')) as any;
    expect(yaml.routing).toMatchObject({ strategy: 'fill-first', 'session-affinity': true, 'session-affinity-rebind-on': 'quota' });
    const file = (n: string) => JSON.parse(readFileSync(join(hub.engine.home, 'cliproxy', 'auth', n), 'utf8'));
    // one account per vendor so far: each is first in its order
    await until(() => file('claude-me@example.test.json').priority === 1 && file('codex-you@example.test.json').priority === 1, 5000, 'priorities');
    expect(hub.engine.config.get().providers.cliproxy.sessionHeader).toBe('X-Session-ID');
    expect(hub.engine.config.get().providers.cliproxy.promptCacheKey).toBe(true);
  });

  test('device sign-in (Grok): a code to type, then the hub sees it finish', async () => {
    const start = await api('/api/subscriptions/signin', { method: 'POST', headers: remote, json: { provider: 'xai' } });
    expect(start.body).toMatchObject({ flow: 'device', userCode: 'WXYZ-1234', caught: false });
    const done = await until(async () => {
      const r = await api(`/api/subscriptions/signin/${start.body.state}`);
      return r.body.status !== 'wait' && r.body;
    });
    expect(done.status).toBe('ok');
    expect((await api(`/api/subscriptions/signin/${start.body.state}/callback`, { method: 'POST', json: { url: 'localhost:1/x?code=1' } })).body.status).toBe('ok');
  });

  test('a failed exchange and a cancel come back in words', async () => {
    const a = await api('/api/subscriptions/signin', { method: 'POST', headers: remote, json: { provider: 'antigravity' } });
    const bad = await api(`/api/subscriptions/signin/${a.body.state}/callback`, { method: 'POST', json: { url: `localhost:${cbPort}/oauth-callback?code=bad&state=${a.body.state}` } });
    expect(bad.body).toEqual({ state: a.body.state, status: 'error', error: 'Failed to exchange authorization code for tokens' });
    const b = await api('/api/subscriptions/signin', { method: 'POST', headers: remote, json: { provider: 'antigravity' } });
    expect((await api(`/api/subscriptions/signin/${b.body.state}`, { method: 'DELETE' })).body.status).toBe('cancelled');
    expect((await api('/api/subscriptions/signin/nope')).status).toBe(404);
    expect((await api('/api/subscriptions/signin', { method: 'POST', json: { provider: 'myspace' } })).status).toBe(400);
  });

  test('a chat request is routed: Claude over /v1/messages, ChatGPT over /v1/responses, Gemini over /v1beta, the rest over /v1/chat/completions', async () => {
    rmSync(callLog, { force: true });
    // a Google account for the Gemini round trip, removed after
    const gfile = join(hub.engine.home, 'cliproxy', 'auth', 'antigravity-g@example.test.json');
    writeFileSync(gfile, JSON.stringify({ type: 'antigravity', email: 'g@example.test' }));
    const reg = new ProviderRegistry(hub.engine.config);
    try {
      const run = async (model: string) => {
        let text = '';
        for await (const ev of reg.get('cliproxy')!.stream({ model, system: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], maxTokens: 16 })) if (ev.type === 'text_delta') text += ev.text;
        return text;
      };
      expect(await run('claude-opus-5-5')).toBe('Hello from claude-opus-5-5 over messages');
      expect(await run('neu/gpt-6-astra')).toBe('Hello from neu/gpt-6-astra over responses');
      expect(await run('gemini-4-argon')).toBe('Hello from gemini-4-argon over gemini');
      expect(await run('grok-4.7')).toBe('Hello from grok-4.7 over chat');
      expect(reg.resolve('cliproxy/claude-opus-5-5').info.name).toBe('Claude Opus 5.5');
      // no Anthropic key on this hub: the alias goes to the signed in subscription
      expect(reg.resolve('opus').provider).toBe('cliproxy');
    } finally {
      reg.dispose();
      rmSync(gfile, { force: true });
    }
    const calls = readFileSync(callLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(calls).toEqual([
      { path: '/v1/messages', model: 'claude-opus-5-5' },
      { path: '/v1/responses', model: 'neu/gpt-6-astra' },
      { path: '/v1beta/models/gemini-4-argon:streamGenerateContent', model: 'gemini-4-argon' },
      { path: '/v1/chat/completions', model: 'grok-4.7' },
    ]);
  });

  test('a Google (Antigravity) plan shows its credits balance and tier from loadCodeAssist', async () => {
    const gfile = join(hub.engine.home, 'cliproxy', 'auth', 'antigravity-g2@example.test.json');
    writeFileSync(gfile, JSON.stringify({ type: 'antigravity', email: 'g2@example.test', usage: { paidTier: { id: 'GOOGLE_ONE_AI_PREMIUM', availableCredits: [{ creditType: 'GOOGLE_ONE_AI', creditAmount: '96.5', minimumCreditAmountForUsage: '5' }] } } }));
    try {
      const acct = await until(async () => {
        const r = await api('/api/accounts');
        const a = r.body.accounts.find((x: { credential?: string }) => x.credential === 'antigravity-g2@example.test.json');
        return a && a.windows.length ? a : undefined;
      }, 10_000, 'the Google plan to read its usage');
      expect(acct.vendor).toBe('gemini');
      expect(acct.plan).toBe('AI Pro');
      expect(acct.windows).toEqual([expect.objectContaining({ name: 'credits', kind: 'extra', remaining: 96.5 })]);
      expect(acct.windows[0].usedPercent).toBeUndefined();
      expect(acct.windows[0].limit).toBeUndefined();
    } finally {
      rmSync(gfile, { force: true });
    }
  });

  test('a Google (Antigravity) plan shows its 5h and weekly quota from both quota hosts, next to its credits', async () => {
    const gfile = join(hub.engine.home, 'cliproxy', 'auth', 'antigravity-q@example.test.json');
    const at = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
    writeFileSync(
      gfile,
      JSON.stringify({
        type: 'antigravity',
        email: 'q@example.test',
        usage: { cloudaicompanionProject: { id: 'proj-q' }, paidTier: { id: 'GOOGLE_ONE_AI_PREMIUM', availableCredits: [{ creditType: 'GOOGLE_ONE_AI', creditAmount: '10' }] } },
        // the daily host leaves the Gemini group out
        quota_daily: { groups: [{ buckets: [{ bucketId: '3p-5h', window: '5h', remainingFraction: 0.5, resetTime: at(2) }, { bucketId: '3p-weekly', window: 'weekly', remainingFraction: 1, resetTime: at(100) }] }] },
        // the Gemini week is spent (no fraction), so its 5h bucket comes back disabled
        quota: {
          groups: [
            { buckets: [{ bucketId: 'gemini-5h', window: '5h', remainingFraction: 1, disabled: true }, { bucketId: 'gemini-weekly', window: 'weekly', resetTime: at(30) }] },
            { buckets: [{ bucketId: '3p-5h', window: '5h', remainingFraction: 0.8, resetTime: at(2) }, { bucketId: '3p-weekly', window: 'weekly', remainingFraction: 1, resetTime: at(100) }] },
          ],
        },
      }),
    );
    try {
      const acct = await until(async () => {
        const r = await api('/api/accounts');
        const a = r.body.accounts.find((x: { credential?: string }) => x.credential === 'antigravity-q@example.test.json');
        return a && a.windows.length > 1 ? a : undefined;
      }, 10_000, 'the Google plan to read its quota');
      const by = Object.fromEntries(acct.windows.map((w: { name: string }) => [w.name, w]));
      expect(Object.keys(by).sort()).toEqual(['5h 3p', '7d 3p', '7d gemini', 'credits']);
      expect(by['5h 3p']).toMatchObject({ kind: 'session', usedPercent: 50, source: 'oauth' });
      expect(by['7d 3p']).toMatchObject({ kind: 'weekly', usedPercent: 0 });
      expect(by['7d 3p'].resetsAt).toBeUndefined();
      expect(by['7d gemini']).toMatchObject({ kind: 'weekly', usedPercent: 100 });
      expect(by.credits).toMatchObject({ kind: 'extra', remaining: 10 });
      const limits = await api('/api/limits');
      const limit = limits.body.find((x: { account?: string }) => x.account === acct.id);
      expect(limit.note).toBeUndefined();
    } finally {
      rmSync(gfile, { force: true });
    }
  });

  test('a below-minimum Google credit balance stays informational and callable', async () => {
    const gfile = join(hub.engine.home, 'cliproxy', 'auth', 'antigravity-low@example.test.json');
    writeFileSync(gfile, JSON.stringify({ type: 'antigravity', email: 'low@example.test', usage: { paidTier: { id: 'GOOGLE_ONE_AI_PREMIUM', availableCredits: [{ creditType: 'GOOGLE_ONE_AI', creditAmount: '1.234567', minimumCreditAmountForUsage: '5' }] } } }));
    try {
      const acct = await until(async () => {
        const r = await api('/api/accounts');
        const a = r.body.accounts.find((x: { credential?: string }) => x.credential === 'antigravity-low@example.test.json');
        return a && a.windows.length ? a : undefined;
      }, 10_000, 'the low-credit Google plan to read its balance');
      expect(acct.plan).toBe('AI Pro');
      expect(['ready', 'unknown']).toContain(acct.state);
      expect(acct.windows).toEqual([expect.objectContaining({ name: 'credits', kind: 'extra', remaining: 1.234567 })]);
      expect(acct.windows[0].usedPercent).toBeUndefined();
      expect(acct.windows[0].limit).toBeUndefined();
      const limits = await api('/api/limits');
      const limit = limits.body.find((x: { account?: string }) => x.account === acct.id);
      expect(limit.windows).toEqual(acct.windows);
      expect(limit.blocked).not.toBe(true);
    } finally {
      rmSync(gfile, { force: true });
    }
  });

  test('refresh and remove an account; the tokens in the refresh answer stay on the hub', async () => {
    const st = await status();
    const codex = st.accounts.find((a) => a.provider === 'codex')!;
    const r = await api(`/api/subscriptions/accounts/${encodeURIComponent(codex.name)}/refresh`, { method: 'POST' });
    expect(r.status).toBe(200);
    // saved: a label, its place in the openai order and in a per model order, and a refusal fallback entry pinned to it
    const id = (await api('/api/accounts')).body.accounts.find((a: { credential?: string }) => a.credential === codex.name).id as string;
    expect((await api(`/api/accounts/${encodeURIComponent(id)}`, { method: 'PATCH', json: { label: 'Work ChatGPT' } })).status).toBe(200);
    expect((await api('/api/accounts/order', { method: 'PUT', json: { vendor: 'openai', order: [id] } })).status).toBe(200);
    expect((await api('/api/accounts/order', { method: 'PUT', json: { vendor: 'openai', match: 'gpt-6-astra', order: [id] } })).status).toBe(200);
    const user = structuredClone(hub.engine.config.getUser()) as Record<string, any>;
    user.models = { ...user.models, refusalFallback: { entries: [{ model: 'cliproxy/gpt-6-astra', account: id }, { model: 'cliproxy/claude-opus-5-5' }] } };
    hub.engine.config.replace(user);
    const removed = await api(`/api/subscriptions/accounts/${encodeURIComponent(codex.name)}`, { method: 'DELETE' });
    expect(removed.body.accounts.some((a: { name: string }) => a.name === codex.name)).toBe(false);
    const models = hub.engine.config.getUser().models as Record<string, any>;
    expect(models.accounts.map((a: { id: string }) => a.id)).not.toContain(id);
    expect(models.routes.flatMap((x: { order: string[] }) => x.order)).not.toContain(id);
    expect(models.routes.find((x: { match?: string }) => x.match === 'gpt-6-astra')).toEqual({ vendor: 'openai', match: 'gpt-6-astra', order: [] });
    expect(models.refusalFallback.entries).toEqual([{ model: 'cliproxy/claude-opus-5-5' }]);
    expect((await api('/api/accounts')).body.accounts.some((a: { id: string }) => a.id === id)).toBe(false);
    expect(removed.body.models.map((g: { label: string }) => g.label)).toEqual(['Main accounts']);
    expect(hub.engine.config.get().providers.cliproxy.models).not.toContain('neu/gpt-6-astra');
    const audit = hub.engine.repos.audit.list({ limit: 30 });
    expect(audit.find((a) => a.action === 'subscriptions.remove')?.detail).toBe('ChatGPT you@example.test');
    expect((await api('/api/subscriptions/accounts/nobody.json', { method: 'DELETE' })).status).toBe(404);
  });

  test('a credential CLIProxyAPI cannot refresh is refused in words, before CLIProxyAPI is asked', async () => {
    const name = 'claude-runtime@example.test.json';
    const file = join(hub.engine.home, 'cliproxy', 'auth', name);
    writeFileSync(file, JSON.stringify({ type: 'claude', email: 'runtime@example.test', runtime_only: true }));
    try {
      await until(async () => (await status()).accounts.find((a) => a.name === name && a.canRefresh === false), 10_000, 'the runtime-only credential');
      const r = await api(`/api/subscriptions/accounts/${encodeURIComponent(name)}/refresh`, { method: 'POST' });
      expect(r.status).toBe(409);
      expect(r.body.error).toBe('This account cannot be refreshed. Remove it and sign in again.');
    } finally {
      rmSync(file, { force: true });
    }
  });

  test('a saved plan whose sign-in CLIProxyAPI no longer lists stays, marked gone, until the owner removes it', async () => {
    const name = 'antigravity-stale@example.test.json';
    const file = join(hub.engine.home, 'cliproxy', 'auth', name);
    writeFileSync(file, JSON.stringify({ type: 'antigravity', email: 'stale@example.test' }));
    const id = 'antigravity-stale@example.test';
    await until(async () => (await api('/api/accounts')).body.accounts.find((a: { id: string }) => a.id === id), 10_000, 'the Google plan');
    expect((await api(`/api/accounts/${encodeURIComponent(id)}`, { method: 'PATCH', json: { label: 'Gemini 3' } })).status).toBe(200);
    // still signed in: Remove is in Subscriptions, not here
    const live = await api(`/api/accounts/${encodeURIComponent(id)}`, { method: 'DELETE' });
    expect(live.status).toBe(409);
    expect(live.body.error).toContain('still signed in');
    // its sign-in goes outside the hub (or CLIProxyAPI lists it no more): kept, never wiped on read
    rmSync(file, { force: true });
    const gone = await until(async () => {
      const a = (await api('/api/accounts/refresh', { method: 'POST' })).body.accounts.find((x: { id: string }) => x.id === id);
      return a?.gone ? a : undefined;
    }, 10_000, 'the plan to be marked gone');
    expect(gone).toMatchObject({ label: 'Gemini 3', saved: true, state: 'error', detail: 'Not signed in' });
    expect((hub.engine.config.getUser().models as any).accounts.some((a: { id: string }) => a.id === id)).toBe(true);
    const removed = await api(`/api/accounts/${encodeURIComponent(id)}`, { method: 'DELETE' });
    expect(removed.status).toBe(200);
    expect(removed.body.accounts.some((a: { id: string }) => a.id === id)).toBe(false);
    expect((hub.engine.config.getUser().models as any).accounts.some((a: { id: string }) => a.id === id)).toBe(false);
    expect(hub.engine.repos.audit.list({ limit: 30 }).find((a) => a.action === 'accounts.remove')?.detail).toBe('Gemini 3');
    expect((await api(`/api/accounts/${encodeURIComponent(id)}`, { method: 'DELETE' })).status).toBe(404);
  });

  test('when it dies the hub starts it again', async () => {
    const pid = Number(readFileSync(join(hub.engine.home, 'cliproxy', 'pids'), 'utf8').trim().split('\n')[0]);
    expect(pid).toBeGreaterThan(1);
    process.kill(pid, 'SIGKILL');
    await until(() => events.some((e) => e.state === 'starting' && /stopped/.test(e.detail ?? '')), 5000, 'the hub to notice');
    await until(async () => (await status()).state === 'on', 15_000, 'it to come back');
    const again = Number(readFileSync(join(hub.engine.home, 'cliproxy', 'pids'), 'utf8').trim().split('\n')[0]);
    expect(again).not.toBe(pid);
    // the accounts survive a restart: they live in its auth folder
    expect((await status()).accounts.length).toBeGreaterThan(0);
    expect(hub.engine.repos.audit.list({ limit: 40 }).some((a) => a.action === 'subscriptions.stopped')).toBe(true);
  });

  test('update: a release that fails its test start is never installed; a good one swaps, rollback keeps the auth folder', async () => {
    await publish(rel, { version: '8.0.32', crash: true });
    const auth = join(hub.engine.home, 'cliproxy', 'auth');
    // run alone too: the 1-token check below needs a signed-in account (synthetic, the fake's own shape)
    if (!readdirSync(auth).some((n) => n.endsWith('.json'))) writeFileSync(join(auth, 'claude-upd@example.test.json'), JSON.stringify({ type: 'claude', email: 'upd@example.test' }), { mode: 0o600 });
    await until(async () => (await status()).accounts.length > 0 && (await status()).models.length > 0, 15_000, 'an account and its models');
    const authBefore = readdirSync(auth).map((n) => [n, readFileSync(join(auth, n), 'utf8')]);
    expect((await api('/api/cliproxy/update')).body).toMatchObject({ channel: 'stable', trusted: false, running: '8.0.31' });
    const failed = await api('/api/cliproxy/update', { method: 'POST', json: {} });
    expect(failed.status).toBe(502);
    expect(failed.body.error).toContain('failed its test start');
    // the live one never stopped
    expect((await status())).toMatchObject({ state: 'on', version: '8.0.31' });
    expect((await status()).updater).toMatchObject({ phase: 'failed', badTags: ['v8.0.32'] });
    expect(readdirSync(join(hub.engine.home, 'bin')).sort()).toEqual(['cli-proxy-api', 'cli-proxy-api.json']);
    // the test start ran on another port with an empty auth folder
    const side = fake.starts.filter((s) => s.cmd.some((a) => a.includes('preflight')));
    expect(side.length).toBe(1);
    // on the staged file: members run bin/cli-proxy-api, which only a tested build may become
    expect(side[0].cmd[0]).toBe(join(hub.engine.home, 'bin', 'cli-proxy-api.new'));

    await publish(rel, { version: '8.0.33' });
    const ok = await api('/api/cliproxy/update', { method: 'POST', json: { tag: 'v8.0.33' } });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ state: 'on', version: '8.0.33' });
    expect(ok.body.updater).toMatchObject({ phase: 'watching', canRollback: true });
    expect(readdirSync(join(hub.engine.home, 'bin')).sort()).toEqual(['cli-proxy-api', 'cli-proxy-api.json', 'cli-proxy-api.prev', 'cli-proxy-api.prev.json']);
    // every start writes config.yaml anew: no copy of it is kept to go back to
    expect(existsSync(join(hub.engine.home, 'cliproxy', 'config.yaml.prev'))).toBe(false);

    const back = await api('/api/cliproxy/rollback', { method: 'POST' });
    expect(back.status).toBe(200);
    expect(back.body).toMatchObject({ version: '8.0.31' });
    expect(back.body.updater).toMatchObject({ phase: 'rolledback', badTags: ['v8.0.32', 'v8.0.33'], canRollback: false });
    expect(readdirSync(auth).map((n) => [n, readFileSync(join(auth, n), 'utf8')])).toEqual(authBefore);
    const updates = hub.engine.repos.audit.list({ limit: 60 }).filter((a) => a.action === 'subscriptions.update').map((a) => a.detail);
    expect(updates).toContain('8.0.31 -> 8.0.33');
    expect(updates.some((d) => d.includes('went back from 8.0.33') && d.endsWith('back on 8.0.31'))).toBe(true);
    // both bad: nothing to install
    expect((await api('/api/cliproxy/update', { method: 'POST', json: {} })).status).toBe(409);
    expect((await api('/api/cliproxy/update/channel', { method: 'PUT', json: { channel: 'fast' } })).status).toBe(400);
    expect((await api('/api/cliproxy/update/channel', { method: 'PUT', json: { channel: 'stable', trust: true } })).body).toMatchObject({ channel: 'stable', trusted: true });

    // the 1-token check per vendor fails after the swap: back, and the tag is bad
    await publish(rel, { version: '8.0.34' });
    verifyFail = '1';
    try {
      const probe = await api('/api/cliproxy/update', { method: 'POST', json: {} });
      expect(probe.status).toBe(502);
      expect(probe.body.error).toContain('failed its test call');
      expect(probe.body.error).toContain('went back to 8.0.31');
    } finally {
      verifyFail = '';
    }
    await until(async () => (await status()).state === 'on', 15_000, 'the old one back');
    expect((await status())).toMatchObject({ version: '8.0.31', updater: { phase: 'rolledback', badTags: ['v8.0.32', 'v8.0.33', 'v8.0.34'] } });
  }, 90_000);

  test('switching to off stops it and puts providers.cliproxy back as it was', async () => {
    const pidBefore = Number(readFileSync(join(hub.engine.home, 'cliproxy', 'pids'), 'utf8').trim().split('\n')[0]);
    const off = await api('/api/subscriptions', { method: 'PUT', json: { mode: 'off' } });
    expect(off.body).toMatchObject({ mode: 'off', state: 'off' });
    expect(hub.engine.config.get().providers.cliproxy).toMatchObject({ enabled: false, baseUrl: 'http://127.0.0.1:8317/v1' });
    await until(() => !processMatches(pidBefore, () => true), 6000, 'the process to stop');
    expect(hub.engine.repos.audit.list({ limit: 80 }).find((a) => a.action === 'subscriptions.mode')).toMatchObject({ actor: 'owner', detail: 'mode off' });
    expect((await api('/api/subscriptions/signin', { method: 'POST', json: { provider: 'claude' } })).status).toBe(409);
    // back on: same accounts, no download this time
    const seen = rel.seen.length;
    await api('/api/subscriptions', { method: 'PUT', json: { mode: 'builtin' } });
    await until(async () => (await status()).state === 'on', 15_000, 'on again');
    expect(rel.seen.length).toBe(seen);
    expect((await status()).accounts.map((a) => a.label)).toContain('me@example.test');
  });
});

describe('self-update end to end: fake GitHub, fake program, a full swap', () => {
  /** Tomorrow 03:00 hub time: in the night window, and publish()'s releases are two days old. */
  const night = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(3, 0, 0, 0);
    return d.getTime();
  };

  async function updHub(opts: { watchMs: number }) {
    const rel = releaseServer();
    const pins = [await publish(rel, { version: '8.0.31' })];
    const fake = fakeSpawner(() => ({}));
    const clock = { t: night() };
    const hub = startHub({ cliproxy: { spawn: fake.spawn, pins, releaseBase: rel.url, githubApi: rel.url, platform: 'linux', arch: 'x64', backoffMs: [50, 100, 200], readyTimeoutMs: 15_000, now: () => clock.t, drainMs: 300, holdMs: 5_000, watchMs: opts.watchMs } }, { models: { cliproxy: { mode: 'builtin' } } } as any);
    const st = async () => (await (await hub.api('/api/subscriptions')).json()) as SubscriptionsStatus;
    await until(async () => (await st()).state === 'on', 20_000, 'CLIProxyAPI on');
    const mgr = hub.running.conclave.ctx.cliproxy;
    // stands in for app.ts's MemberPlansManager.restartAll: records when members would move
    const restarts: string[] = [];
    mgr.restartMembers = async () => void restarts.push(readMeta(join(hub.engine.home, 'bin', 'cli-proxy-api')).version);
    /** Provider calls the way core makes them (httpRequest), so they pass the swap gate. */
    const call = (path: string, init: RequestInit = {}) => {
      const port = /port: (\d+)/.exec(readFileSync(join(hub.engine.home, 'cliproxy', 'config.yaml'), 'utf8'))![1];
      const key = hub.engine.config.expand('${secret:cliproxy.clientKey}');
      return httpRequest(`http://127.0.0.1:${port}${path}`, { ...init, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' } }, { provider: 'cliproxy' });
    };
    const done = async () => {
      await hub.stop();
      rel.stop();
    };
    return { rel, fake, clock, hub, mgr, st, restarts, call, done };
  }

  test('auto: waits for a running answer, then swaps at night; members move only after the watch passed', async () => {
    const h = await updHub({ watchMs: 1_500 });
    try {
      await publish(h.rel, { version: '8.0.32' });
      expect((await h.hub.api('/api/cliproxy/update/channel', { method: 'PUT', json: { channel: 'stable', trust: true } })).status).toBe(200);
      // first checksums read
      await h.mgr.autoUpdate();
      expect(h.mgr.updater!.s.phase).toBe('verifying');
      h.clock.t += READ_GAP_MS;
      // an answer still streaming: the install waits for the next tick, nothing changes
      const open = await h.call('/v1/models');
      expect(h.mgr.gate.active).toBe(1);
      await h.mgr.autoUpdate();
      expect(h.mgr.updater!.s).toMatchObject({ phase: 'staged', badTags: [] });
      expect(h.mgr.updater!.s.lastError).toContain('1 request is still running');
      expect(readdirSync(join(h.hub.engine.home, 'bin')).sort()).toEqual(['cli-proxy-api', 'cli-proxy-api.json']);
      expect((await h.st()).version).toBe('8.0.31');
      // the test start ran on the staged file, never on the name members run
      const side = h.fake.starts.filter((s) => s.cmd.some((a) => a.includes('preflight')));
      expect(side.map((s) => s.cmd[0])).toEqual([join(h.hub.engine.home, 'bin', 'cli-proxy-api.new')]);
      await open.text();
      expect(h.mgr.gate.active).toBe(0);

      await h.mgr.autoUpdate();
      expect(await h.st()).toMatchObject({ state: 'on', version: '8.0.32', updater: { phase: 'watching', canRollback: true } });
      expect(readMeta(join(h.hub.engine.home, 'bin', 'cli-proxy-api')).version).toBe('8.0.32');
      expect(h.restarts).toEqual([]);
      await until(async () => (await h.st()).updater?.phase === 'idle', 10_000, 'the watch to pass');
      await until(() => h.restarts.length === 1, 5_000, 'the members to move');
      expect(h.restarts).toEqual(['8.0.32']);
      expect(h.hub.engine.repos.audit.list({ limit: 40 }).some((a) => a.action === 'subscriptions.update' && a.actor === 'hub' && a.detail === '8.0.31 -> 8.0.32')).toBe(true);
    } finally {
      await h.done();
    }
  }, 60_000);

  test('a watch that sees calls fail rolls back, marks the release bad and moves the members back', async () => {
    const h = await updHub({ watchMs: 120_000 });
    try {
      await publish(h.rel, { version: '8.0.32' });
      const ok = await h.hub.api('/api/cliproxy/update', { method: 'POST', json: { tag: 'v8.0.32' } });
      expect(ok.status).toBe(200);
      expect(await h.st()).toMatchObject({ version: '8.0.32', updater: { phase: 'watching' } });
      expect(h.restarts).toEqual([]);
      // ten calls the new program answers "unknown provider": far above the (empty) 24 h rate
      for (let i = 0; i < 10; i++) {
        const r = await h.call('/v1/chat/completions', { method: 'POST', body: JSON.stringify({ model: 'gone-model', messages: [] }) }).catch(() => undefined);
        await r?.text();
      }
      await until(async () => (await h.st()).updater?.phase === 'rolledback', 15_000, 'the rollback');
      await until(async () => (await h.st()).state === 'on', 15_000, 'the old one on');
      expect(await h.st()).toMatchObject({ version: '8.0.31', updater: { badTags: ['v8.0.32'], canRollback: false } });
      expect(readdirSync(join(h.hub.engine.home, 'bin')).sort()).toEqual(['cli-proxy-api', 'cli-proxy-api.json']);
      await until(() => h.restarts.length === 1, 5_000, 'the members to move back');
      expect(h.restarts).toEqual(['8.0.31']);
      // the release that failed is not offered again
      expect((await h.hub.api('/api/cliproxy/update', { method: 'POST', json: { tag: 'v8.0.32' } })).status).toBe(409);
    } finally {
      await h.done();
    }
  }, 60_000);
});

// ---------------------------------------------------------------------------
// One the owner already runs
// ---------------------------------------------------------------------------

function startExternal(opts: { v0?: boolean; plugin?: boolean; kiro?: boolean; managementLog?: string } = {}) {
  const dir = mkdtempSync(join(scratch, 'ext-'));
  const port = freePort();
  writeFileSync(
    join(dir, 'config.yaml'),
    `server:\n  host: "127.0.0.1"\n  port: ${port}\nmanagement:\n  allow-remote: false\n  secret-key: "ext-mgmt-key"\naccess:\n  api-keys:\n    - "ext-client-key"\noauth:\n  auth-dir: "${join(dir, 'auth')}"\n`,
  );
  if (opts.kiro) {
    const config = Bun.YAML.parse(readFileSync(join(dir, 'config.yaml'), 'utf8')) as any;
    config.plugins = { enabled: true, configs: { kiro4cpa: { enabled: true, store: { version: '1.0.11' } } } };
    writeFileSync(join(dir, 'config.yaml'), Bun.YAML.stringify(config));
  }
  mkdirSync(join(dir, 'auth'));
  writeFileSync(join(dir, 'auth', 'claude-owner@example.test.json'), JSON.stringify({ type: 'claude', email: 'owner@example.test' }));
  writeFileSync(join(dir, 'auth', 'claude-work@example.test.json'), JSON.stringify({ type: 'claude', email: 'work@example.test', prefix: 'work' }));
  const proc = Bun.spawn([BUN, FAKE, '-config', join(dir, 'config.yaml')], { env: { ...process.env, FAKE_CPA_V0: opts.v0 ? '1' : '', FAKE_CPA_PLUGIN: opts.plugin ? '1' : '', FAKE_CPA_MGMT_LOG: opts.managementLog ?? '', FAKE_CPA_VERSION: '8.1.0' }, stdout: 'ignore', stderr: 'ignore' });
  return { url: `http://127.0.0.1:${port}`, proc, dir, stop: () => proc.kill('SIGKILL') };
}

describe('external: one the owner already runs', () => {
  test('preinstalled external Kiro keeps the social login flow without any automatic installation', async () => {
    const log = join(scratch, 'external-kiro-social.jsonl');
    const ext = startExternal({ kiro: true, managementLog: log });
    const hub = startHub();
    try {
      await until(() => fetch(`${ext.url}/healthz`).then((r) => r.ok, () => false), 5000, 'the external one');
      const config = readFileSync(join(ext.dir, 'config.yaml'), 'utf8');
      await hub.api('/api/subscriptions', { method: 'PUT', json: { mode: 'external', url: ext.url, key: 'ext-client-key', managementKey: 'ext-mgmt-key' } });
      const response = await hub.api('/api/subscriptions/signin', { method: 'POST', json: { provider: 'kiro4cpa-social' } });
      expect(response.status).toBe(200);
      const start = await response.json();
      expect(start).toMatchObject({ provider: 'kiro4cpa-social', flow: 'redirect', caught: false, callbackHost: '127.0.0.1:3128' });
      const portal = new URL(start.url);
      expect(portal.origin).toBe('https://app.kiro.dev');
      const paste = await hub.api(`/api/subscriptions/signin/${start.state}/callback`, { method: 'POST', json: { url: `127.0.0.1:3128/oauth/callback?code=fake&state=${portal.searchParams.get('state')}&login_option=google` } });
      expect(paste.status).toBe(200);
      const finished = await until(async () => {
        const status = await hub.api(`/api/subscriptions/signin/${start.state}`).then((r) => r.json());
        return status.status !== 'wait' && status;
      }, 5000, 'external Kiro social login');
      expect(finished).toMatchObject({ status: 'ok', account: { provider: 'kiro4cpa', label: 'kiro-google@example.test' } });
      const calls = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      expect(calls.some((c) => c.path === 'plugin-install')).toBe(false);
      expect(readFileSync(join(ext.dir, 'config.yaml'), 'utf8')).toBe(config);
    } finally { await hub.stop(); ext.stop(); }
  });

  test('off by default: nothing runs and the existing provider is untouched', async () => {
    const hub = startHub();
    try {
      const st = (await (await hub.api('/api/subscriptions')).json()) as SubscriptionsStatus;
      expect(st).toMatchObject({ mode: 'off', state: 'off', management: false, accounts: [], models: [] });
      expect(st.pinned).toEqual({ version: '8.1.35', repo: 'github.com/router-for-me/CLIProxyAPI', license: 'MIT' });
      expect(st.providers.map((p) => p.id)).toContain('claude');
      expect(existsSync(join(hub.engine.home, 'cliproxy'))).toBe(false);
      expect(existsSync(join(hub.engine.home, 'bin'))).toBe(false);
      expect(hub.engine.config.get().providers.cliproxy).toMatchObject({ enabled: false, baseUrl: 'http://127.0.0.1:8317/v1', apiKeyEnv: 'CLIPROXY_API_KEY' });
    } finally {
      await hub.stop();
    }
  });

  test('url, client key and management key: models, accounts and sign-in from here; keys go to the secrets store', async () => {
    await until(async () => true);
    const ext = startExternal({ plugin: true });
    // the owner's existing entry, made by hand before this feature
    const hub = startHub({}, { providers: { cliproxy: { type: 'openai', baseUrl: `${ext.url}/v1`, enabled: true } } } as any);
    try {
      await until(() => fetch(`${ext.url}/healthz`).then((r) => r.ok, () => false), 5000, 'the external one');
      const before = (await (await hub.api('/api/subscriptions')).json()) as SubscriptionsStatus;
      expect(before.suggested).toEqual({ url: ext.url, key: false });
      const res = await hub.api('/api/subscriptions', { method: 'PUT', json: { mode: 'external', url: `${ext.url}/v1`, key: 'ext-client-key', managementKey: 'ext-mgmt-key' } });
      const st = (await res.json()) as SubscriptionsStatus;
      expect(JSON.stringify(st)).not.toMatch(/ext-client-key|ext-mgmt-key/);
      expect(st).toMatchObject({ mode: 'external', state: 'on', version: '8.1.0', management: true, external: { url: ext.url, key: true, managementKey: true } });
      expect(st.accounts.map((a) => a.label).sort()).toEqual(['owner@example.test', 'work@example.test']);
      expect(st.models.map((g) => g.label)).toEqual(['Main accounts', 'work']);
      expect(st.models[1].models[0]).toMatchObject({ id: 'work/claude-haiku-5-5', name: 'Claude Haiku 5.5, work', wire: 'anthropic' });
      // a plugin's sign-in shows up as a card from the running version
      expect(st.providers.find((p) => p.id === 'qwen')).toMatchObject({ name: 'Qwen', more: true });
      const user = hub.engine.config.getUser() as any;
      expect(user.models.cliproxy).toEqual({ mode: 'external', url: ext.url, key: '${secret:cliproxy.external.key}', managementKey: '${secret:cliproxy.external.managementKey}' });
      expect(JSON.stringify(user)).not.toContain('ext-client-key');
      // the ids the owner used before keep working
      const reg = new ProviderRegistry(hub.engine.config);
      expect(reg.resolve('cliproxy/work/claude-opus-5-5')).toMatchObject({ provider: 'cliproxy', model: 'work/claude-opus-5-5' });
      let text = '';
      for await (const ev of reg.get('cliproxy')!.stream({ model: 'work/claude-opus-5-5', system: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], maxTokens: 8 })) if (ev.type === 'text_delta') text += ev.text;
      expect(text).toBe('Hello from work/claude-opus-5-5 over messages');
      reg.dispose();
      // sign in to another account through it, pasting the address
      const start = (await (await hub.api('/api/subscriptions/signin', { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.5' }, json: { provider: 'claude' } })).json()) as any;
      const done = (await (await hub.api(`/api/subscriptions/signin/${start.state}/callback`, { method: 'POST', json: { url: `http://localhost:54545/callback?code=ok:third@example.test&state=${start.state}` } })).json()) as any;
      expect(done.status).toBe('ok');
      expect(readdirSync(join(ext.dir, 'auth'))).toContain('claude-third@example.test.json');
      // a wrong client key is said in words
      const wrong = (await (await hub.api('/api/subscriptions', { method: 'PUT', json: { key: 'nope' } })).json()) as SubscriptionsStatus;
      expect(wrong.state).toBe('error');
      expect(wrong.error).toContain('refused the client key');
    } finally {
      await hub.stop();
      ext.stop();
    }
  });

  test('without a management key models work and sign-in says what it needs; an old v0 one still lists accounts', async () => {
    const ext = startExternal({ v0: true });
    const hub = startHub();
    try {
      await until(() => fetch(`${ext.url}/healthz`).then((r) => r.ok, () => false), 5000, 'the external one');
      let st = (await (await hub.api('/api/subscriptions', { method: 'PUT', json: { mode: 'external', url: ext.url, key: 'ext-client-key' } })).json()) as SubscriptionsStatus;
      expect(st).toMatchObject({ state: 'on', management: false });
      expect(st.managementNote).toContain('management key');
      expect(st.models[0].models.length).toBeGreaterThan(0);
      const refused = await hub.api('/api/subscriptions/signin', { method: 'POST', json: { provider: 'claude' } });
      expect(refused.status).toBe(409);
      st = (await (await hub.api('/api/subscriptions', { method: 'PUT', json: { managementKey: 'ext-mgmt-key' } })).json()) as SubscriptionsStatus;
      expect(st.management).toBe(true);
      expect(st.accounts.length).toBe(2);
      // forget the management key again
      st = (await (await hub.api('/api/subscriptions', { method: 'PUT', json: { managementKey: null } })).json()) as SubscriptionsStatus;
      expect(st.management).toBe(false);
      expect(hub.engine.config.secretNames().values).not.toContain('cliproxy.external.managementKey');
    } finally {
      await hub.stop();
      ext.stop();
    }
  });

  test('an address that does not answer: an error in words, and the provider stays so refs say what failed', async () => {
    const hub = startHub({ cliproxy: { backoffMs: [60_000] } });
    try {
      const st = (await (await hub.api('/api/subscriptions', { method: 'PUT', json: { mode: 'external', url: `http://127.0.0.1:${freePort()}`, key: 'k' } })).json()) as SubscriptionsStatus;
      expect(st.state).toBe('error');
      expect(st.error).toContain('did not answer');
      expect(hub.engine.config.get().providers.cliproxy.enabled).toBe(true);
      expect((await hub.api('/api/subscriptions', { method: 'PUT', json: { mode: 'external', url: 'ftp://x' } })).status).toBe(400);
      expect((await hub.api('/api/subscriptions', { method: 'PUT', json: { mode: 'sideways' } })).status).toBe(400);
    } finally {
      await hub.stop();
    }
  });
});

/** Public checksum preflight uses the real pins; all other requests stay local. */
const pluginFetch = (async (input: URL | string | Request, init?: RequestInit) => {
  const target = new URL(input instanceof Request ? input.url : String(input));
  const reviewed = SUBSCRIPTION_PLUGINS.kiro4cpa;
  if (target.href === `${reviewed.repository}/releases/download/v${reviewed.version}/checksums.txt`) {
    return new Response(Object.entries(reviewed.assets!).map(([name, pin]) => `${pin.sha256}  ${name}`).join('\n') + '\n');
  }
  if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1') throw new Error(`Unexpected non-fixture fetch: ${target.origin}${target.pathname}`);
  return fetch(input, init);
}) as typeof fetch;

describe('plugin managers with deterministic credentials', () => {
  test('kiro4cpa-social: sign in to Kiro with Google by pasting the 127.0.0.1:3128 address', async () => {
    const rel = releaseServer();
    const pin = await publish(rel, { version: '8.0.32' });
    const log = join(scratch, 'kiro-social-manager.jsonl');
    const fake = fakeSpawner(() => ({ FAKE_CPA_MGMT_LOG: log }));
    const hub = startHub({ cliproxy: { fetch: pluginFetch, spawn: fake.spawn, pins: [pin], releaseBase: rel.url, platform: 'linux', arch: 'x64', glibcVersion: '2.36', backoffMs: [20], catalogUrls: [] } });
    const get = () => hub.api('/api/subscriptions').then((r) => r.json());
    try {
      expect((await get()).providers.find((p: any) => p.id === 'kiro4cpa-social')).toMatchObject({ name: 'Kiro', plan: 'Kiro with a Google or GitHub login, through a CLIProxyAPI plugin', flow: 'redirect', more: true });
      expect((await hub.api('/api/subscriptions', { method: 'PUT', json: { mode: 'builtin' } })).status).toBe(200);
      await until(async () => (await get()).state === 'on', 10_000, 'builtin');
      const res = await hub.api('/api/subscriptions/signin', { method: 'POST', json: { provider: 'kiro4cpa-social' } });
      const start = await res.json();
      expect(res.status).toBe(200);
      // the plugin was installed for this card, and the browser gets only Kiro's portal
      expect((await get()).providers.map((p: any) => p.id)).toEqual(expect.arrayContaining(['kiro4cpa', 'kiro4cpa-social']));
      expect(start).toMatchObject({ provider: 'kiro4cpa-social', flow: 'redirect', caught: false, callbackHost: '127.0.0.1:3128' });
      const portal = new URL(start.url);
      expect(portal.origin).toBe('https://app.kiro.dev');
      const socialState = portal.searchParams.get('state')!;
      expect(socialState).not.toBe(start.state);
      const paste = (url: string) => hub.api(`/api/subscriptions/signin/${start.state}/callback`, { method: 'POST', json: { url } });
      const wrong = await paste(`127.0.0.1:3128/somewhere?code=c&state=${socialState}`);
      expect(wrong.status).toBe(400);
      expect((await wrong.json()).error).toContain('/oauth/callback');
      const other = await paste('127.0.0.1:3128/oauth/callback?code=c&state=someone-else');
      expect(other.status).toBe(400);
      expect((await other.json()).error).toContain('another sign-in');
      const done = await paste(`127.0.0.1:3128/oauth/callback?code=c&state=${socialState}&login_option=google`).then((r) => r.json());
      const finished = done.status === 'ok' ? done : await until(async () => {
        const s = await hub.api(`/api/subscriptions/signin/${start.state}`).then((r) => r.json());
        return s.status !== 'wait' && s;
      }, 5000, 'kiro social sign-in');
      // a Google login to Kiro is a Kiro account, never an Antigravity (Gemini) one
      expect(finished).toMatchObject({ status: 'ok', account: { provider: 'kiro4cpa', providerName: 'Kiro', label: 'kiro-google@example.test' } });
      const st = await get();
      expect(st.accounts.map((a: any) => a.provider)).toEqual(['kiro4cpa']);
      await until(() => hub.engine.config.get().providers.cliproxy.models?.includes('claude-kiro-test'), 5000, 'kiro models');
      expect(hub.engine.config.get().providers.cliproxy.models).not.toContain('gemini-4-argon');
      const audit = hub.engine.repos.audit.list({ limit: 20 });
      expect(audit.find((a) => a.action === 'subscriptions.signin')?.detail).toBe('Kiro kiro-google@example.test');
      const calls = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      expect(calls.filter((c) => c.path === 'plugin-install')).toEqual([{ path: 'plugin-install', id: 'kiro4cpa', source: 'official', body: { version: '1.0.11' } }]);
    } finally {
      await hub.stop();
      rel.stop();
    }
  }, 30_000);

  for (const provider of ['copilot', 'kiro4cpa']) test(`${provider}: fresh sign-ins refresh routing, survive restart and stay isolated`, async () => {
    const rel = releaseServer();
    const pin = await publish(rel, { version: '8.0.32' });
    const log = join(scratch, `${provider}-manager.jsonl`);
    const fake = fakeSpawner(() => ({ FAKE_CPA_DEVICE_MS: '40', FAKE_CPA_MGMT_LOG: log }));
    const hub = startHub({ cliproxy: { fetch: pluginFetch, spawn: fake.spawn, pins: [pin], releaseBase: rel.url, platform: 'linux', arch: 'x64', glibcVersion: '2.36', backoffMs: [20], catalogUrls: [] } });
    const get = (token = OWNER) => hub.api('/api/subscriptions', { token }).then((r) => r.json());
    const put = (token: string) => hub.api('/api/subscriptions', { token, method: 'PUT', json: { mode: 'builtin' } });
    try {
      expect((await get()).providers.map((p: any) => p.id)).toContain(provider);
      expect((await get()).accounts).toEqual([]);
      const members: Array<{ id: string; token: string }> = [];
      for (const name of ['plugin-alice', 'plugin-bob']) {
        const made = await hub.api('/api/people', { method: 'POST', json: { name, password: 'correct horse battery staple' } }).then((r) => r.json());
        const login = await hub.api('/api/login', { token: null, method: 'POST', json: { account: name, password: 'correct horse battery staple', name: 'test' } }).then((r) => r.json());
        members.push({ id: made.person.id, token: login.token });
      }
      const alice = members[0], bob = members[1];
      expect((await get(alice.token)).providers.map((p: any) => p.id)).toContain(provider);
      expect((await get(alice.token)).accounts).toEqual([]);
      for (const token of [OWNER, alice.token, bob.token]) expect((await put(token)).status).toBe(200);
      await until(async () => (await Promise.all([get(), get(alice.token), get(bob.token)])).every((s) => s.state === 'on'), 10_000, 'plugin managers');
      const other = provider === 'copilot' ? 'kiro4cpa' : 'copilot';
      for (const [token, id] of [[OWNER, provider], [alice.token, provider], [bob.token, other]]) {
        expect((await get(token)).accounts).toEqual([]);
        const res = await hub.api('/api/subscriptions/signin', { token, method: 'POST', json: { provider: id } });
        const start = await res.json();
        expect(res.status).toBe(200);
        expect(start.flow).toBe('device');
        await until(async () => {
          const s = await hub.api(`/api/subscriptions/signin/${start.state}`, { token }).then((r) => r.json());
          expect(s.status).not.toBe('error');
          return s.status === 'ok';
        }, 5000, `${id} fixture credential`);
      }
      const model = provider === 'copilot' ? 'copilot-test-model' : 'claude-kiro-test';
      const otherModel = provider === 'copilot' ? 'claude-kiro-test' : 'copilot-test-model';
      const plans = hub.engine.access.plans!;
      await until(() => plans.entry(alice.id)?.config.models?.includes(model) && plans.entry(bob.id)?.config.models?.includes(otherModel), 5000, 'plugin model discovery');
      expect(plans.entry(alice.id)!.config.models).not.toContain(otherModel);
      expect(plans.entry(bob.id)!.config.models).not.toContain(model);
      expect(plans.entry(alice.id)!.apiKey).not.toBe(plans.entry(bob.id)!.apiKey);
      expect(plans.readyAccounts!(alice.id, otherModel)).toEqual([]);
      expect(plans.readyAccounts!(bob.id, model)).toEqual([]);
      const ownerModels = hub.engine.config.get().providers.cliproxy.models;
      expect(ownerModels).toContain(model);
      expect(ownerModels).not.toContain(otherModel);
      // This is a deterministic transport/routing check, not live inference.
      const reg = new ProviderRegistry(hub.engine.config);
      try {
        let text = '';
        for await (const e of reg.get('cliproxy')!.stream({ model, system: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'test' }] }], maxTokens: 16 })) if (e.type === 'text_delta') text += e.text;
        expect(text).toContain(`Hello from ${model}`);
      } finally { reg.dispose(); }
      const folders = [join(hub.engine.home, 'cliproxy'), ...members.map((m) => join(hub.engine.home, 'accounts', m.id, 'cliproxy'))];
      const configs = folders.map((d) => Bun.YAML.parse(readFileSync(join(d, 'config.yaml'), 'utf8')) as any);
      expect(configs[0].oauth['auth-dir']).not.toBe(configs[1].oauth['auth-dir']);
      for (const [i, folder] of folders.entries()) {
        const old = Number(readFileSync(join(folder, 'pids'), 'utf8').trim().split('\n')[0]);
        process.kill(old, 'SIGKILL');
        const token = [OWNER, alice.token, bob.token][i];
        await until(async () => existsSync(join(folder, 'pids')) && Number(readFileSync(join(folder, 'pids'), 'utf8').trim().split('\n')[0]) !== old && (await get(token)).state === 'on', 10_000, 'plugin restart');
        const next = Bun.YAML.parse(readFileSync(join(folder, 'config.yaml'), 'utf8')) as any;
        expect(next.plugins).toEqual(configs[i].plugins);
        expect((await get(token)).accounts).toHaveLength(1);
      }
      await until(() => plans.entry(alice.id)?.config.models?.includes(model) && plans.entry(bob.id)?.config.models?.includes(otherModel), 5000, 'restored plugin routing');
      const calls = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      expect(calls.filter((c) => c.path === 'plugin-install')).toHaveLength(3);
      for (const c of calls.filter((c) => c.path === 'plugin-install')) expect(c).toMatchObject({ source: 'official', body: { version: c.id === 'github-copilot' ? '0.1.1' : '1.0.11' } });
    } finally { await hub.stop(); rel.stop(); }
  }, 40_000);

  test('a version with Copilot built in signs in without installing the plugin, also on static hosts', async () => {
    const rel = releaseServer();
    const pin = await publish(rel, { version: '8.1.31' });
    pin.providers = [...pin.providers, 'copilot'];
    const fallback = assetFor(pin.version, 'linux', 'x64', null)!.name;
    rel.files.set(`${pin.tag}/${fallback}`, rel.files.get(`${pin.tag}/${asset(pin.version)}`)!);
    pin.assets[fallback] = pin.assets[asset(pin.version)];
    const log = join(scratch, `native-copilot-${crypto.randomUUID()}.jsonl`);
    const fake = fakeSpawner(() => ({ FAKE_CPA_DEVICE_MS: '30', FAKE_CPA_MGMT_LOG: log, FAKE_CPA_NATIVE_COPILOT: '1' }));
    const hub = startHub({ cliproxy: { spawn: fake.spawn, pins: [pin], releaseBase: rel.url, platform: 'linux', arch: 'x64', glibcVersion: null, catalogUrls: [] } }, { models: { cliproxy: { mode: 'builtin' } } } as any);
    try {
      await until(async () => (await hub.api('/api/subscriptions').then((r) => r.json())).state === 'on', 8000);
      const res = await hub.api('/api/subscriptions/signin', { method: 'POST', json: { provider: 'copilot' } });
      expect(res.status).toBe(200);
      expect((await res.json()).flow).toBe('device');
      const calls = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      expect(calls.some((c) => c.path === 'plugin-install')).toBe(false);
      expect(calls.some((c) => c.path === 'auth-url' && c.provider === 'copilot')).toBe(true);
    } finally { await hub.stop(); rel.stop(); }
  }, 15_000);

  test('wrong returned plugin identity/version/source prevents manager OAuth', async () => {
    const rel = releaseServer();
    const pin = await publish(rel, { version: '8.0.32' });
    try {
      for (const bad of [{ id: 'other-plugin' }, { version: '999.0.0' }, { source_id: 'other' }, { source_url: 'https://other.example/registry.json' }]) {
        const log = join(scratch, `rejected-${crypto.randomUUID()}.jsonl`);
        const fake = fakeSpawner(() => ({ FAKE_CPA_MGMT_LOG: log, FAKE_CPA_INSTALL_RESPONSE: JSON.stringify(bad) }));
        const hub = startHub({ cliproxy: { spawn: fake.spawn, pins: [pin], releaseBase: rel.url, platform: 'linux', arch: 'x64', glibcVersion: '2.36' } }, { models: { cliproxy: { mode: 'builtin' } } } as any);
        try {
          await until(async () => (await hub.api('/api/subscriptions').then((r) => r.json())).state === 'on', 8000);
          const response = await hub.api('/api/subscriptions/signin', { method: 'POST', json: { provider: 'copilot' } });
          expect(response.status).toBe(409);
          expect((await response.json()).error).toContain('unexpected plugin identity');
          const calls = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
          expect(calls.some((c) => c.path === 'plugin-install')).toBe(true);
          expect(calls.some((c) => c.path === 'auth-url')).toBe(false);
        } finally { await hub.stop(); }
      }
    } finally { rel.stop(); }
  }, 30_000);

  test('musl fallback preserves existing subscription access and rejects only plugin sign-ins', async () => {
    const rel = releaseServer();
    const pin = await publish(rel, { version: '8.0.32' });
    const standard = asset(pin.version);
    const fallback = assetFor(pin.version, 'linux', 'x64', null)!.name;
    rel.files.set(`${pin.tag}/${fallback}`, rel.files.get(`${pin.tag}/${standard}`)!);
    pin.assets[fallback] = pin.assets[standard];
    const fake = fakeSpawner(() => ({ FAKE_CPA_DEVICE_MS: '30' }));
    const hub = startHub({ cliproxy: { spawn: fake.spawn, pins: [pin], releaseBase: rel.url, platform: 'linux', arch: 'x64', glibcVersion: null } });
    try {
      const off = await hub.api('/api/subscriptions').then((r) => r.json());
      expect(off.providers.some((p: any) => p.id === 'copilot')).toBe(false);
      await hub.api('/api/subscriptions', { method: 'PUT', json: { mode: 'builtin' } });
      await until(async () => (await hub.api('/api/subscriptions').then((r) => r.json())).state === 'on', 8000);
      const receipt = JSON.parse(readFileSync(join(hub.engine.home, 'bin', 'cli-proxy-api.json'), 'utf8'));
      expect(receipt.asset).toBe(fallback);
      const config = Bun.YAML.parse(readFileSync(join(hub.engine.home, 'cliproxy', 'config.yaml'), 'utf8')) as any;
      expect(config.plugins.enabled).toBe(false);
      // Reuse the existing static receipt, without any migration download.
      await ensureManagedBinary({ home: hub.engine.home, pin, platform: 'linux', arch: 'x64', glibcVersion: null, probe: async () => pin.version, fetch: (async () => { throw new Error('unexpected migration'); }) as unknown as typeof fetch });
      for (const provider of ['copilot', 'kiro4cpa']) {
        const no = await hub.api('/api/subscriptions/signin', { method: 'POST', json: { provider } });
        expect(no.status).toBe(400);
        expect((await no.json()).error).toContain('glibc 2.34');
      }
      const yes = await hub.api('/api/subscriptions/signin', { method: 'POST', json: { provider: 'xai' } }).then((r) => r.json());
      await until(async () => (await hub.api(`/api/subscriptions/signin/${yes.state}`).then((r) => r.json())).status === 'ok', 5000);
      expect(hub.engine.config.get().providers.cliproxy.models).toContain('grok-4.7');
      expect(rel.seen.some((p) => p.endsWith(`/${standard}`))).toBe(false);
    } finally { await hub.stop(); rel.stop(); }
  }, 15_000);

  test('unreviewed hosts and explicit binaries advertise no automatic plugin capability', () => {
    for (const host of [{ platform: 'win32', arch: 'x64' }, { platform: 'darwin', arch: 'arm64' }, { platform: 'linux', arch: 'ia32' }, { platform: 'linux', arch: 'x64', glibcVersion: '2.33' }]) {
      expect(pluginHostProblem(host)).toBeDefined();
      const engine = createFakeEngine();
      try { expect(new CliproxyManager({ engine, ...host }).status().providers.some((p) => p.id === 'kiro4cpa')).toBe(false); }
      finally { engine.cleanup(); }
    }
    const engine = createFakeEngine({ models: { cliproxy: { binary: '/explicit/user-binary' } } } as any);
    try { expect(new CliproxyManager({ engine, platform: 'linux', arch: 'x64', glibcVersion: '2.36' }).status().providers.some((p) => p.id === 'kiro4cpa')).toBe(false); }
    finally { engine.cleanup(); }
  });
});

describe('manager without a server', () => {
  test('a manager that never attached reports off and starts nothing', () => {
    const engine = createFakeEngine({ models: { cliproxy: { mode: 'builtin' } } } as any);
    try {
      const m = new CliproxyManager({ engine });
      expect(m.status()).toMatchObject({ mode: 'builtin', state: 'off' });
      expect(existsSync(join(engine.home, 'cliproxy'))).toBe(false);
    } finally {
      engine.cleanup();
    }
  });

  test('a new port while it is still starting: it starts again on the new port', async () => {
    const proc = (out: string, exitNow: boolean): CliProcess => {
      let end!: (code: number | null) => void;
      const exited = new Promise<number | null>((r) => (end = r));
      if (exitNow) end(0);
      return { stdout: new Response(out).body, stderr: null, exited, kill: () => end(null) };
    };
    const starts: string[][] = [];
    const spawn: CliSpawner = (cmd) => {
      if (cmd[1] === '-h') return proc('CLIProxyAPI Version: 8.0.32, Commit: test\n', true);
      starts.push(cmd);
      return proc('', false);
    };
    const bin = join(scratch, 'own-cli-proxy-api');
    writeFileSync(bin, 'a program the fake spawner stands in for');
    // nothing answers on the first port; the second one is up
    const first = freePort();
    const up = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (req) => (new URL(req.url).pathname === '/healthz' ? new Response('ok') : new Response('{}', { status: 404 })) });
    const engine = createFakeEngine({ models: { cliproxy: { mode: 'builtin', binary: bin, port: first } } } as any);
    const m = new CliproxyManager({ engine, spawn, readyTimeoutMs: 10_000 });
    try {
      m.attach();
      await until(() => starts.length === 1, 3000, 'the first start');
      engine.config.update({ models: { cliproxy: { mode: 'builtin', binary: bin, port: up.port } } } as any);
      await until(() => m.status().state === 'on', 4000, 'it to start on the new port');
      expect(starts).toHaveLength(2);
    } finally {
      await m.close();
      up.stop(true);
      engine.cleanup();
    }
  });
});

// ---------------------------------------------------------------------------
// Members' own plans (cliproxy/member.ts, docs/design/ACCOUNTS.md 12)
// ---------------------------------------------------------------------------

describe("a member's own plans", () => {
  const rel = releaseServer();
  const cbPort = freePort();
  /** True: the program prints no version to -h, so her CLIProxyAPI ends in an error that does not retry. */
  let broken = false;
  const fake = fakeSpawner(() => ({ FAKE_CPA_CALLBACK_PORT: String(cbPort), ...(broken ? { FAKE_CPA_BROKEN: '1' } : {}) }));
  const PW = 'correct horse battery staple';
  let hub: TestHub;
  let alice = { id: '', token: '' };
  const events: Array<{ type: string; accountId?: string }> = [];
  /** Every answer, checked for keys: the member's and the hub's. */
  const as = async (token: string, path: string, init: RequestInit & { json?: unknown } = {}) => {
    const res = await hub.api(path, { ...init, token });
    const text = await res.text();
    expect(text).not.toMatch(KEYS);
    if (alice.id) for (const name of hub.engine.accountSecrets.hubNames(alice.id)) expect(text).not.toContain(hub.engine.accountSecrets.hubValue(alice.id, name)!);
    return { status: res.status, text, body: text ? JSON.parse(text) : undefined };
  };
  /** Her status: never the hub's version, pin or program folder. */
  const mine = async () => {
    const r = await as(alice.token, '/api/subscriptions');
    expect(r.text).not.toContain(join(hub.engine.home, 'bin'));
    expect(r.text).not.toContain('models.cliproxy');
    expect(r.body.version).toBeUndefined();
    expect(r.body.pinned).toBeUndefined();
    return r.body as SubscriptionsStatus;
  };
  const dir = () => join(hub.engine.home, 'accounts', alice.id, 'cliproxy');
  const signIn = async (email: string) => {
    const start = await as(alice.token, '/api/subscriptions/signin', { method: 'POST', json: { provider: 'claude' } });
    expect(start.status).toBe(200);
    const state = start.body.state;
    const done = await as(alice.token, `/api/subscriptions/signin/${state}/callback`, { method: 'POST', json: { url: `localhost:${cbPort}/callback?code=ok:${email}&state=${state}` } });
    expect(done.body.status).toBe('ok');
    await until(() => hub.engine.access.plans?.entry(alice.id)?.config.models?.length, 8000, 'her models');
  };

  beforeAll(async () => {
    const pins = [await publish(rel, { version: '8.0.31' })];
    // the owner's own CLIProxyAPI stays off: a member's runs anyway
    hub = startHub({ cliproxy: { spawn: fake.spawn, pins, releaseBase: rel.url, platform: 'linux', arch: 'x64', backoffMs: [50, 100, 200], readyTimeoutMs: 15_000, drainMs: 1_500 } });
    hub.engine.bus.on((e) => {
      if (e.type === 'subscriptions.updated' || e.type === 'accounts.updated') events.push({ type: e.type, accountId: e.accountId });
    });
    const made = await as(OWNER, '/api/people', { method: 'POST', json: { name: 'alice', password: PW } });
    const login = await hub.api('/api/login', { method: 'POST', token: null, json: { account: 'alice', password: PW, name: 'laptop' } }).then((r) => r.json());
    alice = { id: made.body.person.id, token: login.token };
  }, 30_000);

  afterAll(async () => {
    await hub.stop();
    rel.stop();
  });

  test('she turns hers on; how the hub reaches one stays the owner’s', async () => {
    const before = await mine();
    expect(before).toMatchObject({ mode: 'off', accounts: [] });
    expect(before.binary).toBeUndefined();
    expect((await as(alice.token, '/api/subscriptions', { method: 'PUT', json: { mode: 'external', url: 'http://10.0.0.9:8317' } })).status).toBe(403);
    expect((await as(alice.token, '/api/subscriptions', { method: 'PUT', json: { mode: 'off' } })).status).toBe(403);
    // the self-update is the owner's
    for (const [method, path] of [['GET', '/api/cliproxy/update'], ['POST', '/api/cliproxy/update'], ['POST', '/api/cliproxy/rollback'], ['PUT', '/api/cliproxy/update/channel']] as const)
      expect((await as(alice.token, path, method === 'GET' ? {} : { method, json: {} })).status).toBe(403);
    expect((await as(alice.token, '/api/subscriptions', { method: 'PUT', json: { mode: 'builtin' } })).status).toBe(200);
    await until(async () => (await mine()).state === 'on', 20_000, 'her CLIProxyAPI on');
    // in her own folder, on 127.0.0.1, its keys in her secrets file only
    expect(statSync(dir()).mode & 0o777).toBe(0o700);
    expect(readFileSync(join(dir(), 'config.yaml'), 'utf8')).toContain('host: "127.0.0.1"');
    expect(fake.starts.at(-1)!.cmd).toEqual([join(hub.engine.home, 'bin', 'cli-proxy-api'), '-config', join(dir(), 'config.yaml')]);
    expect(hub.engine.accountSecrets.hubNames(alice.id).sort()).toEqual(['cliproxy.clientKey', 'cliproxy.managementKey']);
    expect(hub.engine.config.secretNames().values).not.toContain('cliproxy.clientKey');
    expect(existsSync(join(hub.engine.home, 'cliproxy', 'config.yaml'))).toBe(false);
    // the owner's stays off, and the hub's providers do not change
    expect((await as(OWNER, '/api/subscriptions')).body).toMatchObject({ mode: 'off', state: 'off' });
    expect(hub.engine.config.get().providers.cliproxy).toMatchObject({ baseUrl: 'http://127.0.0.1:8317/v1', enabled: false });
    // the owner's program changed (an update passed its watch, or went back): hers starts again on it
    const ctx = hub.running.conclave.ctx;
    expect(ctx.cliproxy.restartMembers).toBeDefined();
    const runs = () => fake.starts.filter((s) => s.cmd.includes('-config')).length;
    const n = runs();
    await ctx.cliproxy.restartMembers!();
    expect(runs()).toBe(n + 1);
    expect(fake.starts.at(-1)!.cmd).toEqual([join(hub.engine.home, 'bin', 'cli-proxy-api'), '-config', join(dir(), 'config.yaml')]);
    expect((await mine()).state).toBe('on');
  }, 30_000);

  test('her plan is hers: her models, her Accounts page, and only a count on the owner’s People page', async () => {
    await signIn('alice-plan@example.test');
    const st = await mine();
    expect(st.accounts.map((a) => a.label)).toEqual(['alice-plan@example.test']);
    expect(st.models.flatMap((g) => g.models.map((m) => m.id))).toContain('claude-opus-5-5');
    const entry = hub.engine.access.plans!.entry(alice.id)!;
    expect(entry.config.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1$/);
    expect(hub.engine.access.plans!.entry('owner')).toBeUndefined();
    // her ready plans for a model, for failover between them (session/limits.ts nextAccount): hers only
    const ready = await until(() => {
      const r = hub.engine.access.plans!.readyAccounts!(alice.id, 'claude-opus-5-5');
      return r.length ? r : undefined;
    }, 8000, 'her ready plans');
    expect(ready.map((a) => a.label)).toEqual(['alice-plan@example.test']);
    expect(hub.engine.access.plans!.readyAccounts!('owner', 'claude-opus-5-5')).toEqual([]);
    expect(hub.engine.access.info(alice.id, 'cliproxy')).toMatchObject({ source: 'own', ownPlans: 1 });
    const accts = await as(alice.token, '/api/accounts');
    expect(accts.text).toContain('alice-plan@example.test');
    // the window starter is the owner's
    const id = accts.body.accounts.find((a: { kind: string }) => a.kind === 'subscription').id;
    expect((await as(alice.token, `/api/accounts/${encodeURIComponent(id)}`, { method: 'PATCH', json: { starter: { enabled: true } } })).status).toBe(400);
    expect((await as(alice.token, `/api/accounts/${encodeURIComponent(id)}`, { method: 'PATCH', json: { label: 'Mine' } })).status).toBe(200);
    // the owner sees none of it but how many
    for (const path of ['/api/subscriptions', '/api/accounts', '/api/audit']) expect([path, (await as(OWNER, path)).text.includes('alice-plan@example.test')]).toEqual([path, false]);
    const people = await as(OWNER, '/api/people');
    expect(people.text).not.toContain('alice-plan@example.test');
    expect(people.body.find((p: { id: string }) => p.id === alice.id).ownPlans).toBe(1);
    // her events go to her only
    expect(events.filter((e) => e.accountId === alice.id).length).toBeGreaterThan(0);
  }, 30_000);

  test('a restart on the owner\'s new program waits for her answer still streaming', async () => {
    const base = hub.engine.access.plans!.entry(alice.id)!.config.baseUrl!;
    const key = hub.engine.accountSecrets.hubValue(alice.id, 'cliproxy.clientKey');
    const open = await httpRequest(`${base}/models`, { headers: { authorization: `Bearer ${key}` } }, { provider: 'cliproxy' });
    const runs = () => fake.starts.filter((s) => s.cmd.includes('-config')).length;
    const n = runs();
    const restart = hub.running.conclave.ctx.cliproxy.restartMembers!();
    await Bun.sleep(500);
    expect(runs()).toBe(n);
    await open.text();
    await restart;
    expect(runs()).toBe(n + 1);
    await until(async () => (await mine()).state === 'on', 20_000, 'her CLIProxyAPI on again');
  }, 30_000);

  test('an update and its rollback while her answer streams past the wait: no restart cuts it, one runs when it ends', async () => {
    const base = hub.engine.access.plans!.entry(alice.id)!.config.baseUrl!;
    const key = hub.engine.accountSecrets.hubValue(alice.id, 'cliproxy.clientKey');
    const open = await httpRequest(`${base}/models`, { headers: { authorization: `Bearer ${key}` } }, { provider: 'cliproxy' });
    const runs = () => fake.starts.filter((s) => s.cmd.includes('-config')).length;
    const n = runs();
    const ctx = hub.running.conclave.ctx;
    // both drains (1.5 s each) run out while the answer is open: each waits, none restarts
    await Promise.all([ctx.cliproxy.restartMembers!(), ctx.cliproxy.restartMembers!()]);
    expect(runs()).toBe(n);
    await open.text();
    await until(() => runs() === n + 1, 10_000, 'the restart once her answer ended');
    await until(async () => (await mine()).state === 'on', 20_000, 'her CLIProxyAPI on again');
    // a call after it gets through
    expect((await httpRequest(`${base}/models`, { headers: { authorization: `Bearer ${key}` } }, { provider: 'cliproxy' })).status).toBe(200);
    await Bun.sleep(1_500);
    expect(runs()).toBe(n + 1);
  }, 30_000);

  test('signing out her last plan while she signs in to another keeps hers running', async () => {
    const start = await as(alice.token, '/api/subscriptions/signin', { method: 'POST', json: { provider: 'codex' } });
    expect(start.status).toBe(200);
    const name = (await mine()).accounts[0].name;
    const after = await as(alice.token, `/api/subscriptions/accounts/${encodeURIComponent(name)}`, { method: 'DELETE' });
    expect(after.body).toMatchObject({ state: 'on', accounts: [] });
    expect(existsSync(dir())).toBe(true);
    await as(alice.token, `/api/subscriptions/signin/${start.body.state}`, { method: 'DELETE' });
    expect((await mine()).state).toBe('on');
    // back to one plan for the next test
    await signIn('alice-plan@example.test');
  }, 30_000);

  test('signing out her last plan stops hers and deletes its folder and keys', async () => {
    const name = (await mine()).accounts[0].name;
    const after = await as(alice.token, `/api/subscriptions/accounts/${encodeURIComponent(name)}`, { method: 'DELETE' });
    expect(after.status).toBe(200);
    expect(after.body).toMatchObject({ state: 'off', accounts: [] });
    expect(existsSync(dir())).toBe(false);
    expect(hub.engine.accountSecrets.hubNames(alice.id)).toEqual([]);
    expect(hub.engine.access.plans!.entry(alice.id)).toBeUndefined();
    expect(hub.engine.access.info(alice.id, 'cliproxy').ownPlans).toBeUndefined();
  });

  test('hers ended in an error: Try again starts a new one, and the error names nothing of the owner’s', async () => {
    broken = true;
    try {
      expect((await as(alice.token, '/api/subscriptions', { method: 'PUT', json: { mode: 'builtin' } })).status).toBe(200);
      const failed = await until(async () => ((s) => s.state === 'error' && s)(await mine()), 20_000, 'her CLIProxyAPI to fail');
      expect(failed.error).toBe('CLIProxyAPI could not start on the hub. Try again, or ask the owner.');
      expect(failed.detail).toBeUndefined();
    } finally {
      broken = false;
    }
    expect((await as(alice.token, '/api/subscriptions', { method: 'PUT', json: { mode: 'builtin' } })).status).toBe(200);
    await until(async () => (await mine()).state === 'on', 20_000, 'her CLIProxyAPI on after Try again');
  }, 45_000);

  test('removing her stops hers and deletes its folder', async () => {
    await as(alice.token, '/api/subscriptions', { method: 'PUT', json: { mode: 'builtin' } });
    await until(async () => (await mine()).state === 'on', 20_000, 'her CLIProxyAPI on again');
    await signIn('alice-again@example.test');
    const port = Number(new URL(hub.engine.access.plans!.entry(alice.id)!.config.baseUrl!).port);
    expect((await as(OWNER, `/api/people/${alice.id}`, { method: 'DELETE' })).status).toBe(200);
    expect(existsSync(dir())).toBe(false);
    await until(() => fetch(`http://127.0.0.1:${port}/healthz`).then(() => false, () => true), 5000, 'her CLIProxyAPI to stop');
  }, 40_000);

  test('a killed hub left hers running with no plans: the next start stops it and deletes its folder', async () => {
    const { MemberPlansManager } = await import('../src/cliproxy/member');
    const made = await as(OWNER, '/api/people', { method: 'POST', json: { name: 'dora', password: PW } });
    const folder = join(hub.engine.home, 'accounts', made.body.person.id, 'cliproxy');
    const config = join(folder, 'config.yaml');
    mkdirSync(folder, { recursive: true });
    const stray = Bun.spawn([BUN, '-e', 'setInterval(() => {}, 1000)', '--', '-config', config], { stdout: 'ignore', stderr: 'ignore' });
    try {
      await until(() => processMatches(stray.pid, (c) => c.includes(config)), 3000, 'the stray to start');
      writeFileSync(join(folder, 'pids'), `${stray.pid}\n`);
      const plans = new MemberPlansManager({ engine: hub.engine as any, spawn: fake.spawn });
      plans.attach();
      expect(await Promise.race([stray.exited.then(() => 'gone'), Bun.sleep(3000).then(() => 'alive')])).toBe('gone');
      await until(() => !existsSync(folder), 3000, 'her folder to go');
      await plans.close();
    } finally {
      stray.kill('SIGKILL');
    }
  });
});

describe("two members' own plans", () => {
  const rel = releaseServer();
  // the fake never listens on it; the hub's catcher binds it per sign-in and frees it when done, so sequential sign-ins share it
  const cbPort = freePort();
  const fake = fakeSpawner(() => ({ FAKE_CPA_CALLBACK_PORT: String(cbPort) }));
  const PW = 'correct horse battery staple';
  let hub: TestHub;
  type Who = { id: string; token: string; email: string; provider: string; name: string; account: string };
  const alice: Who = { id: '', token: '', email: 'alice-own@example.test', provider: 'claude', name: '', account: '' };
  const bob: Who = { id: '', token: '', email: 'bob-own@example.test', provider: 'codex', name: '', account: '' };
  const other = (w: Who) => (w === alice ? bob : alice);
  /** Every answer to a member: no keys, and none of the other member's hub secrets. */
  const as = async (w: Who, path: string, init: RequestInit & { json?: unknown } = {}) => {
    const res = await hub.api(path, { ...init, token: w.token });
    const text = await res.text();
    expect(text).not.toMatch(KEYS);
    const o = other(w);
    if (o.id) for (const name of hub.engine.accountSecrets.hubNames(o.id)) expect(text).not.toContain(hub.engine.accountSecrets.hubValue(o.id, name)!);
    let body: any;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = undefined;
    }
    return { status: res.status, text, body };
  };
  const status = async (w: Who) => (await as(w, '/api/subscriptions')).body as SubscriptionsStatus;
  const signIn = async (w: Who) => {
    const start = await as(w, '/api/subscriptions/signin', { method: 'POST', json: { provider: w.provider } });
    expect(start.status).toBe(200);
    const state = start.body.state;
    const path = w.provider === 'codex' ? '/auth/callback' : '/callback';
    const done = await as(w, `/api/subscriptions/signin/${state}/callback`, { method: 'POST', json: { url: `localhost:${cbPort}${path}?code=ok:${w.email}&state=${state}` } });
    expect(done.body.status).toBe('ok');
    await until(() => hub.engine.access.plans?.entry(w.id)?.config.models?.length, 8000, `${w.email} models`);
  };

  beforeAll(async () => {
    const pins = [await publish(rel, { version: '8.0.31' })];
    hub = startHub({ cliproxy: { spawn: fake.spawn, pins, releaseBase: rel.url, platform: 'linux', arch: 'x64', backoffMs: [50, 100, 200], readyTimeoutMs: 15_000 } });
    for (const w of [alice, bob]) {
      const who = w === alice ? 'alice' : 'bob';
      const made = await hub.api('/api/people', { method: 'POST', json: { name: who, password: PW } }).then((r) => r.json());
      const login = await hub.api('/api/login', { method: 'POST', token: null, json: { account: who, password: PW, name: 'laptop' } }).then((r) => r.json());
      w.id = made.person.id;
      w.token = login.token;
    }
    for (const w of [alice, bob]) {
      expect((await as(w, '/api/subscriptions', { method: 'PUT', json: { mode: 'builtin' } })).status).toBe(200);
      await until(async () => (await status(w)).state === 'on', 20_000, `${w.email} CLIProxyAPI on`);
      await signIn(w);
      w.name = (await status(w)).accounts[0].name;
      w.account = (await as(w, '/api/accounts')).body.accounts.find((a: { kind: string }) => a.kind === 'subscription').id;
    }
  }, 60_000);

  afterAll(async () => {
    await hub.stop();
    rel.stop();
  });

  test('each one’s Subscriptions and Accounts show their own plan only', async () => {
    for (const w of [alice, bob]) {
      const st = await status(w);
      expect(st.accounts.map((a) => a.label)).toEqual([w.email]);
      const subs = await as(w, '/api/subscriptions');
      expect(subs.text).not.toContain(other(w).email);
      const accts = await as(w, '/api/accounts');
      expect(accts.text).toContain(w.email);
      expect(accts.text).not.toContain(other(w).email);
    }
  });

  test('alice cannot sign out, refresh, relabel or try bob’s plan', async () => {
    const before = await as(bob, '/api/accounts');
    const bobLabel = before.body.accounts.find((a: { id: string }) => a.id === bob.account).label;
    const tries = [
      await as(alice, `/api/subscriptions/accounts/${encodeURIComponent(bob.name)}`, { method: 'DELETE' }),
      await as(alice, `/api/subscriptions/accounts/${encodeURIComponent(bob.name)}/refresh`, { method: 'POST' }),
      await as(alice, `/api/accounts/${encodeURIComponent(bob.account)}`, { method: 'PATCH', json: { label: 'x' } }),
      await as(alice, `/api/accounts/${encodeURIComponent(bob.account)}/try`, { method: 'POST' }),
      await as(alice, `/api/accounts/${encodeURIComponent(bob.account)}`, { method: 'DELETE' }),
    ];
    // observed 2026-10-23: DELETE 404, refresh 404, PATCH 404, try 404 (her own plans do not have his); Remove on Accounts too
    expect(tries.map((t) => t.status)).toEqual([404, 404, 404, 404, 404]);
    for (const t of tries) {
      expect(t.text).not.toContain(bob.email);
      if (t.status === 200) expect(t.text).not.toContain(bob.name);
    }
    const st = await status(bob);
    expect(st.accounts.map((a) => a.name)).toEqual([bob.name]);
    const after = await as(bob, '/api/accounts');
    expect(after.body.accounts.find((a: { id: string }) => a.id === bob.account).label).toBe(bobLabel);
    expect(hub.engine.access.plans!.entry(bob.id)).toBeDefined();
  });

  test('alice cannot set bob’s plan short name', async () => {
    const prefixOf = async () => (await as(bob, '/api/accounts')).body.accounts.find((a: { id: string }) => a.id === bob.account).prefix;
    const before = await prefixOf();
    const r = await as(alice, `/api/accounts/${encodeURIComponent(bob.account)}/prefix`, { method: 'PUT', json: { prefix: 'stolen' } });
    expect(r.status).toBe(404);
    expect(r.text).not.toContain(bob.email);
    expect(await prefixOf()).toBe(before);
  });

  test("a member's CLIProxyAPI sees none of the hub's config but its own parts", () => {
    const hubCfg = hub.engine.config.get();
    const token = hubCfg.server?.token;
    expect(token).toBeTruthy();
    for (const w of [alice, bob]) {
      const view = (hub.engine.access.plans as unknown as { manager(id: string): { opts: { engine: { config: { get(): Record<string, any> } } } } }).manager(w.id).opts.engine.config.get();
      expect(Object.keys(view).sort()).toEqual(['models', 'providers']);
      expect(Object.keys(view.models ?? {}).sort()).toEqual(['accounts', 'cliproxy', 'routes']);
      expect(JSON.stringify(view)).not.toContain(token!);
      expect(view.providers.mock).toBeUndefined();
    }
  });

  test('their engine entries are apart: own ports, own keys, own models', () => {
    const plans = hub.engine.access.plans!;
    const a = plans.entry(alice.id)!;
    const b = plans.entry(bob.id)!;
    expect(plans.entry('owner')).toBeUndefined();
    expect(a.config.baseUrl).not.toBe(b.config.baseUrl);
    expect(new URL(a.config.baseUrl!).port).not.toBe(new URL(b.config.baseUrl!).port);
    expect(a.apiKey).not.toBe(b.apiKey);
    expect(b.config.models).toContain('gpt-6-astra');
    expect(a.config.models).not.toContain('gpt-6-astra');
    expect(hub.engine.access.source(alice.id, 'cliproxy', 'gpt-6-astra')).not.toBe('own');
    expect(hub.engine.access.source(bob.id, 'cliproxy', 'gpt-6-astra')).toBe('own');
    expect(hub.engine.access.source(bob.id, 'cliproxy', 'claude-opus-5-5')).not.toBe('own');
  });

  test('the owner sees a count for each, and neither email', async () => {
    const res = await hub.api('/api/people');
    const text = await res.text();
    for (const w of [alice, bob]) expect(text).not.toContain(w.email);
    const people = JSON.parse(text) as Array<{ id: string; ownPlans?: number }>;
    for (const w of [alice, bob]) expect(people.find((p) => p.id === w.id)?.ownPlans).toBe(1);
  });

  test('a member cannot mark her plan for refusals', async () => {
    expect((await as(alice, `/api/accounts/${encodeURIComponent(alice.account)}`, { method: 'PATCH', json: { refusal: true } })).status).toBe(400);
  });

  test('lending a plan: refused and unseen until models.planSharing names both, then to those people only', async () => {
    const share = (who: string[], more: Record<string, unknown> = {}) => as(alice, `/api/accounts/${encodeURIComponent(alice.account)}`, { method: 'PATCH', json: { share: { with: who, mode: 'end', percent: 75, days: 2, ...more } } });
    const seen = async (w: Who) => (await as(w, '/api/me')).body.planSharing;
    const lentToBob = () => hub.engine.access.plans!.lentTo!(alice.id, bob.id);
    expect((await share([bob.id])).status).toBe(403);
    expect([await seen(alice), await seen(bob)]).toEqual([undefined, undefined]);
    // a sign-in name does not count: a member can change theirs
    hub.engine.config.update({ models: { planSharing: ['alice', 'bob'] } } as never);
    expect((await share([bob.id])).status).toBe(403);
    hub.engine.config.update({ models: { planSharing: [alice.id] } } as never);
    // bob is not named: alice may lend to the owner, not to him
    expect((await seen(alice)).map((p: { id: string }) => p.id)).toEqual(['owner']);
    expect((await share([bob.id])).status).toBe(403);
    expect(await seen(bob)).toBeUndefined();
    hub.engine.config.update({ models: { planSharing: [alice.id, bob.id] } } as never);
    try {
      expect((await share([alice.id])).status).toBe(403);
      expect((await share([bob.id], { percent: 99 })).status).toBe(400);
      expect(lentToBob()).toEqual([]);
      const on = await share([bob.id]);
      expect(on.status).toBe(200);
      const row = on.body.accounts.find((a: { id: string }) => a.id === alice.account);
      expect(row.share).toMatchObject({ with: [bob.id], mode: 'end', percent: 75, days: 2 });
      // a lent plan is reached by its short name alone
      expect(row.prefix).toBeTruthy();
      const [plan] = lentToBob();
      expect(plan.models.length).toBeGreaterThan(0);
      expect(plan.models.every((m) => m.startsWith(`${row.prefix}/`))).toBe(true);
      // a borrower's call hit the limit of one model: that one is out at once, with its reset
      const full = plan.models[0];
      const at = Date.now() + 3_600_000;
      expect(plan.limited).toEqual([]);
      hub.engine.access.plans!.noteLimit!(alice.id, { model: full, resetAt: at });
      expect(lentToBob()[0].limited).toContain(full);
      expect(hub.engine.access.plans!.nextReset!(alice.id, full.split('/')[1], row.prefix)).toBe(at);
      expect((await as(alice, `/api/accounts/${encodeURIComponent(alice.account)}`, { method: 'PATCH', json: { share: null } })).status).toBe(200);
      expect(lentToBob()).toEqual([]);
    } finally {
      hub.engine.config.update({ models: { planSharing: null } } as never);
    }
  });
});

void OWNER;
