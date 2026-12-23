/**
 * Access-control leads from recorded traffic. It sends nothing and knows no
 * owner: it only sees which role reached what, so each lead names the one
 * request that would settle it. Only labelled roles are compared, since a
 * refreshed token or a visitor's cookie would look like a new person.
 *
 * shortcut: a name spelled like a word in a path (/teams/red) is read as part of the route, as in browser/endpoints.ts templateSegment.
 */
import { cookiePairs, hasMark, wordsOf } from './redact';
import { isAsset, isWrite, originOf, pathOf, replay, routeOf, templatePath, type Lead } from './routes';
import { passiveSignals, personalField } from './signals';
import { ANON, headerOf, labelled, type Exchange } from './store';

const SIMILAR = 0.9;

/** How much of two texts is the same, by their words: 1 is all of it. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const count = (s: string) => {
    const m = new Map<string, number>();
    for (const w of s.match(/\w+/g) ?? []) m.set(w, (m.get(w) ?? 0) + 1);
    return m;
  };
  const [x, y] = [count(a), count(b)];
  let both = 0;
  let all = 0;
  for (const w of new Set([...x.keys(), ...y.keys()])) {
    both += Math.min(x.get(w) ?? 0, y.get(w) ?? 0);
    all += Math.max(x.get(w) ?? 0, y.get(w) ?? 0);
  }
  return all ? both / all : 0;
}

const toLogin = (x: Exchange) => x.status >= 300 && x.status < 400 && /log-?in|sign-?in|sso|auth/i.test(headerOf(x.responseHeaders, 'location') ?? '');
export const refused = (x: Exchange) => [401, 403, 404].includes(x.status) || toLogin(x);
/** A 2xx that carries an error is a refusal in GraphQL and many JSON APIs. */
export const reached = (x: Exchange) => x.status >= 200 && x.status < 300 && !/^\s*\{\s*"(?:errors?"\s*:\s*(?!null|false|\[\]|""|0)|success"\s*:\s*false|ok"\s*:\s*false)/.test(x.responseBody ?? '');
const cachedForAll = (x: Exchange) => /\bpublic\b/i.test(headerOf(x.responseHeaders, 'cache-control') ?? '');

// ids ----------------------------------------------------------------------

const ID_WORD = new Set(['id', 'uuid', 'guid', 'slug']);
const ID_JOINED = /^(user|account|org|tenant|team|group|order|invoice|file|doc|document|project|item|post|customer|client|member|object|record|message|comment|note)id$/;

const singular = (w: string) => w.replace(/ies$/, 'y').replace(/(?<=[^s])s$/, '');

/** The noun of an id field ("note" for noteId, "" for a bare id), or undefined when the field is no id. */
function idNoun(field: string): string | undefined {
  const words = wordsOf(field.replace(/\[\]$/, ''));
  const last = words.at(-1) ?? '';
  if (ID_WORD.has(last)) return singular(words.at(-2) ?? '');
  return ID_JOINED.exec(last)?.[1];
}

interface Id {
  value: string;
  noun: string;
  where: string;
}

const nounOfPath = (path: string) => singular(templatePath(path).split('/').filter((s) => s && !s.startsWith('{')).at(-1)?.toLowerCase() ?? '');

/** Read by pattern, not parsed: a kept body is often cut. */
function idsIn(body: string, path: string): Id[] {
  return [...body.matchAll(/"([\w-]{2,40})"\s*:\s*(?:"([^"\\\s]{1,80})"|(\d{1,20})(?=[\s,}\]]))/g)].flatMap((m) => {
    const noun = idNoun(m[1]);
    const value = m[2] ?? m[3];
    return noun === undefined || hasMark(value) ? [] : [{ value, noun: noun || nounOfPath(path), where: `field ${m[1]}` }];
  });
}

/** The ids a request names: path, query, body. */
function idsUsed(x: Exchange): Id[] {
  const path = pathOf(x);
  const out: Id[] = [];
  const decode = (s: string) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  const parts = path.split('/');
  parts.forEach((raw, i) => {
    if (raw && i > 1 && !hasMark(raw)) out.push({ value: decode(raw), noun: singular(parts.slice(0, i).reverse().find((s) => s && !templatePath(s).startsWith('{'))?.toLowerCase() ?? ''), where: 'the path' });
  });
  const pairs = (text: string, where: string) => {
    for (const [k, v] of cookiePairs(text.replaceAll('&', ';'))) {
      const noun = idNoun(decode(k));
      if (noun !== undefined && !hasMark(v)) out.push({ value: decode(v), noun: noun || nounOfPath(path), where: `${where} ${k}` });
    }
  };
  const q = x.url.indexOf('?');
  if (q >= 0) pairs(x.url.slice(q + 1), 'query parameter');
  if (x.requestBody) {
    if (/^\s*[{[]/.test(x.requestBody)) out.push(...idsIn(x.requestBody, path).map((id) => ({ ...id, where: `body ${id.where}` })));
    else pairs(x.requestBody, 'body field');
  }
  return out;
}

/** An id long or odd enough that two equal ones are the same object; a small number is not. */
const distinct = (v: string) => v.length >= 6 && /\d/.test(v);
const sameId = (a: Id, b: Id) => a.value === b.value && (distinct(a.value) || (!!a.noun && a.noun === b.noun));
const hasObject = (x: Exchange) => /\/\{(?!secret)/.test(templatePath(pathOf(x))) || idsUsed(x).some((i) => i.where !== 'the path');

// checks -------------------------------------------------------------------

interface Facts {
  list: Exchange[];
  /** Labelled roles by origin. */
  roles: Map<string, Set<string>>;
  byRoute: Map<string, Exchange[]>;
  /** Routes that answered without credentials, or say every cache may keep them. */
  open: Set<string>;
  given: Map<string, Array<{ x: Exchange; id: Id }>>;
  used: Map<Exchange, Id[]>;
}

function facts(all: Exchange[]): Facts {
  const list = all.filter((x) => x.status > 0 && !isAsset(x) && !['OPTIONS', 'HEAD'].includes(x.method));
  const f: Facts = { list, roles: new Map(), byRoute: new Map(), open: new Set(), given: new Map(), used: new Map() };
  for (const x of list) {
    const route = routeOf(x);
    f.byRoute.set(route, [...(f.byRoute.get(route) ?? []), x]);
    if (labelled(x.who)) f.roles.set(originOf(x), (f.roles.get(originOf(x)) ?? new Set()).add(x.who));
    if (reached(x) && (x.who === ANON || cachedForAll(x))) f.open.add(route);
    f.used.set(x, idsUsed(x));
    if (!reached(x) && x.status !== 201 && !(x.status >= 300 && x.status < 400 && isWrite(x))) continue;
    const ids = idsIn(x.responseBody ?? '', pathOf(x));
    const location = headerOf(x.responseHeaders, 'location');
    if (location && isWrite(x)) ids.push(...idsUsed({ ...x, url: location, requestBody: undefined }).filter((i) => i.where === 'the path' && /\d/.test(i.value)).map((i) => ({ ...i, where: 'the Location header' })));
    // an id the caller put in the request and got echoed was not given out by this answer, unless it owns the object: a list or a create says that
    for (const id of ids) if (!f.used.get(x)!.some((u) => u.value === id.value)) f.given.set(id.value, [...(f.given.get(id.value) ?? []), { x, id }]);
  }
  return f;
}

const others = (f: Facts, x: Exchange) => [...(f.roles.get(originOf(x)) ?? [])].filter((r) => r !== x.who);
const care = (x: Exchange) => (isWrite(x) ? ' It writes: use an object you own.' : '');

function accessGaps(f: Facts): Lead[] {
  const out: Lead[] = [];
  for (const [route, xs] of f.byRoute) {
    if (f.open.has(route)) continue;
    const got = xs.filter((x) => reached(x) && x.who !== ANON);
    const best = got.at(-1);
    if (!best) continue;
    const by = [...new Set(got.map((x) => x.who))];
    const weight = (isWrite(best) ? 10 : 0) + (hasObject(best) ? 5 : 0);
    for (const role of [...others(f, best), ANON]) {
      if (by.includes(role)) continue;
      const name = role === ANON ? 'A request without credentials' : role;
      const as = role === ANON ? {} : { role };
      const tries = xs.filter((x) => x.who === role);
      const from = labelled(best.who) ? got.findLast((x) => labelled(x.who) && x.who !== role)! : best;
      if (!tries.length) {
        out.push({ kind: 'access-gap', score: (role === ANON ? 30 : 50) + weight, route, why: `${by.join(' and ')} reached it. ${name} never tried it.${care(from)}`, exchanges: [from.id], test: replay(from, as) });
        continue;
      }
      const no = tries.findLast(refused);
      if (!no || role === ANON) continue;
      // the same request was refused already, so sending it again would show nothing new
      const fresh = got.findLast((x) => !tries.some((t) => t.url === x.url));
      const [path, query] = from.url.split('?');
      const test = fresh ? replay(fresh, as) : replay(from, { ...as, url: `${path.replace(/\/$/, '')}/${query ? `?${query}` : ''}` });
      out.push({ kind: 'access-gap', score: 12 + (weight ? 3 : 0), route, why: `${by.join(' and ')} reached it. ${role} got ${no.status}, so the route has a check.${fresh ? ' Not tried on this object.' : ' Another form of the path may miss it.'}${care(from)}`, exchanges: [(fresh ?? from).id, no.id], test });
    }
  }
  return out;
}

function objectFlow(f: Facts): Lead[] {
  const out = new Map<string, Lead>();
  for (const x of f.list) {
    const route = routeOf(x);
    if (!labelled(x.who) || !reached(x) || f.open.has(route)) continue;
    for (const id of f.used.get(x)!) {
      const givers = (f.given.get(id.value) ?? []).filter((g) => sameId(g.id, id));
      const mine = givers.find((g) => g.x.who === x.who && g.x !== x);
      if (!mine) continue;
      const roles = others(f, x);
      // someone the app gave the id to may well be allowed to use it
      for (const role of roles.length ? roles.filter((r) => !givers.some((g) => g.x.who === r || g.x.who === ANON)) : [undefined]) {
        if (role && f.list.some((t) => t.who === role && t.method === x.method && f.used.get(t)!.some((u) => sameId(u, id)))) continue;
        const key = `${route} ${id.where} ${role}`;
        if (out.has(key)) continue;
        out.set(key, {
          kind: 'object-flow',
          score: 80 + (isWrite(x) ? 8 : 0),
          route,
          why: `${routeOf(mine.x)} gave ${x.who} the id ${id.value} (${mine.id.where}), and ${x.who} used it here in ${id.where}. ${role ? `${role} was never given it and has not tried it.` : 'No second role is recorded.'}${care(x)}`,
          exchanges: [mine.x.id, x.id],
          test: replay(x, { role: role ?? '<a second test account>' }),
        });
      }
    }
  }
  return [...out.values()];
}

function identityDiff(f: Facts): Lead[] {
  const groups = new Map<string, Exchange[]>();
  for (const x of f.list) {
    const key = `${x.method} ${x.url.replace(/#.*$/, '')} ${x.requestBody ?? ''}`;
    groups.set(key, [...(groups.get(key) ?? []), x]);
  }
  const out = new Map<string, Lead>();
  for (const xs of groups.values()) {
    if (xs.some((x) => reached(x) && (x.who === ANON || cachedForAll(x)))) continue;
    const last = new Map(xs.filter((x) => labelled(x.who)).map((x) => [x.who, x]));
    const pair = [...last.values()].filter(reached);
    for (let i = 0; i < pair.length; i++) {
      for (let j = i + 1; j < pair.length; j++) {
        let [a, b] = [pair[i], pair[j]];
        const object = hasObject(a);
        const personal = [...(a.responseBody ?? '').matchAll(/"([\w-]{2,40})"\s*:/g)].some((m) => personalField(m[1]));
        // the same page for everyone is normal unless it names an object or a person
        if (a.status !== b.status || (!object && !personal) || (!isWrite(a) && !a.responseBody)) continue;
        const alike = similarity(a.responseBody ?? '', b.responseBody ?? '');
        if (alike < SIMILAR && (a.responseBody || b.responseBody)) continue;
        const givenTo = (who: string) => f.used.get(a)!.some((u) => (f.given.get(u.value) ?? []).some((g) => g.x.who === who && sameId(g.id, u)));
        if (givenTo(b.who) && !givenTo(a.who)) [a, b] = [b, a];
        const [owns, shares] = [givenTo(a.who), givenTo(b.who)];
        const key = `${routeOf(a)} ${a.who} ${b.who}`;
        if (out.has(key)) continue;
        const anon = xs.find((x) => x.who === ANON);
        out.set(key, {
          kind: 'identity-diff',
          score: (shares ? 25 : owns ? 92 : object ? 72 : 60) + (anon ? 3 : 0),
          route: routeOf(a),
          why: [
            `${a.who} and ${b.who} got the same ${a.status} for the same ${object ? 'object' : 'request'}${a.responseBody ? `, ${Math.round(alike * 100)}% alike` : ', both with an empty body'}.`,
            ...(shares ? ['The app gave both of them this id, so it may be shared.'] : owns ? [`The app gave the id to ${a.who}, never to ${b.who}.`] : []),
            anon ? `Without credentials it answers ${anon.status}, so it is not public. Put a word only ${a.who} can know in it, then send this.` : 'Not known yet: whether it is public. This asks without credentials.',
          ].join(' '),
          exchanges: [a.id, b.id, ...(anon ? [anon.id] : [])],
          test: anon ? replay(b, { role: b.who }) : replay(b, {}),
        });
      }
    }
  }
  return [...out.values()];
}

export interface CheckResult {
  /** Best first. */
  leads: Lead[];
  roles: string[];
  /** Exchanges with credentials and no role label: only the signals and the anonymous gaps read them. */
  unlabelled: number;
}

export function check(all: Exchange[]): CheckResult {
  const f = facts(all);
  return {
    leads: [...identityDiff(f), ...objectFlow(f), ...accessGaps(f), ...passiveSignals(all)].sort((a, b) => b.score - a.score || a.route.localeCompare(b.route)),
    roles: [...new Set([...f.roles.values()].flatMap((r) => [...r]))],
    unlabelled: all.filter((x) => x.who.startsWith('id_')).length,
  };
}
