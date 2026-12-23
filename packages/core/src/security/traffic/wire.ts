/**
 * The sockets of HttpRace and HttpRaw: requests held back by their last byte
 * and let go together, and exact bytes. The caller has asked the gateway.
 * Errors are codes only, since a message can quote the request.
 */
import { connect as connectH2, type ClientHttp2Session, type ClientHttp2Stream } from 'node:http2';
import { connect, isIP, type Socket } from 'node:net';
import { Duplex } from 'node:stream';
import { connect as connectTls, type TLSSocket } from 'node:tls';
import { wait } from '../llm-probe/runner';
import type { Pairs } from './redact';
import { hostOf, portOf, type Ready } from './request';

const CONNECT_MS = 15_000;
const ANSWER_MS = 30_000;
const MAX_BYTES = 1024 * 1024;
/** Time for the held requests to arrive before the last bytes go. */
const SETTLE_MS = 150;
/** HTTP/2's window for a whole connection is 65,535 until the server widens it. */
const H2_BODIES = 60_000;

export interface Place {
  host: string;
  port: number;
  tls: boolean;
  /** A lab host: its certificate is not checked. */
  lab: boolean;
}

export interface Answer {
  /** 0: no answer. */
  status: number;
  headers: Pairs;
  body: string;
  /** From the release (or the send) to the first byte of the answer. */
  ms: number;
  error?: string;
}

const codeOf = (err: unknown) => {
  const e = err as { code?: unknown; name?: string };
  return typeof e?.code === 'string' ? e.code : (e?.name ?? 'error');
};

function dial(at: Place, alpn: string[], signal: AbortSignal): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const sock = at.tls
      ? connectTls({ host: at.host, port: at.port, ALPNProtocols: alpn, rejectUnauthorized: !at.lab, ...(isIP(at.host) ? {} : { servername: at.host }) })
      : connect({ host: at.host, port: at.port });
    const fail = (err: unknown) => {
      done();
      sock.destroy();
      reject(new Error(codeOf(err)));
    };
    const abort = () => fail({ code: 'stopped' });
    const timer = setTimeout(() => fail({ code: 'ETIMEDOUT' }), CONNECT_MS);
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) return abort();
    sock.on('error', fail);
    sock.once(at.tls ? 'secureConnect' : 'connect', () => {
      done();
      sock.setNoDelay(true);
      resolve(sock);
    });
  });
}

/** One answer at the start of `buf`; whole says all of it is there. */
export function parseAnswer(buf: Buffer, method: string, closed: boolean): (Pick<Answer, 'status' | 'headers' | 'body'> & { whole: boolean }) | undefined {
  let at = 0;
  for (;;) {
    const end = buf.indexOf('\r\n\r\n', at);
    if (end < 0) return undefined;
    const [first, ...lines] = buf.toString('latin1', at, end).split('\r\n');
    const status = Number(/^HTTP\/\d(?:\.\d)? (\d{3})/.exec(first)?.[1] ?? 0);
    at = end + 4;
    if (status >= 100 && status < 200 && status !== 101) continue;
    const headers = lines.flatMap((l): Pairs => {
      const i = l.indexOf(':');
      return i > 0 ? [[l.slice(0, i).trim(), l.slice(i + 1).trim()]] : [];
    });
    const get = (n: string) => headers.find(([k]) => k.toLowerCase() === n)?.[1];
    const rest = buf.subarray(at);
    if (method === 'HEAD' || status === 204 || status === 304) return { status, headers, body: '', whole: true };
    if (/chunked/i.test(get('transfer-encoding') ?? '')) {
      const parts: Buffer[] = [];
      for (let i = 0; ; ) {
        const eol = rest.indexOf('\r\n', i);
        const size = eol < 0 ? NaN : parseInt(rest.toString('latin1', i, eol), 16);
        if (!(size > 0)) return { status, headers, body: Buffer.concat(parts).toString(), whole: closed || (size === 0 && rest.indexOf('\r\n\r\n', i) >= 0) };
        parts.push(rest.subarray(eol + 2, eol + 2 + size));
        i = eol + 4 + size;
      }
    }
    const length = get('content-length');
    const want = length === undefined ? Infinity : Number(length);
    return { status, headers, body: rest.subarray(0, want).toString(), whole: closed || rest.length >= want };
  }
}

/** Collects what a socket answers from now on. */
function listen(sock: Socket) {
  const chunks: Buffer[] = [];
  let size = 0;
  let wake = () => {};
  const got = {
    first: 0,
    closed: false,
    error: undefined as string | undefined,
    bytes: () => Buffer.concat(chunks),
    /** Until `enough`, a close, the limit, or `quietMs` without a new byte. */
    async until(enough: () => boolean, signal: AbortSignal, quietMs = ANSWER_MS): Promise<void> {
      const limit = Date.now() + ANSWER_MS;
      while (!got.closed && !signal.aborted && size < MAX_BYTES && !enough()) {
        const before = size;
        const left = Math.min(limit - Date.now(), size ? quietMs : ANSWER_MS);
        const stop = new AbortController();
        wake = () => stop.abort();
        await wait(left, AbortSignal.any([signal, stop.signal]));
        if (size === before && !got.closed) return;
      }
    },
  };
  sock.on('data', (d: Buffer) => {
    got.first ||= performance.now();
    chunks.push(d);
    size += d.length;
    wake();
  });
  sock.on('error', (err) => (got.error = codeOf(err)));
  sock.on('close', () => {
    got.closed = true;
    wake();
  });
  return got;
}

const noAnswer = (error: string): Answer => ({ status: 0, headers: [], body: '', ms: 0, error });

export interface Race {
  protocol: 'HTTP/1.1' | 'HTTP/2';
  /** In the order given. */
  answers: Answer[];
  /** From the first last byte written to the last one, on this side. */
  releaseMs: number;
  /** Bytes of the write that finished every request (HTTP/2). */
  packet?: number;
}

/** Send the requests so that all of them complete at once. Throws when it cannot, before any is complete. */
export async function race(at: Place, list: Ready[], signal: AbortSignal): Promise<Race> {
  const first = await dial(at, ['h2', 'http/1.1'], signal);
  if (at.tls && (first as TLSSocket).alpnProtocol === 'h2') return raceH2(first, list, signal);
  const socks = [first];
  try {
    // the rest must not pick another protocol than the first
    socks.push(...(await connectAll(at, list.length - 1, signal)));
    return await raceH1(socks, list, signal);
  } finally {
    for (const s of socks) s.destroy();
  }
}

async function connectAll(at: Place, n: number, signal: AbortSignal): Promise<Socket[]> {
  const all = await Promise.allSettled(Array.from({ length: n }, () => dial(at, ['http/1.1'], signal)));
  const socks = all.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  const bad = all.find((r) => r.status === 'rejected');
  if (!bad) return socks;
  for (const s of socks) s.destroy();
  throw bad.reason;
}

async function raceH1(socks: Socket[], list: Ready[], signal: AbortSignal): Promise<Race> {
  const bytes = list.map((r) => {
    const body = Buffer.from(r.body ?? '');
    const headers = { host: r.url.host, accept: '*/*', ...r.headers, ...(body.length || !['GET', 'HEAD', 'OPTIONS'].includes(r.method) ? { 'content-length': String(body.length) } : {}), connection: 'close' };
    const head = Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('');
    return Buffer.concat([Buffer.from(`${r.method} ${r.url.pathname}${r.url.search} HTTP/1.1\r\n${head}\r\n`, 'latin1'), body]);
  });
  const got = socks.map(listen);
  socks.forEach((s, i) => s.write(bytes[i].subarray(0, -1)));
  await wait(SETTLE_MS, signal);
  if (signal.aborted) throw new Error('stopped');
  const last = bytes.map((b) => b.subarray(-1));
  const start = performance.now();
  for (let i = 0; i < socks.length; i++) socks[i].write(last[i]);
  const releaseMs = performance.now() - start;
  const answers = await Promise.all(
    got.map(async (g, i): Promise<Answer> => {
      const method = list[i].method;
      await g.until(() => !!parseAnswer(g.bytes(), method, false)?.whole, signal);
      const a = parseAnswer(g.bytes(), method, g.closed);
      if (!a) return noAnswer(g.error ?? (g.closed ? 'closed without an answer' : 'no answer in time'));
      const early = g.first < start ? 'answered before the release, so it was not in the race' : a.whole ? undefined : 'the answer was cut';
      return { status: a.status, headers: a.headers, body: a.body, ms: Math.max(0, g.first - start), ...(early ? { error: early } : {}) };
    }),
  );
  return { protocol: 'HTTP/1.1', answers, releaseMs };
}

/** DATA frames that end a stream, in bytes made of whole frames. */
function endings(buf: Buffer): number {
  let n = 0;
  for (let i = 0; i + 9 <= buf.length; i += 9 + buf.readUIntBE(i, 3)) if (buf[i + 3] === 0 && buf[i + 4] & 1) n++;
  return n;
}

async function raceH2(sock: Socket, list: Ready[], signal: AbortSignal): Promise<Race> {
  let held: Buffer[] | undefined;
  const pipe = new Duplex({
    read() {},
    write(chunk: Buffer, _enc, cb) {
      if (held) held.push(chunk);
      else sock.write(chunk);
      cb();
    },
    final(cb) {
      sock.end();
      cb();
    },
  });
  sock.on('data', (d) => pipe.push(d));
  sock.on('close', () => pipe.push(null));
  let session: ClientHttp2Session | undefined;
  const over = new AbortController();
  try {
    const bodies = list.map((r) => Buffer.from(r.body ?? ''));
    if (bodies.reduce((n, b) => n + b.length, 0) > H2_BODIES) throw new Error(`bodies over ${H2_BODIES} bytes together do not fit one HTTP/2 release`);
    session = connectH2(list[0].url.origin, { createConnection: () => pipe });
    let broken: string | undefined;
    session.on('error', (err) => (broken = codeOf(err)));
    await Promise.race([new Promise((r) => session!.once('remoteSettings', r)), wait(CONNECT_MS, signal)]);
    if (signal.aborted) throw new Error('stopped');
    const most = session.remoteSettings?.maxConcurrentStreams ?? 100;
    if (most < list.length) throw new Error(`the server allows ${most} requests at once on one HTTP/2 connection`);

    let start = 0;
    const streams: ClientHttp2Stream[] = [];
    const answers = list.map((r, i) => {
      const s = session!.request(
        { ':method': r.method, ':path': `${r.url.pathname}${r.url.search}`, ':scheme': 'https', ':authority': r.url.host, accept: '*/*', ...r.headers, ...(bodies[i].length ? { 'content-length': String(bodies[i].length) } : {}) },
        { endStream: false },
      );
      streams.push(s);
      return new Promise<Answer>((resolve) => {
        const a: Answer = { status: 0, headers: [], body: '', ms: 0 };
        const chunks: Buffer[] = [];
        let size = 0;
        s.on('response', (h) => {
          a.status = Number(h[':status'] ?? 0);
          if (start) a.ms = performance.now() - start;
          else a.error = 'answered before the release, so it was not in the race';
          a.headers = Object.entries(h).flatMap(([k, v]): Pairs => (k.startsWith(':') || v === undefined ? [] : [v].flat().map((x): [string, string] => [k, String(x)])));
        });
        s.on('data', (d: Buffer) => {
          if ((size += d.length) <= MAX_BYTES) chunks.push(d);
        });
        s.on('error', (err) => (a.error ??= codeOf(err)));
        const finish = () => resolve({ ...a, body: Buffer.concat(chunks).toString(), ...(a.status || a.error ? {} : { error: broken ?? 'no answer in time' }) });
        s.on('close', finish);
        s.on('end', finish);
        void wait(SETTLE_MS + ANSWER_MS, AbortSignal.any([signal, over.signal])).then(finish);
      });
    });
    streams.forEach((s, i) => bodies[i].length > 1 && s.write(bodies[i].subarray(0, -1)));
    await wait(SETTLE_MS, signal);
    if (signal.aborted) throw new Error('stopped');
    held = [];
    streams.forEach((s, i) => (bodies[i].length ? s.end(bodies[i].subarray(-1)) : s.end()));
    for (let i = 0; i < 50 && endings(Buffer.concat(held)) < list.length; i++) await wait(2, signal);
    const packet = Buffer.concat(held);
    if (signal.aborted || endings(packet) < list.length) throw new Error(signal.aborted ? 'stopped' : 'the last frames could not be held together');
    held = undefined;
    start = performance.now();
    sock.write(packet);
    const releaseMs = performance.now() - start;
    return { protocol: 'HTTP/2', answers: await Promise.all(answers), releaseMs, packet: packet.length };
  } finally {
    over.abort();
    session?.destroy();
    sock.destroy();
  }
}

/** Send the bytes as they are and read until the server closes or is quiet: there may be more than one answer. */
export async function sendRaw(at: Place, bytes: Buffer, signal: AbortSignal): Promise<{ bytes: Buffer; ms: number; closed: boolean; error?: string }> {
  const sock = await dial(at, ['http/1.1'], signal);
  const got = listen(sock);
  const start = performance.now();
  sock.write(bytes);
  await got.until(() => false, signal, 1_500);
  sock.destroy();
  return { bytes: got.bytes().subarray(0, MAX_BYTES), ms: got.first ? got.first - start : 0, closed: got.closed, ...(got.error ? { error: got.error } : {}) };
}

export const placeOf = (url: URL, lab: boolean): Place => ({ host: hostOf(url), port: portOf(url), tls: url.protocol === 'https:', lab });
