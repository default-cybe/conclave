/**
 * What browser_capture keeps of a Security session's browsing: the structure
 * of each endpoint, never a value. The rules are those of traffic.py in
 * github.com/kalil0321/reverse-api-engineer (MIT, Copyright (c) 2025 kalil0321):
 * names that read as data, and names that hold a value seen in a credential
 * position anywhere in the recording, are replaced.
 *
 * shortcut: a name spelled like a word cannot be told from data, so a user name as a path segment stays until three siblings answer with the same shape.
 */
import type { BrowserTraffic } from '../tools/traffic';

const MAX_ENDPOINTS = 500;
const MAX_FIELDS = 60;
export const MAX_BODY_BYTES = 2_000_000;
const MAX_SEGMENTS = 24;
const MAX_DEPTH = 8;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})?$/;
const EMAIL = /^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$/;
const NAME = /^[A-Za-z_$][A-Za-z0-9_.$:[\]-]{0,63}$/;
const SEGMENT = /^[A-Za-z_.][A-Za-z0-9._-]{0,39}$/;
const SECRET_NAME = /token|key|secret|auth|session|csrf|xsrf|sig|pass|jwt|bearer|credential|nonce|cookie|otp|pin\b/i;
const CSRF_NAME = /csrf|xsrf|authenticity.?token|request.?verification.?token|anti.?forgery|^_token$/i;
/** Browser headers whose names match SECRET_NAME and hold no key. */
const NOT_KEY = /^(:|sec-|cookie$|authorization$|proxy-authorization$)/;
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'WS']);
const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

/** A run of 12 or more hex digits with a digit in it: a hash, not a word such as "feedbackface". */
const hexRun = (s: string) => (s.match(/[0-9a-f]{12,}/gi) ?? []).some((r) => /\d/.test(r));

/** A base64-like token. */
const opaque = (s: string) => s.endsWith('=') || (s.length >= 8 && count(s, /\d/g) >= 2 && count(s, /[A-Z]/g) >= 2 && count(s, /[a-z]/g) >= 2);

/** A nanoid, base32 or base62 string: digits and letters alternating, camelCase words too short, or too few vowels for a word. */
function random(part: string): boolean {
  if (part.length < 8) return false;
  if (count(part, /(?<=[A-Za-z])\d|(?<=\d)[A-Za-z]/g) >= 4) return true;
  const words = count(part, /[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\d+/g);
  if (part.length >= 10 && words && part.length / words < 3) return true;
  const letters = count(part, /[a-z]/gi);
  return letters >= 10 && count(part, /[aeiouy]/gi) / letters < 0.2;
}

/** Whether a name reads as data rather than structure. */
function datum(s: string): boolean {
  return /\d{4}/.test(s) || hexRun(s) || count(s, /\d/g) > 3 || opaque(s) || s.split(/[_.$:[\]-]+/).some(random);
}

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** One path segment: itself when it reads as structure, else what kind of data it is. */
export function templateSegment(raw: string): string {
  const s = decode(raw);
  if (!s) return '';
  if (/^-?\d+(\.\d+)?$/.test(s)) return '{id}';
  if (UUID.test(s)) return '{uuid}';
  if (DATE.test(s) || DATETIME.test(s)) return '{date}';
  if (EMAIL.test(s)) return '{email}';
  if (hexRun(s)) return '{hash}';
  if (opaque(s)) return '{token}';
  return SEGMENT.test(s) && !datum(s) ? s : '{segment}';
}

/** The type of a value: a JSON value, or text from a query or a form. */
export function typeOf(v: unknown, text = false): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  if (typeof v !== 'string') return typeof v;
  const s = v.trim();
  if (UUID.test(s)) return 'uuid';
  if (EMAIL.test(s)) return 'email';
  if (DATE.test(s)) return 'date';
  if (DATETIME.test(s)) return 'date-time';
  if (/^https?:\/\//i.test(s)) return 'url';
  if (!text) return 'string';
  if (!s) return 'empty';
  if (/^(true|false)$/i.test(s)) return 'boolean';
  if (/^-?\d+$/.test(s)) return 'integer';
  return /^-?\d+\.\d+$/.test(s) ? 'number' : 'string';
}

type Pairs = Array<[string, unknown]>;

function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The operation a GraphQL document names. Its strings and comments are data. */
function operation(doc: string, wanted: unknown): string | undefined {
  const bare = doc.replace(/"""[^]*?"""|"(?:[^"\\\n]|\\.)*"/g, '""').replace(/#[^\n\r]*/g, '');
  const names = [...bare.matchAll(/(?:^|})\s*(?:query|mutation|subscription)\s+([_A-Za-z]\w*)\s*[({@]/g)].map((m) => m[1]);
  return names.find((n) => n === wanted) ?? names[0];
}

interface Body {
  kind: 'json' | 'form' | 'graphql';
  fields: Pairs;
  text: boolean;
  op?: string;
  value?: unknown;
}

/** A request body's top-level fields, or undefined when it is none of JSON, a form or GraphQL. */
function readBody(text: string | undefined, contentType: string): Body | undefined {
  if (!text || text.length > MAX_BODY_BYTES) return undefined;
  if (/^multipart\/form-data/i.test(contentType)) {
    const parts = [...text.matchAll(/\bname="([^"\r\n]*)"(; filename)?[^]*?\r\n\r\n([^]*?)(?=\r\n--|$)/g)];
    return { kind: 'form', text: true, fields: parts.map((m) => [m[1], m[2] ? undefined : m[3]]) };
  }
  if (/x-www-form-urlencoded/i.test(contentType)) return { kind: 'form', text: true, fields: [...new URLSearchParams(text)] };
  const value = json(text);
  const first = Array.isArray(value) ? value[0] : value;
  if (!isObject(first)) return undefined;
  if (typeof first.query === 'string' && /^\s*(\{|query\b|mutation\b|subscription\b|fragment\b|#)/.test(first.query) && first.query.includes('{')) {
    return { kind: 'graphql', text: false, op: operation(first.query, first.operationName), fields: isObject(first.variables) ? Object.entries(first.variables) : [], value };
  }
  return { kind: 'json', text: false, fields: Object.entries(first), value };
}

/** One request with its answer, as the browser saw it. Header names are lowercase. The recorder keeps none of it. */
export interface Exchange {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
  status?: number;
  responseHeaders?: Record<string, string>;
  responseBody?: string;
  at?: string;
  ms?: number;
  /** Whose session sent it. */
  role?: string;
  /** Passwords and codes the hub filled in this session. */
  hide?: string[];
}

interface Entry {
  method: string;
  origin: string;
  path: string;
  op?: string;
  query: Map<string, string>;
  bodyKind?: string;
  body: Map<string, string>;
  status: Set<number>;
  types: Set<string>;
  fields: Set<string>;
  auth: Set<string>;
  csrf: boolean;
  count: number;
  /** A hash of the structure of the last 2xx JSON answer. */
  shape?: string;
}

/** An endpoint as `list` returns it and endpoints.json holds it. */
export interface Endpoint {
  method: string;
  origin: string;
  path: string;
  operation?: string;
  query: Record<string, string>;
  body?: { kind: string; fields: Record<string, string> };
  response: { status: number[]; types: string[]; fields: string[] };
  auth: string[];
  seen: number;
  facts: string[];
}

/** One session's recording, in memory only. */
export class EndpointRecorder {
  on = true;
  /** Requests to endpoints past the cap. */
  dropped = 0;
  private entries = new Map<string, Entry>();
  /** Salted hashes of the credential values seen, lowercase, and their lengths: enough to refuse a name that holds one. */
  private credentials = new Set<bigint>();
  private lengths = new Set<number>();
  private readonly salt = crypto.getRandomValues(new BigUint64Array(1))[0];
  private pending = new Set<Promise<unknown>>();

  /** `traffic` gets each exchange whole, for the hunt's traffic store, which marks its secrets. */
  constructor(readonly traffic?: BrowserTraffic) {}

  /** Whose session each request was sent in: the role can change before the answer is read. */
  private senders = new WeakMap<object, { role?: string }>();

  /** A request leaves while this is on. Its answer is recorded even when it comes after a stop. */
  began(req: object): void {
    if (this.on) this.senders.set(req, { role: this.traffic?.role });
  }

  senderOf(req: object): { role?: string } | undefined {
    return this.senders.get(req);
  }

  /** Work that is still reading an answer: list waits for it a little. */
  track(p: Promise<unknown>): void {
    const q = p.catch(() => {}).finally(() => this.pending.delete(q));
    this.pending.add(q);
  }

  async settled(ms = 3_000): Promise<void> {
    await Promise.race([Promise.all(this.pending), new Promise((done) => setTimeout(done, ms))]);
  }

  /** Reduce one exchange to its structure and merge it in. */
  add(x: Exchange): void {
    this.traffic?.add(x);
    const u = new URL(x.url);
    const request = readBody(x.body, x.headers['content-type'] ?? '');
    const type = (x.responseHeaders?.['content-type'] ?? '').split(';')[0].trim();
    const answer = x.responseBody !== undefined && x.responseBody.length <= MAX_BODY_BYTES ? json(x.responseBody) : undefined;
    // the credentials first: a name in this very request may hold one
    this.learn(u, x, request, answer);

    const method = METHODS.has(x.method) ? x.method : 'OTHER';
    const raw = u.pathname.split('/');
    const path = [...raw.slice(0, MAX_SEGMENTS).map((s) => this.segment(s)), ...(raw.length > MAX_SEGMENTS ? ['{...}'] : [])].join('/');
    const origin = this.origin(u.origin === 'null' ? `${u.protocol}//${u.host}` : u.origin);
    const op = request?.op && this.name(request.op, '{operation}');
    const query: Pairs = [...u.searchParams];
    const names = [...Object.keys(x.headers), ...query.map(([k]) => k), ...(request?.fields.map(([k]) => k) ?? [])];

    const key = `${method} ${origin}${path} ${op ?? ''}`;
    let e = this.entries.get(key) ?? this.collapsed(method, origin, path, op, this.shape(answer, x.status));
    if (!e) {
      if (this.entries.size >= MAX_ENDPOINTS) {
        this.dropped++;
        return;
      }
      e = { method, origin, path, ...(op ? { op } : {}), query: new Map(), body: new Map(), status: new Set(), types: new Set(), fields: new Set(), auth: new Set(), csrf: false, count: 0 };
      this.entries.set(key, e);
    }
    e.count++;
    this.merge(e.query, query, '{param}', true);
    if (request) {
      e.bodyKind = request.kind;
      this.merge(e.body, request.fields, '{field}', request.text);
    }
    if (x.status) e.status.add(x.status);
    const [top, sub] = type.toLowerCase().split('/');
    if (/^(application|text|image|audio|video|font|multipart)$/.test(top) && sub?.split('+').every((s) => this.safe(s))) e.types.add(`${top}/${sub}`);
    const first = Array.isArray(answer) ? answer[0] : answer;
    if (isObject(first)) for (const k of Object.keys(first)) if (e.fields.size < MAX_FIELDS) e.fields.add(this.name(k, '{field}'));
    for (const a of this.auth(x.headers)) if (e.auth.size < MAX_FIELDS) e.auth.add(a);
    e.csrf ||= names.some((n) => CSRF_NAME.test(n));
    e.shape = this.shape(answer, x.status) ?? e.shape;
    this.collapse(e);
  }

  /** The endpoints by origin and path. */
  list(): Endpoint[] {
    // a credential seen after a name was kept takes the name out now
    const map = (m: Map<string, string>, standIn: string) => Object.fromEntries([...m].map(([k, t]) => [this.holds(k) ? standIn : k, t]));
    const set = (s: Set<string>, standIn: string) => [...new Set([...s].map((v) => (this.holds(v) ? standIn : v)))];
    return [...this.entries.values()]
      .map((e) => {
        const auth = set(e.auth, '{name}');
        const facts: string[] = [];
        if (auth.length > 1 && auth.includes('none')) facts.push('called both with and without auth');
        if (WRITES.has(e.method) && !e.csrf) facts.push('no CSRF token field seen');
        return {
          method: e.method,
          origin: this.origin(e.origin),
          path: e.path.split('/').map((s) => (this.holds(s) ? '{token}' : s)).join('/'),
          ...(e.op ? { operation: this.holds(e.op) ? '{operation}' : e.op } : {}),
          query: map(e.query, '{param}'),
          ...(e.bodyKind ? { body: { kind: e.bodyKind, fields: map(e.body, '{field}') } } : {}),
          response: { status: [...e.status].sort(), types: [...e.types], fields: set(e.fields, '{field}') },
          auth,
          seen: e.count,
          facts,
        };
      })
      .sort((a, b) => a.origin.localeCompare(b.origin) || a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
  }

  // names ------------------------------------------------------------------

  private hash(s: string): bigint {
    return Bun.hash.wyhash(s, this.salt);
  }

  /** Whether the text contains a credential value seen in this recording. */
  private holds(text: string): boolean {
    const low = text.toLowerCase();
    for (const n of this.lengths) for (let i = 0; i + n <= low.length; i++) if (this.credentials.has(this.hash(low.slice(i, i + n)))) return true;
    return false;
  }

  private safe(name: string): boolean {
    return NAME.test(name) && !datum(name) && !this.holds(name);
  }

  private name(name: string, standIn: string): string {
    return this.safe(name) ? name : standIn;
  }

  private segment(raw: string): string {
    return this.holds(raw) || this.holds(decode(raw)) ? '{token}' : templateSegment(raw);
  }

  private origin(origin: string): string {
    const m = /^(\w+:\/\/)([^:[\]]+)(:\d+)?$/.exec(origin);
    if (!m || /^[\d.]+$/.test(m[2])) return origin;
    return `${m[1]}${m[2].split('.').map((l) => (l !== '{host}' && (datum(l) || this.holds(l)) ? '{host}' : l)).join('.')}${m[3] ?? ''}`;
  }

  private merge(into: Map<string, string>, pairs: Pairs, standIn: string, text: boolean): void {
    for (const [k, v] of pairs) {
      const name = this.name(k, standIn);
      const type = v === undefined ? 'file' : SECRET_NAME.test(k) && typeof v === 'string' ? 'string' : typeOf(v, text);
      const had = into.get(name);
      if (had === undefined ? into.size < MAX_FIELDS : !had.split('|').includes(type)) into.set(name, had ? `${had}|${type}` : type);
    }
  }

  private auth(headers: Record<string, string>): string[] {
    const out: string[] = [];
    for (const [k, v] of Object.entries(headers)) {
      if (k === 'cookie') out.push(...cookiePairs(v).map(([n]) => `cookie ${this.name(n, '{name}')}`));
      else if (k === 'authorization') out.push(/^(bearer|basic|digest)\s/i.exec(v)?.[1].toLowerCase() ?? 'authorization header');
      else if (SECRET_NAME.test(k) && !CSRF_NAME.test(k) && !NOT_KEY.test(k)) out.push(`header ${this.name(k, '{name}')}`);
    }
    return out.length ? out : ['none'];
  }

  // credentials ------------------------------------------------------------

  private credential(v: unknown): void {
    if (typeof v !== 'string' && typeof v !== 'number') return;
    const s = String(v).trim().replace(/^"|"$/g, '');
    if (s.length < 6 || s.length > 4_096) return;
    const bytes = Buffer.from(s);
    for (const form of [s, encodeURIComponent(bytes.toString()), bytes.toString('base64').replace(/=+$/, ''), bytes.toString('base64url')]) {
      // a kept name has at most 64 characters, so a longer value cannot be in one
      if (form.length > 64) continue;
      this.credentials.add(this.hash(form.toLowerCase()));
      this.lengths.add(form.length);
    }
  }

  /** Every credential in a JSON value: all that a field with a secret's name holds, its keys too. */
  private learnJson(v: unknown, secret = false, depth = 0): void {
    if (depth > MAX_DEPTH) return;
    if (Array.isArray(v)) for (const x of v) this.learnJson(x, secret, depth + 1);
    else if (isObject(v)) {
      for (const [k, x] of Object.entries(v)) {
        if (secret) this.credential(k);
        this.learnJson(x, secret || SECRET_NAME.test(k), depth + 1);
      }
    } else if (secret) this.credential(v);
    else if (typeof v === 'string' && /^\s*[{[]/.test(v)) this.learnJson(json(v), false, depth + 1);
  }

  private learn(u: URL, x: Exchange, request: Body | undefined, answer: unknown): void {
    for (const v of [u.username, u.password]) this.credential(decode(v));
    this.learnJson(Object.fromEntries(u.searchParams));
    for (const headers of [x.headers, x.responseHeaders ?? {}]) {
      for (const [k, v] of Object.entries(headers)) {
        if (k === 'cookie') for (const [, value] of cookiePairs(v)) this.credential(value);
        else if (k === 'set-cookie') for (const line of v.split('\n')) this.credential(line.split(';')[0].replace(/^[^=]*=/, ''));
        else if (k === 'authorization' || k === 'proxy-authorization') {
          const value = v.replace(/^\S+\s+/, '');
          this.credential(v);
          this.credential(value);
          if (/^basic\s/i.test(v)) for (const part of Buffer.from(value, 'base64').toString().split(/:(.*)/s)) this.credential(part);
        } else if (SECRET_NAME.test(k)) this.credential(v);
      }
    }
    if (request) this.learnJson(request.value ?? Object.fromEntries(request.fields));
    this.learnJson(answer);
  }

  // siblings ---------------------------------------------------------------

  /** The structure of a 2xx JSON answer, hashed. undefined when it says too little to compare. */
  private shape(answer: unknown, status = 0): string | undefined {
    const first = Array.isArray(answer) ? answer[0] : answer;
    if (status < 200 || status > 299 || !isObject(first) || !Object.keys(first).length) return undefined;
    const of = (v: unknown, depth: number): unknown => {
      if (depth > MAX_DEPTH) return '';
      if (Array.isArray(v)) return v.length ? [of(v[0], depth + 1)] : [];
      return isObject(v) ? Object.keys(v).sort().map((k) => [this.name(k, '{key}'), of(v[k], depth + 1)]) : typeOf(v);
    };
    return String(this.hash(JSON.stringify(of(answer, 0))));
  }

  /** An endpoint whose path position was found to be a parameter, and that this path fits. */
  private collapsed(method: string, origin: string, path: string, op: string | undefined, shape: string | undefined): Entry | undefined {
    if (!shape) return undefined;
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) {
      const e = this.entries.get(`${method} ${origin}${parts.with(i, '{name}').join('/')} ${op ?? ''}`);
      if (e?.shape === shape) return e;
    }
    return undefined;
  }

  /** Three or more values in one path position that answer with the same shape are one parameter: /users/{name}. */
  private collapse(e: Entry): void {
    const parts = e.path.split('/');
    for (let i = 1; e.shape && i < parts.length; i++) {
      if (!parts[i] || parts[i].startsWith('{')) continue;
      const path = parts.with(i, '{name}').join('/');
      const same = [...this.entries].filter(([, o]) => {
        if (o.shape !== e.shape || o.method !== e.method || o.origin !== e.origin || o.op !== e.op) return false;
        const p = o.path.split('/');
        return p[i] && !p[i].startsWith('{') && p.with(i, '{name}').join('/') === path;
      });
      if (same.length < 3) continue;
      const into: Entry = { ...e, path, query: new Map(), body: new Map(), status: new Set(), types: new Set(), fields: new Set(), auth: new Set(), csrf: false, count: 0 };
      for (const [key, o] of same) {
        for (const f of ['query', 'body'] as const) for (const [k, t] of o[f]) if (into[f].has(k) || into[f].size < MAX_FIELDS) into[f].set(k, [...new Set([...(into[f].get(k)?.split('|') ?? []), ...t.split('|')])].join('|'));
        for (const f of ['types', 'fields', 'auth'] as const) for (const v of o[f]) if (into[f].size < MAX_FIELDS) into[f].add(v);
        for (const s of o.status) into.status.add(s);
        into.csrf ||= o.csrf;
        into.count += o.count;
        this.entries.delete(key);
      }
      this.entries.set(`${e.method} ${e.origin}${path} ${e.op ?? ''}`, into);
      return;
    }
  }
}

function cookiePairs(header: string): Array<[string, string]> {
  return header.split(';').flatMap((p): Array<[string, string]> => {
    const i = p.indexOf('=');
    return i > 0 ? [[p.slice(0, i).trim(), p.slice(i + 1).trim()]] : [];
  });
}

/** One line per endpoint. */
export function endpointLines(list: Endpoint[]): string[] {
  const fields = (r: Record<string, string>) => Object.entries(r).map(([k, t]) => `${k}:${t}`).join(', ');
  return list.map((e) =>
    [
      `${e.method} ${e.origin}${e.path}${e.operation ? ` ${e.operation}` : ''}`,
      Object.keys(e.query).length ? `query ${fields(e.query)}` : '',
      e.body ? `${e.body.kind} ${fields(e.body.fields)}`.trim() : '',
      [e.response.status.join('/'), e.response.types.join(', '), e.response.fields.length ? `{${e.response.fields.join(', ')}}` : ''].filter(Boolean).join(' '),
      `auth ${e.auth.join(', ')}`,
      `seen ${e.seen}`,
      ...e.facts,
    ]
      .filter(Boolean)
      .join(' | '),
  );
}
