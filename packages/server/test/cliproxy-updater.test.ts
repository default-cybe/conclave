/**
 * CLIProxyAPI self-update (cliproxy/updater.ts) against a fake GitHub: the
 * release pick, the double checksums read, the night window, majors, and the
 * swap gate. The swap itself, with a fake binary, is in cliproxy.test.ts
 * (builtin); a hub killed mid-swap is here.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CliproxyManager } from '../src/cliproxy';
import { CpaUpdater, MIN_AGE_MS, READ_GAP_MS, SwapGate } from '../src/cliproxy/updater';
import { assetFor, type Pin } from '../src/cliproxy/release';
import { createFakeEngine } from './fake-engine';

const scratch = mkdtempSync(join(tmpdir(), 'conclave-cpa-upd-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const name = (v: string) => assetFor(v, 'linux', 'x64', '2.36')!.name;
const SHA = 'a'.repeat(64);
const floor: Pin = { version: '8.0.64', tag: 'v8.0.64', providers: ['claude'], assets: {} };

/** A fake GitHub: the release list and each tag's checksums.txt (`sums` can change between reads). */
function github(releases: Array<{ tag: string; at: number }>) {
  const sums = new Map<string, string>();
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname;
      if (path === '/repos/router-for-me/CLIProxyAPI/releases')
        return Response.json(releases.map((r) => ({ tag_name: r.tag, published_at: new Date(r.at).toISOString(), draft: false, prerelease: false, assets: [{ name: name(r.tag.slice(1)), size: 5_000_000 }] })));
      const m = /^\/(v[^/]+)\/checksums\.txt$/.exec(path);
      return m ? new Response(`${sums.get(m[1]) ?? SHA}  ${name(m[1].slice(1))}\n`) : new Response('no', { status: 404 });
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, sums, stop: () => server.stop(true) };
}

/** 03:00 hub time on a fixed day, plus `ms`. */
const night = (ms = 0) => new Date(2026, 11, 14, 3, 0, 0).getTime() + ms;

function updater(gh: ReturnType<typeof github>, clock: { t: number }) {
  const u = new CpaUpdater({ file: join(mkdtempSync(join(scratch, 'u-')), 'update.json'), known: [floor], api: gh.url, base: gh.url, platform: 'linux', arch: 'x64', glibcVersion: '2.36', now: () => clock.t });
  u.setChannel('stable', true);
  return u;
}

describe('CpaUpdater', () => {
  test('auto: needs trust, skips a tag younger than 24 h, reads checksums twice 10 min apart, only at night', async () => {
    const clock = { t: night() };
    const gh = github([
      { tag: 'v8.1.25', at: clock.t - 3_600_000 },
      { tag: 'v8.1.23', at: clock.t - MIN_AGE_MS - 1 },
      { tag: 'v8.0.10', at: clock.t - 9 * MIN_AGE_MS },
    ]);
    try {
      const u = updater(gh, clock);
      u.setChannel('stable', false);
      expect(await u.due('8.0.64')).toBeUndefined();
      u.setChannel('stable', true);
      // first read only: not yet
      expect(await u.due('8.0.64')).toBeUndefined();
      expect(u.s.phase).toBe('verifying');
      // below the KNOWN_GOOD floor never listed; the 1 h old tag skipped
      expect(u.s.releases.map((r) => r.tag)).toEqual(['v8.1.25', 'v8.1.23']);
      clock.t += READ_GAP_MS;
      // outside 02:00-06:00: staged, not installed
      const day = { t: new Date(2026, 11, 14, 14, 0).getTime() };
      const u2 = updater(gh, day);
      await u2.due('8.0.64');
      day.t += READ_GAP_MS;
      expect(await u2.due('8.0.64')).toBeUndefined();
      expect(u2.s.phase).toBe('staged');
      const pin = await u.due('8.0.64');
      expect(pin?.tag).toBe('v8.1.23');
      expect(pin?.assets[name('8.1.23')]).toEqual({ sha256: SHA, size: 5_000_000 });
      // badTags are skipped
      u.end('rolledback', 'probe failed', 'v8.1.23');
      expect(await u.due('8.0.64')).toBeUndefined();
      expect(u.status('8.0.64', true).candidate?.tag).toBe('v8.1.25');
    } finally {
      gh.stop();
    }
  });

  test('a checksums file that changes between reads aborts', async () => {
    const clock = { t: night() };
    const gh = github([{ tag: 'v8.1.23', at: clock.t - 2 * MIN_AGE_MS }]);
    try {
      const u = updater(gh, clock);
      await u.due('8.0.64');
      gh.sums.set('v8.1.23', 'b'.repeat(64));
      clock.t += READ_GAP_MS;
      await expect(u.due('8.0.64')).rejects.toThrow('changed between two reads');
    } finally {
      gh.stop();
    }
  });

  test('a major version needs a click; the button installs any newer release', async () => {
    const clock = { t: night() };
    const gh = github([{ tag: 'v9.0.1', at: clock.t - 3 * MIN_AGE_MS }, { tag: 'v8.2.0', at: clock.t - 60_000 }]);
    try {
      const u = updater(gh, clock);
      await u.due('8.1.23');
      clock.t += READ_GAP_MS;
      expect(await u.due('8.1.23')).toBeUndefined();
      expect(u.status('8.1.23', false).candidate).toMatchObject({ tag: 'v9.0.1', major: true });
      expect((await u.manual(undefined, '8.1.23')).tag).toBe('v9.0.1');
      // a release younger than 24 h by hand
      expect((await u.manual('v8.2.0', '8.1.23')).tag).toBe('v8.2.0');
      await expect(u.manual('v8.0.1', '8.1.23')).rejects.toThrow('not a stable');
    } finally {
      gh.stop();
    }
  });
});

describe('SwapGate', () => {
  test('counts streams until they end, holds new calls across the swap, then lets them through', async () => {
    const gate = new SwapGate(Date.now, () => undefined);
    let send!: (s: string) => void;
    const stream = new ReadableStream<Uint8Array>({ start: (c) => void (send = (s) => (s ? c.enqueue(new TextEncoder().encode(s)) : c.close())) });
    const res = await gate.fetch('http://x/v1/messages', {}, async () => new Response(stream));
    expect(gate.active).toBe(1);
    expect(await gate.drain(100)).toBe(false);
    gate.hold(5_000);
    let queued = false;
    const later = gate.fetch('http://x/v1/messages', {}, async () => {
      queued = true;
      return new Response('ok');
    });
    send('data');
    send('');
    expect(await res.text()).toBe('data');
    expect(gate.active).toBe(0);
    await Bun.sleep(50);
    expect(queued).toBe(false);
    gate.release();
    expect(await (await later).text()).toBe('ok');
  });

  test('a hold over a hold (an update, then a rollback) never strands a queued call', async () => {
    const gate = new SwapGate(Date.now, () => undefined);
    gate.hold(60_000);
    const later = gate.fetch('http://x/v1/messages', {}, async () => new Response('ok'));
    gate.hold(60_000);
    await Bun.sleep(20);
    gate.release();
    expect(await Promise.race([later.then((r) => r.text()), Bun.sleep(500).then(() => 'stuck')])).toBe('ok');
  });

  test('the watch fails at twice the 24 h rate', async () => {
    let bad = 0;
    const gate = new SwapGate(Date.now, () => bad++);
    gate.startWatch();
    for (let i = 0; i < 7; i++) await gate.fetch('u', {}, async () => new Response('ok'));
    for (let i = 0; i < 3; i++) await gate.fetch('u', {}, async () => new Response('auth_unavailable', { status: 500 }));
    expect(bad).toBe(3);
    expect(gate.failing()).toBe(true);
  });
});

test('a hub killed mid-swap puts the old program back on start, never the auth folder', async () => {
  const engine = createFakeEngine();
  const home = engine.config.paths.home;
  const bin = join(home, 'bin');
  mkdirSync(bin, { recursive: true });
  mkdirSync(join(home, 'cliproxy', 'auth'), { recursive: true });
  writeFileSync(join(bin, 'cli-proxy-api'), 'new');
  writeFileSync(join(bin, 'cli-proxy-api.json'), JSON.stringify({ version: '8.1.25' }));
  writeFileSync(join(bin, 'cli-proxy-api.prev'), 'old');
  writeFileSync(join(bin, 'cli-proxy-api.prev.json'), JSON.stringify({ version: '8.1.23' }));
  writeFileSync(join(home, 'cliproxy', 'auth', 'claude-a.json'), '{"t":1}');
  writeFileSync(join(home, 'cliproxy', 'update.json'), JSON.stringify({ channel: 'stable', trusted: true, badTags: [], phase: 'swapping', releases: [], swap: { from: '8.1.23', to: 'v8.1.25' } }));
  const m = new CliproxyManager({ engine });
  try {
    m.attach();
    expect(readFileSync(join(bin, 'cli-proxy-api'), 'utf8')).toBe('old');
    expect(m.updater!.s).toMatchObject({ phase: 'rolledback', badTags: ['v8.1.25'] });
    expect(m.updater!.s.swap).toBeUndefined();
    expect(readFileSync(join(home, 'cliproxy', 'auth', 'claude-a.json'), 'utf8')).toBe('{"t":1}');
  } finally {
    await m.close();
    engine.cleanup();
  }
});

test('a hub killed between the two renames (no program, no receipt) gets the old program back', async () => {
  const engine = createFakeEngine();
  const home = engine.config.paths.home;
  const bin = join(home, 'bin');
  mkdirSync(bin, { recursive: true });
  // release.ts install: the old program and its receipt are .prev, cli-proxy-api.new not yet renamed
  writeFileSync(join(bin, 'cli-proxy-api.prev'), 'old');
  writeFileSync(join(bin, 'cli-proxy-api.prev.json'), JSON.stringify({ version: '8.1.23' }));
  writeFileSync(join(bin, 'cli-proxy-api.new'), 'new');
  mkdirSync(join(home, 'cliproxy'), { recursive: true });
  writeFileSync(join(home, 'cliproxy', 'update.json'), JSON.stringify({ channel: 'stable', trusted: true, badTags: [], phase: 'swapping', releases: [], swap: { from: '8.1.23', to: 'v8.1.25' } }));
  const m = new CliproxyManager({ engine });
  try {
    m.attach();
    expect(readFileSync(join(bin, 'cli-proxy-api'), 'utf8')).toBe('old');
    expect(JSON.parse(readFileSync(join(bin, 'cli-proxy-api.json'), 'utf8'))).toEqual({ version: '8.1.23' });
    expect(existsSync(join(bin, 'cli-proxy-api.prev'))).toBe(false);
    expect(m.updater!.s).toMatchObject({ phase: 'rolledback' });
    expect(m.updater!.s.swap).toBeUndefined();
  } finally {
    await m.close();
    engine.cleanup();
  }
});

test('a test start a killed hub left running is stopped on the next start', async () => {
  const engine = createFakeEngine();
  const pf = join(engine.config.paths.home, 'cliproxy', 'preflight');
  mkdirSync(pf, { recursive: true });
  // stands in for the side-port CLIProxyAPI: its command line names the test config
  const orphan = Bun.spawn(['sh', '-c', 'sleep 30', join(pf, 'config.yaml')], { stdout: 'ignore', stderr: 'ignore' });
  writeFileSync(join(pf, 'pids'), `${orphan.pid}\n`);
  const m = new CliproxyManager({ engine });
  try {
    m.attach();
    expect(await Promise.race([orphan.exited.then(() => 'stopped'), Bun.sleep(5_000).then(() => 'running')])).toBe('stopped');
    expect(existsSync(pf)).toBe(false);
  } finally {
    orphan.kill();
    await m.close();
    engine.cleanup();
  }
});
