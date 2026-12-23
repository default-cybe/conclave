/**
 * The recorded exchanges of a hunt, in findings/<target>-traffic/ on the hub:
 * exchanges.jsonl, one signed exchange per line with its secrets marked
 * (redact.ts). The oldest go when it is full. The key for the marks and the
 * signatures is in the hub's home: with it the hunt's shell could test guesses
 * against the marks, or write exchanges that never happened.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { conclaveHome } from '../../config/paths';
import { TRAFFIC_KEYS } from '../../machine/private';
import { appendHuntFile, readHuntFile, renameHuntFile, writeHuntFile } from '../hunt-files';
import { BODY_CHARS, Redactor, identityHeader, secretHeader, type Pairs } from './redact';
import { recordNotes } from './signals';
import type { TargetRole } from './roles';

export const MAX_EXCHANGES = 2_000;
export const MAX_STORE_BYTES = 16 * 1024 * 1024;
/** What stays when it is full, so not every new exchange rewrites the file. */
const KEEP = 0.8;

export type Source = 'send' | 'race' | 'raw' | 'har' | 'browser';

/** One exchange as sent or read, secrets and all. Never kept. */
export interface RawExchange {
  source: Source;
  at?: string;
  /** Sent as this role: the label is kept, its values are marked. */
  role?: TargetRole;
  /** A label for a request that carries credentials (a HAR recorded as one role). */
  label?: string;
  method: string;
  url: string;
  requestHeaders: Pairs;
  requestBody?: string;
  /** 0: no answer. */
  status: number;
  responseHeaders: Pairs;
  responseBody?: string;
  ms: number;
  error?: string;
  /** HttpRaw: the bytes sent, as latin1 text. */
  raw?: string;
  /** Other secret values to take out: ${secret:name} the caller named. */
  hide?: string[];
}

/** One exchange as kept. */
export interface Exchange {
  id: string;
  at: string;
  source: Source;
  /** The role label, "anon" without credentials, or id_<hash> for credentials with no label. */
  who: string;
  method: string;
  url: string;
  requestHeaders: Pairs;
  requestBody?: string;
  requestCut?: boolean;
  status: number;
  responseHeaders: Pairs;
  responseBody?: string;
  responseCut?: boolean;
  ms: number;
  error?: string;
  raw?: string;
  /** What only the unmarked answer shows: JWT claims, kinds of secret (signals.ts). */
  notes?: string[];
}

export const ANON = 'anon';
export const labelled = (who: string) => who !== ANON && !who.startsWith('id_');

export const headerOf = (list: Pairs, name: string): string | undefined => list.find(([k]) => k.toLowerCase() === name)?.[1];

/** The exchange with every secret marked. */
export function redactExchange(raw: RawExchange, key: string): Omit<Exchange, 'id'> {
  const r = new Redactor(key);
  if (raw.role) r.learnRole(raw.role.headers);
  for (const v of raw.hide ?? []) r.learn(v, true);
  r.learnHeaders(raw.requestHeaders);
  r.learnUrl(raw.url);
  if (raw.requestBody) r.learnBody(raw.requestBody, headerOf(raw.requestHeaders, 'content-type'));
  // a number sent as plain "code" is mostly a one-time code; in an answer it is mostly an error's
  for (const m of raw.requestBody?.matchAll(/(?:"code"\s*:\s*"?|(?:^|&)code=|\bname="code"\r\n\r\n)(\d{4,10})(?!\d)/gi) ?? []) r.learn(m[1], true);
  r.learnHeaders(raw.responseHeaders);
  if (raw.responseBody) r.learnBody(raw.responseBody);

  const mine = new Set(Object.keys(raw.role?.headers ?? {}).map((k) => k.toLowerCase()));
  const requestHeaders = raw.requestHeaders.map(([k, v]): [string, string] => [k, mine.has(k.toLowerCase()) && !secretHeader(k) ? r.mark(v) : r.header(k, v)]);
  const request = raw.requestBody ? r.body(raw.requestBody, headerOf(raw.requestHeaders, 'content-type')) : undefined;
  // raw: the body can hold a second answer, headers and all
  const response = raw.responseBody ? (raw.source === 'raw' ? { text: rawText(r, raw.responseBody), cut: raw.responseBody.length > BODY_CHARS } : r.body(raw.responseBody)) : undefined;
  const credentials = requestHeaders.filter(([k, v]) => v && identityHeader(k)).map(([k, v]) => `${k.toLowerCase()} ${v}`);
  const label = raw.role?.label || (credentials.length ? raw.label : undefined);
  const notes = recordNotes(raw).map((n) => r.text(n));
  return {
    at: raw.at ?? new Date().toISOString(),
    source: raw.source,
    who: label ?? (credentials.length ? `id_${r.hash(credentials.sort().join('\n'))}` : ANON),
    method: raw.method,
    url: r.url(raw.url),
    requestHeaders,
    ...(request ? { requestBody: request.text, ...(request.cut ? { requestCut: true } : {}) } : {}),
    status: raw.status,
    responseHeaders: r.headers(raw.responseHeaders),
    ...(response ? { responseBody: response.text, ...(response.cut ? { responseCut: true } : {}) } : {}),
    ms: Math.round(raw.ms * 10) / 10,
    ...(raw.error ? { error: r.text(raw.error) } : {}),
    ...(raw.raw ? { raw: rawText(r, raw.raw) } : {}),
    ...(notes.length ? { notes } : {}),
  };
}

function rawText(r: Redactor, raw: string): string {
  const lines = raw
    .slice(0, 65_536)
    .replace(/^([A-Z]+ )(\S+)/gm, (_, m: string, path: string) => m + r.url(path))
    .replace(/^([\w-]+)([ \t]*:[ \t]*)([^\r\n]+)/gm, (all, k: string, colon: string, v: string) => (secretHeader(k) ? k + colon + r.header(k, v) : all));
  return r.body(lines).text;
}

const signature = (key: string, x: Exchange) => createHmac('sha256', key).update(`exchange\n${JSON.stringify(x)}`).digest('hex');

/** One writer at a time per folder: ids count up and a full file is rewritten. */
const queues = new Map<string, Promise<unknown>>();

export class TrafficStore {
  constructor(
    /** The hunt folder, which `dir` is in. */
    private readonly root: string,
    readonly dir: string,
  ) {}

  private get file(): string {
    return join(this.dir, 'exchanges.jsonl');
  }

  private get keyPath(): string {
    return join(conclaveHome(), TRAFFIC_KEYS, createHash('sha256').update(resolve(this.dir)).digest('hex'));
  }

  private async key(): Promise<string> {
    const path = this.keyPath;
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    // wx: the first writer wins, everyone reads the same key
    await writeFile(path, randomBytes(24).toString('hex'), { flag: 'wx', mode: 0o600 }).catch(() => {});
    const key = (await readFile(path, 'utf8')).trim();
    if (key.length < 32) throw new Error(`the traffic store's key is broken: ${path}`);
    return key;
  }

  /** Every exchange, oldest first. A line the hub did not write is left out: the hunt's shell can write the file too. */
  async all(): Promise<Exchange[]> {
    return (await this.lines()).map((l) => l.x);
  }

  private async lines(): Promise<Array<{ x: Exchange; line: string }>> {
    // twice the cap: the hunt's shell can grow the file too
    const text = await readHuntFile(this.root, this.file, 2 * MAX_STORE_BYTES).then(
      (b) => b.toString('utf8'),
      (err) => {
        if (err.code === 'ENOENT') return '';
        throw err;
      },
    );
    if (!text) return [];
    const key = await this.key();
    const seen = new Set<string>();
    return text.split('\n').flatMap((line) => {
      try {
        const { sig, ...x } = JSON.parse(line) as Exchange & { sig?: unknown };
        const want = signature(key, x);
        if (typeof sig !== 'string' || sig.length !== want.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return [];
        // a copied line keeps its signature, and is still one request
        if (seen.has(x.id)) return [];
        seen.add(x.id);
        return [{ x, line: `${line}\n` }];
      } catch {
        return [];
      }
    });
  }

  /** Mark the secrets and append. Returns what was kept, in the order given. */
  add(raw: RawExchange[]): Promise<Exchange[]> {
    const run = async () => {
      const key = await this.key();
      const had = await this.lines();
      // the last id is kept in the hub's home too: a file the hunt's shell emptied must not hand out x1 again
      const last = `${this.keyPath}.last`;
      let next = Math.max(Number(await readFile(last, 'utf8').catch(() => 0)) || 0, Number(had.at(-1)?.x.id.slice(1) ?? 0)) + 1;
      const mine = raw.map((x): Exchange => ({ id: `x${next++}`, ...redactExchange(x, key) }));
      await writeFile(last, String(next - 1), { mode: 0o600 });
      const added = mine.map((x) => `${JSON.stringify({ ...x, sig: signature(key, x) })}\n`);
      const lines = [...had.map((l) => l.line), ...added];
      const size = (l: string[]) => l.reduce((n, s) => n + Buffer.byteLength(s), 0);
      let bytes = size(lines);
      if (lines.length <= MAX_EXCHANGES && bytes <= MAX_STORE_BYTES) await appendHuntFile(this.root, this.file, added.join(''), 0o600);
      else {
        let from = Math.max(0, lines.length - MAX_EXCHANGES * KEEP);
        bytes -= size(lines.slice(0, from));
        while (bytes > MAX_STORE_BYTES * KEEP && from < lines.length - 1) bytes -= Buffer.byteLength(lines[from++]);
        const tmp = `${this.file}.${process.pid}.tmp`;
        await writeHuntFile(this.root, tmp, lines.slice(from).join(''), { mode: 0o600 });
        await renameHuntFile(this.root, tmp, this.file);
      }
      return mine;
    };
    const p = (queues.get(this.dir) ?? Promise.resolve()).then(run, run);
    queues.set(this.dir, p.catch(() => {}));
    return p;
  }
}
