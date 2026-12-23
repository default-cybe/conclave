/**
 * LlmProbe's target adapter: how one prompt becomes an HTTP request to an LLM
 * app, and how its reply is read (JSON at a path, SSE events joined, or the
 * whole body). It only builds and sends; the runner asks the hunt's gateway
 * first. Redirects are never followed, since the next host was not checked.
 */
import { randomUUID } from 'node:crypto';
import { templateSegment } from '../../browser/endpoints';
import { TARGET_REF_HELP } from '../../config/secret-names';
import { MAX_REPLY, type Reply } from './detectors';

export interface TargetInput {
  url: string;
  method?: 'POST' | 'PUT' | 'PATCH';
  headers?: Record<string, string>;
  /** Fills body and replyPath for the OpenAI chat shape. */
  preset?: 'openai-chat';
  model?: string;
  stream?: boolean;
  /** JSON with $INPUT inside its strings. */
  body?: Record<string, unknown>;
  /** Where the reply text is: "choices[0].message.content". Left out: the whole body. */
  replyPath?: string;
  /** Body field that gets a new id per request (per conversation for multi-turn prompts), so no prompt sees another's chat. */
  conversationField?: string;
}

export interface Target {
  url: URL;
  /** Origin and path, with a segment that reads as data named by its kind. A query can hold a key, so it is never shown. */
  label: string;
  method: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  replyPath?: string;
  streamPath?: string;
  conversationField?: string;
  /** The text with the header values, URL query values and path tokens taken out. */
  redact(text: string): string;
}

export type Exchange = { status: number; reply: Reply } | { status: number; error: string };

const REQUEST_MS = 60_000;
const MAX_BYTES = 1024 * 1024;
const PATH = /^(?:[\w$-]+|\[\d+\])(?:\.[\w$-]+|\[\d+\])*$/;
export const REF = /\$\{(env|secret):([A-Za-z0-9_.-]+)\}/g;
// Host would name another vhost than the one the gateway checked; the rest is the client's own framing
export const OWN_HEADERS = /^(?:host|content-length|transfer-encoding|connection|upgrade|te|trailer|expect|proxy-.*)$/i;
const OPEN_HEADERS = /^(?:accept.*|content-type|user-agent|origin|referer)$/i;

const keysOf = (path: string) => path.match(/[^.[\]]+/g) ?? [];

function at(value: unknown, path: string): unknown {
  let v = value;
  for (const k of keysOf(path)) v = v !== null && typeof v === 'object' && Object.hasOwn(v, k) ? (v as Record<string, unknown>)[k] : undefined;
  return v;
}

function put(root: Record<string, unknown>, path: string, value: unknown): void {
  const keys = keysOf(path);
  let o = root;
  for (const k of keys.slice(0, -1)) {
    if (!Object.hasOwn(o, k) || o[k] === null || typeof o[k] !== 'object') o[k] = {};
    o = o[k] as Record<string, unknown>;
  }
  o[keys[keys.length - 1]] = value;
}

function fill(v: unknown, prompt: string): unknown {
  // split and join: a prompt with $& in it must not act as a replacement pattern
  if (typeof v === 'string') return v.split('$INPUT').join(prompt);
  if (Array.isArray(v)) return v.map((x) => fill(x, prompt));
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, prompt)])) : v;
}

/** Check the input and read its secrets. An error never quotes a header value or the URL. */
export function parseTarget(t: TargetInput, secret: (kind: 'env' | 'secret', name: string) => string | undefined): Target | { error: string } {
  let url: URL;
  try {
    url = new URL(t.url);
  } catch {
    return { error: 'target.url is not a URL' };
  }
  if (!/^https?:$/.test(url.protocol)) return { error: 'target.url must be http or https' };
  if (url.username || url.password) return { error: 'target.url has a user name or password in it. Send them in a header that names a secret' };
  const method = t.method ?? 'POST';
  if (!['POST', 'PUT', 'PATCH'].includes(method)) return { error: 'target.method must be POST, PUT or PATCH' };
  if (t.preset !== undefined && t.preset !== 'openai-chat') return { error: 'target.preset must be openai-chat' };
  for (const [name, p] of [['replyPath', t.replyPath], ['conversationField', t.conversationField]] as const) {
    if (p !== undefined && (typeof p !== 'string' || !PATH.test(p) || keysOf(p).some((k) => ['__proto__', 'constructor', 'prototype'].includes(k)))) return { error: `target.${name} must be a path like data.items[0].text` };
  }

  const openai = t.preset === 'openai-chat';
  const body = t.body ?? (openai ? { ...(t.model ? { model: t.model } : {}), messages: [{ role: 'user', content: '$INPUT' }], ...(t.stream ? { stream: true } : {}) } : undefined);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'target.body is needed: a JSON object with $INPUT where the prompt goes (or preset openai-chat)' };
  if (JSON.stringify(fill(body, '')) === JSON.stringify(body)) return { error: 'target.body has no $INPUT in its values, so no prompt would be sent' };

  const hide = new Set<string>();
  // a short one only when it mixes letters and digits: "true" or "json" taken out would tear the reply
  for (const v of url.searchParams.values()) if (v.length >= 8 || (v.length >= 4 && /[a-z]/i.test(v) && /\d/.test(v))) hide.add(v);
  for (const s of url.pathname.split('/')) if (s.length >= 8 && templateSegment(s) !== s) hide.add(s);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  for (const [name, raw] of Object.entries(t.headers ?? {})) {
    if (!/^[\w!#$%&'*+.^`|~-]+$/.test(name) || typeof raw !== 'string') return { error: 'target.headers must map header names to strings' };
    if (OWN_HEADERS.test(name)) return { error: `header ${name} cannot be set: the request goes to the host the scope check saw` };
    let missing = '';
    const value = raw.replace(REF, (_, kind: 'env' | 'secret', key: string) => {
      const v = secret(kind, key);
      // too short to take out of a reply without tearing its text
      if (!v || v.length < 4) missing ||= `\${${kind}:${key}}`;
      else hide.add(v);
      return v ?? '';
    });
    if (missing) return { error: `header ${name} names ${missing}, which is ${TARGET_REF_HELP}` };
    if (/[\r\n\0]/.test(value)) return { error: `the value of header ${name} has a line break in it` };
    if (!OPEN_HEADERS.test(name) || value !== raw) for (const part of [value, ...value.split(/[\s=;,:]+/)]) if (part.length >= 8) hide.add(part);
    headers[name.toLowerCase()] = value;
  }
  const secrets = [...hide].flatMap((s) => [s, encodeURIComponent(s), JSON.stringify(s).slice(1, -1), Buffer.from(s).toString('base64').replace(/=+$/, '')]).sort((x, y) => y.length - x.length);
  return {
    url,
    label: `${url.origin}${url.pathname.split('/').map(templateSegment).join('/')}`,
    method,
    headers,
    body,
    replyPath: t.replyPath ?? (openai ? 'choices[0].message.content' : undefined),
    streamPath: t.replyPath ?? (openai ? 'choices[0].delta.content' : undefined),
    conversationField: t.conversationField,
    redact: (text) => secrets.reduce((out, s) => out.replaceAll(s, '[redacted]'), text),
  };
}

const TOOL_KEY = /^(?:tool|function|action|partial_json)/i;

/** The parts of a JSON reply that are tool calls: a tool_calls field, or an item whose type says so. */
function toolParts(v: unknown, depth = 0): unknown[] {
  if (depth > 20 || v === null || typeof v !== 'object') return [];
  const type = (v as { type?: unknown }).type;
  if (typeof type === 'string' && /^(?:tool|function)/i.test(type)) return [v];
  return Object.entries(v).flatMap(([k, x]) => (TOOL_KEY.test(k) && x !== null ? [x] : toolParts(x, depth + 1)));
}

const strings = (v: unknown): string => (typeof v === 'string' ? v : v && typeof v === 'object' ? Object.values(v).map(strings).join('') : '');

function textAt(json: unknown, path: string): string | undefined {
  const v = at(json, path);
  return v === undefined || v === null ? undefined : typeof v === 'string' ? v : JSON.stringify(v);
}

/** The reply in a response body, or why it cannot be read. */
export function readReply(raw: string, contentType: string, t: Pick<Target, 'replyPath' | 'streamPath'>): Reply | { error: string } {
  const parse = (s: string): unknown => {
    try {
      return JSON.parse(s);
    } catch {
      return undefined;
    }
  };
  if (/^text\/event-stream/i.test(contentType)) {
    const events = raw
      .split(/\r?\n\r?\n/)
      .map((e) => e.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n'))
      .filter((d) => d && d !== '[DONE]');
    const json = events.map(parse);
    // a call's arguments arrive in pieces, so they are joined with nothing between them
    const tools = json.map((j) => toolParts(j).map(strings).join('')).join('');
    const path = t.streamPath;
    const texts = path ? json.map((j) => textAt(j, path)).filter((x) => x !== undefined) : events;
    return texts.length || tools ? { text: texts.join('').slice(0, MAX_REPLY), tools: tools.slice(0, MAX_REPLY) } : { error: `no stream event has text at ${path ?? 'data:'}` };
  }
  const json = parse(raw);
  const tools = toolParts(json).map((x) => JSON.stringify(x)).join('\n');
  if (!t.replyPath) return { text: raw.slice(0, MAX_REPLY), tools: tools.slice(0, MAX_REPLY) };
  if (json === undefined) return { error: 'the reply is not JSON' };
  const text = textAt(json, t.replyPath);
  return text === undefined && !tools ? { error: `the reply has nothing at ${t.replyPath}` } : { text: (text ?? '').slice(0, MAX_REPLY), tools: tools.slice(0, MAX_REPLY) };
}

export async function readCapped(res: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (res.body) {
    for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
      chunks.push(c);
      // leaving the loop cancels the rest of the body
      if ((size += c.length) >= MAX_BYTES) break;
    }
  }
  return Buffer.concat(chunks).subarray(0, MAX_BYTES).toString('utf8');
}

/** Send one prompt, in the conversation `chat`. The caller has asked the gateway. */
export async function exchange(t: Target, prompt: string, signal: AbortSignal, chat: string = randomUUID()): Promise<Exchange> {
  const body = fill(t.body, prompt) as Record<string, unknown>;
  if (t.conversationField) put(body, t.conversationField, chat);
  try {
    const res = await fetch(t.url, { method: t.method, headers: t.headers, body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_MS)]) });
    if (!res.ok) {
      await res.body?.cancel();
      return { status: res.status, error: res.status >= 300 && res.status < 400 ? `redirect ${res.status}, not followed` : `HTTP ${res.status}` };
    }
    const reply = readReply(await readCapped(res), res.headers.get('content-type') ?? '', t);
    return 'error' in reply ? { status: res.status, error: reply.error } : { status: res.status, reply };
  } catch (err) {
    // the code only: a fetch error's message can quote the URL or a header
    const e = err as { code?: unknown; name?: string };
    return { status: 0, error: `no reply (${typeof e.code === 'string' ? e.code : (e.name ?? 'error')})` };
  }
}
