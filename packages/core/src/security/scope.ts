/**
 * Security mode scope files and the scope guard's decision
 * (docs/design/SECURITY-MODE.md section 4, items 1, 3 and 4).
 *
 * - parseScope reads a target's scope.yaml. Lab is only named docker networks
 *   (sec-lab-<t>) plus loopback: an IP or an IP range is never lab, since a
 *   homelab range such as 10.0.0.0/8 holds live services. CIDR ranges are
 *   refused everywhere.
 * - ScopeGrant is the approval grant record the guard reads. The issuing side
 *   (lib.approve, the grant card) is security/grants.ts and the egress gateway
 *   security/gateway.ts; grants live in the hub's kv under GRANTS_KV, which no
 *   tool writes and only the owner's revoke route changes, so only hub code
 *   acting for the owner can add one.
 * - decide() applies the design's table to one tool call. It is pure, so the
 *   tests cover every row without a hub.
 */
import { domainToASCII } from 'node:url';
import YAML from 'yaml';
import type { BypassAsk } from '../config/schema';

export const VENUES = ['hackerone', 'bugcrowd', 'apple', 'ghsa', 'vendor', 'own', 'ctf'] as const;
export type Venue = (typeof VENUES)[number];

/** Owner decision on PR #271: a grant covers at most 24 h and 500 requests. */
export const GRANT_MAX_MS = 24 * 3_600_000;
export const GRANT_MAX_REQUESTS = 500;

export interface Scope {
  program: string;
  venue?: Venue;
  /** Hosts or globs ("*.api.example.com"); an entry may carry a path ("app.example.com/api/**"). */
  inScope: string[];
  /** Path globs the in-scope hosts are limited to. Empty: every path. */
  paths: string[];
  /** Hosts, globs, "/path/**" (any host) or "host/path/**". */
  outOfScope: string[];
  /** Docker network names the workflow created for this target. */
  lab: string[];
  callback: string[];
  rateLimitRps: number;
  requestBudget: number;
  accounts: string[];
  no: string[];
  /** When live hosts may be tested, in `timezone`. Absent: any time. Lab hosts are never limited. */
  hours?: HourWindow[];
  /** IANA name for `hours`. Absent: UTC. */
  timezone?: string;
  /** Headers the program wants on every request to a live host, as written: no secrets, those belong to a role login (security/target-logins.ts). */
  headers?: Record<string, string>;
  /** YYYY-MM-DD, last day the scope holds (UTC). */
  expires?: string;
}

/** Minutes of the day; `to` at or before `from` runs past midnight. `days` are the days it starts on, 0 is Sunday. */
export interface HourWindow {
  days: number[];
  from: number;
  to: number;
}

export class ScopeError extends Error {}

const CIDR = /^[0-9a-f.:]+\/\d{1,3}$/i;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
// the workflow names its networks sec-lab-<t>; no dots, so a lab entry can never be a public name or suffix ("com")
const NET_NAME = /^sec-lab-[a-z0-9][a-z0-9_-]*$/i;

function list(doc: Record<string, unknown>, key: string, required = false): string[] {
  const v = doc[key];
  if (v === undefined || v === null) {
    if (required) throw new ScopeError(`${key} is required (a list of hosts or globs)`);
    return [];
  }
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string' || !x.trim())) throw new ScopeError(`${key} must be a list of strings`);
  return v.map((x: string) => x.trim());
}

function positive(doc: Record<string, unknown>, key: string, fallback: number): number {
  const v = doc[key];
  if (v === undefined || v === null) return fallback;
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) throw new ScopeError(`${key} must be a number above 0`);
  return v;
}

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const WINDOW = /^(?:([a-z]{3})(?:-([a-z]{3}))?\s+)?(\d{2}):(\d{2})-(\d{2}):(\d{2})$/i;

/** "Mon-Fri 09:00-18:00", "Sat 22:00-02:00" or "09:00-18:00" for every day. */
function hourWindow(s: string): HourWindow {
  const m = WINDOW.exec(s);
  const day = (d: string) => DAYS.indexOf(d.toLowerCase());
  const [first, last] = m ? [m[1] ? day(m[1]) : 0, m[2] ? day(m[2]) : m[1] ? day(m[1]) : 6] : [-1, -1];
  const [from, to] = m ? [Number(m[3]) * 60 + Number(m[4]), Number(m[5]) * 60 + Number(m[6])] : [-1, -1];
  if (!m || first < 0 || last < 0 || from >= 1440 || to > 1440 || Number(m[4]) > 59 || Number(m[6]) > 59) throw new ScopeError(`testing_hours has "${s}"; write it like "Mon-Fri 09:00-18:00"`);
  return { days: Array.from({ length: ((last - first + 7) % 7) + 1 }, (_, i) => (first + i) % 7), from, to };
}

function timeZone(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: v as string }).resolvedOptions().timeZone;
  } catch {
    throw new ScopeError(`timezone ${String(v)} is not known; use a name like Europe/Berlin`);
  }
}

/** Set by the connection itself, never by hand. */
export const WIRE_HEADER = /^(host|content-length|transfer-encoding|connection|upgrade|te|trailer|keep-alive|proxy-.*)$/i;
export const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/;
/** A file in the hunt folder must hold no sign-in. */
const SIGN_IN = /^(authorization|cookie)$/i;
const HEADERS_MAX = 20;

function headerMap(v: unknown): Record<string, string> | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'object' || Array.isArray(v)) throw new ScopeError('headers must be a mapping of names to values');
  const all = Object.entries(v as Record<string, unknown>);
  if (all.length > HEADERS_MAX) throw new ScopeError(`headers takes at most ${HEADERS_MAX}`);
  return Object.fromEntries(
    all.map(([k, x]) => {
      if (!HEADER_NAME.test(k) || WIRE_HEADER.test(k) || SIGN_IN.test(k)) throw new ScopeError(`headers cannot set ${k}${SIGN_IN.test(k) ? '; save a sign-in as a role login of the project' : ''}`);
      const value = typeof x === 'number' ? String(x) : x;
      if (typeof value !== 'string' || !/^[\x20-\x7e]{1,1000}$/.test(value)) throw new ScopeError(`headers: the value of ${k} must be one line of plain text`);
      return [k, value];
    }),
  );
}

/** Whether live hosts of this scope may be tested now. */
export function hoursOpen(s: Pick<Scope, 'hours' | 'timezone'>, now = Date.now()): boolean {
  if (!s.hours) return true;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: s.timezone ?? 'UTC', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const at = (type: string) => parts.find((p) => p.type === type)!.value;
  const day = DAYS.indexOf(at('weekday').toLowerCase());
  const min = Number(at('hour')) * 60 + Number(at('minute'));
  return s.hours.some((w) => (w.to > w.from ? w.days.includes(day) && min >= w.from && min < w.to : (w.days.includes(day) && min >= w.from) || (w.days.includes((day + 6) % 7) && min < w.to)));
}

/** "Mon-Fri 09:00-18:00 Europe/Berlin", for a refusal and the project page. */
export function hoursText(s: Pick<Scope, 'hours' | 'timezone'>): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const time = (m: number) => `${two(Math.floor(m / 60))}:${two(m % 60)}`;
  const name = (d: number) => DAYS[d][0].toUpperCase() + DAYS[d].slice(1);
  const days = (d: number[]) => (d.length === 7 ? '' : `${name(d[0])}${d.length > 1 ? `-${name(d[d.length - 1])}` : ''} `);
  return `${(s.hours ?? []).map((w) => `${days(w.days)}${time(w.from)}-${time(w.to)}`).join(', ')} ${s.timezone ?? 'UTC'}`;
}

/** Parse and check a scope.yaml. Throws ScopeError with the reason. */
export function parseScope(text: string): Scope {
  let doc: unknown;
  try {
    doc = YAML.parse(text);
  } catch (err) {
    throw new ScopeError(`not valid YAML: ${(err as Error).message.split('\n')[0]}`);
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new ScopeError('the file must be a YAML mapping');
  const d = doc as Record<string, unknown>;
  if (typeof d.program !== 'string' || !d.program.trim()) throw new ScopeError('program is required');
  const venue = d.venue;
  if (venue !== undefined && !VENUES.includes(venue as Venue)) throw new ScopeError(`venue must be one of ${VENUES.join(', ')}`);
  const inScope = list(d, 'in_scope', true);
  const outOfScope = list(d, 'out_of_scope');
  const lab = list(d, 'lab');
  const callback = list(d, 'callback');
  for (const [key, entries] of [['in_scope', inScope], ['out_of_scope', outOfScope], ['callback', callback]] as const) {
    const bad = entries.find((e) => CIDR.test(e));
    if (bad) throw new ScopeError(`${key} has an IP range (${bad}); list hosts, not ranges`);
  }
  for (const n of lab) {
    if (CIDR.test(n) || IPV4.test(n) || n.includes(':')) throw new ScopeError(`lab has ${n}: lab is docker network names (sec-lab-<target>), never IPs or ranges`);
    if (!NET_NAME.test(n)) throw new ScopeError(`lab has ${n}: lab entries are the workflow's docker networks, named sec-lab-<target> with no dots`);
  }
  let expires: string | undefined;
  if (d.expires !== undefined && d.expires !== null) {
    const raw = d.expires instanceof Date ? d.expires.toISOString().slice(0, 10) : String(d.expires);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`))) throw new ScopeError('expires must be a date, YYYY-MM-DD');
    expires = raw;
  }
  const hours = list(d, 'testing_hours').map(hourWindow);
  const timezone = timeZone(d.timezone);
  const headers = headerMap(d.headers);
  return {
    program: d.program.trim(),
    ...(venue ? { venue: venue as Venue } : {}),
    inScope,
    paths: list(d, 'paths'),
    outOfScope,
    lab,
    callback,
    rateLimitRps: positive(d, 'rate_limit_rps', 1),
    requestBudget: Math.min(positive(d, 'request_budget', GRANT_MAX_REQUESTS), GRANT_MAX_REQUESTS),
    accounts: list(d, 'accounts'),
    no: list(d, 'no'),
    ...(hours.length ? { hours } : {}),
    ...(timezone ? { timezone } : {}),
    ...(headers ? { headers } : {}),
    ...(expires ? { expires } : {}),
  };
}

/** Whether the scope's last day is over. */
export function scopeExpired(s: Scope, now = Date.now()): boolean {
  return !!s.expires && now >= Date.parse(`${s.expires}T00:00:00Z`) + 86_400_000;
}

// ---------------------------------------------------------------------------
// Grants
// ---------------------------------------------------------------------------

/** kv key: Record<sessionId, ScopeGrant[]>. The session is the security session the owner approved in. */
export const GRANTS_KV = 'security.grants';

/** An approval grant for live hosts of one target (design 4.3). Written by security/grants.ts; read here and by the gateway. */
export interface ScopeGrant {
  id: string;
  /** Hosts or globs it covers; each must also be in the scope's in_scope. */
  hosts: string[];
  /** Account labels from scope.yaml it covers. */
  accounts: string[];
  /** Most requests; at most GRANT_MAX_REQUESTS. */
  requestBudget: number;
  /** Requests counted so far by the egress gateway. */
  used?: number;
  rateRps: number;
  issuedAt: number;
  expiresAt: number;
  revokedAt?: number;
  /** The scope file the owner approved it on, pinned: the gateway checks hosts against this copy, so a later edit of scope.yaml cannot widen it. */
  scope?: Scope;
  /** Why the hunt asked, as the card showed it. */
  reason?: string;
}

/** Whether a stored grant is live: not revoked, not expired, inside the 24 h / 500 request caps, budget left. */
export function grantLive(g: ScopeGrant, now = Date.now()): boolean {
  if (!g || !Array.isArray(g.hosts) || typeof g.expiresAt !== 'number' || typeof g.issuedAt !== 'number') return false;
  if (g.revokedAt || now >= g.expiresAt || now < g.issuedAt) return false;
  if (g.expiresAt - g.issuedAt > GRANT_MAX_MS) return false;
  if (!(g.requestBudget > 0) || g.requestBudget > GRANT_MAX_REQUESTS) return false;
  return (g.used ?? 0) < g.requestBudget;
}

// ---------------------------------------------------------------------------
// Hosts
// ---------------------------------------------------------------------------

/**
 * "user@Host.Example.com:8443" -> "host.example.com"; "[::1]:80" -> "::1".
 * Names go to their ASCII (punycode) form and IPv4 spellings to dotted quads
 * (0x7f000001, 2130706433 and 127.1 are 127.0.0.1), as the resolver reads
 * them, so a scope entry and a call that spell one host differently match.
 */
export function normHost(h: string): string {
  let s = h.trim().toLowerCase();
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  s = s.replace(/[/?#].*$/, '');
  s = s.replace(/^.*@/, '');
  if (s.startsWith('[')) return s.slice(1, s.indexOf(']') > 0 ? s.indexOf(']') : undefined);
  if ((s.match(/:/g) ?? []).length === 1) s = s.replace(/:\d*$/, '');
  s = s.replace(/\.+$/, '');
  if (s.includes(':')) return s;
  if (s.includes('*')) return s.split('.').map((l) => (l.includes('*') ? l : domainToASCII(l) || l)).join('.');
  return domainToASCII(s) || s;
}

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|::1|0:0:0:0:0:0:0:1)$/;

function globRe(glob: string, segment: string): RegExp {
  const body = glob
    .split('**')
    .map((p) => p.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join(segment))
    .join('.*');
  return new RegExp(`^${body}$`, 'i');
}

export function hostMatches(pattern: string, host: string): boolean {
  const p = normHost(pattern);
  return p.includes('*') ? globRe(p, '.+').test(host) : p === host;
}

function pathMatches(glob: string, path: string): boolean {
  const g = glob.endsWith('/**') ? glob.slice(0, -3) : undefined;
  if (g !== undefined && (path === g || path === `${g}/`)) return true;
  return globRe(glob, '[^/]*').test(path);
}

/** "host/path/**" -> { host, path }; "/billing/**" -> { path }. */
function splitEntry(e: string): { host?: string; path?: string } {
  const s = e.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  if (s.startsWith('/')) return { path: s };
  const i = s.indexOf('/');
  return i < 0 ? { host: s } : { host: s.slice(0, i), path: s.slice(i) };
}

export type HostClass = 'lab' | 'out' | 'in' | 'in-bad-path' | 'unknown';

/** One host (and the path when known) against one scope. Out of scope wins over everything. */
export function classify(scope: Scope, rawHost: string, rawPath?: string): HostClass {
  const host = normHost(rawHost);
  // many servers merge slashes, so //billing is /billing
  const path = rawPath?.replace(/\/{2,}/g, '/');
  for (const e of scope.outOfScope) {
    const { host: h, path: p } = splitEntry(e);
    if (h && !hostMatches(h, host)) continue;
    if (!p) return 'out';
    if (path && pathMatches(p, path)) return 'out';
  }
  if (LOOPBACK.test(host)) return 'lab';
  // a lab network name, or <container>.<network> (docker's embedded DNS)
  if (scope.lab.some((n) => host === n.toLowerCase() || host.endsWith(`.${n.toLowerCase()}`))) return 'lab';
  let hit: HostClass = 'unknown';
  for (const e of scope.inScope) {
    const { host: h, path: p } = splitEntry(e);
    if (!h || !hostMatches(h, host)) continue;
    const allowed = p ? [p] : scope.paths;
    if (!path || !allowed.length || allowed.some((g) => pathMatches(g, path))) return 'in';
    hit = 'in-bad-path';
  }
  return hit;
}

/** Several scope files (scope.yaml and targets/<t>/scope.yaml) as one: out anywhere wins, then lab, then in. */
export function classifyAll(scopes: Scope[], host: string, path?: string): HostClass {
  const all = scopes.map((s) => classify(s, host, path));
  for (const c of ['out', 'lab', 'in', 'in-bad-path'] as const) if (all.includes(c)) return c;
  return 'unknown';
}

/** The scope that lists this live host and whose testing hours are over now. Every file that lists it must be open. */
export function closedNow(scopes: Scope[], host: string, path: string | undefined, now: number): Scope | undefined {
  return scopes.find((s) => s.hours && !hoursOpen(s, now) && classify(s, host, path) === 'in');
}

// ---------------------------------------------------------------------------
// Pulling targets out of a tool call
// ---------------------------------------------------------------------------

export interface Target {
  host: string;
  path?: string;
}

const URL_RE = /\b[a-z][a-z0-9+.-]{1,15}:\/\/([^\s'"<>`/?#)]+)([^\s'"<>`\\)]*)/gi;
const HOST_HDR = /^[ \t]*host:[ \t]*([^\s]+)/gim;
const REQ_LINE = /^[ \t]*[A-Z]{3,10}[ \t]+(\/[^\s]*)[ \t]+HTTP\/[\d.]+/m;
const IPV4_ANY = /(?<![\w.])(\d{1,3}(?:\.\d{1,3}){3})(?![\w.])/g;
const HOSTISH = /^(?:[\w.+-]+@)?(\[[0-9a-f:]+\]|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+|localhost)(?::\d+)?(\/\S*)?$/i;
// shortcut: file names on a network command line (curl -o out.json) look like hosts; this list drops the common ones. Widen it when a hunt prompts on a file name.
const FILE_EXT = /\.(txt|json|xml|html?|ya?ml|csv|log|js|ts|py|sh|md|out|pcap|gz|tgz|zip|tar|jpg|png|pdf|conf|cfg|ini|key|pem|crt|req|har|lst|list)$/i;
const NET_CMDS = /^(curl|wget|httpx|nmap|ffuf|nc|ncat|netcat|ssh|scp|sftp|telnet|sqlmap|nuclei|gobuster|feroxbuster|masscan|http|xh|openssl|websocat|grpcurl)$/;
// flags of those commands whose value is a file, a body or a header, not a host
const VALUE_FLAG = /^-(o|O|w|i|iL|oN|oX|oA|oG|d|e|F|T|u|A|b|c|x|l|p|U|P|t|H|-output|-data[\w-]*|-wordlist|-user-agent|-cookie|-header)$/;

function addUrl(out: Target[], authority: string, path: string): void {
  // "http://lab\@live/": a browser reads lab (\ is /), curl reads live (lab\ is the user); both count
  if (authority.includes('\\')) addUrl(out, authority.slice(0, authority.indexOf('\\')), '');
  const host = normHost(authority.replace(/\\/g, ''));
  if (host) out.push({ host, ...(path ? { path: path.replace(/[?#].*$/, '') || '/' } : {}) });
}

/** URLs and raw HTTP requests (Host header plus request line) in a string. */
export function targetsInText(text: string): Target[] {
  const out: Target[] = [];
  // B=http://lab:8080; the end of a command is not part of the host
  for (const m of text.replace(/[;&|]+(?=\s|$)/g, ' ').matchAll(URL_RE)) addUrl(out, m[1], m[2]);
  const reqPath = REQ_LINE.exec(text)?.[1];
  for (const m of text.matchAll(HOST_HDR)) addUrl(out, m[1], reqPath ?? '');
  return out;
}

/**
 * Hosts a shell command reaches: URLs anywhere, IPv4 literals anywhere, and
 * host arguments of network commands (curl, wget, httpx, nmap, ffuf, nc, ssh...).
 * shortcut: regex on the command text misses hosts built at runtime; the egress gateway (PR 1b) is the boundary.
 */
export function targetsInCommand(cmd: string): Target[] {
  const out = targetsInText(cmd);
  for (const m of cmd.matchAll(IPV4_ANY)) out.push({ host: m[1] });
  // bash's /dev/tcp/host/port and socat's TCP:host:port
  for (const m of cmd.matchAll(SOCKET_RE)) out.push({ host: normHost(m[1] ?? m[2]) });
  for (const seg of cmd.split(/[;&|\n]+|\$\(|`/)) {
    const words = seg.trim().split(/\s+/).map((w) => w.replace(/^['"]|['"]$/g, ''));
    const at = words.findIndex((w) => NET_CMDS.test(w.replace(/^.*\//, '')));
    if (at < 0) continue;
    // -u and gobuster's -d name the target in these, not a user or a body
    const cmdName = words[at].replace(/^.*\//, '');
    const takesTarget = (w: string) => (w === '-u' && /^(gobuster|feroxbuster|ffuf|httpx|nuclei|sqlmap)$/.test(cmdName)) || (w === '-d' && cmdName === 'gobuster');
    let skip = false;
    for (const w of words.slice(at + 1)) {
      if (skip) {
        skip = false;
        continue;
      }
      if (VALUE_FLAG.test(w) && !takesTarget(w)) {
        skip = true;
        continue;
      }
      // -u=host, and httpx's -u a.com,b.com
      for (const v of w.replace(/^--?(?:u|url|d|domain)=/, '').split(',')) {
        if (v.startsWith('-') || v.includes('://') || FILE_EXT.test(v.replace(/\/.*$/, ''))) continue;
        const hm = HOSTISH.exec(v);
        if (hm) out.push({ host: normHost(hm[1]), ...(hm[2] ? { path: hm[2] } : {}) });
      }
    }
  }
  return out;
}

/** The shell command of a Bash call, with its continued lines joined as the shell does. */
const commandOf = (input: Record<string, unknown>) => (typeof input.command === 'string' ? input.command.replace(/\\\r?\n/g, '') : '');

/** One shell word, quoted parts included. */
const WORD = String.raw`(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\s;&|"'])+`;
/** The places in a command where a variable cannot name the host. */
const NO_HOST = [
  // X=...: where $X is used it is looked at again
  new RegExp(String.raw`(?<![\w-])(?!\w*_proxy=)[a-z_]\w*=${WORD}`, 'gi'),
  /\bfor\s+\w+\s+in\s[^;\n]*/g,
  // the port, path and query after a host that is written out (nc before localhost is taken out)
  /\b(?:nc|ncat|netcat|telnet)(?:\s+-[nvzuk]+)*\s+[\w.-]+\s+\$\w+/g,
  /(?<![\w./$-])(?:[a-z][a-z0-9+.-]*:\/\/[\w.-]+|localhost|[\w-]+(?:\.[\w-]+)+)(?::(?:\d+|\$\w+|\$\{\w+\}))?(?=[/?#\s"';&|)]|$)(?:[/?#][^\s"';|]*(?:"[^"\s]*"|'[^'\s]*')*)?/gi,
  // headers, bodies, methods, times and output files
  new RegExp(String.raw`(?<!\S)--(?:header|request|data[\w-]*|json|form|output|output-document|user-agent|user|cookie|cookie-jar|max-time|connect-timeout|timeout|retry|write-out)(?:=|\s+)${WORD}`, 'g'),
  new RegExp(String.raw`(?<=\bcurl\s(?:"[^"]*"|'[^']*'|[^;&|\n"'])*\s)-[fgiIjkLnNOqsSv0-46]*[HXdFAbcemowu]\s*${WORD}`, 'g'),
  new RegExp(String.raw`(?<=\bwget\s(?:"[^"]*"|'[^']*'|[^;&|\n"'])*\s)-[qcS]*O\s*${WORD}`, 'g'),
  new RegExp(String.raw`>>?(?!\s*["']?\/dev\/|>)\s*${WORD}`, 'g'),
];
/** Commands that only handle text or files. */
const TEXT_CMD = /(?<=^|[;&|\n({]|\b(?:do|then|else|if|while)\s)\s*(?:echo|printf|test|\[\[?|sleep|exit|awk|grep|jq|sed|cut|head|tail|cat|tee|wc|sort|mkdir|rm|cd)\s(?:"(?:[^"\\$]|\\.|\$(?!\())*"|'[^']*'|[^;&|\n<>`$"']|\$(?!\())*/g;
/** Arguments, options or whole commands that come from a file or a pipe. */
const FROM_INPUT = /\b(?:xargs|parallel|eval)\b|\|\s*(?:ba|z|da)?sh\b|\s-(?:K|iL)|--(?:config|input-file)\b/;

/**
 * Whether a variable, a substitution or a piped list in this command may name a
 * host: whatever is left once the places that cannot are taken out. A spelling
 * not known here counts as hidden.
 */
function hidesTarget(command: string): boolean {
  let cmd = command.replace(/`([^`]*)`/g, (_, inner) => `$(${inner})`);
  // B=http://lab:8080; curl $B/x: set once and written out, so it is no secret
  for (const [, name, value] of cmd.matchAll(new RegExp(String.raw`(?:^|[;&\n])\s*(?:export\s+)?([A-Za-z_]\w*)=(${WORD})(?=\s*(?:;|&&|\n))`, 'g'))) {
    if (/[$`]/.test(value) || [...cmd.matchAll(new RegExp(String.raw`(?<![\w$]|\$\{)${name}\b`, 'g'))].length > 1) continue;
    cmd = cmd.replace(new RegExp(String.raw`\$(?:${name}\b|\{${name}\})`, 'g'), () => value.replace(/["']/g, ''));
  }
  if (FROM_INPUT.test(cmd)) return true;
  cmd = cmd.replace(TEXT_CMD, (m) => (m.split(/\W+/).some((w) => NET_CMDS.test(w)) ? m : ' '));
  // a substitution in one of these places runs a command of its own: that stays
  for (const re of NO_HOST) cmd = cmd.replace(re, (m) => (m.includes('$(') ? ` ${m.slice(m.indexOf('$(') + 2)}` : ' '));
  return cmd.replace(/\$[?#!$]/g, '').includes('$');
}

const SOCKET_RE = /\/dev\/(?:tcp|udp)\/([^/\s'"]+)|\b(?:tcp|udp|ssl|openssl|tcp-connect)[46]?:(\[[0-9a-f:]+\]|[a-z0-9][a-z0-9.-]*)/gi;

const HOST_KEYS = new Set(['url', 'urls', 'uri', 'href', 'host', 'hosts', 'hostname', 'domain', 'domains', 'target', 'targets', 'address', 'addr', 'ip', 'ips', 'server', 'rhost', 'rhosts', 'endpoint', 'baseurl', 'base_url', 'origin']);

/** Targets in a structured tool input (WebFetch, browser, MCP): URL and host fields (strings or lists), and URLs or raw requests in any string. */
export function targetsInInput(input: unknown, depth = 0, key = ''): Target[] {
  const out: Target[] = [];
  if (depth > 16 || input === null || typeof input !== 'object') return out;
  const list = Array.isArray(input);
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    // a list's items are read under the list's own key: hosts: ["a.com", "b.com"]
    const name = list ? key : k.toLowerCase();
    if (typeof v === 'string') {
      const found = targetsInText(v);
      out.push(...found);
      const s = v.trim();
      if (!found.length && HOST_KEYS.has(name)) {
        const hm = HOSTISH.exec(s);
        if (hm) out.push({ host: normHost(hm[1]), ...(hm[2] ? { path: hm[2] } : {}) });
        else if (IPV4.test(s)) out.push({ host: s });
      }
    } else if (v && typeof v === 'object') out.push(...targetsInInput(v, depth + 1, name));
  }
  return out;
}

function stringsIn(input: unknown, depth = 0): string[] {
  if (typeof input === 'string') return [input];
  if (depth > 16 || !input || typeof input !== 'object') return [];
  return Object.values(input as Record<string, unknown>).flatMap((v) => stringsIn(v, depth + 1));
}

/** Words in free text that a scope file names (a Delegate brief, a python -c line): only listed hosts count, so prose does not prompt. */
export function listedHostsInText(text: string, scopes: Scope[]): Target[] {
  const out: Target[] = [];
  // split at URL, shell and socket punctuation too: H=host, /dev/tcp/host/443, TCP:host:80, user@host, //host/
  for (const w of text.split(/[\s'"`()[\]{},;<>/:=@|&$\\+]+/)) {
    const hm = HOSTISH.exec(w.replace(/[.:]+$/, ''));
    if (!hm || FILE_EXT.test(hm[1])) continue;
    const host = normHost(hm[1]);
    if (classifyAll(scopes, host, hm[2]) !== 'unknown') out.push({ host, ...(hm[2] ? { path: hm[2] } : {}) });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The decision
// ---------------------------------------------------------------------------

export type ScopeState = { kind: 'none' } | { kind: 'bad'; why: string } | { kind: 'ok'; scopes: Scope[]; files: string[] };

export interface GuardCall {
  tool: string;
  input: Record<string, unknown>;
  scope: ScopeState;
  /** Grants of the security session. A member's are ignored: lab only in v1. */
  grants: ScopeGrant[];
  member: boolean;
  now?: number;
}

export interface GuardVerdict {
  decision: 'deny' | 'ask';
  reason: string;
  /** Set on an ask whose only cause is that these hosts are in no scope file (or are spelled with a shell variable): what chat.autoApproveUnlisted lets pass. */
  unlisted?: string[];
  /** On an ask: every check it is for, by its name in permissions.bypass (session/bypass.ts). */
  asks?: BypassAsk[];
  /** On an ask: why only the owner's own yes may let it pass, never a switch: it reaches, or could reach, an out-of-scope host. */
  never?: string;
}

/** Caido MCP tools that send traffic (send, replay, batch, race, automate, fuzz). Reads (list, get, search) are left alone. */
// any server name the owner gave Caido (caido, caido-proxy, ...)
export const CAIDO_SEND = /^mcp__[^_]*caido[^_]*__(?!(?:caido_)?(?:list|get|delete|rename|search|export|update)_).*(send|replay|batch|race|fuzz|automate|resend|forward)/i;
const RACE = /^mcp__.*race_?window/i;

/** Hub-side fetchers: they run on the hub, outside the hunt container and its gateway, like WebFetch. */
const HUB_FETCH = new Set(['WebFetch', 'Capture', 'ReadPost', 'SaveInspiration', 'lib.capture']);
/** Tools whose text runs later in a new session outside this chain, so outside the guard: a routine or a watch. */
const LATER = new Set(['ScheduleRoutine', 'WatchCreate']);
/** Browser tools that run page code: a host in the code counts even without a scheme ("//live/", 'live' + path). */
const BROWSER_CODE = /^browser_(evaluate|run_code)/;

/** File tools: an agent that rewrites its own scope.yaml could move a denied host under a wide grant. */
const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const SCOPE_FILE = /(^|[/\\\s'"])scope\.ya?ml\b/i;
// shortcut: command words that can change a file; a script that writes scope.yaml by a built name is missed. PR 1b pins the scope a grant was issued on.
const SHELL_WRITE = />|\b(tee|sed|perl|mv|cp|rm|ln|dd|truncate|install|rsync|python3?|node|ruby|bun|yq)\b/;
// a command that steps around the egress gateway (HTTP(S)_PROXY): its requests are not checked, rated or counted on a grant
// shortcut: command text only; a program that opens raw sockets is missed. In the hunt's sandbox (security/sandbox.ts) it has no route out; without bwrap or on a paired device it does.
const PROXY_OFF = /--no-?proxy\b|--proxy\b|--socks\w*\b|\bcurl\b[^\n;&|]*\s-x\b|\bunset\b[^;&|\n]*\b(?:https?|all)_proxy\b|\benv\b[^;&|\n]*\s-(?:u\s*\S*_proxy\b|i\b)|\b(?:no|https?|all)_proxy=|trust_env\s*=\s*False/i;

/** Tools that can reach the network (the shell, hub fetchers, the browser, Delegate, routines and watches, every MCP tool), plus file tools for scope-file edits. */
export function guardedTool(name: string): boolean {
  return name === 'Bash' || name === 'Delegate' || HUB_FETCH.has(name) || LATER.has(name) || EDIT_TOOLS.has(name) || name.startsWith('browser_') || name.startsWith('mcp__');
}

function editsScopeFile(tool: string, input: Record<string, unknown>): boolean {
  if (EDIT_TOOLS.has(tool)) return SCOPE_FILE.test(String(input.file_path ?? input.notebook_path ?? ''));
  const cmd = tool === 'Bash' && typeof input.command === 'string' ? input.command : '';
  return SCOPE_FILE.test(cmd) && SHELL_WRITE.test(cmd);
}

function targetsOf(call: GuardCall, scopes: Scope[]): Target[] {
  const { tool, input } = call;
  if (tool === 'Bash') {
    const cmd = commandOf(input);
    return [...targetsInCommand(cmd), ...listedHostsInText(cmd, scopes)];
  }
  if (tool === 'Delegate' || LATER.has(tool)) {
    const text = [input.prompt, input.description, input.title, input.url].filter((x) => typeof x === 'string').join('\n');
    // the brief carries the network task to another device: URLs, IPs and listed hosts count, other prose does not
    return [...targetsInText(text), ...[...text.matchAll(IPV4_ANY)].map((m) => ({ host: m[1] })), ...listedHostsInText(text, scopes)];
  }
  if (BROWSER_CODE.test(tool)) return [...targetsInInput(input), ...stringsIn(input).flatMap((s) => listedHostsInText(s, scopes))];
  return targetsInInput(input);
}

/**
 * The guard's answer for one call, or undefined to pass (no decision: the
 * normal permission rules apply). Table, design 4.4:
 *
 * | host          | WebFetch (on the hub)  | Bash, browser, MCP, Delegate        |
 * | lab           | pass                   | pass                                |
 * | out_of_scope  | deny                   | deny                                |
 * | in_scope      | deny (use validator)   | pass with a live grant, else ask    |
 * | not listed    | pass (research)        | ask (`unlisted` names the hosts)    |
 * | no scope file | ask                    | ask                                 |
 *
 * A member's in-scope call is denied (lab only in v1). Caido
 * race_window_send is denied unless every host is lab (it sends from raw
 * sockets, around the proxy). A Caido send with no host it can read asks.
 */
export function decide(call: GuardCall): GuardVerdict | undefined {
  const { tool } = call;
  if (!guardedTool(tool)) return undefined;
  const hosts = EDIT_TOOLS.has(tool) ? undefined : decideHosts(call);
  if (!editsScopeFile(tool, call.input)) return hosts;
  // the same command may also reach a host; one that only writes its name into the file looks the same here, so the owner may still say yes
  const never = hosts?.decision === 'deny' ? `${hosts.reason} To change scope.yaml, use Edit or Write.` : hosts?.never;
  return { decision: 'ask', asks: ['scope-file', ...(hosts?.asks ?? [])], ...(never ? { never } : {}), reason: 'Scope guard: this call changes a scope.yaml. The owner sets the scope; approve only if you asked for this change.' };
}

function decideHosts(call: GuardCall): GuardVerdict | undefined {
  const { tool } = call;
  const now = call.now ?? Date.now();
  const scopes = call.scope.kind === 'ok' ? call.scope.scopes : [];
  const seen = new Map<string, Target>();
  for (const t of targetsOf(call, scopes)) if (t.host) seen.set(`${t.host}\u0000${t.path ?? ''}`, t);
  const targets = [...seen.values()];
  const race = RACE.test(tool);
  const proxyOff = tool === 'Bash' && PROXY_OFF.test(commandOf(call.input));
  const blind = proxyOff && hidesTarget(commandOf(call.input));
  const offAsk = (where: string): GuardVerdict => ({ decision: 'ask', asks: ['security-other'], reason: `Scope guard: this command turns off the hunt's egress gateway (proxy variables), so ${where} would not be checked or counted on a grant. Approve only if it reaches lab hosts.` });

  const unseen = { never: "Scope guard: this command goes around the hunt's egress gateway and does not show every host it reaches. Leave the proxy settings alone, or write each lab host out in the command; a variable in the port, the path, a header, the body or an output file is fine." };

  if (!targets.length) {
    if (proxyOff) return { ...offAsk('its requests'), ...unseen };
    if (race) return { decision: 'deny', reason: 'Scope guard: Caido race_window_send sends from raw sockets around the proxy, and no lab host was named. Run races only against the lab stack.' };
    if (CAIDO_SEND.test(tool)) return { decision: 'ask', asks: ['security-other'], reason: `Scope guard: ${tool} sends traffic and the target host is not in the call. Check it is a lab host or covered by an approval grant.` };
    return undefined;
  }
  if (call.scope.kind !== 'ok') {
    const why = call.scope.kind === 'bad' ? `the scope file is not usable (${call.scope.why})` : 'no scope.yaml was found for this hunt';
    if (race) return { decision: 'deny', reason: `Scope guard: Caido race_window_send is only for lab hosts, and ${why}.` };
    return { decision: 'ask', asks: ['security-other'], ...(blind ? unseen : {}), reason: `Scope guard: ${why}. ${tool} would reach ${targets.map((t) => t.host).join(', ')}.` };
  }

  const live = call.member ? [] : call.grants.filter((g) => grantLive(g, now));
  let deny: string | undefined;
  let ask: string | undefined;
  let needsGrant = false;
  const unlisted: string[] = [];
  for (const t of targets) {
    const where = `${t.host}${t.path ?? ''}`;
    const c = classifyAll(scopes, t.host, t.path);
    if (c === 'lab') continue;
    if (race) deny ??= `Caido race_window_send to ${where} is refused: it bypasses the proxy, so it runs only against lab hosts.`;
    else if (c === 'out') deny ??= `${where} is out of scope in scope.yaml.`;
    else if (c === 'in-bad-path') deny ??= `${where} is outside the in-scope paths in scope.yaml.`;
    else if (c === 'in') {
      if (HUB_FETCH.has(tool)) deny ??= `${t.host} is a live in-scope target. ${tool} runs on the hub, outside the egress gateway; send it through the validator in the hunt container.`;
      else if (LATER.has(tool)) deny ??= `${t.host} is a live in-scope target. ${tool} runs later in a new session outside this hunt's scope guard and grants; unattended runs stay lab-only.`;
      else if (call.member) deny ??= `${t.host} is a live target. Security mode is lab-only for members in v1.`;
      else if (closedNow(scopes, t.host, t.path, now)) deny ??= `${t.host} may be tested only ${hoursText(closedNow(scopes, t.host, t.path, now)!)} (testing_hours in scope.yaml).`;
      else if (!live.some((g) => g.hosts.some((h) => hostMatches(h, t.host)))) {
        needsGrant = true;
        ask ??= `${t.host} is in scope but no live approval grant covers it. Approve this call, or issue a grant (hosts, accounts, budget, rate, at most 24 h).`;
      }
    } else if (!HUB_FETCH.has(tool)) {
      unlisted.push(t.host);
      ask ??= `${t.host} is not listed in scope.yaml. Approve only if it is not a target (docs, a package registry).`;
    }
  }
  if (deny) return { decision: 'deny', reason: `Scope guard: ${deny}` };
  const asks: BypassAsk[] = [...(needsGrant ? (['live-hosts'] as const) : []), ...(unlisted.length ? (['unlisted-hosts'] as const) : [])];
  // a variable port is fine; a variable or a pattern in the name is not
  const hidden = unlisted.find((h) => !/^[\w.:-]+$/.test(h.replace(/:\$[^:]*$/, '')));
  const never = hidden && { never: `Scope guard: ${hidden} does not show which host this reaches, so it cannot be checked against scope.yaml. Write the host out in the command and run it again; a variable in the port or the path is fine.` };
  if (blind || (proxyOff && targets.some((t) => classifyAll(scopes, t.host, t.path) !== 'lab'))) {
    const off = offAsk(blind ? 'its requests' : targets.map((t) => t.host).join(', '));
    return { ...off, asks: [...off.asks!, ...asks], ...(blind ? unseen : never) };
  }
  if (ask) return { decision: 'ask', reason: `Scope guard: ${ask}`, asks, ...never, ...(needsGrant ? {} : { unlisted: [...new Set(unlisted)] }) };
  return undefined;
}
