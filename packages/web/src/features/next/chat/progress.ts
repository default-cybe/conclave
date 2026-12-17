/**
 * The live progress row (#571, r5 DESIGN.md §7.6): what a running command's
 * own output says about how far it is. Only explicit amounts count, "318/640
 * MB", "318 MB of 640 MB", "(318/640)", "[12/40]", "12 of 40 files"; never a
 * guess from elapsed time or a bare percent. The ETA needs 3 s of positive
 * throughput first.
 */

export interface Progress {
  done: number;
  total: number;
  /** 'B' when the amounts are bytes, else a count. */
  unit: 'B' | '';
  /** Bytes per second the command printed itself ("21.0 MB/s"), when it did. */
  rate?: number;
  /** The output line it came from. */
  line: string;
}

const MULT: Record<string, number> = { '': 1, b: 1, k: 1e3, kb: 1e3, kib: 1024, m: 1e6, mb: 1e6, mib: 1024 ** 2, g: 1e9, gb: 1e9, gib: 1024 ** 3, t: 1e12, tb: 1e12, tib: 1024 ** 4 };
const SIZE = String.raw`(\d+(?:[.,]\d+)?)\s*([KMGT]i?B|[KMGT]|B)?`;
const BYTES_PAIR = new RegExp(String.raw`(?:^|[\s(\[])${SIZE}\s*(?:\/|\bof\b)\s*(\d+(?:[.,]\d+)?)\s*([KMGT]i?B|B)(?![A-Za-z/])`, 'i');
const RATE = /(\d+(?:\.\d+)?)\s*([KMGT]i?B|[kMG]B?)\/s\b/i;
const COUNT_OF = /\b(\d+)\s+of\s+(\d+)\b/i;
const COUNT_SLASH = /(?:^|[\s(\[])(\d+)\/(\d+)(?=$|[\s)\],:])/;

const num = (s: string) => parseFloat(s.replace(',', '.'));
const bytesOf = (n: string, u: string | undefined) => num(n) * (MULT[(u ?? '').toLowerCase()] ?? 1);

function lineProgress(line: string): Progress | undefined {
  const b = BYTES_PAIR.exec(line);
  if (b) {
    const total = bytesOf(b[3], b[4]);
    // "318/640 MB": the first amount takes the total's unit
    const done = bytesOf(b[1], b[2] ?? b[4]);
    if (total > 0 && done <= total) {
      const r = RATE.exec(line);
      return { done, total, unit: 'B', line, ...(r ? { rate: bytesOf(r[1], r[2].toUpperCase().endsWith('B') ? r[2] : `${r[2]}B`) } : {}) };
    }
  }
  const c = COUNT_OF.exec(line) ?? COUNT_SLASH.exec(line);
  if (c) {
    const done = +c[1];
    const total = +c[2];
    if (total > 0 && done <= total) return { done, total, unit: '', line };
  }
  return undefined;
}

/** The newest explicit progress in a command's output (its last 20 lines; \r redraws count as lines). */
export function parseProgress(output: string): Progress | undefined {
  const lines = output.split(/\r\n|\r|\n/).filter((l) => l.trim());
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 20); i--) {
    const p = lineProgress(lines[i]);
    if (p) return p;
  }
  return undefined;
}

export interface Sample {
  t: number;
  done: number;
}

/** One transfer in a command's output: its newest progress, and the file it names when it names one. */
export interface Transfer extends Progress {
  name?: string;
}

const FILE = /(?:^|[\s'"‘“(])([\w@+-][\w.@+-]*\.[A-Za-z][\w]{0,7})(?=$|[\s'"’”):,])/;
const LAYER = /^\s*([0-9a-f]{12}):/;
const NAMED = [
  /Saving to:\s*['"‘“]?([^'"’”\s]+)/, // wget
  /\b(?:Downloading|Collecting|Fetching|Receiving|Copying|Uploading|Extracting)\s+(?:file\s+)?['"‘“]?([^\s'"’”(]+)/,
];

const base = (p: string) => p.replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop() || undefined;

/** A file a line names: a docker layer id, or the first thing that looks like file.ext. */
function nameIn(line: string): string | undefined {
  return LAYER.exec(line)?.[1] ?? FILE.exec(line)?.[1];
}

/** The file a transfer is about, from its output ("Saving to: 'x'", "Downloading x"), else from the command (curl -o, the URL's last part). */
export function transferName(command: string | undefined, output: string): string | undefined {
  const lines = output.split(/\r\n|\r|\n/);
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 60); i--) {
    for (const re of NAMED) {
      const m = re.exec(lines[i]);
      if (m && /[\w]/.test(m[1])) return base(m[1]);
    }
  }
  const c = command ?? '';
  const out = /\s(?:-o|--output|-O)\s+['"]?([^\s'"|;&]+)/.exec(c);
  if (out && !/^https?:/.test(out[1])) return base(out[1]);
  const url = /https?:\/\/[^\s'"|;&]+/.exec(c);
  const last = url ? base(url[0]) : undefined;
  return last && /\.\w{1,8}$/.test(last) ? last : undefined;
}

/**
 * Every transfer in the output's last 40 lines, newest progress each, in the
 * order they first showed. Lines are told apart by the file they name (a
 * docker layer, "a.whl"); lines that name none are one transfer.
 */
export function parseTransfers(output: string): Transfer[] {
  const lines = output.split(/\r\n|\r|\n/).filter((l) => l.trim());
  // a Map keeps first-insert order and set() on a known key keeps its place, so rows stay still
  const by = new Map<string, Transfer>();
  for (const line of lines.slice(-40)) {
    const p = lineProgress(line);
    if (!p) continue;
    const name = nameIn(line);
    by.set(name ?? '', { ...p, ...(name ? { name } : {}) });
  }
  return [...by.values()];
}

/** The rows a stack shows: unfinished first, at most `max`, and how many more. */
export function shownTransfers(list: readonly Transfer[], max = 3): { shown: Transfer[]; more: number } {
  const order = [...list].sort((a, b) => Number(a.done >= a.total) - Number(b.done >= b.total));
  return { shown: order.slice(0, max), more: Math.max(0, order.length - max) };
}

/** "Downloaded", "Copied"... once a transfer ends well. */
export function pastVerb(verb: string): string {
  return ({ Downloading: 'Downloaded', Copying: 'Copied', Installing: 'Installed', Uploading: 'Uploaded', Unpacking: 'Unpacked' } as Record<string, string>)[verb] ?? 'Done';
}

/** "download", "copy"...: what Stop cancels, for its label. */
export function verbNoun(verb: string): string {
  return ({ Downloading: 'download', Copying: 'copy', Installing: 'install', Uploading: 'upload', Unpacking: 'unpack' } as Record<string, string>)[verb] ?? 'command';
}

/** Seconds left from what was seen: only after 3 s of positive throughput, else undefined. */
export function etaSeconds(samples: readonly Sample[], total: number): number | undefined {
  const first = samples.find((s) => s.done > 0);
  const last = samples[samples.length - 1];
  if (!first || !last || last.t - first.t < 3000) return undefined;
  const rate = (last.done - first.done) / ((last.t - first.t) / 1000);
  if (!(rate > 0)) return undefined;
  return Math.max(0, Math.round((total - last.done) / rate));
}

/** Throughput from the samples, per second; undefined before two samples apart. */
export function sampleRate(samples: readonly Sample[]): number | undefined {
  const first = samples[0];
  const last = samples[samples.length - 1];
  if (!first || !last || last.t - first.t < 1000) return undefined;
  const r = (last.done - first.done) / ((last.t - first.t) / 1000);
  return r > 0 ? r : undefined;
}

/** "15s left", "2m 10s left", "1h 4m left". */
export function leftWords(s: number): string {
  if (s < 60) return `${s}s left`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s left`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m left`;
}

/** The verb of a running command for the row: "Downloading", "Copying", "Installing"... from its command line. */
export function progressVerb(command: string | undefined): string {
  const c = command ?? '';
  if (/\b(curl|wget|aria2c|download|pull|fetch|clone|hf\s+download|huggingface-cli)\b/i.test(c)) return 'Downloading';
  if (/\b(rsync|scp|cp|copy|mv)\b/.test(c)) return 'Copying';
  if (/\b(npm|pnpm|yarn|bun|pip|pip3|uv|apt|apt-get|brew|cargo|go)\s+(install|add|i|sync|get|fetch)\b/i.test(c)) return 'Installing';
  if (/\b(upload|push)\b/i.test(c)) return 'Uploading';
  if (/\b(tar|unzip|7z|zstd|gunzip|xz)\b/.test(c)) return 'Unpacking';
  return 'Working';
}
