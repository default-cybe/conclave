/**
 * The updater against a fake GitHub, and a swap through the real
 * installRelease with a fake program. The clock is faked: no test sleeps.
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CpaUpdater, isWatchFailure } from '../src/cliproxy/updater';
import { assetFor, installRelease, rollback as putBack, type InstallOptions } from '../src/cliproxy/release';

const scratch = mkdtempSync(join(tmpdir(), 'conclave-cpa-updater-test-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const asset = (v: string) => assetFor(v, 'linux', 'x64', '2.36')!.name;
const TAGS = /\/releases\/tags\/v?(.+)$/;
const DOWNLOAD = /\/releases\/download\/v([^/]+)\/(.+)$/;

const SIZE = 4 * 1024 * 1024 + 4096;
function program(version: string): Uint8Array {
  const b = new Uint8Array(SIZE);
  for (let i = 0; i < SIZE; i += 65_536) crypto.getRandomValues(b.subarray(i, Math.min(SIZE, i + 65_536)));
  b.set([0x7f, 0x45, 0x4c, 0x46]);
  b.set(new TextEncoder().encode(`${JSON.stringify({ version })}\n`), 4);
  return b;
}
async function archive(version: string): Promise<Uint8Array> {
  const dir = mkdtempSync(join(scratch, 'pkg-'));
  writeFileSync(join(dir, 'cli-proxy-api'), program(version), { mode: 0o755 });
  const out = join(dir, 'a.tar.gz');
  await Bun.spawn(['tar', '-czf', out, '-C', dir, 'cli-proxy-api'], { stdout: 'ignore', stderr: 'ignore' }).exited;
  const bytes = new Uint8Array(readFileSync(out));
  rmSync(dir, { recursive: true, force: true });
  return bytes;
}
const readVersion = (path: string) => JSON.parse(new TextDecoder().decode(readFileSync(path).subarray(4, 512)).split('\n')[0]).version;
const stateOf = (home: string) => JSON.parse(readFileSync(join(home, 'cliproxy', 'update.json'), 'utf8'));

/** A fake GitHub through a fetch the updater takes. `age` is how old the release is. */
function github() {
  type Entry = { version: string; age: number; bytes: Uint8Array; sums?: string };
  const releases = new Map<string, Entry>();
  /** Changes to what the release API says about a release: a strange tag or asset size. */
  const patch = new Map<string, Record<string, unknown>>();
  let now = 0;
  const fetch = (async (input: string | URL) => {
    const path = new URL(input).pathname;
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const api = (r: Entry) => ({ ...({ tag_name: `v${r.version}`, published_at: new Date(now - r.age).toISOString(), body: `notes of ${r.version}`, assets: [{ name: asset(r.version), size: r.bytes.byteLength }] } as unknown as Record<string, unknown>), ...patch.get(r.version) });
    const all = [...releases.values()];
    const newest = all.sort((a, b) => a.age - b.age)[0];
    if (path.endsWith('/releases/latest')) return newest ? json(api(newest)) : json({ message: 'Not Found' }, 404);
    if (path.endsWith('/releases')) return json(all.map(api));
    const byTag = TAGS.exec(path);
    if (byTag) {
      const r = all.find((x) => `v${x.version}` === `v${byTag[1]}` || patch.get(x.version)?.tag_name === byTag[1]);
      return r ? json(api(r)) : json({ message: 'Not Found' }, 404);
    }
    const dl = DOWNLOAD.exec(path);
    if (dl) {
      const r = releases.get(dl[1]);
      if (!r) return new Response('no', { status: 404 });
      if (dl[2] === 'checksums.txt') return new Response(r.sums ?? `${sha(r.bytes)}  ${asset(r.version)}\n`);
      return new Response(r.bytes as unknown as BodyInit, { headers: { 'content-length': String(r.bytes.byteLength) } });
    }
    return new Response('no', { status: 404 });
  }) as typeof globalThis.fetch;
  return {
    fetch,
    setNow: (t: number) => void (now = t),
    publish: async (version: string, age: number) => void releases.set(version, { version, age, bytes: await archive(version) }),
    setSums: (version: string, sums?: string) => void (releases.get(version)!.sums = sums),
    patch: (version: string, changes: Record<string, unknown>) => void patch.set(version, changes),
  };
}
type Github = ReturnType<typeof github>;

interface Rig {
  updater: CpaUpdater;
  home: string;
  log: string[];
  notes: string[];
  clock: { now: number };
}

type RigOptions = { running?: string; hour?: number; install?: Partial<InstallOptions>; noTrust?: boolean; off?: boolean; broken?: boolean; stopBeforeRename?: Error; drainMs?: number };

async function rig(gh: Github, o: RigOptions = {}): Promise<Rig> {
  const home = mkdtempSync(join(scratch, 'home-'));
  mkdirSync(join(home, 'bin'));
  writeFileSync(join(home, 'bin', 'cli-proxy-api'), program(o.running ?? '8.1.20'));
  // a folder where the state file belongs: nothing can be read or saved there
  if (o.broken) mkdirSync(join(home, 'cliproxy', 'update.json'), { recursive: true });
  const clock = { now: 0 };
  const d = new Date(2026, 11, 10);
  d.setHours(o.hour ?? 3, 0, 0, 0);
  clock.now = d.getTime();
  gh.setNow(clock.now);
  let current = o.running ?? '8.1.20';
  const log: string[] = [];
  const notes: string[] = [];
  const updater = new CpaUpdater({
    home,
    running: () => current,
    fetch: gh.fetch,
    now: () => clock.now,
    platform: 'linux',
    arch: 'x64',
    glibcVersion: '2.36',
    notify: (m) => notes.push(m),
    install: async (pin, beforeSwap) => {
      await installRelease({
        home, pin, fetch: gh.fetch, platform: 'linux', arch: 'x64', glibcVersion: '2.36', probe: async (p) => readVersion(p),
        preflight: async () => { log.push('preflight'); },
        beforeSwap: async () => {
          log.push('beforeSwap');
          if (o.stopBeforeRename) throw o.stopBeforeRename;
          // waiting for the last request to finish
          clock.now += o.drainMs ?? 0;
          await beforeSwap();
        },
        ...o.install,
      });
      log.push('installed');
      current = pin.version;
    },
    rollback: async () => {
      log.push('rollback');
      putBack(home, 'linux');
      current = o.running ?? '8.1.20';
    },
  });
  updater.setChannel(o.off ? 'off' : 'stable', !o.noTrust);
  return { updater, home, log, notes, clock };
}

/** A second updater on the same home, as after a restart: it only logs what it would do. */
function restarted(r: Rig, gh: Github, now: () => number = () => r.clock.now, running = () => '8.1.20'): CpaUpdater {
  return new CpaUpdater({
    home: r.home, running, install: async () => { r.log.push('installed'); }, rollback: async () => { r.log.push('rollback'); putBack(r.home, 'linux'); },
    notify: () => {}, fetch: gh.fetch, now, platform: 'linux', arch: 'x64', glibcVersion: '2.36',
  });
}

/** Lets a rollback the watch started finish. */
const settled = () => Bun.sleep(10);
const SWAP = ['preflight', 'beforeSwap', 'installed'];
const OLD = 3 * 24 * HOUR;
const binOf = (r: Rig) => join(r.home, 'bin', 'cli-proxy-api');

describe('picking a release', () => {
  test('an untrusted hub installs nothing', async () => {
    const gh = github();
    await gh.publish('8.1.30', OLD);
    const r = await rig(gh, { noTrust: true });
    expect((await r.updater.check()).message).toContain('not signed');
    r.clock.now += 10 * MINUTE + 1;
    expect((await r.updater.update('v8.1.30', true)).message).toContain('unsigned');
    expect(r.updater.status().badTags).toEqual([]);
    expect(r.log).toEqual([]);
    r.updater.setChannel('stable', true);
    expect(r.updater.status().trusted).toBe(true);
  });

  test('a release younger than 24 h is shown but left alone until it is old enough', async () => {
    const gh = github();
    await gh.publish('8.1.30', 2 * HOUR);
    const r = await rig(gh);
    expect((await r.updater.check()).message).toBe('CLIProxyAPI is up to date.');
    expect(r.updater.status()).toMatchObject({ candidate: { tag: 'v8.1.30' }, eligible: undefined });
    r.clock.now += 22 * HOUR + 2 * MINUTE; // 01:12, now old enough: the first read
    expect(await r.updater.check()).toMatchObject({ ok: false, pending: true });
    expect(r.log).toEqual([]);
    r.clock.now += HOUR; // 02:12
    expect((await r.updater.check()).ok).toBe(true);
    expect(r.log).toEqual(SWAP);
  });

  test('nothing new or no answer leaves the binary alone', async () => {
    const r = await rig(github());
    expect((await r.updater.check()).message).toBe('CLIProxyAPI is up to date.');
    const gh = github();
    await gh.publish('8.1.10', OLD);
    const older = await rig(gh);
    expect((await older.updater.check()).message).toBe('CLIProxyAPI 8.1.20 is current.');
    expect([...r.log, ...older.log]).toEqual([]);
  });

  test('a release older than the newest known-good one, or a tag that is not a version, is refused', async () => {
    const gh = github();
    await gh.publish('8.0.33', OLD);
    const r = await rig(gh, { running: '8.0.32' });
    expect((await r.updater.update('v8.0.33', true)).message).toContain('older than the last release this hub checked');
    expect((await r.updater.update('../releases/latest', true)).message).toContain('is not a release version');
    expect((await r.updater.update('v9.9.9', true)).message).toContain('not a published release');
    expect(r.log).toEqual([]);
  });

  test('a release the API describes strangely is ignored: an odd tag, a pre-release, an unsafe asset size', async () => {
    const gh = github();
    await gh.publish('8.1.50', OLD);
    gh.patch('8.1.50', { tag_name: 'v8.1.50/../../latest' });
    const odd = await rig(gh);
    expect((await odd.updater.check()).message).toBe('CLIProxyAPI is up to date.');
    expect(odd.updater.status().candidate).toBeUndefined();

    const gh2 = github();
    await gh2.publish('8.1.51', OLD);
    gh2.patch('8.1.51', { prerelease: true });
    const pre = await rig(gh2);
    expect((await pre.updater.check()).message).toBe('CLIProxyAPI is up to date.');

    const gh3 = github();
    await gh3.publish('8.1.52', OLD);
    gh3.patch('8.1.52', { assets: [{ name: asset('8.1.52'), size: -1 }] });
    const size = await rig(gh3);
    await size.updater.check();
    size.clock.now += 10 * MINUTE + 1;
    expect((await size.updater.check()).message).toContain('lists no size');
    expect(size.log).toEqual([]);
  });

  test('when the newest release is too young or bad, the newest old one is installed automatically', async () => {
    const gh = github();
    await gh.publish('8.1.30', OLD);
    await gh.publish('8.1.31', 2 * HOUR);
    const r = await rig(gh);
    await r.updater.check();
    expect(r.updater.status()).toMatchObject({ candidate: { tag: 'v8.1.31' }, eligible: { tag: 'v8.1.30' } });
    r.clock.now += 10 * MINUTE + 1;
    expect((await r.updater.check()).ok).toBe(true);
    expect(r.log).toEqual(SWAP);
    expect(readVersion(binOf(r))).toBe('8.1.30');

    const gh2 = github();
    await gh2.publish('8.1.60', OLD);
    await gh2.publish('8.1.61', OLD);
    const bad = await rig(gh2);
    const file = join(bad.home, 'cliproxy', 'update.json');
    await bad.updater.check();
    writeFileSync(file, JSON.stringify({ ...stateOf(bad.home), badTags: ['v8.1.61'], sample: undefined, lastCheck: 0 }));
    const again = restarted(bad, gh2);
    await again.check();
    bad.clock.now += 10 * MINUTE + 1;
    await again.check();
    expect(bad.log).toEqual(['installed']);
    expect(again.status()).toMatchObject({ candidate: { tag: 'v8.1.60' }, badTags: ['v8.1.61'] });

    // the largest version wins, not the one GitHub lists as latest
    const gh3 = github();
    await gh3.publish('8.1.33', OLD);
    await gh3.publish('8.1.32', 2 * HOUR);
    const big = await rig(gh3);
    await big.updater.check();
    expect(big.updater.status()).toMatchObject({ candidate: { tag: 'v8.1.33' }, eligible: { tag: 'v8.1.33' } });
    expect(big.updater.status().badTags).toEqual([]);
  });

  test('a manual request is resumed by check(), also with updates off; picking Off cancels it', async () => {
    const gh = github();
    await gh.publish('8.1.53', OLD);
    const r = await rig(gh, { off: true });
    expect(await r.updater.update('v8.1.53', true)).toMatchObject({ ok: false, pending: true });
    expect(stateOf(r.home)).toMatchObject({ channel: 'off', intent: { tag: 'v8.1.53' } });
    r.clock.now += 10 * MINUTE;
    expect(await r.updater.check()).toMatchObject({ ok: true });
    expect(r.log).toEqual(SWAP);
    expect(stateOf(r.home).intent).toBeUndefined();

    const gh2 = github();
    await gh2.publish('8.1.54', 2 * HOUR);
    const c = await rig(gh2, { hour: 12 });
    expect((await c.updater.update('v8.1.54', true)).pending).toBe(true);
    c.updater.setChannel('off');
    expect(c.updater.status().intent).toBeUndefined();
    c.clock.now += 10 * MINUTE;
    expect((await c.updater.check()).message).toBe('Updates are off.');
    expect(c.log).toEqual([]);

    const gh3 = github();
    const fresh = await rig(gh3, { off: true, noTrust: true });
    expect(existsSync(join(fresh.home, 'cliproxy'))).toBe(false);
    expect(fresh.updater.status().channel).toBe('off');
  });

  test('the window closes while the last request finishes: nothing is renamed, nothing is marked bad', async () => {
    const gh = github();
    await gh.publish('8.1.41', OLD);
    const r = await rig(gh, { hour: 5, drainMs: 2 * HOUR });
    await r.updater.check();
    r.clock.now += 10 * MINUTE + 1;
    expect(await r.updater.check()).toMatchObject({ ok: false, pending: true, phase: 'staged' });
    expect(r.log).toEqual(['preflight', 'beforeSwap']);
    expect(readVersion(binOf(r))).toBe('8.1.20');
    expect(readdirSync(join(r.home, 'bin'))).toEqual(['cli-proxy-api']);
    expect(r.updater.status()).toMatchObject({ badTags: [], swap: undefined });
    r.clock.now += 19 * HOUR; // 02:10 the next night, and 04:10 after the drain
    expect((await r.updater.check()).ok).toBe(true);
    expect(r.log).toEqual(['preflight', 'beforeSwap', ...SWAP]);
  });

  test('killed after the marker but before the rename: the download goes, the program, an older .prev and the settings stay', async () => {
    const gh = github();
    await gh.publish('8.1.42', OLD);
    const r = await rig(gh);
    await r.updater.check();
    r.clock.now += 10 * MINUTE + 1;
    const file = join(r.home, 'cliproxy', 'update.json');
    mkdirSync(join(r.home, 'cliproxy', 'auth'), { recursive: true });
    writeFileSync(join(r.home, 'cliproxy', 'auth', 'a.json'), '{}');
    writeFileSync(join(r.home, 'bin', 'cli-proxy-api.prev'), program('8.1.10'));
    const marker = { ...stateOf(r.home), phase: 'swapping', swap: { tag: 'v8.1.42', from: '8.1.20', ino: statSync(binOf(r)).ino, mayRename: true } };

    // installRelease moves the program to .prev first, then .new into its place
    writeFileSync(join(r.home, 'bin', 'cli-proxy-api.new'), program('8.1.42'));
    writeFileSync(file, JSON.stringify(marker));
    const dead = restarted(r, gh);
    expect(await dead.recover()).toBeUndefined();
    expect(r.log).toEqual([]);
    expect(readdirSync(join(r.home, 'bin')).sort()).toEqual(['cli-proxy-api', 'cli-proxy-api.prev']);
    expect(readVersion(binOf(r))).toBe('8.1.20');
    expect(readVersion(join(r.home, 'bin', 'cli-proxy-api.prev'))).toBe('8.1.10');
    expect(readdirSync(join(r.home, 'cliproxy', 'auth'))).toEqual(['a.json']);
    expect(dead.status()).toMatchObject({ phase: 'idle', swap: undefined, badTags: [] });

    // no .new left, but the file in place is still the one the swap started from
    writeFileSync(join(r.home, 'bin', 'cli-proxy-api.json'), JSON.stringify({ version: '8.1.42' }));
    writeFileSync(file, JSON.stringify(marker));
    const mid = restarted(r, gh);
    expect(await mid.recover()).toBeUndefined();
    expect(r.log).toEqual([]);

    // killed after the rename, before the receipt was written: a new program, no proof but a different
    // file at its place. The receipt is no proof either way; the previous release goes back.
    rmSync(join(r.home, 'bin', 'cli-proxy-api.json'));
    const oldIno = statSync(binOf(r)).ino;
    const replace = (path: string, bytes: Uint8Array) => {
      // as a rename does: another file at the same place
      writeFileSync(`${path}.tmp`, bytes);
      renameSync(`${path}.tmp`, path);
    };
    replace(binOf(r), program('8.1.42'));
    writeFileSync(join(r.home, 'bin', 'cli-proxy-api.prev'), program('8.1.20'));
    expect(statSync(binOf(r)).ino).not.toBe(oldIno);
    writeFileSync(file, JSON.stringify({ ...marker, swap: { ...marker.swap, ino: oldIno } }));
    const after = restarted(r, gh, () => r.clock.now, () => '8.1.42');
    expect(await after.recover()).toMatchObject({ ok: true, phase: 'rolledback' });
    expect(r.log).toEqual(['rollback']);
    expect(readVersion(binOf(r))).toBe('8.1.20');
    expect(after.status().badTags).toEqual(['v8.1.42']);

    // the same, with an older receipt left beside the new program
    const before = statSync(binOf(r)).ino;
    replace(binOf(r), program('8.1.42'));
    writeFileSync(join(r.home, 'bin', 'cli-proxy-api.json'), JSON.stringify({ version: '8.1.20' }));
    writeFileSync(join(r.home, 'bin', 'cli-proxy-api.prev'), program('8.1.20'));
    writeFileSync(file, JSON.stringify({ ...marker, swap: { ...marker.swap, ino: before }, badTags: [] }));
    const stale = restarted(r, gh, () => r.clock.now, () => '8.1.42');
    expect(await stale.recover()).toMatchObject({ ok: true, phase: 'rolledback' });
    expect(r.log).toEqual(['rollback', 'rollback']);
    expect(readVersion(binOf(r))).toBe('8.1.20');
  });

  test('the state file cannot be written: nothing is installed and the reason is shown', async () => {
    const gh = github();
    await gh.publish('8.1.55', OLD);
    const r = await rig(gh, { broken: true });
    await r.updater.check();
    r.clock.now += 10 * MINUTE + 1;
    const out = await r.updater.check();
    expect(out.ok).toBe(false);
    expect(out.message).toContain('was not installed');
    expect(r.updater.status().storageError).toContain('could not be');
    expect(r.updater.status().lastError).toBe(r.updater.status().storageError);
    expect(r.notes.some((n) => n.includes('No update starts'))).toBe(true);
    expect(r.log).toEqual([]);
    expect(readdirSync(join(r.home, 'bin'))).toEqual(['cli-proxy-api']);
  });
});

describe('the two checksums reads', () => {
  test('the first read only samples; a matching second read 10 min later installs', async () => {
    const gh = github();
    await gh.publish('8.1.30', OLD);
    const r = await rig(gh);
    expect(await r.updater.check()).toMatchObject({ ok: false, pending: true, phase: 'verifying' });
    r.clock.now += 9 * MINUTE;
    expect((await r.updater.check()).pending).toBe(true);
    expect(r.log).toEqual([]);
    r.clock.now += MINUTE + 1;
    expect(await r.updater.check()).toMatchObject({ ok: true, phase: 'watching' });
    expect(r.log).toEqual(SWAP);
    expect(stateOf(r.home)).toMatchObject({ phase: 'watching', running: '8.1.30', canRollback: true, trusted: true, channel: 'stable', candidate: { tag: 'v8.1.30', notes: 'notes of 8.1.30' } });
    expect(readdirSync(join(r.home, 'bin')).sort()).toEqual(['cli-proxy-api', 'cli-proxy-api.json', 'cli-proxy-api.prev']);
  });

  test('checksums that change between the reads abort and start over; the same lines in another text count as changed', async () => {
    const gh = github();
    await gh.publish('8.1.31', OLD);
    const r = await rig(gh);
    await r.updater.check();
    gh.setSums('8.1.31', `${'c'.repeat(64)}  ${asset('8.1.31')}\n`);
    r.clock.now += 10 * MINUTE + 1;
    const out = await r.updater.check();
    expect(out.ok).toBe(false);
    expect(out.message).toContain('changed');
    expect(r.notes.some((n) => n.includes('changed'))).toBe(true);
    expect(r.log).toEqual([]);
    // the right checksum again, with one empty line more: still not the same file
    gh.setSums('8.1.31', `${sha((await archive('8.1.31')))}  ${asset('8.1.31')}\n\n`);
    r.clock.now += 10 * MINUTE + 1;
    expect((await r.updater.check()).message).toContain('changed');
    expect(r.log).toEqual([]);
    gh.setSums('8.1.31');
    r.clock.now += 10 * MINUTE + 1;
    expect((await r.updater.check()).pending).toBe(true);
    r.clock.now += 10 * MINUTE + 1;
    expect((await r.updater.check()).ok).toBe(true);
    expect(r.log).toEqual(SWAP);
  });

  test('a release this hub checked by hand must still have that checksum', async () => {
    const gh = github();
    await gh.publish('8.0.64', OLD);
    const r = await rig(gh, { running: '8.0.32' });
    expect((await r.updater.update('v8.0.64', true)).message).toContain('does not match the checksum this hub checked');
    expect(r.updater.status().badTags).toEqual(['v8.0.64']);
    expect(r.log).toEqual([]);
    // a second ask does not read it again
    r.clock.now += 10 * MINUTE + 1;
    expect((await r.updater.update('v8.0.64', true)).message).toContain('marked bad');
  });

  test('the sample survives a restart', async () => {
    const gh = github();
    await gh.publish('8.1.32', OLD);
    const r = await rig(gh);
    await r.updater.check();
    const later = restarted(r, gh, () => r.clock.now + 10 * MINUTE + 1);
    expect((await later.check()).ok).toBe(true);
    expect(r.log).toEqual(['installed']);
  });
});

describe('automatic installs', () => {
  test('only between 02:00 and 06:00', async () => {
    const gh = github();
    await gh.publish('8.1.33', OLD);
    const r = await rig(gh, { hour: 12 });
    await r.updater.check();
    r.clock.now += 10 * MINUTE + 1;
    expect(await r.updater.check()).toMatchObject({ ok: false, pending: true, phase: 'staged' });
    expect(r.log).toEqual([]);
    r.clock.now += 11 * HOUR; // 23:10
    expect((await r.updater.check()).pending).toBe(true);
    r.clock.now += 3 * HOUR; // 02:10
    expect((await r.updater.check()).ok).toBe(true);
    expect(r.log).toEqual(SWAP);
  });

  test('a major version waits for a click', async () => {
    const gh = github();
    await gh.publish('9.0.0', OLD);
    const r = await rig(gh);
    await r.updater.check();
    r.clock.now += 10 * MINUTE + 1;
    expect(await r.updater.check()).toMatchObject({ ok: false, pending: true, phase: 'staged' });
    expect(r.log).toEqual([]);
    expect(await r.updater.update(undefined, true)).toMatchObject({ ok: true });
    expect(r.log).toEqual(SWAP);
  });

  test('the manual button installs a young release outside the window, after the two reads', async () => {
    const gh = github();
    await gh.publish('8.1.34', 2 * HOUR);
    const r = await rig(gh, { hour: 10 });
    expect(await r.updater.update('v8.1.34', true)).toMatchObject({ ok: false, pending: true, phase: 'verifying' });
    r.clock.now += 10 * MINUTE;
    expect(await r.updater.update('v8.1.34', true)).toMatchObject({ ok: true });
    expect(r.log).toEqual(SWAP);
  });
});

describe('the swap', () => {
  const verified = async (gh: Github, o: RigOptions = {}) => {
    await gh.publish('8.1.35', OLD);
    const r = await rig(gh, o);
    await r.updater.check();
    r.clock.now += 10 * MINUTE + 1;
    return r;
  };

  test('a failing preflight keeps the running program and marks nothing bad', async () => {
    const r = await verified(github(), { install: { preflight: async () => { throw new Error('management did not answer'); } } });
    const out = await r.updater.check();
    expect(out).toMatchObject({ ok: false, phase: 'failed' });
    expect(out.message).toBe('management did not answer');
    expect(readdirSync(join(r.home, 'bin'))).toEqual(['cli-proxy-api']);
    expect(stateOf(r.home)).toMatchObject({ phase: 'failed', badTags: [], canRollback: false });
    expect(r.log).toEqual([]);
    expect(r.notes.some((n) => n.includes('was not installed'))).toBe(true);

    // not every minute from now: the next automatic attempt waits 6 h, a click tries at once
    r.clock.now += 10 * MINUTE + 1;
    expect((await r.updater.check()).message).toContain('tried again later');
    expect(r.notes.filter((n) => n.includes('was not installed'))).toHaveLength(1);
    expect(stateOf(r.home)).toMatchObject({ badTags: [], retryAfter: r.clock.now + 6 * HOUR - 10 * MINUTE - 1 });
    r.clock.now += 23 * HOUR + 20 * MINUTE; // 02:40 the next night, the 6 h wait is over
    expect((await r.updater.check()).message).toBe('management did not answer');
    expect(r.notes.filter((n) => n.includes('was not installed'))).toHaveLength(2);
    expect(r.updater.status().badTags).toEqual([]);
  });

  test('a failing beforeSwap renames nothing and calls no rollback', async () => {
    const r = await verified(github(), { install: { beforeSwap: async () => { throw new Error('stream busy'); } } });
    expect(await r.updater.check()).toMatchObject({ ok: false, phase: 'failed' });
    expect(r.log).toEqual(['preflight']);
    expect(readdirSync(join(r.home, 'bin'))).toEqual(['cli-proxy-api']);
  });

  test('the auth folder is not touched, the old copy is kept, and rollback puts it back', async () => {
    const r = await verified(github());
    mkdirSync(join(r.home, 'cliproxy', 'auth'), { recursive: true });
    writeFileSync(join(r.home, 'cliproxy', 'auth', 'a.json'), '{"refresh_token":"single-use"}');
    expect((await r.updater.check()).ok).toBe(true);
    expect(r.log).toEqual(SWAP);
    expect(readVersion(binOf(r))).toBe('8.1.35');
    expect(stateOf(r.home).phase).toBe('watching');
    expect(readdirSync(join(r.home, 'cliproxy', 'auth'))).toEqual(['a.json']);
    expect(readFileSync(join(r.home, 'cliproxy', 'auth', 'a.json'), 'utf8')).toBe('{"refresh_token":"single-use"}');
    expect(await r.updater.rollback()).toMatchObject({ ok: true, phase: 'rolledback' });
    expect(r.log).toEqual([...SWAP, 'rollback']);
    expect(readVersion(binOf(r))).toBe('8.1.20');
    expect(r.updater.status()).toMatchObject({ phase: 'rolledback', running: '8.1.20', canRollback: false });
    expect(readdirSync(join(r.home, 'cliproxy', 'auth'))).toEqual(['a.json']);
  });

  test('during the download and preflight the saved marker says the rename may not happen yet', async () => {
    const gh = github();
    await gh.publish('8.1.36', OLD);
    const seen: string[] = [];
    const r = await rig(gh, { install: { preflight: async () => { r.log.push('preflight'); seen.push(readFileSync(join(r.home, 'cliproxy', 'update.json'), 'utf8')); } } });
    await r.updater.check();
    r.clock.now += 10 * MINUTE + 1;
    await r.updater.check();
    expect(JSON.parse(seen[0])).toMatchObject({ phase: 'staged', swap: { tag: 'v8.1.36', mayRename: false } });
    expect(r.log).toEqual(SWAP);

    // the state cannot be saved at the last moment: no rename
    const gh2 = github();
    await gh2.publish('8.1.37', OLD);
    const stuck = await rig(gh2, { stopBeforeRename: new Error('state file locked') });
    await stuck.updater.check();
    stuck.clock.now += 10 * MINUTE + 1;
    expect((await stuck.updater.check()).message).toBe('state file locked');
    expect(stuck.log).toEqual(['preflight', 'beforeSwap']);
    expect(readdirSync(join(stuck.home, 'bin'))).toEqual(['cli-proxy-api']);
    expect(stuck.updater.status()).toMatchObject({ phase: 'failed', swap: undefined });
  });
});

describe('the 30 min watch', () => {
  async function swapped(gh: Github) {
    await gh.publish('8.1.38', OLD);
    const r = await rig(gh);
    await r.updater.check();
    r.clock.now += 10 * MINUTE + 1;
    expect((await r.updater.check()).ok).toBe(true);
    return r;
  }

  test('more than twice the baseline failure rate rolls back once, marks the tag bad and notifies', async () => {
    const gh = github();
    await gh.publish('8.1.38', OLD);
    const r = await rig(gh);
    await r.updater.check();
    r.clock.now -= 2 * HOUR;
    for (let i = 0; i < 100; i++) r.updater.observe(i !== 0, i === 0 ? 'auth_unavailable' : undefined);
    r.clock.now += 2 * HOUR + 10 * MINUTE + 1;
    expect((await r.updater.check()).ok).toBe(true);
    expect(stateOf(r.home).watch.baseline).toBe(0.01);
    for (let i = 0; i < 9; i++) r.updater.observe(true);
    // other failures do not count against the release
    r.updater.observe(false, 'model overloaded');
    expect(r.log).not.toContain('rollback');
    // 1 of 11 is five times the 1 % baseline: that alone rolls back
    r.updater.observe(false, 'unknown provider');
    // one rollback, however many failures follow while it runs
    for (let i = 0; i < 20; i++) r.updater.observe(false, 'upstream_unreachable');
    await settled();
    expect(r.log).toEqual([...SWAP, 'rollback']);
    expect(r.updater.status()).toMatchObject({ phase: 'rolledback', badTags: ['v8.1.38'], running: '8.1.20' });
    expect(r.notes.filter((n) => n.includes('rolled back'))).toHaveLength(1);
    expect((await r.updater.update('v8.1.38', true)).message).toContain('bad');
    expect(r.log.filter((x) => x === 'installed')).toHaveLength(1);
  });

  test('under twice the baseline nothing rolls back, even with several failures', async () => {
    const gh = github();
    await gh.publish('8.1.62', OLD);
    const r = await rig(gh);
    await r.updater.check();
    r.clock.now -= 2 * HOUR;
    for (let i = 0; i < 100; i++) r.updater.observe(i >= 10, i < 10 ? 'auth_unavailable' : undefined); // 10 % before
    r.clock.now += 2 * HOUR + 10 * MINUTE + 1;
    expect((await r.updater.check()).ok).toBe(true);
    for (let i = 0; i < 9; i++) r.updater.observe(true);
    for (let i = 0; i < 2; i++) r.updater.observe(false, 'http_500'); // 2 of 11 = 18 %, under twice 10 %
    await settled();
    expect(r.log).toEqual(SWAP);
    for (let i = 0; i < 3; i++) r.updater.observe(false, 'http_500'); // 5 of 14 = 36 %
    await settled();
    expect(r.log).toEqual([...SWAP, 'rollback']);
  });

  test('with a clean history the first failure rolls back; relay words for failures count', async () => {
    for (const reason of ['http_500', 'unknown_provider', 'upstream_unreachable', 'health check failed', 'auth_unavailable', 'HTTP 503 from upstream']) {
      expect(isWatchFailure(reason)).toBe(true);
      const gh = github();
      await gh.publish('8.1.39', OLD);
      const r = await rig(gh);
      await r.updater.check();
      r.clock.now += 10 * MINUTE + 1;
      await r.updater.check();
      r.updater.observe(true);
      expect(r.log).toEqual(SWAP);
      r.updater.observe(false, reason);
      await settled();
      expect(r.log).toEqual([...SWAP, 'rollback']);
      expect(r.updater.status().badTags).toEqual(['v8.1.39']);
    }
    for (const other of ['model overloaded', 'rate limited', undefined]) expect(isWatchFailure(other)).toBe(false);
  });

  test('nothing counts after the 30 min: a failure in the next minute does not roll back', async () => {
    const r = await swapped(github());
    r.clock.now += 30 * MINUTE;
    for (let i = 0; i < 20; i++) r.updater.observe(false, 'auth_unavailable');
    await settled();
    expect(r.updater.status().phase).toBe('idle');
    expect(r.log).toEqual(SWAP);
    expect(r.updater.status().badTags).toEqual([]);
  });

  test('observe() writes nothing per request, and the hour counts are pruned by time', async () => {
    const r = await swapped(github());
    const file = join(r.home, 'cliproxy', 'update.json');
    const before = statSync(file).mtimeMs;
    r.updater.observe(true); // the first outcome of an hour saves the hour before it
    const after = statSync(file).mtimeMs;
    for (let i = 0; i < 200; i++) r.updater.observe(true);
    expect(statSync(file).mtimeMs).toBe(after);
    expect(after).toBeGreaterThanOrEqual(before);
    r.clock.now += 30 * MINUTE;
    r.updater.observe(true);
    r.clock.now += HOUR;
    for (let i = 0; i < 40; i++) {
      r.updater.observe(true);
      r.clock.now += HOUR;
    }
    r.updater.observe(true);
    expect(r.log).toEqual(SWAP);
    expect(stateOf(r.home).hours.length).toBeLessThanOrEqual(26);
  });

  test('a failed post-swap probe rolls back and marks the tag bad', async () => {
    const r = await swapped(github());
    expect(await r.updater.fail('codex verify failed')).toMatchObject({ ok: true, phase: 'rolledback' });
    expect(r.log).toEqual([...SWAP, 'rollback']);
    expect(r.updater.status().badTags).toEqual(['v8.1.38']);
  });
});

describe('a crash during an update', () => {
  async function pending(gh: Github) {
    await gh.publish('8.1.40', OLD);
    const r = await rig(gh);
    await r.updater.check();
    r.clock.now += 10 * MINUTE + 1;
    return r;
  }

  test('killed while the rename could happen: recover() rolls back and marks the tag bad', async () => {
    const r = await pending(github());
    const file = join(r.home, 'cliproxy', 'update.json');
    writeFileSync(file, JSON.stringify({ ...stateOf(r.home), phase: 'swapping', swap: { tag: 'v8.1.40', mayRename: true } }));
    const dead = restarted(r, github());
    expect(dead.status().phase).toBe('swapping');
    expect(await dead.recover()).toMatchObject({ ok: true, phase: 'rolledback' });
    expect(r.log).toEqual(['rollback']);
    expect(dead.status()).toMatchObject({ phase: 'rolledback', badTags: ['v8.1.40'] });
  });

  test('killed during the download or preflight: the running program was never replaced, so nothing rolls back', async () => {
    const r = await pending(github());
    const file = join(r.home, 'cliproxy', 'update.json');
    writeFileSync(file, JSON.stringify({ ...stateOf(r.home), phase: 'staged', swap: { tag: 'v8.1.40', mayRename: false } }));
    const mid = restarted(r, github());
    expect(await mid.recover()).toBeUndefined();
    expect(r.log).toEqual([]);
    expect(mid.status()).toMatchObject({ phase: 'idle', swap: undefined, badTags: [] });
  });

  test('killed between the two reads: the second read continues after the restart', async () => {
    const gh = github();
    await gh.publish('8.1.41', OLD);
    const r = await rig(gh);
    await r.updater.check();
    const back = restarted(r, gh, () => r.clock.now + 10 * MINUTE + 1);
    await back.recover();
    expect((await back.check()).ok).toBe(true);
    expect(r.log).toEqual(['installed']);
  });
});
