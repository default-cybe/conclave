/**
 * Builds one request of HttpSend and HttpRace: from scratch or from a stored
 * exchange with changes, sent as a role. Errors never quote a header value,
 * and nothing here sends.
 */
import { TARGET_REF_HELP } from '../../config/secret-names';
import type { HuntGate } from '../../session/egress';
import type { GatewayVerdict } from '../gateway';
import { wait } from '../llm-probe/runner';
import { OWN_HEADERS, REF } from '../llm-probe/target';
import { hasMark } from './redact';
import type { RoleSource, TargetRole } from './roles';
import { headerOf, type Exchange } from './store';

export const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

export interface RequestInput {
  url?: string;
  /** Id of a stored exchange to start from. */
  exchange?: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  role?: string;
}

export interface Ready {
  url: URL;
  method: string;
  /** Lower case names. */
  headers: Record<string, string>;
  body?: string;
  role?: TargetRole;
  /** Values of ${secret:name} in it, to mark in what is kept. */
  hide: string[];
  /** Headers of the stored exchange left out because their values were not kept. */
  left: string[];
}

export type SecretSource = (kind: 'env' | 'secret', name: string) => string | undefined;

/** The text with each ${env:NAME} and ${secret:name} filled in; the values go to `hide`. */
export function fillRefs(text: string, secret: SecretSource, hide: string[]): { text: string } | { error: string } {
  let missing = '';
  const out = text.replace(REF, (ref, kind: 'env' | 'secret', name: string) => {
    const v = secret(kind, name);
    if (!v || v.length < 4) missing ||= ref;
    else hide.push(v);
    return v ?? '';
  });
  return missing ? { error: `${missing} is ${TARGET_REF_HELP}` } : { text: out };
}

/** Where it goes, for the gateway: known before a role or a secret is read. */
export function urlOf(input: RequestInput, from?: Exchange): URL | { error: string } {
  const raw = input.url ?? from?.url;
  if (!raw) return { error: 'give a url, or the id of a stored exchange' };
  if (!URL.canParse(raw, from?.url)) return { error: 'url is not a URL' };
  const url = new URL(raw, from?.url);
  if (!/^https?:$/.test(url.protocol)) return { error: 'url must be http or https' };
  if (url.username || url.password) return { error: 'url has a user name or password in it. Use a role, or a header that names a secret' };
  if (/\$(?:\{|%7B)(?:env|secret):/i.test(url.href)) return { error: 'a secret cannot go in the url, which is written to the egress log. Put it in a header or the body' };
  if (hasMark(url.href)) return { error: 'the stored url held a secret that was not kept. Give the url' };
  url.hash = '';
  return url;
}

export async function build(input: RequestInput, url: URL, from: Exchange | undefined, secret: SecretSource, roles: RoleSource): Promise<Ready | { error: string }> {
  const method = input.method ?? from?.method ?? 'GET';
  if (!METHODS.includes(method)) return { error: `method must be one of ${METHODS.join(', ')}. HttpRaw sends any other` };
  const headers: Record<string, string> = {};
  const hide: string[] = [];
  const left: string[] = [];
  for (const [k, v] of from?.requestHeaders ?? []) {
    if (OWN_HEADERS.test(k) || /^(?:accept-encoding|keep-alive)$/i.test(k)) continue;
    if (hasMark(v)) left.push(k.toLowerCase());
    else headers[k.toLowerCase()] = v;
  }
  for (const [name, raw] of Object.entries(input.headers ?? {})) {
    const k = name.toLowerCase();
    if (typeof raw !== 'string') return { error: 'headers must map header names to strings' };
    if (OWN_HEADERS.test(k)) return { error: `header ${name} cannot be set: the request goes to the host the scope check saw. HttpRaw sets it on a lab host` };
    const v = fillRefs(raw, secret, hide);
    if ('error' in v) return { error: `header ${name}: ${v.error}` };
    if (raw) headers[k] = v.text;
    else delete headers[k];
  }

  // no label: headers every request to the host gets. They say nothing about who it is
  const got = await roles(input.role, url.hostname);
  if (got && 'error' in got) return { error: got.error };
  if (input.role && !got) return { error: `there is no role "${input.role}" for this host` };
  const role = got && { label: input.role ? got.label : '', headers: got.headers };
  for (const [k, v] of Object.entries(role?.headers ?? {})) headers[k.toLowerCase()] = v;
  for (const [k, v] of Object.entries(headers)) {
    if (OWN_HEADERS.test(k) || !/^[\w!#$%&'*+.^`|~-]+$/.test(k) || /[^\t\x20-\x7e\x80-\xff]/.test(v)) return { error: `header ${k} cannot be sent: its name or a character in its value is not allowed` };
  }

  let body = input.body;
  if (body !== undefined) {
    const v = fillRefs(body, secret, hide);
    if ('error' in v) return { error: `body: ${v.error}` };
    body = v.text;
  } else if (from?.requestBody && !['GET', 'HEAD'].includes(method)) {
    if (from.requestCut || hasMark(from.requestBody)) return { error: `the body of ${from.id} was cut or held a secret, so it was not kept whole. Give the body` };
    body = from.requestBody;
  }
  if (body && ['GET', 'HEAD'].includes(method)) return { error: `${method} with a body: use HttpRaw` };
  if (body && !headerOf(Object.entries(headers), 'content-type')) headers['content-type'] = /^\s*[{[]/.test(body) ? 'application/json' : 'application/x-www-form-urlencoded';
  return { url, method, headers, ...(body ? { body } : {}), ...(role ? { role } : {}), hide, left: left.filter((k) => !(k in headers)) };
}

export const hostOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, '');
export const portOf = (url: URL) => Number(url.port) || (url.protocol === 'https:' ? 443 : 80);

/** Ask the gateway for one request, which counts it. Over the rate: wait for the next token, which the hunt's shell may take first. */
export async function permit(gate: Pick<HuntGate, 'check'>, rateRps: number, signal: AbortSignal, method: string, host: string, port: number, path: string): Promise<GatewayVerdict> {
  let v = await gate.check(method, host, port, path);
  for (let i = 0; i < 10 && !v.allow && v.status === 429 && !signal.aborted; i++) {
    await wait(1000 / rateRps, signal);
    if (!signal.aborted) v = await gate.check(method, host, port, path);
  }
  return v;
}
