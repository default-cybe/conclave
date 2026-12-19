/**
 * Live progress of a download, copy or install run by Bash (#571, adaptive-ui
 * IDEAS.md A): what the command's own output says, parsed once on the hub from
 * the streamed output, before any truncation. Command-aware: curl's meter,
 * wget's dots or bar, git clone's phases, rsync and scp meters, apt, bun, npm,
 * pip and cargo stages. Only amounts the tool printed; never a guess from time,
 * never a total made up from a percent. A recognized command with nothing to
 * parse still gets a snapshot with no items: the apps show it indeterminate.
 */
import type { TransferItem, TransferSnapshot } from '../types';
import { parseCommand } from './bash-rules';

type Kind = 'curl' | 'wget' | 'gh' | 'git' | 'cp' | 'rsync' | 'scp' | 'apt' | 'bun' | 'npm' | 'pip' | 'cargo';

export interface TransferCommand {
  verb: string;
  kinds: Kind[];
  label?: string;
}

const PREFIX = new Set(['sudo', 'env', 'time', 'nohup', 'nice', 'command', 'exec', 'doas']);
const base = (p: string) => p.replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop() || undefined;
const flags = (w: string[]) => w.filter((x) => !x.startsWith('-'));
/** A name fit to show: no user, password, host, query or control characters. A URL gives only its path's last part, or nothing. */
const safe = (s: string | undefined) => {
  if (!s) return undefined;
  let path: string;
  if (/^[a-z][\w+.-]*:\/\//i.test(s)) {
    try {
      path = new URL(s).pathname;
    } catch {
      return undefined;
    }
  } else path = s.replace(/^[^@/\s]+@/, '').replace(/^[\w.-]+:(?!\/\/)/, '');
  const v = base(path)?.replace(/[\x00-\x1f\x7f]/g, '');
  return v && v !== '-' ? v.slice(0, 120) : undefined;
};
/** The value after a flag: `-o x`, `--output x`, `--output=x`, or a short cluster ending in the flag (`-sLo x`). */
function opt(w: string[], short: string | undefined, long: string): string | undefined {
  for (let i = 0; i < w.length; i++) {
    const x = w[i];
    if (x === long || (short && (x === `-${short}` || new RegExp(`^-[A-Za-z]*${short}$`).test(x)))) return w[i + 1];
    if (x.startsWith(`${long}=`)) return x.slice(long.length + 1);
  }
  return undefined;
}
const urlName = (w: string[]) => {
  const u = w.find((x) => /^https?:\/\//.test(x));
  const n = u ? safe(u) : undefined;
  return n && /\.\w{1,8}$/.test(n) ? n : undefined;
};
// a rejected first name is never put back from the raw words
const many = (names: string[]) => {
  const first = safe(names[0]);
  return first && names.length > 1 ? `${first} +${names.length - 1}` : first;
};

/** One simple command's words (after env assignments, sudo, env...) as a transfer, or undefined. */
function classify(words: string[]): TransferCommand | undefined {
  let w = words;
  while (w.length && (PREFIX.has(base(w[0]) ?? '') || /^[A-Za-z_]\w*=/.test(w[0]) || (w[0].startsWith('-') && w !== words))) {
    // sudo -u user: the flag's value is not the command
    if (w[0] === '-u' || w[0] === '-g') w = w.slice(1);
    w = w.slice(1);
  }
  const exe = base(w[0] ?? '');
  const args = w.slice(1);
  const sub = flags(args)[0];
  switch (exe) {
    case 'curl': {
      if (args.some((a) => a === '-I' || a === '--head' || /^-[A-Za-z]*I[A-Za-z]*$/.test(a))) return undefined;
      const out = opt(args, 'o', '--output');
      return { verb: 'Downloading', kinds: ['curl'], label: (out && out !== '-' ? safe(out) : undefined) ?? urlName(args) };
    }
    case 'wget':
      return { verb: 'Downloading', kinds: ['wget'], label: safe(opt(args, 'O', '--output-document')) ?? urlName(args) };
    case 'gh': {
      if (args[0] !== 'release' || args[1] !== 'download') return undefined;
      const pat = opt(args, 'p', '--pattern');
      const tag = flags(args.slice(2))[0];
      return { verb: 'Downloading', kinds: ['gh'], label: (pat && !/[*?[]/.test(pat) ? safe(pat) : undefined) ?? safe(opt(args, 'O', '--output')) ?? (tag ? `release ${tag}` : 'release assets') };
    }
    case 'git': {
      if (sub !== 'clone') return undefined;
      const rest = flags(args.slice(args.indexOf('clone') + 1));
      return { verb: 'Cloning', kinds: ['git'], label: safe(rest[1]) ?? safe(rest[0])?.replace(/\.git$/, '') };
    }
    case 'cp':
    case 'rsync':
    case 'scp': {
      const ops = flags(args);
      if (ops.length < 2) return undefined;
      const src = ops.slice(0, -1);
      return { verb: 'Copying', kinds: [exe], label: src.length > 1 ? `${src.length} files` : safe(src[0]) };
    }
    case 'apt':
    case 'apt-get': {
      if (!['install', 'reinstall', 'upgrade', 'full-upgrade', 'dist-upgrade', 'download'].includes(sub ?? '')) return undefined;
      return { verb: sub === 'download' ? 'Downloading' : 'Installing', kinds: ['apt'], label: many(flags(args).slice(1)) };
    }
    case 'bun':
    case 'npm': {
      const ok = exe === 'bun' ? ['install', 'add', 'i'] : ['install', 'i', 'ci', 'add'];
      if (!ok.includes(args[0] ?? '')) return undefined;
      return { verb: 'Installing', kinds: [exe], label: many(flags(args).slice(1)) };
    }
    case 'pip':
    case 'pip3':
      return sub === 'install' ? { verb: 'Installing', kinds: ['pip'], label: many(flags(args).slice(1)) } : undefined;
    case 'python':
    case 'python3': {
      const m = args.indexOf('-m');
      if (m === -1 || !['pip', 'pip3'].includes(args[m + 1] ?? '') || args[m + 2] !== 'install') return undefined;
      return { verb: 'Installing', kinds: ['pip'], label: many(flags(args.slice(m + 3))) };
    }
    case 'cargo':
      return sub === 'install' ? { verb: 'Installing', kinds: ['cargo'], label: many(flags(args).slice(1)) } : undefined;
    default:
      return undefined;
  }
}

/** The transfer a Bash command runs, read from its words without running anything; undefined for anything else (echo 'git clone', curl -I, npm run install-docs). */
export function transferCommand(command: string): TransferCommand | undefined {
  const found = parseCommand(command).segments.map(classify).filter((x): x is TransferCommand => !!x);
  if (!found.length) return undefined;
  if (found.length === 1) return found[0];
  return { verb: found[0].verb, kinds: [...new Set(found.flatMap((f) => f.kinds))] };
}

// --- amounts ---------------------------------------------------------------

const BIN: Record<string, number> = { '': 1, b: 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3, t: 1024 ** 4, p: 1024 ** 5 };
const UNITS: Record<string, number> = { b: 1, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12, kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3, tib: 1024 ** 4 };
const n = (s: string) => parseFloat(s.replace(/,/g, ''));
/** curl's, wget's and scp's compact sizes: 28.6M, 1150k, 318MB (1024 based). */
const binSize = (v: string, suffix = '') => n(v) * (BIN[suffix.charAt(0).toLowerCase()] ?? NaN);
/** Labelled units: kB, MB (1000), KiB, MiB (1024). */
const unitSize = (v: string, unit: string) => n(v) * (UNITS[unit.toLowerCase()] ?? NaN);
/** 0:00:27, 00:15, 1:02 */
const clock = (s: string) => {
  const p = s.split(':').map(Number);
  return p.some((x) => !Number.isFinite(x)) ? undefined : p.reduce((a, b) => a * 60 + b, 0);
};
/** wget's 8s, 1m2s, 1h4m */
const wgetEta = (s: string) => {
  const m = /^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(s);
  return m && s ? (+(m[1] ?? 0) * 86400 + +(m[2] ?? 0) * 3600 + +(m[3] ?? 0) * 60 + +(m[4] ?? 0)) : undefined;
};
const finite = (x: number | undefined) => (x !== undefined && Number.isFinite(x) && x >= 0 ? x : undefined);

// --- lines -----------------------------------------------------------------

// curl: % Total % Received % Xferd Dload Upload Total Spent Left Speed
const CURL = /^\s*(\d{1,3})\s+([\d.]+)([kMGTP]?)\s+(\d{1,3})\s+([\d.]+)([kMGTP]?)\s+\d{1,3}\s+[\d.]+[kMGTP]?\s+([\d.]+)([kMGTP]?)\s+[\d.]+[kMGTP]?\s+(\S+)\s+(\S+)\s+(\S+)\s+([\d.]+)([kMGTP]?)\s*$/;
const WGET_DOTS = /^\s*(\d+)K ((?:[. ]+?))\s+(\d{1,3})%\s+([\d.]+)([KMG]?)(?:\s+(\S+))?\s*$/;
const WGET_BAR = /^(.*?)\s+(\d{1,3})%\[[^\]]*\]\s+([\d.,]+)([KMGT]?)\s+([\d.,]+)([KMG]?)B\/s(?:\s+eta\s+([\dhms ]+?))?\s*$/;
const GIT = /^(?:remote:\s*)?(Counting objects|Compressing objects|Receiving objects|Resolving deltas|Updating files|Checking out files):\s+(\d{1,3})% \((\d+)\/(\d+)\)(?:,\s*([\d.]+) (KiB|MiB|GiB|bytes)(?:\s*\|\s*([\d.]+) (KiB|MiB|GiB|bytes)\/s)?)?/;
const RSYNC = /^\s*([\d,]+)\s+(\d{1,3})%\s+([\d.]+)([kMG]?B)\/s\s+(\d+:\d{2}(?::\d{2})?)(\s+\(xfr#.*)?\s*$/;
const SCP = /^(\S.*?)\s+(\d{1,3})%\s+([\d.]+)([KMGT]?B)\s+([\d.]+)([KMGT]?B)\/s\s+(\S+)(\s+ETA)?\s*$/;
// the prefix is bar glyphs only, so it never eats the amount's own digits
const PIP_BAR = /^[\s━╸╺╾╼─|#=>-]*([\d.]+)\/([\d.]+)\s+(kB|MB|GB)\s+([\d.]+)\s+(kB|MB|GB)\/s\s+eta\s+([\d:]+)/;
const PAIR = /(?:^|\s)([\d.]+)\s*(KiB|MiB|GiB|kB|MB|GB|B)?\s*\/\s*([\d.]+)\s*(KiB|MiB|GiB|kB|MB|GB|B)\b/;

const MAX_LINE = 4096;
/** Items a snapshot keeps: the newest, so a large recursive wget stays a fixed cost per line and per flush. */
export const MAX_ITEMS = 20;

const sameItem = (a: TransferItem | undefined, b: TransferItem) => {
  if (!a) return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => (a as unknown as Record<string, unknown>)[k] === (b as unknown as Record<string, unknown>)[k]);
};
/** CSI, OSC and other escape sequences, then the remaining control characters (tabs stay). */
const strip = (s: string) =>
  s
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b./g, '')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');

/**
 * One Bash call's transfer state: feed it the streamed output, read the
 * snapshot. A line counts once it ends (CR, LF or CRLF: curl and git redraw
 * with CR), so a chunk split mid-number or mid-escape is read whole later;
 * end() reads the last unterminated line.
 */
export class TransferParser {
  private part = '';
  private items = new Map<string, TransferItem>();
  /** wget's Length before its Saving to; pip's and rsync's current file; apt's package count. */
  private pending: { total?: number; name?: string; aptTotal?: number; aptDone: number } = { aptDone: 0 };
  private revision = 0;
  private dirty = false;
  /** wget: the file being saved now, and how many it saved so far. */
  private wgetId?: string;
  private files = 0;

  constructor(
    readonly cmd: TransferCommand,
    readonly startedAt = Date.now(),
  ) {}

  /** A parser for this command, or undefined when it runs no transfer. */
  static for(command: string, now = Date.now()): TransferParser | undefined {
    const c = transferCommand(command);
    return c ? new TransferParser(c, now) : undefined;
  }

  /** Read a chunk; true when the snapshot changed. */
  feed(chunk: string): boolean {
    const text = this.part + chunk;
    const lines = text.split(/\r\n|\r|\n/);
    this.part = lines.pop() ?? '';
    // a line that never ends (a binary payload) is dropped, not kept growing
    if (this.part.length > MAX_LINE) this.part = '';
    for (const l of lines) if (l.length <= MAX_LINE) this.line(strip(l));
    return this.changed();
  }

  /** The command ended: its last unterminated line counts. True when the snapshot changed. */
  end(): boolean {
    if (this.part && this.part.length <= MAX_LINE) this.line(strip(this.part));
    this.part = '';
    return this.changed();
  }

  snapshot(): TransferSnapshot {
    return { verb: this.cmd.verb, ...(this.cmd.label ? { label: this.cmd.label } : {}), startedAt: this.startedAt, revision: this.revision, items: [...this.items.values()] };
  }

  private changed(): boolean {
    if (!this.dirty) return false;
    this.dirty = false;
    this.revision++;
    return true;
  }

  /** Replace an item's measurements; a new phase or a counter that went back drops the old rate and ETA. */
  private set(id: string, next: Omit<TransferItem, 'id' | 'verb'>): void {
    const clean: TransferItem = { id, verb: this.cmd.verb };
    for (const [k, v] of Object.entries(next)) if (v !== undefined && !(typeof v === 'number' && !Number.isFinite(v))) (clean as unknown as Record<string, unknown>)[k] = v;
    if (clean.done !== undefined && clean.total !== undefined && !(clean.total > 0 && clean.done <= clean.total)) {
      delete clean.total;
    }
    if (sameItem(this.items.get(id), clean)) return;
    this.dirty = true;
    this.items.set(id, clean);
    // shortcut: finished files past MAX_ITEMS are forgotten, oldest first; a total count would need its own field
    if (this.items.size > MAX_ITEMS) this.items.delete(this.items.keys().next().value as string);
  }

  private line(l: string): void {
    if (!l.trim()) return;
    for (const k of this.cmd.kinds) this[k](l);
  }

  private curl(l: string): void {
    const m = CURL.exec(l);
    if (!m) return;
    const total = binSize(m[2], m[3]);
    const done = binSize(m[5], m[6]);
    const left = clock(m[11]);
    this.set('curl', {
      name: this.cmd.label,
      unit: 'bytes',
      done,
      // a zero total is a size the server never stated
      total: total > 0 ? total : undefined,
      ratePerSec: finite(binSize(m[12], m[13])),
      etaSec: total > 0 && done < total ? finite(left) : undefined,
    });
  }

  private wget(l: string): void {
    const len = /^Length:\s+([\d,]+)/.exec(l);
    if (len) this.pending.total = n(len[1]);
    else if (/^Length:/.test(l)) this.pending.total = undefined;
    const save = /^Saving to:\s*['"‘“]?(.+?)['"’”]?\s*$/.exec(l);
    if (save) {
      this.pending.name = safe(save[1]);
      this.wgetId = `wget:${this.files++}`;
      this.set(this.wgetId, { name: this.pending.name, unit: 'bytes', done: 0, total: this.pending.total });
      return;
    }
    const id = this.wgetId ?? 'wget:0';
    const prev = this.items.get(id);
    const d = WGET_DOTS.exec(l);
    if (d) {
      // the row's offset is where it began: its end adds the dots (1K each, wget's default style)
      const done = (n(d[1]) + d[2].replace(/ /g, '').length) * 1024;
      const total = prev?.total ?? this.pending.total;
      const eta = d[6] && !d[6].startsWith('=') ? wgetEta(d[6]) : undefined;
      this.set(id, { name: prev?.name ?? this.pending.name ?? this.cmd.label, unit: 'bytes', done: total ? Math.min(done, total) : done, total, percent: +d[3], ratePerSec: finite(binSize(d[4], d[5])), etaSec: eta });
      return;
    }
    const b = WGET_BAR.exec(l);
    if (b) {
      const total = prev?.total ?? this.pending.total;
      const done = binSize(b[3], b[4]);
      this.set(id, { name: prev?.name ?? safe(b[1].trim()) ?? this.cmd.label, unit: 'bytes', done: total ? Math.min(done, total) : done, total, percent: +b[2], ratePerSec: finite(binSize(b[5], b[6])), etaSec: b[7] ? wgetEta(b[7].replace(/\s/g, '')) : undefined });
      return;
    }
    const saved = /saved \[(\d+)(?:\/(\d+))?\]/.exec(l);
    if (saved && prev) this.set(id, { ...prev, done: +saved[1], total: saved[2] ? +saved[2] : prev.total, ratePerSec: undefined, etaSec: undefined });
  }

  private gh(l: string): void {
    this.pair('gh', l);
  }

  private git(l: string): void {
    const m = GIT.exec(l);
    if (!m) return;
    const prev = this.items.get('git');
    const phase = m[1];
    const bytes = m[5] ? unitSize(m[5], m[6] === 'bytes' ? 'b' : m[6]) : phase === prev?.phase ? prev?.bytes : undefined;
    this.set('git', {
      name: this.cmd.label,
      phase,
      unit: 'objects',
      done: +m[3],
      total: +m[4],
      bytes,
      ratePerSec: m[7] ? finite(unitSize(m[7], m[8] === 'bytes' ? 'b' : m[8])) : undefined,
    });
  }

  private cp(_l: string): void {
    /* plain cp prints nothing to measure: the row stays indeterminate */
  }

  private rsync(l: string): void {
    const m = RSYNC.exec(l);
    if (!m) {
      // --progress names each file on its own line before its meter
      if (!/^(sending|receiving|sent|total|building|created|deleting)\b/i.test(l) && !/^\s/.test(l) && l.length < 300) this.pending.name = safe(l.trim());
      return;
    }
    const finished = !!m[6];
    const pct = +m[2];
    const v = { name: this.pending.name ?? this.cmd.label, unit: 'bytes' as const, done: n(m[1]), percent: pct, ratePerSec: finite(unitSize(m[3], m[4])), etaSec: finished ? undefined : clock(m[5]) };
    // shortcut: the bytes so far are known, the total is not printed; the percent stays the tool's own word
    this.set('rsync', v);
  }

  private scp(l: string): void {
    const m = SCP.exec(l);
    if (!m) return;
    this.set('scp', { name: safe(m[1].trim()) ?? this.cmd.label, unit: 'bytes', done: binSize(m[3], m[4].replace(/B$/, '')), percent: +m[2], ratePerSec: finite(binSize(m[5], m[6].replace(/B$/, ''))), etaSec: m[8] ? clock(m[7]) : undefined });
  }

  private apt(l: string): void {
    const plan = /^(\d+) upgraded, (\d+) newly installed/.exec(l);
    if (plan) {
      this.pending.aptTotal = +plan[1] + +plan[2];
      return;
    }
    const get = /^Get:\d+\s+(.*)\[([\d.,]+ [kMG]?B)\]\s*$/.exec(l);
    if (get) {
      const t = get[1].trim().split(/\s+/);
      this.set('apt', { name: safe(t[t.length - 3]) ?? this.cmd.label, phase: 'Fetching' });
      return;
    }
    const step = /^(Unpacking|Setting up|Preparing to unpack|Selecting previously unselected package)\s+(\S+)/.exec(l);
    if (step) {
      const phase = step[1] === 'Setting up' ? 'Setting up' : 'Unpacking';
      if (phase === 'Setting up') this.pending.aptDone++;
      const name = safe(step[2].replace(/^\.\/|_.*$|:.*$/g, ''));
      const counted = phase === 'Setting up' && this.pending.aptTotal ? { unit: 'packages' as const, done: Math.min(this.pending.aptDone, this.pending.aptTotal), total: this.pending.aptTotal } : {};
      this.set('apt', { name, phase, ...counted });
      return;
    }
    const pr = /^Progress: \[\s*(\d{1,3})%\]/.exec(l);
    if (pr) {
      const prev = this.items.get('apt');
      this.set('apt', { ...prev, percent: +pr[1] });
    }
  }

  private bun(l: string): void {
    const m = /^\W*(Resolving|Downloading|Extracting|Linking|Installing)\b[^[]*(?:\[(\d+)\/(\d+)\])?/.exec(l);
    if (m) this.set('bun', { name: this.cmd.label, phase: m[1], ...(m[2] ? { unit: 'packages' as const, done: +m[2], total: +m[3] } : {}) });
  }

  private npm(l: string): void {
    // without a terminal npm prints only what --loglevel http (or verbose) asks for: each fetch, then its summary; never a live total
    const fetch = /^npm (?:http|verb) (?:fetch GET \d+|cache \S*?@)\s*(https?:\/\/\S+)/.exec(l);
    if (fetch) {
      this.set('npm', { name: safe(fetch[1]) ?? this.cmd.label, phase: 'Fetching' });
      return;
    }
    const sum = /^(added|changed|removed) (\d+) packages?\b/.exec(l);
    if (sum) this.set('npm', { name: this.cmd.label, phase: sum[1].replace(/^./, (c) => c.toUpperCase()), unit: 'packages', done: +sum[2] });
  }

  private pip(l: string): void {
    const dl = /^\s*Downloading\s+(\S+)/.exec(l);
    if (dl) {
      // a new wheel: its own meter, the last one's numbers do not carry over
      this.set('pip', { name: safe(dl[1]), phase: 'Downloading' });
      return;
    }
    const col = /^Collecting\s+(\S+)/.exec(l);
    if (col) {
      this.set('pip', { name: safe(col[1]), phase: 'Collecting' });
      return;
    }
    const bar = PIP_BAR.exec(l);
    if (bar) {
      const prev = this.items.get('pip');
      this.set('pip', { name: prev?.name ?? this.cmd.label, phase: 'Downloading', unit: 'bytes', done: unitSize(bar[1], bar[3]), total: unitSize(bar[2], bar[3]), ratePerSec: finite(unitSize(bar[4], bar[5])), etaSec: clock(bar[6]) });
      return;
    }
    const st = /^(Building wheels? for collected packages|Installing collected packages):\s*(.*)$/.exec(l);
    if (st) this.set('pip', { name: many(st[2].split(/,\s*/).filter(Boolean)) ?? this.cmd.label, phase: st[1].startsWith('Building') ? 'Building' : 'Installing' });
  }

  private cargo(l: string): void {
    const build = /^\s*Building \[[^\]]*\]\s+(\d+)\/(\d+):?\s*([\w-]+)?/.exec(l);
    if (build) {
      this.set('cargo', { name: build[3] ?? this.items.get('cargo')?.name, phase: 'Compiling', unit: 'units', done: +build[1], total: +build[2] });
      return;
    }
    const m = /^\s*(Updating|Downloaded|Downloading|Compiling|Installing|Installed|Finished)\s+(\S+)/.exec(l);
    if (!m) return;
    const phase = m[1] === 'Downloaded' || m[1] === 'Downloading' || m[1] === 'Updating' ? 'Downloading' : m[1] === 'Compiling' ? 'Compiling' : 'Installing';
    const prev = this.items.get('cargo');
    // a build counter only holds within the build
    const keep = phase === 'Compiling' && prev?.unit === 'units' ? { unit: prev.unit, done: prev.done, total: prev.total } : {};
    this.set('cargo', { name: m[1] === 'Updating' || m[1] === 'Finished' ? (prev?.name ?? this.cmd.label) : safe(m[2]), phase, ...keep });
  }

  /** An explicit "3.2 MiB / 8.0 MiB" pair, for tools without a meter of their own. */
  private pair(id: string, l: string): void {
    const m = PAIR.exec(l);
    if (!m) return;
    const unit = m[4];
    const total = unitSize(m[3], unit);
    const done = unitSize(m[1], m[2] ?? unit);
    if (total > 0 && done <= total) this.set(id, { name: this.cmd.label, unit: 'bytes', done, total });
  }
}
