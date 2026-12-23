/** HAR 1.2 in and out. What comes in still has its secrets: only the store keeps it, marked. */
import { identityHeader, json, type Pairs } from './redact';
import { headerOf, labelled, type Exchange, type RawExchange } from './store';

export const LABEL = /^(?!id_|anon$)[\w.@-][\w .@-]{0,59}$/;

type Obj = Record<string, any>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
// ":path" and the like repeat the request line of HTTP/2
const pairs = (v: unknown): Pairs => list(v).filter((h) => str(h.name) && !h.name.startsWith(':')).map((h) => [h.name, str(h.value)]);

export interface HarRead {
  exchanges: RawExchange[];
  /** Entries whose host or path the scope does not cover. */
  dropped: number;
  /** Entries that are not http(s) or cannot be read. */
  skipped: number;
  /** No entry carries a credential: browsers leave them out of a HAR unless asked. */
  noCredentials: boolean;
}

export function readHar(text: string, label: string | undefined, covered: (host: string, path: string) => boolean): HarRead | { error: string } {
  const entries = (json(text.replace(/^\ufeff/, '')) as Obj | undefined)?.log?.entries;
  if (!Array.isArray(entries)) return { error: 'the file is not a HAR: it has no log.entries' };
  const out: HarRead = { exchanges: [], dropped: 0, skipped: 0, noCredentials: true };
  for (const e of entries as Obj[]) {
    const [q, a] = [e?.request, e?.response];
    const url = str(q?.url);
    if (!/^https?:\/\//i.test(url) || !URL.canParse(url) || !/^[A-Z]{1,20}$/.test(str(q?.method))) {
      out.skipped++;
      continue;
    }
    const u = new URL(url);
    if (!covered(u.hostname, u.pathname)) {
      out.dropped++;
      continue;
    }
    const requestHeaders = pairs(q.headers);
    const cookies = list(q.cookies).filter((c) => str(c.name));
    if (cookies.length && !headerOf(requestHeaders, 'cookie')) requestHeaders.push(['cookie', cookies.map((c) => `${c.name}=${str(c.value)}`).join('; ')]);
    if (requestHeaders.some(([k, v]) => v && identityHeader(k))) out.noCredentials = false;
    const requestBody = str(q.postData?.text) || new URLSearchParams(list(q.postData?.params).map((p) => [str(p.name), str(p.value)])).toString();
    const responseHeaders = pairs(a?.headers);
    const mime = str(a?.content?.mimeType);
    if (mime && !headerOf(responseHeaders, 'content-type')) responseHeaders.push(['content-type', mime]);
    const content = str(a?.content?.text);
    const at = new Date(str(e.startedDateTime));
    const own = str(e._role);
    out.exchanges.push({
      source: 'har',
      ...(Number.isNaN(at.getTime()) ? {} : { at: at.toISOString() }),
      ...(LABEL.test(own) ? { role: { label: own, headers: {} } } : label ? { label } : {}),
      method: q.method,
      url: u.href,
      requestHeaders,
      ...(requestBody ? { requestBody } : {}),
      status: Number.isInteger(a?.status) && a.status > 0 ? a.status : 0,
      responseHeaders,
      ...(content ? { responseBody: a.content.encoding === 'base64' ? Buffer.from(content, 'base64').toString() : content } : {}),
      ms: typeof e.time === 'number' && e.time > 0 ? e.time : 0,
    });
  }
  // a HAR with its credentials left out: the label is all that says who it was
  if (label && out.noCredentials) for (const x of out.exchanges) x.role ??= { label, headers: {} };
  return out;
}

const named = (h: Pairs) => h.map(([name, value]) => ({ name, value }));

/** The store as a HAR, its secrets marked as they are in the store. */
export function writeHar(all: Exchange[]): string {
  const entries = all.map((x) => {
    const query = x.url.split('?')[1];
    return {
      startedDateTime: x.at,
      time: x.ms,
      _role: labelled(x.who) ? x.who : undefined,
      request: {
        method: x.method,
        url: x.url,
        httpVersion: 'HTTP/1.1',
        cookies: [],
        headers: named(x.requestHeaders),
        queryString: query ? named([...new URLSearchParams(query)]) : [],
        ...(x.requestBody ? { postData: { mimeType: headerOf(x.requestHeaders, 'content-type') ?? '', text: x.requestBody } } : {}),
        headersSize: -1,
        bodySize: x.requestBody ? Buffer.byteLength(x.requestBody) : 0,
      },
      response: {
        status: x.status,
        statusText: '',
        httpVersion: 'HTTP/1.1',
        cookies: [],
        headers: named(x.responseHeaders),
        content: { size: Buffer.byteLength(x.responseBody ?? ''), mimeType: headerOf(x.responseHeaders, 'content-type') ?? '', ...(x.responseBody ? { text: x.responseBody } : {}) },
        redirectURL: headerOf(x.responseHeaders, 'location') ?? '',
        headersSize: -1,
        bodySize: -1,
      },
      cache: {},
      timings: { send: 0, wait: x.ms, receive: 0 },
    };
  });
  return JSON.stringify({ log: { version: '1.2', creator: { name: 'Conclave', version: '1' }, entries } }, null, 1);
}
