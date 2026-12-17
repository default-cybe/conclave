/**
 * CLIProxyAPI self-update (docs SPEC §3). CpaUpdater reads the stable
 * releases on GitHub, picks one and reads its checksums.txt twice; the
 * manager (index.ts swapTo) does the install, the swap, the probes and the
 * rollback. The state lives in <home>/cliproxy/update.json, so a hub killed
 * mid-swap rolls back on its next start.
 *
 * Automatic installs need the Stable channel and the owner's one-time trust
 * (releases are unsigned), a release at least 24 h old, the same major
 * version, and 02:00-06:00 hub time. The Update button installs any newer
 * release that is not in badTags. KNOWN_GOOD (the old pins) is the floor.
 *
 * SwapGate sits in front of every provider call to the hub's CLIProxyAPI
 * (core providers/http.ts setFetchGate): it counts the answers still
 * streaming, holds new calls while the program is swapped, and counts
 * failures for the 30 min watch.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { CpaUpdateState } from '@conclave/core/client/index.ts';
import type { FetchGate } from '@conclave/core/providers/http.ts';
import { CLIPROXY_REPO, RELEASE_BASE, assetFor, compareVersions, newestPin, parseChecksums, type Pin, type PluginHost } from './release';

const MIN = 60_000;
const HOUR = 60 * MIN;
const CHECK_MS = 6 * HOUR;
export const MIN_AGE_MS = 24 * HOUR;
/** The two checksums reads of an automatic install are at least this far apart. */
export const READ_GAP_MS = 10 * MIN;
export const WATCH_MS = 30 * MIN;
const TAG = /^v(\d+)\.\d+\.\d+$/;
const MAX_BAD = 20;

export interface Release {
  tag: string;
  publishedAt: number;
  /** This computer's archive and its size, as GitHub lists it. */
  asset?: { name: string; size: number };
}

interface Saved {
  channel: 'stable' | 'off';
  trusted: boolean;
  badTags: string[];
  phase: CpaUpdateState['phase'];
  lastError?: string;
  lastCheck?: number;
  /** Stable releases, newest first. */
  releases: Release[];
  /** The first checksums read of a tag; verified once a second read matched. */
  sums?: { tag: string; sha256: string; at: number; verified?: boolean };
  /** Written before the program is renamed: a start that finds it rolls back. */
  swap?: { from?: string; to: string };
  watchUntil?: number;
}

export interface UpdaterOptions extends PluginHost {
  file: string;
  /** The floor (KNOWN_GOOD; tests pass their own pins). */
  known: Pin[];
  /** GitHub API root (tests serve a fake one). */
  api?: string;
  /** Release download root, for checksums.txt (tests serve a fake one). */
  base?: string;
  fetch?: typeof fetch;
  now?: () => number;
}

export const majorOf = (tag: string) => Number(TAG.exec(tag)?.[1] ?? NaN);
export const inWindow = (at: number) => {
  const h = new Date(at).getHours();
  return h >= 2 && h < 6;
};

export class CpaUpdater {
  s: Saved;
  readonly now: () => number;

  constructor(private readonly o: UpdaterOptions) {
    this.now = o.now ?? Date.now;
    let saved: Partial<Saved> = {};
    try {
      saved = JSON.parse(readFileSync(o.file, 'utf8')) as Partial<Saved>;
    } catch {
      /* first run */
    }
    this.s = { channel: 'stable', trusted: false, badTags: [], phase: 'idle', releases: [], ...saved };
  }

  save(): void {
    mkdirSync(dirname(this.o.file), { recursive: true, mode: 0o700 });
    writeFileSync(`${this.o.file}.tmp`, JSON.stringify(this.s, null, 2), { mode: 0o600 });
    renameSync(`${this.o.file}.tmp`, this.o.file);
  }

  /** Newest stable release not marked bad; `aged`: at least 24 h old. */
  newest(aged = false): Release | undefined {
    return this.s.releases.find((r) => !this.s.badTags.includes(r.tag) && (!aged || this.now() - r.publishedAt >= MIN_AGE_MS));
  }

  status(running: string | undefined, canRollback: boolean): CpaUpdateState {
    const s = this.s;
    const c = this.newest();
    const newer = c && running && compareVersions(c.tag, running) > 0 ? c : undefined;
    return {
      channel: s.channel,
      trusted: s.trusted,
      ...(running ? { running } : {}),
      ...(newer ? { candidate: { tag: newer.tag, publishedAt: newer.publishedAt, url: `https://github.com/${CLIPROXY_REPO}/releases/tag/${newer.tag}`, major: majorOf(newer.tag) !== majorOf(`v${running}`) } } : {}),
      phase: s.phase,
      badTags: s.badTags,
      ...(s.lastError ? { lastError: s.lastError } : {}),
      ...(s.lastCheck ? { lastCheck: s.lastCheck } : {}),
      canRollback,
    };
  }

  setChannel(channel: 'stable' | 'off', trust?: boolean): void {
    this.s.channel = channel;
    if (trust !== undefined) this.s.trusted = trust;
    this.save();
  }

  /** Read the release list, at most every 6 h unless forced. */
  async check(force = false): Promise<void> {
    if (!force && this.s.lastCheck && this.now() - this.s.lastCheck < CHECK_MS) return;
    const f = this.o.fetch ?? fetch;
    const res = await f(`${this.o.api ?? 'https://api.github.com'}/repos/${CLIPROXY_REPO}/releases?per_page=30`, { headers: { 'user-agent': 'conclave-hub', accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for the CLIProxyAPI releases`);
    const list = (await res.json()) as Array<{ tag_name?: unknown; published_at?: unknown; draft?: unknown; prerelease?: unknown; assets?: Array<{ name?: unknown; size?: unknown }> }>;
    const floor = newestPin(this.o.known).version;
    const out: Release[] = [];
    for (const r of Array.isArray(list) ? list : []) {
      const tag = typeof r.tag_name === 'string' ? r.tag_name : '';
      const at = Date.parse(typeof r.published_at === 'string' ? r.published_at : '');
      if (!TAG.test(tag) || r.draft || r.prerelease || !Number.isFinite(at) || compareVersions(tag, floor) < 0) continue;
      const want = assetFor(tag.slice(1), this.o.platform, this.o.arch, this.o.glibcVersion)?.name;
      const a = r.assets?.find((x) => x.name === want);
      out.push({ tag, publishedAt: at, ...(want && a && typeof a.size === 'number' && Number.isSafeInteger(a.size) ? { asset: { name: want, size: a.size } } : {}) });
    }
    this.s.releases = out.sort((a, b) => compareVersions(b.tag, a.tag));
    this.s.lastCheck = this.now();
    this.save();
  }

  /**
   * Read checksums.txt and make a pin from it. A read that differs from the
   * first read of the same tag throws. `gap`: undefined until two reads at
   * least 10 min apart matched (automatic installs); without it one read here
   * and installRelease's own read are the two.
   */
  async verify(rel: Release, gap: boolean): Promise<Pin | undefined> {
    if (!rel.asset) throw new Error(`CLIProxyAPI ${rel.tag} has no build for this computer.`);
    const s = this.s;
    const version = rel.tag.slice(1);
    const pin = (sha256: string): Pin => ({ version, tag: rel.tag, providers: newestPin(this.o.known).providers, assets: { [rel.asset!.name]: { sha256, size: rel.asset!.size } } });
    if (gap && s.sums?.tag === rel.tag && s.sums.verified) return pin(s.sums.sha256);
    const f = this.o.fetch ?? fetch;
    const res = await f(`${(this.o.base ?? RELEASE_BASE).replace(/\/+$/, '')}/${rel.tag}/checksums.txt`, { headers: { 'user-agent': 'conclave-hub' }, redirect: 'follow', signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for the checksums of CLIProxyAPI ${rel.tag}.`);
    const sha = parseChecksums((await res.text()).slice(0, 64 * 1024)).get(rel.asset.name);
    if (!sha) throw new Error(`The checksums file of CLIProxyAPI ${rel.tag} does not list ${rel.asset.name}.`);
    const known = this.o.known.find((p) => p.tag === rel.tag)?.assets[rel.asset.name];
    if (known && known.sha256 !== sha) throw new Error(`The checksums file of CLIProxyAPI ${rel.tag} does not match the one this hub checked by hand. Nothing was installed.`);
    if (s.sums?.tag === rel.tag && s.sums.sha256 !== sha) {
      s.sums = { tag: rel.tag, sha256: sha, at: this.now() };
      this.save();
      throw new Error(`The checksums file of CLIProxyAPI ${rel.tag} changed between two reads. Nothing was installed.`);
    }
    if (s.sums?.tag !== rel.tag) s.sums = { tag: rel.tag, sha256: sha, at: this.now() };
    else if (this.now() - s.sums.at >= READ_GAP_MS) s.sums.verified = true;
    this.save();
    return !gap || s.sums.verified ? pin(sha) : undefined;
  }

  /** What the night run installs now, or undefined. Throws when a check fails. */
  async due(running: string | undefined): Promise<Pin | undefined> {
    const s = this.s;
    if (s.channel !== 'stable' || !s.trusted || !running || s.phase === 'watching') return undefined;
    await this.check();
    const rel = this.newest(true);
    if (!rel || compareVersions(rel.tag, running) <= 0 || majorOf(rel.tag) !== majorOf(`v${running}`)) return undefined;
    const pin = await this.verify(rel, true);
    if (!pin) {
      s.phase = 'verifying';
      return undefined;
    }
    if (!inWindow(this.now())) {
      s.phase = 'staged';
      return undefined;
    }
    return pin;
  }

  /**
   * Why `tag` would not pass the automatic updater's gates (stable, not bad,
   * trusted, at least 24 h old, same major as `running`): an empty list when
   * it passes. Reads the release list first.
   */
  async gates(tag: string, running: string | undefined): Promise<{ publishedAt?: number; major: boolean; why: string[] }> {
    await this.check(true);
    const rel = this.s.releases.find((r) => r.tag === tag);
    const major = !!running && majorOf(tag) !== majorOf(`v${running}`);
    const why: string[] = [];
    if (!rel) why.push(`${tag} is not a stable release on GitHub`);
    if (this.s.badTags.includes(tag)) why.push(`${tag} was rolled back before`);
    if (!this.s.trusted) why.push('installing releases by itself is not turned on');
    if (rel && this.now() - rel.publishedAt < MIN_AGE_MS) why.push(`it came out less than 24 hours ago`);
    if (major) why.push(`it is a new major version (${majorOf(`v${running}`)} to ${majorOf(tag)})`);
    return { ...(rel ? { publishedAt: rel.publishedAt } : {}), major, why };
  }

  /** The Update button: `tag`, or the newest release. Throws words for the owner. */
  async manual(tag: string | undefined, running: string | undefined): Promise<Pin> {
    await this.check(true);
    const rel = tag ? this.s.releases.find((r) => r.tag === tag) : this.newest();
    if (!rel) throw new Error(tag ? `${tag} is not a stable CLIProxyAPI release.` : 'There is no CLIProxyAPI release to install.');
    if (this.s.badTags.includes(rel.tag)) throw new Error(`CLIProxyAPI ${rel.tag} was rolled back before; it is not installed again.`);
    if (running && compareVersions(rel.tag, running) <= 0) throw new Error(`CLIProxyAPI ${running} is already this version or newer.`);
    return (await this.verify(rel, false))!;
  }

  begin(from: string | undefined, to: string): void {
    this.s.swap = { ...(from ? { from } : {}), to };
    this.s.phase = 'swapping';
    this.save();
  }

  watching(): void {
    this.s.swap = undefined;
    this.s.phase = 'watching';
    this.s.lastError = undefined;
    this.s.watchUntil = this.now() + WATCH_MS;
    this.save();
  }

  /** The swap or the watch ended (staged: answers were still streaming, try again). `bad`: the tag never installs again. */
  end(phase: 'idle' | 'staged' | 'failed' | 'rolledback', error?: string, bad?: string): void {
    const s = this.s;
    if (bad && TAG.test(bad) && !s.badTags.includes(bad)) s.badTags = [...s.badTags, bad].slice(-MAX_BAD);
    s.phase = phase;
    s.lastError = error;
    s.swap = undefined;
    s.watchUntil = undefined;
    this.save();
  }
}

/**
 * Counts provider calls to CLIProxyAPI until their body ends, holds new ones
 * while the program is swapped, and counts failures: a 5xx, auth_unavailable,
 * "unknown provider" or a failed connection.
 */
export class SwapGate {
  active = 0;
  private held?: { done: Promise<void>; release: () => void };
  private hours: Array<{ at: number; bad: number; total: number }> = [];
  watch?: { bad: number; total: number; baseline: number };

  constructor(
    private readonly now: () => number,
    private readonly onBad: () => void,
  ) {}

  readonly fetch: FetchGate = async (url, init, next) => {
    while (this.held) await this.held.done;
    this.active++;
    let res: Response;
    try {
      res = await next(url, init);
    } catch (err) {
      this.active--;
      if (!init.signal?.aborted) this.note(false);
      throw err;
    }
    if (res.ok) this.note(true);
    else {
      const text = await res.clone().text().catch(() => '');
      this.note(res.status < 500 && !/auth_unavailable|unknown provider/i.test(text));
    }
    if (!res.body) {
      this.active--;
      return res;
    }
    const reader = res.body.getReader();
    let open = true;
    const end = () => {
      if (open) this.active--;
      open = false;
    };
    const body = new ReadableStream<Uint8Array>({
      async pull(c) {
        try {
          const r = await reader.read();
          if (r.done) {
            end();
            c.close();
          } else c.enqueue(r.value);
        } catch (err) {
          end();
          c.error(err);
        }
      },
      cancel(reason) {
        end();
        return reader.cancel(reason);
      },
    });
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  };

  /** Wait until no answer is streaming, up to `ms`. False when one still is. */
  async drain(ms: number): Promise<boolean> {
    const end = Date.now() + ms;
    while (this.active > 0 && Date.now() < end) await Bun.sleep(50);
    return this.active === 0;
  }

  /** New calls wait until release(), at most `ms`. */
  hold(ms: number): void {
    // a hold over a hold: the calls waiting on the first wake and wait on this one, never on a promise nobody resolves
    this.held?.release();
    let release!: () => void;
    const done = new Promise<void>((r) => (release = r));
    const timer = setTimeout(() => this.release(), ms);
    this.held = {
      done,
      release: () => {
        clearTimeout(timer);
        release();
      },
    };
  }

  release(): void {
    const h = this.held;
    this.held = undefined;
    h?.release();
  }

  /** Start counting for the watch, against the last 24 h failure rate. */
  startWatch(): void {
    const t = this.hours.reduce((n, h) => n + h.total, 0);
    this.watch = { bad: 0, total: 0, baseline: t ? this.hours.reduce((n, h) => n + h.bad, 0) / t : 0 };
  }

  /** The watch sees at least 3 failures in 10 calls, and twice the usual rate. */
  failing(): boolean {
    const w = this.watch;
    return !!w && w.total >= 10 && w.bad >= 3 && w.bad / w.total > 2 * w.baseline;
  }

  private note(ok: boolean): void {
    const at = Math.floor(this.now() / HOUR) * HOUR;
    if (this.hours.at(-1)?.at !== at) this.hours.push({ at, bad: 0, total: 0 });
    while (this.hours.length && at - this.hours[0].at >= 24 * HOUR) this.hours.shift();
    const h = this.hours.at(-1)!;
    h.total++;
    if (!ok) h.bad++;
    if (this.watch) {
      this.watch.total++;
      if (!ok) {
        this.watch.bad++;
        this.onBad();
      }
    }
  }
}
