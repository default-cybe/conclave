/**
 * A client for an Interactsh server the owner runs (https://github.com/projectdiscovery/interactsh),
 * for DNS callbacks. Written from its protocol, not its code:
 *
 * - POST /register with an RSA public key (base64 of the PEM), a secret and a 20 character correlation id.
 * - Any name <correlation id><13 character nonce>.<server> then belongs to this client.
 * - GET /poll?id&secret answers interactions encrypted with an AES-256 key (IV first, base64), and that
 *   key encrypted to the RSA key (OAEP, SHA-256). The server forgets what it handed over.
 * - A server started with -auth wants its token in the Authorization header.
 */
import { constants, createDecipheriv, createPublicKey, generateKeyPair, privateDecrypt, randomBytes, randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

/** What must be kept to read hits after a hub restart. */
export interface DnsRegistration {
  /** The server's origin. */
  server: string;
  id: string;
  secret: string;
  privateKey: string;
}

export interface Interaction {
  protocol: string;
  /** Correlation id and nonce, lowercase. */
  uniqueId: string;
  /** The labels up to and including the unique id, as they were asked. */
  fullId: string;
  qType: string;
  rawRequest: string;
  source: string;
  at: number;
}

/** The server does not know the correlation id (it restarted, or dropped it): register again. */
export class NotRegistered extends Error {}

const TIMEOUT_MS = 10_000;
// the server has already dropped what it sends, so this only guards memory
const POLL_MAX = 32 * 1024 * 1024;

const XID = '0123456789abcdefghijklmnopqrstuv';
const ZBASE32 = 'ybndrfg8ejkmcpqxot1uwisza345h769';
const pick = (alphabet: string, n: number) => [...randomBytes(n)].map((b) => alphabet[b & 31]).join('');

/** A new name on a registration; the server only sees nonces in this alphabet. */
export const newDnsId = (r: DnsRegistration) => r.id + pick(ZBASE32, 13);

/** The servers a scope's `callback:` list names: its plain hosts and URLs, https unless one says http. */
export function dnsServers(entries: string[]): string[] {
  const urls = entries.filter((e) => !e.includes('*')).map((e) => (/^https?:\/\//i.test(e) ? e : `https://${e}`));
  return [...new Set(urls.filter((u) => URL.canParse(u)).map((u) => new URL(u).origin))];
}

export async function newRegistration(server: string): Promise<DnsRegistration> {
  const { privateKey } = await promisify(generateKeyPair)('rsa', { modulusLength: 2048 });
  return { server, id: pick(XID, 20), secret: randomUUID(), privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string };
}

/** How to reach one server: what may be connected to is the caller's to check (callback-desk.ts access). */
export interface Access {
  fetch: typeof fetch;
  token?: string;
}

async function ask(r: DnsRegistration, path: string, { fetch, token }: Access, init: RequestInit = {}): Promise<string> {
  const res = await fetch(`${r.server}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: token } : {}) },
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  let text = '';
  const decoder = new TextDecoder();
  for await (const part of (res.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
    text += decoder.decode(part, { stream: true });
    if (text.length > POLL_MAX) throw new Error('its answer is too large');
  }
  if (res.ok) return text;
  if (res.status === 401) throw new Error('it wants its auth token');
  if (path.startsWith('/poll') && /correlation-id/i.test(text)) throw new NotRegistered('the server does not know this client');
  throw new Error(`it answered ${res.status}`);
}

export async function register(r: DnsRegistration, access: Access): Promise<void> {
  const pem = createPublicKey(r.privateKey).export({ type: 'spki', format: 'pem' }) as string;
  const text = await ask(r, '/register', access, { method: 'POST', body: JSON.stringify({ 'public-key': Buffer.from(pem).toString('base64'), 'secret-key': r.secret, 'correlation-id': r.id }) });
  // any web server answers 200 to something
  if (!/registration successful/i.test(text)) throw new Error('it does not answer like an Interactsh server');
}

export async function poll(r: DnsRegistration, access: Access): Promise<Interaction[]> {
  const body = JSON.parse(await ask(r, `/poll?id=${r.id}&secret=${r.secret}`, access)) as { data?: string[] | null; aes_key?: string };
  if (!body.data?.length || !body.aes_key) return [];
  const key = privateDecrypt({ key: r.privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(body.aes_key, 'base64'));
  return body.data.map((d) => decrypt(key, d)).filter((x): x is Interaction => !!x);
}

function decrypt(key: Buffer, data: string): Interaction | undefined {
  const raw = Buffer.from(data, 'base64');
  // older servers used CFB
  for (const mode of ['aes-256-ctr', 'aes-256-cfb']) {
    try {
      const d = createDecipheriv(mode, key, raw.subarray(0, 16));
      const o = JSON.parse(Buffer.concat([d.update(raw.subarray(16)), d.final()]).toString('utf8')) as Record<string, unknown>;
      const str = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : '');
      return { protocol: str('protocol'), uniqueId: str('unique-id').toLowerCase(), fullId: str('full-id'), qType: str('q-type'), rawRequest: str('raw-request'), source: str('remote-address'), at: Date.parse(str('timestamp')) || Date.now() };
    } catch {
      /* the other mode, or not readable */
    }
  }
  return undefined;
}
