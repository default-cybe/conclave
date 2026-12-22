/** Encoders, decoders, hashes and lookup links for the review desk's local tools. Pure: nothing here sends anything. */

export const CODEC_MAX_CHARS = 200_000;

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export const OPS = [
  { value: 'base64-decode', label: 'Base64 decode' },
  { value: 'base64-encode', label: 'Base64 encode' },
  { value: 'url-decode', label: 'URL decode' },
  { value: 'url-encode', label: 'URL encode' },
  { value: 'hex-decode', label: 'Hex decode' },
  { value: 'hex-encode', label: 'Hex encode' },
  { value: 'html-decode', label: 'HTML entities decode' },
  { value: 'html-encode', label: 'HTML entities encode' },
  { value: 'jwt', label: 'JWT read' },
  { value: 'rot13', label: 'ROT13' },
  { value: 'SHA-1', label: 'SHA-1' },
  { value: 'SHA-256', label: 'SHA-256' },
  { value: 'SHA-512', label: 'SHA-512' },
] as const;
export type Op = (typeof OPS)[number]['value'];

const hex = (b: Uint8Array, gap = '') => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(gap);

/** UTF-16LE text whose every second byte is zero, as in PowerShell's -EncodedCommand. */
function utf16(b: Uint8Array): string | null {
  return b.length >= 4 && b.length % 2 === 0 && b.every((x, i) => (i % 2 ? x === 0 : x !== 0)) ? new TextDecoder('utf-16le').decode(b) : null;
}

/** Text when the bytes are UTF-8 or plain UTF-16, else hex, so binary never shows as broken characters. */
function show(bytes: Uint8Array): string {
  try {
    return utf16(bytes) ?? new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return `Not text, shown as hex:\n${hex(bytes, ' ')}`;
  }
}

function fromBase64(text: string): Uint8Array {
  const s = text.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

function entity(whole: string, name: string): string {
  if (name[0] !== '#') return NAMED[name.toLowerCase()] ?? whole;
  const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
}

function readJwt(text: string): string {
  const parts = text.trim().replace(/^Bearer\s+/i, '').split('.');
  if (parts.length !== 3) throw new Error('a JWT has three parts split by dots');
  const [head, body] = parts.slice(0, 2).map((p) => JSON.stringify(JSON.parse(new TextDecoder().decode(fromBase64(p))), null, 2));
  return `${head}\n\n${body}\n\n${parts[2] ? 'The signature was not checked.' : 'This token has no signature.'}`;
}

export async function runOp(op: Op, text: string): Promise<Result<string>> {
  if (!text) return { ok: false, error: 'Paste some text first.' };
  if (text.length > CODEC_MAX_CHARS) return { ok: false, error: `Too long: the limit is ${CODEC_MAX_CHARS.toLocaleString('en-US')} characters.` };
  const bytes = () => new TextEncoder().encode(text);
  try {
    switch (op) {
      case 'base64-decode':
        return { ok: true, value: show(fromBase64(text)) };
      case 'base64-encode':
        return { ok: true, value: toBase64(bytes()) };
      case 'url-decode':
        return { ok: true, value: decodeURIComponent(text.replace(/\+/g, ' ')) };
      case 'url-encode':
        return { ok: true, value: encodeURIComponent(text) };
      case 'hex-decode': {
        const s = text.replace(/0x|\\x|[\s:,]/gi, '');
        if (s.length % 2 || /[^0-9a-f]/i.test(s)) throw new Error('expected pairs of 0-9 and a-f');
        return { ok: true, value: show(Uint8Array.from(s.match(/../g) ?? [], (p) => parseInt(p, 16))) };
      }
      case 'hex-encode':
        return { ok: true, value: hex(bytes()) };
      case 'html-decode':
        return { ok: true, value: text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, entity) };
      case 'html-encode':
        return { ok: true, value: text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`) };
      case 'jwt':
        return { ok: true, value: readJwt(text) };
      case 'rot13':
        return { ok: true, value: text.replace(/[a-z]/gi, (c) => String.fromCharCode(c.charCodeAt(0) + (c.toLowerCase() < 'n' ? 13 : -13))) };
      default:
        if (!globalThis.crypto?.subtle) return { ok: false, error: 'Hashes need Conclave open over HTTPS or localhost.' };
        return { ok: true, value: hex(new Uint8Array(await crypto.subtle.digest(op, bytes()))) };
    }
  } catch (e) {
    return { ok: false, error: `Could not read it: ${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Automatic detection
// ---------------------------------------------------------------------------

export interface Step {
  /** Short name for the screen. */
  name: string;
  op: Op | 'unescape' | 'binary-decode' | 'base32-decode' | 'gunzip' | 'inflate' | 'inflate-raw' | 'json' | 'unix-time';
  /** The text after this step. */
  text: string;
}

export interface Detection {
  /** Outermost first. */
  steps: Step[];
  text: string;
  /** What the final value is, when it can be named but not decoded. */
  found?: string;
}

const MAX_LAYERS = 8;

const MAGIC: Array<[string, number[]]> = [
  ['PNG image', [0x89, 0x50, 0x4e, 0x47]],
  ['JPEG image', [0xff, 0xd8, 0xff]],
  ['PDF file', [0x25, 0x50, 0x44, 0x46, 0x2d]],
  ['ZIP archive', [0x50, 0x4b, 0x03, 0x04]],
  ['ELF program', [0x7f, 0x45, 0x4c, 0x46]],
];

function compression(b: Uint8Array): 'gzip' | 'deflate' | null {
  if (b[0] === 0x1f && b[1] === 0x8b && b[2] === 8) return 'gzip';
  return b[0] === 0x78 && [0x01, 0x5e, 0x9c, 0xda].includes(b[1]) ? 'deflate' : null;
}

function fileKind(b: Uint8Array): string | undefined {
  // "MZ" alone is also two letters: a program has a header with zero bytes
  if (b[0] === 0x4d && b[1] === 0x5a && b.length >= 64 && b.subarray(0, 64).includes(0)) return 'Windows program (MZ)';
  return MAGIC.find(([, sig]) => sig.every((x, i) => b[i] === x))?.[0];
}

const PRINTABLE = /[\p{L}\p{M}\p{N}\p{P}\p{S}\p{Zs}\t\n\r]/gu;
const CONTROL = /[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/;

/** The bytes as text when they are UTF-8 or plain UTF-16 and at least `min` of it is printable. */
function readable(b: Uint8Array, min = 0.95): string | null {
  try {
    const s = utf16(b) ?? new TextDecoder('utf-8', { fatal: true }).decode(b);
    return s && (s.match(PRINTABLE)?.length ?? 0) >= [...s].length * min ? s : null;
  } catch {
    return null;
  }
}

class TooBig extends Error {}

/** Unpacks no more than the size limit, so a decompression bomb stops early. */
async function inflate(bytes: Uint8Array, format: 'gzip' | 'deflate' | 'deflate-raw'): Promise<Uint8Array> {
  const reader = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream(format)).getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > CODEC_MAX_CHARS) {
      void reader.cancel().catch(() => {});
      throw new TooBig(`The compressed data unpacks past ${CODEC_MAX_CHARS.toLocaleString('en-US')} bytes, so it was not opened.`);
    }
    parts.push(value as Uint8Array<ArrayBuffer>);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

const fromHex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], (p) => parseInt(p, 16));

function hexBytes(t: string): Uint8Array | null {
  const escaped = /^(?:\\x[0-9a-f]{2})+$/i.test(t);
  const tokens = escaped ? [t.replace(/\\x/gi, '')] : t.split(/[\s:,]+/).filter(Boolean);
  let s = '';
  for (const token of tokens) {
    const h = token.replace(/^0x/i, '');
    if (!h || h.length % 2 || /[^0-9a-f]/i.test(h)) return null;
    s += h;
  }
  // short or digits-only values are far more often numbers than hex
  if (!escaped && (s.length < 8 || /^\d+$/.test(t))) return null;
  return s ? fromHex(s) : null;
}

function base32Bytes(t: string): Uint8Array | null {
  if (!/^[A-Z2-7]+={0,6}$/.test(t)) return null;
  const s = t.replace(/=/g, '');
  if (s.length < 8 || ![0, 2, 4, 5, 7].includes(s.length % 8) || (t.includes('=') && t.length % 8)) return null;
  const out: number[] = [];
  let buf = 0;
  let bits = 0;
  for (const c of s) {
    buf = ((buf << 5) | 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c)) & 0xfff;
    bits += 5;
    if (bits >= 8) out.push((buf >> (bits -= 8)) & 0xff);
  }
  return Uint8Array.from(out);
}

function base64Bytes(t: string): Uint8Array | null {
  // line breaks only (wrapped Base64): text with spaces is words
  const s = t.replace(/[\r\n]+/g, '');
  if (!/^(?:[A-Za-z0-9+/]+|[A-Za-z0-9_-]+)={0,2}$/.test(s)) return null;
  const padded = s.endsWith('=');
  if (s.length < (padded ? 4 : 8) || (padded ? s.length % 4 !== 0 : s.length % 4 === 1) || /^(?:\d+|[0-9a-f]+)$/i.test(s)) return null;
  try {
    const bytes = fromBase64(s);
    // encoders leave the unused last bits at zero; words such as "env=" do not
    return toBase64(bytes).replace(/=+$/, '') === s.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/') ? bytes : null;
  } catch {
    return null;
  }
}

function binaryBytes(t: string): Uint8Array | null {
  if (!/^[01\s]+$/.test(t)) return null;
  const s = t.replace(/\s+/g, '');
  return s.length >= 16 && s.length % 8 === 0 ? Uint8Array.from(s.match(/.{8}/g)!, (p) => parseInt(p, 2)) : null;
}

/** \uXXXX and \xXX. A run of \x is read as UTF-8 bytes when it is valid UTF-8. */
function unescapeText(t: string): string {
  return t.replace(/(?:\\x[0-9a-f]{2})+|\\u\{[0-9a-f]{1,6}\}|\\u[0-9a-f]{4}/gi, (run) => {
    if (run[1] === 'x' || run[1] === 'X') {
      const bytes = fromHex(run.replace(/\\x/gi, ''));
      return readable(bytes, 0) ?? Array.from(bytes, (c) => String.fromCharCode(c)).join('');
    }
    const code = parseInt(run.replace(/[\\u{}]/gi, ''), 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : run;
  });
}

function percentText(t: string): string {
  if (!/%[0-9a-f]{2}/i.test(t)) return t;
  // "+" is a space only in a query or form string
  const s = t.includes('=') && !/\s/.test(t) ? t.replace(/\+/g, ' ') : t;
  return s.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

/** A value that is named and left alone. */
function identify(t: string): string | undefined {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t)) return 'UUID.';
  if (/^-----BEGIN [A-Z0-9 ]{1,64}-----/.test(t)) return 'PEM block.';
  if (/^\$2[abxy]\$\d\d\$[./A-Za-z0-9]{53}$/.test(t)) return 'bcrypt password hash. A hash cannot be decoded.';
  if (/^\$argon2(?:id|i|d)\$/.test(t)) return 'argon2 password hash. A hash cannot be decoded.';
  if (/^[0-9a-f]+$/i.test(t) && HASHES[t.length] && readable(fromHex(t), 1) === null) return `${HASHES[t.length]}, going by its length. A hash cannot be decoded.`;
}

/** Indented JSON. Undefined when the indent alone would swamp the tab: a short text of deep brackets grows a thousandfold. Throws on bad JSON. */
export function indentJson(text: string): string | undefined {
  const value: unknown = JSON.parse(text);
  let size = text.length;
  let depth = 0;
  for (const [m] of text.matchAll(/"(?:[^"\\]|\\.)*"|[[\]{},]/g)) {
    if (m[0] === '"') continue;
    if (m === '[' || m === '{') depth++;
    else if (m !== ',') depth--;
    size += 2 * depth + 1;
    if (size > 10 * CODEC_MAX_CHARS) return undefined;
  }
  return JSON.stringify(value, null, 2);
}

function jsonText(t: string): string | null {
  if (t[0] !== '{' && t[0] !== '[') return null;
  try {
    return indentJson(t) ?? t;
  } catch {
    return null;
  }
}

function unixTime(t: string): string | null {
  if (!/^(?:\d{9,10}|\d{12,13})$/.test(t)) return null;
  const ms = Number(t) * (t.length > 10 ? 1 : 1000);
  // 2001-01-01 to the end of 2100
  if (ms < 978_307_200_000 || ms >= 4_133_980_800_000) return null;
  return new Date(ms).toISOString().replace('T', ' ').replace(/(\.000)?Z$/, ' UTC');
}

type Layer = Step & { bytes?: Uint8Array; last?: boolean; found?: string };

const fromBytes = (name: string, op: Step['op'], bytes: Uint8Array, text: string | null): Layer => ({ name, op, bytes, text: text ?? show(bytes) });

/** The one decode step that fits this text, or null. */
async function peel(t: string): Promise<Layer | null> {
  const token = /^(?:Bearer\s+)?([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/i.exec(t);
  if (token?.[1].startsWith('ey')) {
    try {
      return { name: 'JWT read', op: 'jwt', text: readJwt(t), last: true };
    } catch {
      // not a JWT after all
    }
  }
  const json = jsonText(t);
  if (json !== null) return { name: 'JSON', op: 'json', text: json, last: true };
  const time = unixTime(t);
  if (time) return { name: 'Unix time', op: 'unix-time', text: time, last: true };

  const guesses: Array<[string, Step['op'], () => Uint8Array | null]> = [
    ['Binary decode', 'binary-decode', () => binaryBytes(t)],
    ['Hex decode', 'hex-decode', () => hexBytes(t)],
    ['Base32 decode', 'base32-decode', () => base32Bytes(t)],
    [/[-_]/.test(t) ? 'Base64url decode' : 'Base64 decode', 'base64-decode', () => base64Bytes(t)],
  ];
  for (const [name, op, read] of guesses) {
    const bytes = read();
    if (!bytes) continue;
    let text = readable(bytes);
    // a letters-only value is usually a word or a name: it needs padding or length, and plain ASCII out
    if (text !== null && /^[A-Za-z_-]+={0,6}$/.test(t) && ((t.length < 12 && !t.endsWith('=')) || /[^\t\n\r -~]/.test(text))) continue;
    if (text !== null || compression(bytes) || fileKind(bytes)) return fromBytes(name, op, bytes, text);
    // raw deflate (SAML requests) has no magic bytes: only a clean text result counts
    if (op === 'base64-decode' && bytes.length >= 8) {
      try {
        const raw = await inflate(bytes, 'deflate-raw');
        if (raw.length >= 8 && readable(raw, 1) !== null) return fromBytes(name, op, bytes, null);
      } catch (e) {
        if (e instanceof TooBig) throw e;
      }
    }
  }

  const changed = (name: string, op: Step['op'], text: string): Layer | null =>
    // control characters out of text with spaces means it was code, not an encoded value
    text === t || (/\s/.test(t) && CONTROL.test(text)) ? null : { name, op, text };
  return (
    changed('URL decode', 'url-decode', percentText(t)) ??
    changed('HTML entities decode', 'html-decode', t.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, entity)) ??
    changed('Unescape', 'unescape', unescapeText(t))
  );
}

/** Peels encoding layers off a pasted value. Never throws; nothing leaves the tab. */
export async function detect(input: string): Promise<Result<Detection>> {
  if (!input.trim()) return { ok: false, error: 'Paste some text first.' };
  if (input.length > CODEC_MAX_CHARS) return { ok: false, error: `Too long: the limit is ${CODEC_MAX_CHARS.toLocaleString('en-US')} characters.` };
  const steps: Step[] = [];
  const seen = new Set([input.trim()]);
  let text = input;
  let bytes: Uint8Array | undefined;
  let found: string | undefined;
  try {
    while (steps.length < MAX_LAYERS) {
      const packed = bytes && compression(bytes);
      const binary = !!bytes && readable(bytes) === null;
      let next: Layer | null = null;
      if (bytes && binary && !packed) {
        const kind = fileKind(bytes);
        if (kind) found = `${kind}. Not text, so it is shown as hex.`;
        // only Base64 is taken as raw deflate
        if (kind || steps[steps.length - 1].op !== 'base64-decode') break;
      }
      if (bytes && (packed || binary)) {
        const format = packed || 'deflate-raw';
        try {
          const out = await inflate(bytes, format);
          const [name, op] = format === 'gzip' ? (['Gzip decompress', 'gunzip'] as const) : format === 'deflate' ? (['Zlib decompress', 'inflate'] as const) : (['Deflate decompress', 'inflate-raw'] as const);
          next = fromBytes(name, op, out, readable(out));
        } catch (e) {
          if (e instanceof TooBig) throw e;
          // "x^" is also how zlib starts: readable text goes on as text
          if (binary) {
            found = 'Compressed data that is damaged or cut short.';
            break;
          }
        }
      }
      if (!next) {
        const t = text.trim();
        found = identify(t);
        if (found) break;
        next = await peel(t);
        if (!next || seen.has(next.text.trim())) {
          // a JSON value that was already laid out still counts as recognised
          if (next?.op !== 'json') break;
        }
      }
      steps.push({ name: next.name, op: next.op, text: next.text });
      seen.add(next.text.trim());
      text = next.text;
      bytes = next.bytes;
      if (next.last) break;
    }
  } catch (e) {
    return { ok: false, error: e instanceof TooBig ? e.message : `Could not read it: ${(e as Error).message}` };
  }
  return { ok: true, value: { steps, text, found } };
}

export interface Lookup {
  kind: string;
  links: Array<{ label: string; url: string }>;
}

const HASHES: Record<number, string> = { 32: 'MD5 or NTLM hash', 40: 'SHA-1 hash', 64: 'SHA-256 hash', 128: 'SHA-512 hash' };

/** Where to look something up. Links only: a site learns the value when the owner opens it. */
export function lookup(text: string): Lookup | null {
  // half an emoji (a paste cut at the field's limit) would make encodeURIComponent throw
  const t = text.trim().replace(/[\ud800-\udfff]/gu, '\ufffd');
  if (!t) return null;
  const q = encodeURIComponent(t).replace(/'/g, '%27');
  const cve = /^CVE-(\d{4}-\d{4,19})$/i.exec(t)?.[1];
  if (cve)
    return {
      kind: 'CVE',
      links: [
        { label: 'NVD', url: `https://nvd.nist.gov/vuln/detail/CVE-${cve}` },
        { label: 'CVE.org', url: `https://www.cve.org/CVERecord?id=CVE-${cve}` },
        { label: 'Exploit-DB', url: `https://www.exploit-db.com/search?cve=${cve}` },
        { label: 'GitHub advisories', url: `https://github.com/advisories?query=CVE-${cve}` },
        { label: 'HackerOne reports', url: `https://hackerone.com/hacktivity/overview?queryString=CVE-${cve}` },
      ],
    };
  const cwe = /^CWE-(\d{1,5})$/i.exec(t)?.[1];
  if (cwe) return { kind: 'CWE', links: [{ label: 'MITRE CWE', url: `https://cwe.mitre.org/data/definitions/${cwe}.html` }] };
  if (/^[0-9a-f]+$/i.test(t) && HASHES[t.length]) return { kind: HASHES[t.length], links: [{ label: 'CrackStation (paste it there)', url: 'https://crackstation.net/' }] };
  const host = /^(?:https?:\/\/)?((?:[a-z0-9-]{1,63}\.)+[a-z]{2,24})(?:[:/?#]|$)/i.exec(t)?.[1].toLowerCase();
  if (host)
    return {
      kind: 'Domain',
      links: [
        { label: 'crt.sh certificates', url: `https://crt.sh/?q=${host}` },
        { label: 'Wappalyzer technologies', url: `https://www.wappalyzer.com/lookup/${host}/` },
      ],
    };
  return {
    kind: 'Product or keyword',
    links: [
      { label: 'NVD', url: `https://nvd.nist.gov/vuln/search#/nvd/home?keyword=${q}&resultType=records` },
      { label: 'Exploit-DB', url: `https://www.exploit-db.com/search?q=${q}` },
      { label: 'GitHub advisories', url: `https://github.com/advisories?query=${q}` },
      { label: 'HackerOne reports', url: `https://hackerone.com/hacktivity/overview?queryString=${q}` },
    ],
  };
}

export const RESOURCES: Lookup[] = [
  {
    kind: 'Tools and lists',
    links: [
      { label: 'CyberChef', url: 'https://gchq.github.io/CyberChef/' },
      { label: 'SecLists', url: 'https://github.com/danielmiessler/SecLists' },
      { label: 'Nmap reference', url: 'https://nmap.org/book/man.html' },
      { label: 'Gobuster', url: 'https://github.com/OJ/gobuster' },
    ],
  },
  {
    kind: 'Practice',
    links: [
      { label: 'PentesterLab', url: 'https://pentesterlab.com/' },
      { label: 'Hacker101', url: 'https://www.hacker101.com/resources' },
      { label: 'CTFtime events', url: 'https://ctftime.org/event/list/upcoming' },
      { label: 'TryHackMe OWASP Top 10', url: 'https://tryhackme.com/room/owasptop10' },
      { label: 'TryHackMe IDOR', url: 'https://tryhackme.com/room/idor' },
      { label: 'TryHackMe Docker Rodeo', url: 'https://tryhackme.com/room/dockerrodeo' },
    ],
  },
  {
    kind: 'Reports and write-ups',
    links: [
      { label: 'HackerOne reports', url: 'https://hackerone.com/hacktivity/overview' },
      { label: 'Vulnerability Lab', url: 'https://www.vulnerability-lab.com/' },
      { label: 'NDevTK write-ups', url: 'https://ndevtk.github.io/writeups/' },
    ],
  },
];
