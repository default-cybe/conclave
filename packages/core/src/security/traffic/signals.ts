/**
 * Passive signals: weak spots recorded traffic shows by itself, with nothing
 * sent. recordNotes looks at the answer before its secrets are marked and
 * keeps only what kind of thing it saw; passiveSignals reads the store.
 */
import { cookiePairs, hasMark, identityHeader, json, secretName, wordsOf } from './redact';
import { isAsset, replay, routeOf, sameRole, typeOf, type Lead } from './routes';
import { headerOf, type Exchange, type RawExchange } from './store';

const JWT = /\beyJ[\w-]{8,}\.[\w-]{2,}\.[\w-]*/g;
/** Only shapes that are always a secret: a browser key such as Google's AIza is public by design. */
const LEAKS: Array<[string, RegExp]> = [
  ['private key', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/],
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,})\b/],
  ['GitLab token', /\bglpat-[A-Za-z0-9_-]{20,}/],
  ['Slack token', /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ['Stripe secret key', /\b[rs]k_live_[A-Za-z0-9]{16,}/],
  ['model provider key', /\bsk-(?:ant-|proj-|or-)[A-Za-z0-9_-]{20,}/],
  ['password or its hash', /"(?:password|passwd|password_?hash|passwordHash|hashed_?password)"\s*:\s*"[^"]{4,}"/i],
  ['URL with a password in it', /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp|https?):\/\/[^/\s:@"']+:[^/\s@"']+@/i],
];

const claims = (part: string) => json(Buffer.from(part, 'base64url').toString()) as Record<string, unknown> | undefined;

/** Kinds only, never a value; and a script's source map, whose name is on the last line and so often past the kept part. */
export function recordNotes(x: RawExchange): string[] {
  const notes = new Set<string>();
  const sent = x.requestHeaders.filter(([k]) => identityHeader(k)).map(([, v]) => v).join('\n');
  const got = [...x.responseHeaders.map(([, v]) => v), x.responseBody ?? ''].join('\n');
  for (const [where, text] of [['request', sent], ['response', got]] as const) {
    for (const [token] of [...text.matchAll(JWT)].slice(0, 20)) {
      const [head, body] = token.split('.').map((p, i) => (i < 2 ? claims(p) : undefined));
      if (!head || !body || typeof head.alg !== 'string') continue;
      if (/^none$/i.test(head.alg)) notes.add(`jwt-none ${where}`);
      if (body.exp === undefined) notes.add(`jwt-no-expiry ${where}`);
    }
  }
  if (x.status >= 200 && x.status < 300) for (const [kind, re] of LEAKS) if (re.test(x.responseBody ?? '')) notes.add(`secret ${kind}`);
  const map = /javascript|css/.test(headerOf(x.responseHeaders, 'content-type') ?? '') && (headerOf(x.responseHeaders, 'sourcemap') ?? /[#@]\s*sourceMappingURL=([^\s"'<>*]{1,300})/.exec(x.responseBody ?? '')?.[1]);
  if (map && !map.startsWith('data:')) notes.add(`map ${map}`);
  return [...notes];
}

const STACK = /Traceback \(most recent call last\)|(?:\n|\\n)\s+at (?:async )?[\w.$<>[\] ]+ ?\([^()\n]+:\d+(?::\d+)?\)|\bat [\w.$]+\([\w$]+\.(?:java|kt|scala):\d+\)|\bgoroutine \d+ \[|Fatal error: [^\n]{1,300} on line \d+|\bORA-\d{5}\b|SQLSTATE\[\w+\]|You have an error in your SQL syntax|\bSystem\.\w+Exception\b/;
const SESSION_COOKIE = /sess|sid$|auth|token|jwt|remember/i;
const MARKUP = `cv7"'<x>`;

const site = (host: string) => (/^[\d.]+$|:/.test(host) ? host : host.split('.').slice(-2).join('.'));

function foreignOrigin(x: Exchange, origin: string): boolean {
  if (origin === 'null') return true;
  try {
    return site(new URL(origin).hostname) !== site(new URL(x.url).hostname);
  } catch {
    return false;
  }
}

/** The input values of a request that could be echoed, with the replay that swaps markup in. */
function* inputs(x: Exchange): Generator<{ name: string; value: string; test: string }> {
  const read = function* (text: string, put: (t: string) => Record<string, unknown>) {
    for (const m of text.matchAll(/(^|&)([^=&]+)=([^&]+)/g)) {
      let value: string;
      try {
        value = decodeURIComponent(m[3].replace(/\+/g, ' '));
      } catch {
        continue;
      }
      const at = m.index + m[1].length + m[2].length + 1;
      yield { name: m[2], value, test: replay(x, { ...sameRole(x), ...put(text.slice(0, at) + encodeURIComponent(MARKUP) + text.slice(at + m[3].length)) }) };
    }
  };
  const q = x.url.indexOf('?');
  if (q >= 0) yield* read(x.url.slice(q + 1), (t) => ({ url: `${x.url.slice(0, q)}?${t}` }));
  if (x.requestBody && !x.requestCut && /x-www-form-urlencoded/i.test(headerOf(x.requestHeaders, 'content-type') ?? '')) yield* read(x.requestBody, (body) => ({ body }));
}

export function passiveSignals(list: Exchange[]): Lead[] {
  const seen = new Map<string, Lead>();
  const add = (x: Exchange, key: string, score: number, why: string, test = replay(x, sameRole(x))) => {
    const route = routeOf(x);
    const had = seen.get(`${key} ${route}`);
    if (had) {
      if (had.exchanges.length < 5) had.exchanges.push(x.id);
    } else seen.set(`${key} ${route}`, { kind: 'signal', score, route, why, exchanges: [x.id], test });
  };
  const cookies = new Set<string>();
  for (const x of list) {
    const ok = x.status >= 200 && x.status < 300;
    const body = x.responseBody ?? '';
    for (const note of x.notes ?? []) {
      if (note.startsWith('secret ')) add(x, note, 85, `the answer to ${x.who} holds a ${note.slice(7)} (value not kept)`);
      if (note === 'jwt-none request' && ok) add(x, note, 75, `a token with alg none was sent and the route answered ${x.status}. It proves something only if the route refuses a request with no token`, replay(x, {}));
      if (note === 'jwt-none response') add(x, note, 75, 'the server handed out a token with alg none, so anyone could write one');
      if (note === 'jwt-no-expiry response') add(x, note, 25, 'the server handed out a token with no expiry');
      if (note.startsWith('map ') && ok && URL.canParse(note.slice(4), x.url)) add(x, 'map', 25, 'the script names a source map, which may hold the original source', `HttpSend ${JSON.stringify({ url: new URL(note.slice(4), x.url).href })}`);
    }

    if (/^text\/html|xhtml/.test(typeOf(x))) {
      for (const i of inputs(x)) {
        if (hasMark(i.value) || i.value.length < 4 || !body.includes(i.value)) continue;
        if (/[<>"']/.test(i.value)) add(x, `reflect ${i.name}`, 70, `parameter ${i.name} comes back in the page with its markup characters as sent`, i.test);
        // a plain word is on many pages by chance
        else if (/\d/.test(i.value) || i.value.length >= 8) add(x, `reflect ${i.name}`, 35, `parameter ${i.name} comes back in the page. Not known yet: whether markup is encoded`, i.test);
      }
    }
    if (!isAsset(x) && STACK.test(body)) add(x, 'stack', x.status >= 400 ? 45 : 30, `the ${x.status} answer shows a stack trace or a database error`);

    const origin = headerOf(x.requestHeaders, 'origin');
    if (origin && headerOf(x.responseHeaders, 'access-control-allow-origin') === origin && headerOf(x.responseHeaders, 'access-control-allow-credentials')?.trim() === 'true' && foreignOrigin(x, origin)) {
      add(x, 'cors', 65, 'the answer allows a foreign origin with credentials. It may be a listed partner, so try an origin nobody would list', replay(x, { ...sameRole(x), headers: { origin: 'https://cv7-unlisted.example' } }));
    }

    for (const [k, v] of x.responseHeaders) {
      if (k.toLowerCase() !== 'set-cookie') continue;
      const [first, ...attrs] = v.split(';');
      const name = cookiePairs(first)[0]?.[0];
      // an empty value is a cookie being deleted; a CSRF cookie is read by the page on purpose
      if (!name || !cookiePairs(first)[0][1] || /csrf|xsrf/i.test(name) || !(SESSION_COOKIE.test(name) || secretName(name))) continue;
      const flags = attrs.map((a) => a.trim().toLowerCase());
      const missing = [...(flags.includes('httponly') ? [] : ['HttpOnly']), ...(x.url.startsWith('https:') && !flags.includes('secure') ? ['Secure'] : []), ...(flags.some((f) => f.startsWith('samesite')) ? [] : ['SameSite'])];
      const host = new URL(x.url).host;
      if (!missing.length || cookies.has(`${host} ${name}`)) continue;
      cookies.add(`${host} ${name}`);
      add(x, `cookie ${name}`, missing.includes('HttpOnly') ? 25 : 15, `cookie ${name} is set without ${missing.join(', ')}`);
    }
  }
  return [...seen.values()];
}

/** Whether a field names a person or an owner, so the same answer for two people is odd. */
export const personalField = (name: string) => /^(?:e?mail|phone|address|owner|user ?name|user id|account id|tenant id|full ?name|first ?name|last ?name|balance|iban)$/.test(wordsOf(name).join(' '));
