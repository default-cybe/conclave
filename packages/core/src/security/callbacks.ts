/**
 * Out-of-band callbacks: tokens a hunt plants in a request, and the hits that came back to them.
 *
 * Every read filters on the account, and on what the asking session may see: its own tokens, and
 * those of its security project. Rows go with their account (people/tables.ts) and their session.
 * What needs an engine is in security/callback-desk.ts: openDb imports this file.
 */
import { randomBytes } from 'node:crypto';
import type { SecurityCallback, SecurityCallbackHit } from '../client/security-callbacks';
import type { Db } from '../storage/db';
import { isPrivateAddress } from '../people/net';
import { ensureAccountColumn } from '../people/tables';
import { PROJECT_SESSION } from '../review/notes';

/** Late hits matter: a stored payload can fire days after it was planted. */
export const CALLBACK_LIFE_MS = 14 * 86_400_000;
/** An expired token takes no hits; what it caught stays readable this long. */
const KEEP_MS = 30 * 86_400_000;
export const CALLBACK_MAX = { tokens: 2000, hitsPerToken: 50, hits: 5000, body: 4096, path: 1000, headers: 30, header: 300, label: 120, plantedFor: 1000 } as const;

/** Made from openDb, so the tables exist before any account purge or schema check. */
export function ensureCallbacks(db: Db): void {
  db.exec(`CREATE TABLE IF NOT EXISTS security_callbacks (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    device TEXT NOT NULL,
    cwd TEXT NOT NULL,
    label TEXT NOT NULL,
    planted_for TEXT NOT NULL,
    dns_id TEXT UNIQUE,
    dns_server TEXT,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS security_callback_hits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    callback_id TEXT NOT NULL REFERENCES security_callbacks(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL,
    at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    source TEXT NOT NULL,
    headers TEXT NOT NULL,
    header_names TEXT NOT NULL,
    body TEXT NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS security_callbacks_session ON security_callbacks(session_id)');
  db.exec('CREATE INDEX IF NOT EXISTS security_callback_hits_callback ON security_callback_hits(callback_id)');
  ensureAccountColumn(db, 'security_callbacks');
  ensureAccountColumn(db, 'security_callback_hits');
}

export type NewHit = Pick<SecurityCallbackHit, 'kind' | 'method' | 'path' | 'source' | 'headers' | 'headerNames' | 'body'>;

// the only header values kept: every other one (Cookie, Authorization, X-Api-Key, cloud metadata tokens) is a name only
const KEPT_HEADERS = new Set(['host', 'user-agent', 'referer', 'origin', 'accept', 'content-type', 'content-length']);

/** Unprintable characters as one mark, cut to `max`. */
// eslint-disable-next-line no-control-regex
const clean = (s: string, max: number) => s.slice(0, max).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '\ufffd');

/** An HTTP request as it is stored: capped, and without secret header values. */
export function httpHit(r: { method: string; path: string; headers: Iterable<[string, string]>; body: string; source: string }): NewHit {
  const headers: Record<string, string> = {};
  const headerNames: string[] = [];
  let n = 0;
  for (const [name, value] of r.headers) {
    if (++n > CALLBACK_MAX.headers) break;
    const key = clean(name.toLowerCase(), 60);
    // the query of the page a payload ran on can hold a session or reset token
    if (KEPT_HEADERS.has(key)) headers[key] = clean(key === 'referer' ? value.replace(/[?#].*$/s, '') : value, CALLBACK_MAX.header);
    else headerNames.push(key);
  }
  return { kind: 'http', method: clean(r.method, 20), path: clean(r.path, CALLBACK_MAX.path), source: clean(r.source, 60), headers, headerNames, body: clean(r.body, CALLBACK_MAX.body) };
}

export function dnsHit(r: { type: string; labels: string; source: string }): NewHit {
  return { kind: 'dns', method: clean(r.type, 20), path: clean(r.labels, CALLBACK_MAX.path), source: clean(r.source, 60), headers: {}, headerNames: [], body: '' };
}

export class CallbackLimitError extends Error {}

/** Whose tokens a read may return. */
export type CallbackView = { accountId: string; sessionId?: string; project?: { device: string; cwd: string } };

const HIT_COUNT = '(SELECT COUNT(*) FROM security_callback_hits h WHERE h.callback_id = c.id)';

export class CallbackStore {
  constructor(private db: Db) {}

  create(t: { accountId: string; sessionId: string; device: string; cwd: string; label: string; plantedFor: string; dns?: { id: string; server: string } }, now = Date.now()): string {
    this.db.query('DELETE FROM security_callbacks WHERE expires_at < ?').run(now - KEEP_MS);
    const { n } = this.db.query('SELECT COUNT(*) AS n FROM security_callbacks WHERE account_id = ?').get(t.accountId) as { n: number };
    if (n >= CALLBACK_MAX.tokens) throw new CallbackLimitError(`There are ${n} callback tokens already, the most the hub keeps. Delete old hunt sessions to free some.`);
    const id = randomBytes(20).toString('hex');
    this.db
      .query('INSERT INTO security_callbacks (id, account_id, session_id, device, cwd, label, planted_for, dns_id, dns_server, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, t.accountId, t.sessionId, t.device, t.cwd, clean(t.label, CALLBACK_MAX.label), clean(t.plantedFor, CALLBACK_MAX.plantedFor), t.dns?.id ?? null, t.dns?.server ?? null, now, now + CALLBACK_LIFE_MS);
    return id;
  }

  /** Stores a hit for a live token under its caps. `first` is true for the token's first one. Undefined when nothing was stored. */
  hit(by: { id: string } | { dnsId: string }, h: NewHit, at = Date.now()): { sessionId: string; callbackId: string; label: string; first: boolean } | undefined {
    const [col, key] = 'id' in by ? ['id', by.id] : ['dns_id', by.dnsId];
    const t = this.db.query(`SELECT c.id, c.account_id AS accountId, c.session_id AS sessionId, c.label, ${HIT_COUNT} AS hits FROM security_callbacks c WHERE c.${col} = ? AND c.expires_at > ?`).get(key, at) as
      | { id: string; accountId: string; sessionId: string; label: string; hits: number }
      | null;
    if (!t || t.hits >= CALLBACK_MAX.hitsPerToken || this.full(t.accountId)) return undefined;
    this.db
      .query('INSERT INTO security_callback_hits (callback_id, account_id, at, kind, method, path, source, headers, header_names, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(t.id, t.accountId, at, h.kind, h.method, h.path, h.source, JSON.stringify(h.headers), JSON.stringify(h.headerNames), h.body);
    return { sessionId: t.sessionId, callbackId: t.id, label: t.label, first: t.hits === 0 };
  }

  /** The account's hits are at the cap: new ones are dropped. */
  full(accountId: string): boolean {
    return (this.db.query('SELECT COUNT(*) AS n FROM security_callback_hits WHERE account_id = ?').get(accountId) as { n: number }).n >= CALLBACK_MAX.hits;
  }

  /** The tokens a view covers, newest first. */
  tokens(v: CallbackView): SecurityCallback[] {
    const [where, args] = visible(v);
    const rows = this.db
      .query(
        `SELECT c.id, c.session_id AS sessionId, c.label, c.planted_for AS plantedFor, c.dns_id AS dnsId, c.dns_server AS dnsServer, c.created_at AS createdAt, c.expires_at AS expiresAt, ${HIT_COUNT} AS hits
         FROM security_callbacks c JOIN sessions s ON s.id = c.session_id WHERE ${where} ORDER BY c.created_at DESC, c.rowid DESC`,
      )
      .all(...args) as Array<Omit<SecurityCallback, 'dnsName'> & { dnsId: string | null; dnsServer: string | null }>;
    return rows.map(({ dnsId, dnsServer, ...t }) => ({ ...t, ...(dnsId && dnsServer ? { dnsName: dnsName(dnsId, dnsServer) } : {}) }));
  }

  /** The hits a view covers, or those of one token, newest first. */
  hits(v: CallbackView, o: { callbackId?: string; limit?: number } = {}): SecurityCallbackHit[] {
    const [where, args] = visible(v);
    const rows = this.db
      .query(
        `SELECT h.id, h.callback_id AS callbackId, c.label, h.at, h.kind, h.method, h.path, h.source, h.headers, h.header_names AS headerNames, h.body
         FROM security_callback_hits h JOIN security_callbacks c ON c.id = h.callback_id JOIN sessions s ON s.id = c.session_id
         WHERE ${where} ${o.callbackId ? 'AND c.id = ?' : ''} ORDER BY h.at DESC, h.id DESC LIMIT ?`,
      )
      .all(...args, ...(o.callbackId ? [o.callbackId] : []), o.limit ?? 200) as Array<Omit<SecurityCallbackHit, 'local' | 'headers' | 'headerNames'> & { headers: string; headerNames: string }>;
    return rows.map((r) => ({ ...r, headers: JSON.parse(r.headers), headerNames: JSON.parse(r.headerNames), local: r.source === 'local' || isPrivateAddress(r.source) }));
  }

  dnsServerOf(id: string): string | undefined {
    return (this.db.query('SELECT dns_server AS server FROM security_callbacks WHERE id = ?').get(id) as { server: string | null } | null)?.server ?? undefined;
  }

  /** The DNS servers that live tokens were planted on. */
  dnsServers(now = Date.now()): string[] {
    return (this.db.query('SELECT DISTINCT dns_server AS server FROM security_callbacks WHERE dns_server IS NOT NULL AND expires_at > ?').all(now) as Array<{ server: string }>).map((r) => r.server);
  }
}

export const dnsName = (dnsId: string, server: string) => `${dnsId}.${new URL(server).hostname}`;

function visible(v: CallbackView): [string, string[]] {
  const any: string[] = [];
  const args = [v.accountId];
  if (v.sessionId) {
    any.push('c.session_id = ?');
    args.push(v.sessionId);
  }
  if (v.project) {
    // not a token of an incognito or shared session that works in the same folder
    any.push(`(c.device = ? AND c.cwd = ? AND ${PROJECT_SESSION})`);
    args.push(v.project.device, v.project.cwd);
  }
  return [`c.account_id = ? AND (${any.join(' OR ') || '0'})`, args];
}
