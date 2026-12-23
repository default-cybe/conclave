/**
 * Takes the secrets out of one exchange before it is shown or stored. Each
 * value becomes secret_<12 hex>, an HMAC under the store's own key: the same
 * value gives the same mark, so two identities can be told apart, and a weak
 * password cannot be guessed back from an exported mark.
 *
 * Feed it every part first (learn*), then read the parts back: a value seen
 * in a credential position is taken out wherever else it turns up.
 */
import { createHmac } from 'node:crypto';
import { redactSecretsWith } from '../../memory/secrets';
import { templateSegment } from '../../browser/endpoints';

export type Pairs = Array<[string, string]>;

const MARK = /secret_[0-9a-f]{12}/;
export const hasMark = (s: string) => MARK.test(s);

/** Characters of a body that are kept. */
export const BODY_CHARS = 16_384;
const WINDOW = 65_536;
/** Left off the end of a cut window: a secret cut in half there is not recognised. */
const EDGE = 4_096;
const MAX_KNOWN = 3_000;

const SECRET_JOINED = /passw|passphrase|passcode|secret|token|credential|apikey|accesskey|privatekey|jwt|bearer|csrf|xsrf|session|cookie|authoriz|authentic/;
const SECRET_WORDS = new Set(['pass', 'pwd', 'pin', 'otp', 'totp', 'auth', 'sid', 'sig', 'signature', 'nonce']);
/** token_type and session_count describe a secret; they do not hold one. */
const DESCRIBES = new Set(['type', 'expires', 'expiry', 'expiration', 'ttl', 'count', 'length', 'limit', 'field', 'name', 'status', 'required', 'enabled', 'algorithm', 'method', 'url', 'uri', 'endpoint', 'at', 'in']);
const OPEN_HEADERS = /^(?:access-control-.*|www-authenticate|idempotency-key|sec-.*)$/i;
/** verificationCode, sms_code, backupCodes: not a bare code, which is mostly an error's. */
const CODE = /(?:verif(?:y|ication)|confirm(?:ation)?|security|auth\w*|login|signin|sms|email|phone|otp|mfa|2fa|twofactor|onetime|recovery|backup|reset|access|device)codes?$/;
const TYPED = new RegExp(`passw|passphrase|passcode|^(?:pass|pwd|pin|otp|totp)$|${CODE.source}`);

export const wordsOf = (name: string) => name.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z\d]+/).filter(Boolean);

/** Whether a field with this name holds a secret. */
export function secretName(name: string): boolean {
  const words = wordsOf(name);
  if (!words.length || DESCRIBES.has(words[words.length - 1])) return false;
  const joined = words.join('');
  return SECRET_JOINED.test(joined) || CODE.test(joined) || words.some((w) => SECRET_WORDS.has(w));
}

export function secretHeader(name: string): boolean {
  return !OPEN_HEADERS.test(name) && (secretName(name) || wordsOf(name).includes('key'));
}

/** A header that says who sends the request; a CSRF token or a nonce does not. */
export const identityHeader = (name: string) => secretHeader(name) && !/csrf|xsrf|nonce|signature/i.test(name);

const decode = (s: string) => {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return s;
  }
};

export function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function cookiePairs(header: string): Pairs {
  return header.split(';').flatMap((p): Pairs => {
    const i = p.indexOf('=');
    return i > 0 ? [[p.slice(0, i).trim(), p.slice(i + 1).trim()]] : [];
  });
}

export class Redactor {
  private known = new Map<string, string>();
  private sorted?: Array<[string, string]>;

  constructor(private readonly key: string) {}

  hash(value: string): string {
    return createHmac('sha256', this.key).update(value).digest('hex').slice(0, 12);
  }

  mark(value: string): string {
    return hasMark(value) || !value ? value : `secret_${this.hash(value)}`;
  }

  /** Remember a value to take out everywhere. `sure`: the owner's own or a password, so a short one counts too. */
  learn(value: string, sure = false): void {
    const v = value.trim().replace(/^"|"$/g, '');
    if (hasMark(v) || v.length < (sure ? 4 : 6) || (!sure && v.length < 8 && !(/\d/.test(v) && /[a-z]/i.test(v)))) return;
    if (this.known.size > MAX_KNOWN && !sure) return;
    const mark = this.mark(v);
    const b64 = Buffer.from(v).toString('base64').replace(/=+$/, '');
    // a form encodes more than encodeURIComponent does, such as ! and a space as +
    const inForm = new URLSearchParams([['', v]]).toString().slice(1);
    for (const form of [v, encodeURIComponent(v), inForm, JSON.stringify(v).slice(1, -1), b64, b64.replace(/\+/g, '-').replace(/\//g, '_')]) if (!this.known.has(form)) this.known.set(form, mark);
    this.sorted = undefined;
    const jwt = /^[\w-]{10,}\.([\w-]{10,})\.([\w-]*)$/.exec(v);
    for (const part of jwt?.slice(1) ?? []) if (part.length >= 16 && !this.known.has(part)) this.known.set(part, mark);
  }

  /** The parts of a header value that are secret on their own. */
  private learnHeader(name: string, value: string, sure: boolean): void {
    if (/^cookie$/i.test(name)) return cookiePairs(value).forEach(([, v]) => this.learn(v, sure));
    if (/^set-cookie$/i.test(name)) return this.learn(value.split(';')[0].replace(/^[^=]*=/, ''), sure);
    const m = /^([\w-]+)\s+(\S.*)$/.exec(value);
    if (m && /^basic$/i.test(m[1])) for (const p of Buffer.from(m[2], 'base64').toString().split(/:(.*)/s).slice(1)) this.learn(p, true);
    if (m) this.learn(m[2], sure);
    this.learn(value, sure);
  }

  /** Every value of a role's headers, whatever the header is called. */
  learnRole(headers: Record<string, string>): void {
    for (const [k, v] of Object.entries(headers)) this.learnHeader(k, v, true);
  }

  learnHeaders(headers: Pairs): void {
    for (const [k, v] of headers) if (secretHeader(k)) this.learnHeader(k, v, false);
  }

  learnUrl(raw: string): void {
    const q = raw.indexOf('?');
    if (q >= 0) this.pairs(raw.slice(q + 1), true, (v) => this.learn(v));
  }

  learnBody(text: string, contentType = ''): void {
    if (/x-www-form-urlencoded/i.test(contentType)) this.pairs(text, false, (v, name) => this.learn(v, TYPED.test(wordsOf(name).join(''))));
    const v = json(text);
    if (v !== undefined) return this.learnJson(v, '', 0);
    this.fields(text.slice(0, WINDOW), (value, name) => {
      this.learn(value, TYPED.test(wordsOf(name).join('')));
      return value;
    });
  }

  private learnJson(v: unknown, under: string, depth: number): void {
    if (depth > 12) return;
    if (typeof v === 'string') {
      if (under) this.learn(v, TYPED.test(under));
      else if (/^\s*[{[]/.test(v)) this.learnJson(json(v), '', depth + 1);
    } else if (Array.isArray(v)) for (const x of v) this.learnJson(x, under, depth + 1);
    else if (v && typeof v === 'object') {
      // a session object holds its owner's name and data next to its id: only the id is the secret
      const session = /^sessions?$/.test(under);
      for (const [k, x] of Object.entries(v)) {
        const name = wordsOf(k).join('');
        const inherited = session ? (under === 'session' && /^(?:id|value)$/.test(name) ? 'sessionid' : '') : under;
        this.learnJson(x, secretName(k) ? name : inherited, depth + 1);
      }
    }
  }

  /** "a=1&password=x", with the values of secret names passed through `f`. */
  private pairs(text: string, url: boolean, f: (value: string, name: string) => string | void): string {
    return text.replace(/(^|&)([^=&]*)=([^&]*)/g, (all, sep: string, name: string, value: string) => {
      const n = decode(name);
      return value && (secretName(n) || (url && /^(?:key|code)$/i.test(n))) ? `${sep}${name}=${f(decode(value), n) ?? value}` : all;
    });
  }

  /** Secret fields of a JSON, multipart or HTML text, whole or cut. */
  private fields(text: string, f: (value: string, name: string) => string): string {
    let out = text.replace(/"((?:[^"\\]|\\.){1,80})"(\s*:\s*)(?:"((?:[^"\\]|\\.)*)("|$)|(-?\d[\d.]*))/g, (all, name: string, colon: string, value: string | undefined, end: string, num: string | undefined) => {
      if (!secretName(name)) return all;
      if (value) return `"${name}"${colon}"${f(value, name)}${end}`;
      return num && TYPED.test(wordsOf(name).join('')) ? `"${name}"${colon}"${f(num, name)}"` : all;
    });
    out = out.replace(/(\bname="([^"\r\n]*)"[^\r\n]*\r\n(?:[^\r\n]+\r\n)*\r\n)([^]*?)(?=\r\n--|$)/g, (all, head: string, name: string, value: string) => (value && secretName(name) ? head + f(value, name) : all));
    return out.replace(/<(?:input|meta)\b[^>]{0,2000}>/gi, (tag) => {
      const name = /\b(?:name|id)=["']?([^"'\s>]+)/i.exec(tag)?.[1] ?? '';
      return secretName(name) ? tag.replace(/(\b(?:value|content)=["']?)([^"'\s>]+)/i, (_, head: string, value: string) => head + f(value, name)) : tag;
    });
  }

  header(name: string, value: string): string {
    if (/^cookie$/i.test(name)) return cookiePairs(value).map(([n, v]) => `${n}=${this.mark(v)}`).join('; ');
    if (/^set-cookie$/i.test(name)) {
      const [first, ...rest] = value.split(';');
      const i = first.indexOf('=');
      return [i < 0 ? this.mark(first) : first.slice(0, i + 1) + this.mark(first.slice(i + 1)), ...rest].join(';');
    }
    if (/^(?:location|content-location|referer)$/i.test(name)) return this.url(value);
    if (!secretHeader(name)) return this.text(value);
    const m = /^([\w-]+)\s+(\S.*)$/.exec(value);
    return m ? `${m[1]} ${this.mark(m[2])}` : this.mark(value);
  }

  headers(list: Pairs): Pairs {
    return list.map(([k, v]) => [k, this.header(k, v)]);
  }

  url(raw: string): string {
    const [, base, query] = /^([^?#]*)(\?[^#]*)?/.exec(raw)!;
    const parts = base.replace(/^([a-z]+:\/\/)[^/@]*@/i, (_, scheme: string) => scheme).split('/');
    // /reset/<token>: a long opaque segment after a word that hands one out
    const path = parts.map((s, i) => (i && s.length >= 16 && /^(?:reset|verify|confirm|invit|magic|activate|unsubscribe|password)/i.test(parts[i - 1]) && templateSegment(s) !== s ? this.mark(s) : s)).join('/');
    return this.text(path + (query ? `?${this.pairs(query.slice(1), true, (v) => this.mark(v))}` : ''));
  }

  /** A body as it is kept: secrets out, then cut to BODY_CHARS. */
  body(text: string, contentType = ''): { text: string; cut: boolean } {
    if (text.slice(0, 1_024).includes('\0')) return { text: `[binary, ${text.length} characters]`, cut: true };
    let t = text.slice(0, WINDOW);
    if (/x-www-form-urlencoded/i.test(contentType)) t = this.pairs(t, false, (v) => this.mark(v));
    t = this.text(this.fields(t, (v) => this.mark(v)));
    if (text.length > WINDOW) t = t.slice(0, -EDGE);
    return { text: t.slice(0, BODY_CHARS), cut: text.length > WINDOW || t.length > BODY_CHARS };
  }

  /** The text with every known value and everything that looks like a credential marked. */
  text(s: string): string {
    this.sorted ??= [...this.known].sort((a, b) => b[0].length - a[0].length);
    // the shared pattern below takes only the BEGIN line
    let out = s.replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[^]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, (m) => this.mark(m));
    for (const [form, mark] of this.sorted) if (out.includes(form)) out = out.replaceAll(form, mark);
    return redactSecretsWith(out, (m) => {
      if (hasMark(m)) return undefined;
      if (m.includes('://')) return m.replace(/\/\/.*@/, `//${this.mark(m)}@`);
      const label = /^([\w \t-]{1,60}[=:]\s*['"]?)([^]+)$/.exec(m);
      return label ? label[1] + this.mark(label[2]) : this.mark(m);
    });
  }
}
