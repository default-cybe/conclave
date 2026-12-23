/**
 * Reads the exact bytes HttpRaw is asked to send: which hosts they name, and
 * whether two servers could disagree on where the request ends. On a live host
 * such a request can poison a connection other users share, so only a lab gets
 * it. For a live host anything not plainly well formed counts as unclear.
 */
import { normHost } from '../scope';

export interface RawRead {
  method: string;
  /** The path of the request line, "/" when it has none. */
  path: string;
  /** Every other host the bytes name, anywhere in them. */
  hosts: string[];
  /** Why its framing is not clear, or undefined. */
  unclear?: string;
}

const letters = (name: string) => name.toLowerCase().replace(/[^a-z]/g, '');

/** Why the chunked body is not exactly one body, or undefined. */
function badChunks(body: string): string | undefined {
  for (let at = 0; ; ) {
    const m = /^([\da-f]{1,7})\r\n/i.exec(body.slice(at, at + 9));
    if (!m) return 'a chunk size is malformed or missing';
    const size = parseInt(m[1], 16);
    at += m[0].length + size;
    if (body.slice(at, at + 2) !== '\r\n') return size ? 'a chunk is not as long as it says' : 'the last chunk has trailers or no end';
    at += 2;
    if (!size) return at < body.length ? 'bytes follow the declared end' : undefined;
  }
}

function whyUnclear(raw: string): string | undefined {
  const end = raw.indexOf('\r\n\r\n');
  if (end < 0) return 'the header block has no end';
  const head = raw.slice(0, end);
  const body = raw.slice(end + 4);
  const [first, ...lines] = head.split('\r\n');
  if (/[\r\n\0]/.test(first + lines.join(''))) return 'a line ends in a bare CR or LF, or holds a NUL';
  if (!/^[A-Z]{1,20} (?:\/|https?:\/\/)[\x21-\x7e]* HTTP\/1\.[01]$/.test(first)) return 'the request line is not a plain method, path and HTTP/1.1';
  const lengths: string[] = [];
  const codings: string[] = [];
  let hosts = 0;
  for (const line of lines) {
    const m = /^([\w!#$%&'*+.^`|~-]+):([\t\x20-\x7e\x80-\xff]*)$/.exec(line);
    if (!m) return 'a header line is malformed or folded';
    const [name, value] = [m[1].toLowerCase(), m[2].trim()];
    if (name === 'content-length') lengths.push(value);
    else if (name === 'transfer-encoding') codings.push(value);
    else if (/contentlength|transferencoding/.test(letters(name))) return `header ${m[1]} looks like a length to some servers`;
    else if (name === 'host' && (++hosts > 1 || !/^[\w.:[\]-]*$/.test(value))) return 'the Host header is repeated or malformed';
    else if (name === 'connection' && !/^(?:close|keep-alive)$/i.test(value)) return 'Connection names other headers, which a proxy may drop';
    else if (/^(?:upgrade|http2-settings|expect|te|trailer)$/.test(name)) return `header ${m[1]} changes how the connection is read`;
  }
  if (lengths.length && codings.length) return 'it has both Content-Length and Transfer-Encoding';
  if (lengths.length > 1 || codings.length > 1) return 'its length is given twice';
  if (lengths.length && !/^\d{1,9}$/.test(lengths[0])) return 'its Content-Length is malformed';
  if (/^(?:GET|HEAD) /.test(first) && body) return 'a GET or HEAD with a body, which some servers leave on the connection';
  // CL.0: a server that ignores the length reads the body as the next request
  if (/^[A-Z]{3,20} \S+ HTTP\/\d/m.test(body)) return 'its body holds another request line';
  if (codings.length) return codings[0].toLowerCase() !== 'chunked' || !/1\.1$/.test(first) ? 'its Transfer-Encoding is not plain chunked on HTTP/1.1' : badChunks(body);
  const declared = Number(lengths[0] ?? 0);
  return body.length === declared ? undefined : body.length > declared ? 'bytes follow the declared end' : 'the body is shorter than declared';
}

/** `raw`: one character per byte. */
export function readRaw(raw: string, target: string): RawRead {
  const [, method = '', uri = ''] = /^\s*(\S+)[ \t]+(\S+)/.exec(raw) ?? [];
  const absolute = /^[a-z][a-z\d+.-]*:\/\/([^/?#]*)(.*)$/i.exec(uri);
  const path = (absolute ? absolute[2] : uri).replace(/[?#].*$/, '');
  const named = [...raw.matchAll(/(?:^|[\r\n])[ \t]*host[ \t]*:[ \t]*([^\r\n]*)/gi)].map((m) => m[1]);
  // a second request behind the first can carry its host in its request line
  for (const m of raw.matchAll(/(?:^|[\r\n])[A-Z]{3,20}[ \t]+[a-z][a-z\d+.-]*:\/\/([^/?#\s]*)/gi)) named.push(m[1]);
  const unclear = whyUnclear(raw);
  return {
    method: /^[A-Z]{1,20}$/i.test(method) ? method : 'RAW',
    path: path.startsWith('/') ? path : '/',
    hosts: [...new Set(named.map(normHost))].filter((h) => h && h !== normHost(target)),
    ...(unclear ? { unclear } : {}),
  };
}
