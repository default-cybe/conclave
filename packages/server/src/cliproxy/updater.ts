/**
 * Tracks CLIProxyAPI's stable releases and swaps the binary safely.
 *
 * Releases are not signed, so a checksum only proves an intact download.
 * Before anything runs, checksums.txt is read twice at least 10 minutes
 * apart and both copies must be the same text; that survives a hub restart
 * in <home>/cliproxy/update.json. No timer is held here: the caller runs
 * check() and this module resumes from the saved state every time.
 *
 * Automatic installs need the trust opt-in, a release at least 24 h old,
 * the same major version and the local 02:00-06:00 window. A manual
 * request skips age and window and is resumed by check() on any channel
 * until it is done or the owner picks Off. The process, preflight and
 * probes belong to the callbacks; this module keeps the state and the order.
 *
 * Every state change that protects the binary (swap markers, the watch,
 * bad tags) must reach the disk before the next step, or the update stops.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CLIPROXY_REPO,
  KNOWN_GOOD,
  assetFor,
  compareVersions,
  managedPath,
  newestPin,
  parseChecksums,
  type Pin,
} from './release';

export type Channel = 'stable' | 'off';
export type Phase = 'idle' | 'verifying' | 'staged' | 'swapping' | 'watching' | 'rolledback' | 'failed';

export interface Candidate {
  tag: string;
  publishedAt: number;
  notes: string;
  /** Release archive name to its size, from the GitHub release. */
  sizes: Record<string, number>;
}

export interface UpdateState {
  channel: Channel;
  running: string;
  /** The newest release, any age: the manual button offers it. */
  candidate?: Candidate;
  /** The newest release old enough for an automatic install. */
  eligible?: Candidate;
  phase: Phase;
  badTags: string[];
  lastError?: string;
  /** The owner accepted that releases are unsigned. */
  trusted: boolean;
  lastCheck?: number;
  canRollback: boolean;
  /** A manual request that waits for its second checksums read. */
  intent?: { tag: string; at: number };
  /** The first of the two checksums reads. */
  sample?: { tag: string; sums: string; at: number };
  /** A release that passed both reads; a click inside a day need not read again. */
  verified?: { pin: Pin; at: number };
  /** An install in progress; mayRename turns true right before the binary is renamed, from and ino identify the program it replaces. */
  swap?: { tag: string; from: string; ino?: number; mayRename: boolean };
  /** Automatic installs wait until this time after an attempt that failed before the rename. */
  retryAfter?: number;
  watch?: { tag: string; startedAt: number; bad: number; total: number; baseline: number };
  /** Set when the state file could not be written or read. No update starts then. */
  storageError?: string;
  /** Request outcomes per hour, the newest last, the last 24 hours. Kept in memory between saves. */
  hours: { at: number; bad: number; total: number }[];
}

export interface UpdateResult {
  ok: boolean;
  phase: Phase;
  /** True while the second checksums read or the window is still pending. */
  pending?: boolean;
  message: string;
}

export interface UpdaterOptions {
  home: string;
  /** The version the program prints, "8.1.23". */
  running: () => string;
  /** Calls installRelease with the given beforeSwap, after preflight and a stop. */
  install: (pin: Pin, beforeSwap: () => Promise<void>) => Promise<void>;
  /** Puts the previous binary back and restarts. Safe to call when nothing was swapped. */
  rollback: () => Promise<void>;
  notify: (message: string) => void;
  fetch?: typeof fetch;
  now?: () => number;
  platform?: string;
  arch?: string;
  glibcVersion?: string | null;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SAMPLE_GAP = 10 * MINUTE;
const CHECK_EVERY = 6 * HOUR;
const RELEASE_AGE = 24 * HOUR;
const RETRY_AFTER = 6 * HOUR;
const WATCH_MS = 30 * MINUTE;
const BAD_TAGS_MAX = 20;
const RELEASES_MAX = 30;
const ASSET_MAX = 200 * 1024 * 1024;
const TAG = /^v?(\d+\.\d+\.\d+)$/;
const API = `https://api.github.com/repos/${CLIPROXY_REPO}/releases`;

/** What counts against a new release in the watch: no account, an unknown model route, a server error, a lost upstream, or a failed health check. */
export function isWatchFailure(reason?: string): boolean {
  return !!reason && /auth_unavailable|unknown[ _-]provider|(?<!\d)5\d\d(?!\d)|server error|internal|upstream_unreachable|health/i.test(reason);
}

export function inAutoWindow(now: number): boolean {
  const hour = new Date(now).getHours();
  return hour >= 2 && hour < 6;
}

/** "v8.1.23" for a tag or a version; undefined for anything that is not a plain release tag. */
export function tagOf(value: string | undefined): string | undefined {
  return value && TAG.test(value) ? `v${value.replace(/^v/, '')}` : undefined;
}

interface Release {
  tag_name?: string;
  published_at?: string;
  body?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: { name?: string; size?: number }[];
}

const versionOf = (tag: string) => tag.replace(/^v/, '');

export class CpaUpdater {
  private readonly file: string;
  private readonly now: () => number;
  private state: UpdateState;
  /** One operation that changes the binary or the state file at a time. */
  private tail: Promise<unknown> = Promise.resolve();
  /** A rollback was asked for and not finished: nothing else counts or starts. */
  private reverting = false;

  constructor(private readonly opts: UpdaterOptions) {
    this.file = join(opts.home, 'cliproxy', 'update.json');
    this.now = opts.now ?? (() => Date.now());
    this.state = this.load();
    if (this.state.storageError) this.notify(`CLIProxyAPI update state: ${this.state.storageError}. No update starts until it is saved.`);
    this.settle();
  }

  status(): UpdateState {
    this.settle();
    const s = this.state;
    s.running = this.opts.running();
    s.canRollback = this.canRollback();
    return structuredClone(s);
  }

  /** Reads GitHub at most every 6 h, then resumes a manual request, or the automatic one. Safe to call often. */
  check(): Promise<UpdateResult> {
    return this.exclusive(() => this.tick());
  }

  /**
   * Manual: any tag newer than the running one, after the two checksums reads.
   * Automatic: the eligible release, only in the window and within the same major version.
   */
  update(tag?: string, manual = false): Promise<UpdateResult> {
    return this.exclusive(() => this.run(tag, manual));
  }

  /** The manual button: puts the previous binary back. */
  rollback(bad = false, reason = 'rolled back by the owner'): Promise<UpdateResult> {
    return this.exclusive(() => this.doRollback(bad, reason));
  }

  /** A post-swap probe failed: roll back at once and never offer this tag again. */
  fail(reason: string): Promise<UpdateResult> {
    return this.rollback(true, `update failed (${reason}); rolled back`);
  }

  /** Stable tracks releases; trust is the one-time yes to unsigned releases. Off drops a pending manual request. */
  setChannel(channel: Channel, trust?: boolean): UpdateState {
    const s = this.state;
    const changed = s.channel !== channel || (!!trust && !s.trusted) || (!!s.intent && channel === 'off');
    s.channel = channel;
    if (trust) s.trusted = true;
    if (channel === 'off' && s.intent && s.phase !== 'swapping' && s.phase !== 'watching') this.clearIntent('Updates are off.');
    // a hub that never used updates keeps <home>/cliproxy absent
    if (changed) this.flush();
    return this.status();
  }

  /**
   * Call once at startup. A kill while the binary was being renamed leaves the hub between two
   * programs, and only then is the previous one put back.
   */
  recover(): Promise<UpdateResult | undefined> {
    return this.exclusive(async () => {
      this.settle();
      const s = this.state;
      if (s.swap?.mayRename) {
        if (this.neverRenamed(s.swap)) {
          this.leftAlone(s.swap);
          return undefined;
        }
        this.notify('CLIProxyAPI was interrupted during an update; rolling back.');
        return this.doRollback(true, 'interrupted during the swap; rolled back');
      }
      // stopped before the rename, or between releases: the running program was never replaced
      s.swap = undefined;
      s.running = this.opts.running();
      if (s.phase === 'swapping' || s.phase === 'staged') s.phase = 'idle';
      this.flush();
      return undefined;
    });
  }

  /** One CPA request outcome. A failing reason counts against the release being watched. Never writes to the disk. */
  observe(ok: boolean, reason?: string): void {
    this.settle();
    const s = this.state;
    const now = this.now();
    const at = Math.floor(now / HOUR) * HOUR;
    const last = s.hours.at(-1);
    const bad = !ok && isWatchFailure(reason);
    const fresh = last?.at !== at;
    if (fresh) s.hours.push({ at, bad: 0, total: 0 });
    const bucket = s.hours.at(-1)!;
    bucket.total++;
    if (bad) bucket.bad++;
    // keep the last 25 hours by time, not by count
    while (s.hours.length && now - s.hours[0].at > 25 * HOUR) s.hours.shift();
    const w = s.watch;
    if (w && s.phase === 'watching' && !this.reverting) {
      w.total++;
      if (bad) w.bad++;
      // more than twice the rate of the hours before: no floor, one failure against a clean history counts
      if (w.bad / w.total > 2 * w.baseline) {
        this.reverting = true;
        void this.exclusive(() => this.doRollback(true, `${tagOf(w.tag)} failed ${w.bad} of ${w.total} requests in 30 min; rolled back`));
      }
    }
    if (fresh) this.flush();
  }

  private async tick(): Promise<UpdateResult> {
    this.settle();
    const s = this.state;
    const last = s.lastCheck ?? 0;
    if (this.now() - last >= CHECK_EVERY) {
      try {
        const latest = await this.latest();
        s.lastCheck = this.now();
        // an empty answer is asked for again in 1 h
        if (!latest) s.lastCheck = this.now() - CHECK_EVERY + HOUR;
        this.adopt(latest, await this.list());
        this.flush();
      } catch (err) {
        s.lastCheck = this.now() - CHECK_EVERY + HOUR;
        s.lastError = `Could not read the CLIProxyAPI releases (${(err as Error).message}).`;
        this.flush();
        return { ok: false, phase: s.phase, message: s.lastError };
      }
    }
    if (s.intent) {
      if (this.now() - s.intent.at > DAY) return this.clearIntent('The manual update request was dropped after a day.');
      return this.run(s.intent.tag, true);
    }
    if (s.channel === 'off') return { ok: false, phase: s.phase, message: 'Updates are off.' };
    return this.run(undefined, false);
  }

  private async run(tag: string | undefined, manual: boolean): Promise<UpdateResult> {
    this.settle();
    const s = this.state;
    const res = (message: string, extra: Partial<UpdateResult> = {}): UpdateResult => {
      this.flush();
      return { ok: false, phase: s.phase, message, ...extra };
    };
    if (!manual) {
      if (s.channel === 'off') return res('Updates are off.');
      if (!s.trusted) return res('Automatic updates are off until you accept that CLIProxyAPI releases are not signed.');
    } else if (!s.trusted) return this.clearIntent('Install needs the one-time yes to unsigned CLIProxyAPI releases.');
    if (s.phase === 'watching') return this.clearIntent(`Still watching ${tagOf(s.watch?.tag)} for 30 min.`);
    if (this.reverting) return this.clearIntent('A rollback is running; try again after it.');

    let cand: Candidate | undefined;
    if (manual) {
      const want = tag !== undefined ? tagOf(tag) : s.intent?.tag ?? s.candidate?.tag;
      if (tag !== undefined && !tagOf(tag)) return this.clearIntent(`CLIProxyAPI ${tag} is not a release version.`);
      if (!want) return this.clearIntent('There is no CLIProxyAPI release to install.');
      if (want !== s.candidate?.tag) {
        let rel: Release | undefined;
        try {
          rel = await this.release(want);
        } catch (err) {
          return this.clearIntent(`Could not read CLIProxyAPI ${want} (${(err as Error).message}).`);
        }
        const found = rel && this.toCandidate(rel);
        if (!found) return this.clearIntent(`CLIProxyAPI ${tag ?? want} is not a published release.`);
        s.candidate = found;
      }
      cand = s.candidate;
      // asked by hand and not done yet: remember it, so check() comes back to it
      s.intent = { tag: want, at: s.intent?.tag === want ? s.intent.at : this.now() };
    } else cand = s.eligible;
    if (!cand) return res('CLIProxyAPI is up to date.');
    if (!manual && s.retryAfter && this.now() < s.retryAfter) {
      return res(`An earlier attempt to install CLIProxyAPI ${cand.tag} failed; it is tried again later. Press Update to try now.`);
    }
    if (manual) s.retryAfter = undefined;

    const target = versionOf(cand.tag);
    const floor = newestPin().version;
    if (compareVersions(target, floor) < 0) return this.clearIntent(`CLIProxyAPI ${target} is older than the last release this hub checked (${floor}).`);
    if (s.badTags.some((t) => t === cand!.tag)) return this.clearIntent(`CLIProxyAPI ${cand.tag} was marked bad earlier.`);
    const running = this.opts.running();
    s.running = running;
    if (!running || compareVersions(target, running) <= 0) return this.clearIntent(`CLIProxyAPI ${running} is current.`);
    if (!manual && this.now() - cand.publishedAt < RELEASE_AGE) return res(`CLIProxyAPI ${cand.tag} is less than 24 h old; it is installed after that.`);

    const asset = assetFor(target, this.opts.platform, this.opts.arch, this.opts.glibcVersion);
    if (!asset) return this.clearIntent('CLIProxyAPI publishes no build for this computer.');
    const known = KNOWN_GOOD.find((p) => p.tag === cand!.tag)?.assets[asset.name];

    let pin: Pin | undefined;
    // a release that passed both reads today need not be read again; installRelease reads the checksums once more
    if (s.verified?.pin.tag === cand.tag && this.now() - s.verified.at < DAY) pin = s.verified.pin;
    else {
      let text: string;
      try {
        text = await this.checksums(cand.tag);
      } catch (err) {
        return res(`Could not read the checksums of CLIProxyAPI ${cand.tag} (${(err as Error).message}).`);
      }
      const sha = parseChecksums(text).get(asset.name);
      if (!sha) return this.clearIntent(`The checksums file of CLIProxyAPI ${cand.tag} does not list ${asset.name}.`);
      // a release this hub checked by hand must still be that release
      if (known && known.sha256 !== sha) {
        const message = `The checksums file of CLIProxyAPI ${cand.tag} does not match the checksum this hub checked for it. It will not be installed.`;
        this.notify(`CLIProxyAPI ${cand.tag}: ${message}`);
        return this.markBad(cand.tag, message);
      }
      const sample = s.sample?.tag === cand.tag ? s.sample : undefined;
      if (!sample) {
        s.sample = { tag: cand.tag, sums: text, at: this.now() };
        s.phase = 'verifying';
        return res(`Read the checksums of ${cand.tag}; the second read follows in 10 min.`, { pending: true });
      }
      if (this.now() - sample.at < SAMPLE_GAP) {
        s.phase = 'verifying';
        return res(`Waiting for the second checksums read of ${cand.tag}.`, { pending: true });
      }
      if (sample.sums !== text) {
        // the release is still being built, or was replaced: start over
        s.sample = { tag: cand.tag, sums: text, at: this.now() };
        s.phase = 'verifying';
        s.lastError = `The checksums of ${cand.tag} changed between the two reads; reading again in 10 min.`;
        this.notify(`CLIProxyAPI ${cand.tag}: ${s.lastError}`);
        return res(s.lastError, { pending: true });
      }
      s.sample = undefined;
      const size = cand.sizes[asset.name];
      if (!size) return this.clearIntent(`GitHub lists no size for ${asset.name}.`);
      pin = { version: target, tag: cand.tag, providers: [], assets: { [asset.name]: { sha256: sha, size } } };
    }
    s.verified = { pin, at: this.now() };
    s.lastError = undefined;

    if (!manual) {
      if (target.split('.')[0] !== running.replace(/^v/, '').split('.')[0]) {
        s.phase = 'staged';
        return res(`CLIProxyAPI ${cand.tag} is a major version; press Update to install it.`, { pending: true });
      }
      if (!inAutoWindow(this.now())) {
        s.phase = 'staged';
        return res(`CLIProxyAPI ${cand.tag} is verified; it installs between 02:00 and 06:00.`, { pending: true });
      }
    }

    // from here the program may be replaced: the marker must be on the disk first
    s.swap = { tag: cand.tag, from: running, ino: this.inode(), mayRename: false };
    s.phase = 'staged';
    if (!this.durable()) return this.clearIntent(`CLIProxyAPI ${cand.tag} was not installed: ${s.storageError}.`);
    // the night ended while it downloaded or drained: nothing is renamed
    let late = false;
    try {
      await this.opts.install(pin, async () => {
        if (!manual && !inAutoWindow(this.now())) {
          late = true;
          throw new Error(`The 02:00-06:00 window closed; CLIProxyAPI ${cand.tag} is installed the next night.`);
        }
        // The marker is written first: throwing here stops installRelease before the rename.
        this.persist({ ...s, swap: { ...s.swap!, mayRename: true }, phase: 'swapping' });
        s.swap = { ...s.swap!, mayRename: true };
        s.phase = 'swapping';
        delete s.storageError;
      });
    } catch (err) {
      s.lastError = (err as Error).message;
      if (!s.swap?.mayRename) {
        s.swap = undefined;
        if (late) {
          s.phase = 'staged';
          return res(s.lastError, { pending: true });
        }
        // not this release's fault: no bad tag, and not every minute from now
        s.phase = 'failed';
        s.retryAfter = this.now() + RETRY_AFTER;
        this.notify(`CLIProxyAPI ${cand.tag} was not installed: ${s.lastError}`);
        return this.clearIntent(s.lastError);
      }
      if (this.neverRenamed(s.swap)) return this.leftAlone(s.swap);
      this.notify(`CLIProxyAPI ${cand.tag} did not start: ${s.lastError}`);
      return this.doRollback(true, `did not start (${s.lastError}); rolled back`);
    }
    s.running = this.opts.running() || target;
    s.phase = 'watching';
    s.swap = undefined;
    // the rate the hours before this one failed at; this hour may hold outcomes from before the swap
    const prior = s.hours.filter((h) => h.at < Math.floor(this.now() / HOUR) * HOUR);
    s.watch = { tag: target, startedAt: this.now(), bad: 0, total: 0, baseline: prior.reduce((n, h) => n + h.bad, 0) / Math.max(prior.reduce((n, h) => n + h.total, 0), 1) };
    if (!this.durable()) {
      // the swap is on the disk but the watch is not: a restart could not tell what is running
      this.notify(`CLIProxyAPI ${cand.tag} is installed but its state could not be saved; rolling back.`);
      return this.doRollback(false, `installed, but the update state could not be saved; rolled back`);
    }
    s.intent = undefined;
    this.flush();
    this.notify(`CLIProxyAPI ${s.running} is installed and watched for 30 min.`);
    return { ok: true, phase: s.phase, message: `CLIProxyAPI ${s.running} is installed and watched for 30 min.` };
  }

  /**
   * True when the program in place was never replaced. installRelease renames the program to .prev before it
   * moves .new into place, so both together mean the rename did not start. Otherwise the file at `final` is
   * still the very one the swap started from (same inode; a rename always puts another file there). The
   * receipt proves nothing: it is written after the rename, and a kill in between leaves the new program.
   * Then .prev is an older release, and a rollback would be a downgrade.
   */
  private neverRenamed(swap: NonNullable<UpdateState['swap']>): boolean {
    const final = managedPath(this.opts.home, this.opts.platform);
    if (!existsSync(final)) return false;
    if (existsSync(`${final}.new`)) return true;
    return !!swap.ino && statSync(final).ino === swap.ino;
  }

  /** The inode of the running program, when the file system gives one. */
  private inode(): number | undefined {
    try {
      const ino = statSync(managedPath(this.opts.home, this.opts.platform)).ino;
      return ino > 0 ? ino : undefined;
    } catch {
      return undefined;
    }
  }

  /** The swap stopped before the rename: drop the download, keep the program, its .prev and the config as they are. */
  private leftAlone(swap: NonNullable<UpdateState['swap']>): UpdateResult {
    const s = this.state;
    rmSync(`${managedPath(this.opts.home, this.opts.platform)}.new`, { force: true });
    s.swap = undefined;
    s.phase = s.phase === 'swapping' ? 'idle' : s.phase;
    const message = `CLIProxyAPI ${swap.tag} was not swapped in: the running program and its settings were left as they were.`;
    this.notify(message);
    s.lastError = message;
    this.flush();
    return { ok: false, phase: s.phase, message };
  }

  private async doRollback(bad: boolean, reason: string): Promise<UpdateResult> {
    const s = this.state;
    this.reverting = true;
    const tag = tagOf(s.swap?.tag ?? s.watch?.tag);
    try {
      await this.opts.rollback();
    } catch (err) {
      s.phase = 'failed';
      s.lastError = `The rollback did not finish (${(err as Error).message}).`;
      this.reverting = false;
      this.flush();
      this.notify(`CLIProxyAPI update ${s.lastError}`);
      return { ok: false, phase: s.phase, message: s.lastError };
    }
    if (bad && tag) this.markBad(tag, reason);
    s.phase = 'rolledback';
    s.watch = undefined;
    s.swap = undefined;
    s.intent = undefined;
    s.running = this.opts.running();
    s.lastError = reason;
    this.reverting = false;
    this.flush();
    this.notify(`CLIProxyAPI ${reason}: running ${s.running || 'an unknown version'}.`);
    return { ok: true, phase: s.phase, message: reason };
  }

  private clearIntent(message: string): UpdateResult {
    this.state.intent = undefined;
    this.flush();
    return { ok: false, phase: this.state.phase, message };
  }

  private markBad(tag: string, message: string): UpdateResult {
    const s = this.state;
    const bad = s.badTags.filter((t) => t !== tag);
    bad.push(tag);
    s.badTags = bad.slice(-BAD_TAGS_MAX);
    if (s.candidate?.tag === tag) s.candidate = undefined;
    if (s.eligible?.tag === tag) s.eligible = undefined;
    return this.clearIntent(message);
  }

  /** The newest release is the manual candidate; the automatic one is the newest release that is old enough and not bad. */
  private adopt(latest: Release | undefined, list: Release[]): void {
    const s = this.state;
    const seen = new Map<string, Candidate>();
    for (const rel of list) {
      const c = this.toCandidate(rel);
      if (c) seen.set(c.tag, c);
    }
    if (latest) {
      const c = this.toCandidate(latest);
      if (c) seen.set(c.tag, c);
    }
    const all = [...seen.values()].sort((a, b) => compareVersions(versionOf(b.tag), versionOf(a.tag)));
    const good = all.filter((c) => !s.badTags.includes(c.tag));
    const old = good.find((c) => this.now() - c.publishedAt >= RELEASE_AGE);
    // another release than the one being read about: its first checksums read no longer counts
    const focus = s.intent?.tag ?? old?.tag ?? good[0]?.tag;
    if (s.sample && s.sample.tag !== focus) {
      s.sample = undefined;
      if (s.phase === 'verifying' || s.phase === 'failed') s.phase = 'idle';
    }
    s.candidate = good[0];
    s.eligible = old;
  }

  /** A published, plain-versioned release with a safe size for every asset. Anything else is ignored. */
  private toCandidate(rel: Release): Candidate | undefined {
    const tag = tagOf(rel.tag_name);
    const at = Date.parse(rel.published_at ?? '');
    if (!tag || rel.draft || rel.prerelease || !Number.isFinite(at)) return undefined;
    const sizes: Record<string, number> = {};
    for (const a of rel.assets ?? []) {
      // archive names only: no slashes or dots at the start, so they can never leave the download folder
      if (a.name && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(a.name) && typeof a.size === 'number' && Number.isSafeInteger(a.size) && a.size > 0 && a.size <= ASSET_MAX) sizes[a.name] = a.size;
    }
    return { tag, publishedAt: at, notes: (rel.body ?? '').slice(0, 4000), sizes };
  }

  /** Ends a finished watch. Does not write unless something changed. */
  private settle(): void {
    const s = this.state;
    const w = s.watch;
    if (w && s.phase === 'watching' && !this.reverting && this.now() - w.startedAt >= WATCH_MS) {
      s.phase = 'idle';
      s.watch = undefined;
      this.flush();
      this.notify(`The 30 min watch of CLIProxyAPI ${this.opts.running()} is over: ${w.bad} of ${w.total} requests failed.`);
    }
  }

  private async get(url: string): Promise<unknown> {
    const f = this.opts.fetch ?? fetch;
    const res = await f(url, { headers: { 'user-agent': 'conclave-hub', accept: 'application/vnd.github+json' }, redirect: 'follow', signal: AbortSignal.timeout(30_000) });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  }

  /** `/releases/tags/<tag>`; the tag is a plain version, so it cannot carry a path or a query. */
  private async release(tag: string): Promise<Release | undefined> {
    const safe = tagOf(tag);
    if (!safe) return undefined;
    return (await this.get(`${API}/tags/${safe}`)) as Release | undefined;
  }

  private async latest(): Promise<Release | undefined> {
    return (await this.get(`${API}/latest`)) as Release | undefined;
  }

  private async list(): Promise<Release[]> {
    const out = (await this.get(`${API}?per_page=${RELEASES_MAX}`)) as unknown;
    return Array.isArray(out) ? (out as Release[]) : [];
  }

  private async checksums(tag: string): Promise<string> {
    const f = this.opts.fetch ?? fetch;
    const safe = tagOf(tag);
    if (!safe) throw new Error('not a release tag');
    const res = await f(`https://github.com/${CLIPROXY_REPO}/releases/download/${safe}/checksums.txt`, { headers: { 'user-agent': 'conclave-hub' }, redirect: 'follow', signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > 64 * 1024) throw new Error('too large');
    return text;
  }

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.tail.then(fn, fn);
    this.tail = run.catch(() => {});
    return run;
  }

  private canRollback(): boolean {
    return existsSync(`${managedPath(this.opts.home, this.opts.platform)}.prev`);
  }

  /** Writes the state, or throws. A failed write is recorded and said once. */
  private save(): void {
    this.persist(this.state);
  }

  /** Writes `next` before it becomes the state, so a marker is on the disk before the step it guards. */
  private persist(next: UpdateState): void {
    next.canRollback = this.canRollback();
    const tmp = `${this.file}.tmp`;
    mkdirSync(join(this.opts.home, 'cliproxy'), { recursive: true });
    writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
    renameSync(tmp, this.file);
    delete next.storageError;
  }

  /** Writes the state when it can; a failed write is recorded in storageError. */
  private flush(): void {
    if (!this.durable()) {
      /* the reason is in storageError and was said once */
    }
  }

  /** True when the state is on the disk. The caller must not swap a binary when this is false. */
  private durable(): boolean {
    try {
      this.save();
      return true;
    } catch (err) {
      const s = this.state;
      if (!s.storageError) this.notify(`CLIProxyAPI update state could not be saved (${(err as Error).message}). No update starts until it can be.`);
      s.storageError = `The update state could not be saved (${(err as Error).message}).`;
      s.lastError = s.storageError;
      return false;
    }
  }

  private notify(message: string): void {
    try {
      this.opts.notify(message);
    } catch {
      /* a failed notification must not stop an update */
    }
  }

  private load(): UpdateState {
    const base: UpdateState = { channel: 'off', running: this.opts.running(), phase: 'idle', badTags: [], trusted: false, canRollback: false, hours: [] };
    let text: string;
    try {
      text = readFileSync(this.file, 'utf8');
    } catch (err) {
      if ((err as { code?: string }).code === 'ENOENT') return base;
      return { ...base, storageError: `The update state could not be read (${(err as Error).message}).` };
    }
    try {
      const saved = JSON.parse(text) as Partial<UpdateState>;
      const badTags = Array.isArray(saved.badTags) ? saved.badTags.filter((t) => typeof t === 'string' && t) : [];
      return { ...base, ...saved, badTags, hours: Array.isArray(saved.hours) ? saved.hours.slice(-24) : [] };
    } catch (err) {
      return { ...base, storageError: `The update state could not be read (${(err as Error).message}).` };
    }
  }
}
