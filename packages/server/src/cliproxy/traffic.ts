/**
 * Loopback relay for the CLIProxyAPI client port while a new release is
 * swapped in. Provider clients talk to it instead of CLIProxyAPI itself, so
 * a swap can pause() here, wait until every answer in flight has streamed
 * to its end, and change the process underneath. Requests that arrive while
 * paused wait in a queue (at most queueMs, then 503) and go on once
 * resume() is called. pause() never kills an answer: if the in-flight ones
 * are not done after drainMs it lets requests through again and throws, and
 * the caller must not swap.
 *
 * Only the inference paths pass: /v1/... (OpenAI, Anthropic, count tokens)
 * and /v1beta/... (Gemini). The management API (/v8, /v0) and anything else
 * is refused here: it is reachable only with the management key, which this
 * relay never holds. Each request must carry the client key before it is
 * queued, in whichever header its wire uses: Bearer, x-api-key or
 * x-goog-api-key. Nothing from a body or a key is ever logged: observe()
 * gets ok and a reason word.
 *
 * observe() is called for upstream outcomes only: an answer that streamed
 * to its end, a 5xx, the auth_unavailable / unknown provider error bodies,
 * an unreachable upstream and a stream that breaks. Local refusals, queue
 * timeouts and answers the client cancelled are not reported, so a caller
 * counting failures is not skewed by them.
 *
 * The target is read per request, so it is the CLIProxyAPI port after the
 * swap. A successful answer is streamed through untouched, never buffered.
 */
import { createHash, timingSafeEqual } from 'node:crypto';

export interface CpaTrafficOptions {
  /** Base URL of CLIProxyAPI, e.g. http://127.0.0.1:8317. Undefined: 503. */
  target: () => string | undefined;
  /** Client key callers must send; forwarded upstream unchanged. */
  key: () => string | undefined;
  /** Called once per upstream outcome: ok, or a failure reason word. */
  observe?: (ok: boolean, reason?: string) => void;
  fetch?: typeof fetch;
  /** Longest pause() waits for in-flight answers. Default 10 minutes. */
  drainMs?: number;
  /** Longest a request waits in the pause queue. Default 15 seconds. */
  queueMs?: number;
}

const TICK_MS = 5;
/** Error bodies are read up to this size to classify them; larger ones stream through. */
const ERROR_CAP = 64 * 1024;
const AUTH_HEADERS = ['authorization', 'x-api-key', 'x-goog-api-key'];
const METHODS = new Set(['GET', 'HEAD', 'POST']);
/** Request headers that name this hop, never the upstream one. */
const HOP_HEADERS = ['host', 'connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-authorization', 'te', 'trailer'];

function fail(status: number, message: string): Response {
  return new Response(JSON.stringify({ error: { type: 'api_error', message } }), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

/** Same length on both sides, so one compare with no early exit. */
function sameSecret(a: string, b: string): boolean {
  const digest = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(digest(a), digest(b));
}

function passes(path: string): boolean {
  return path === '/v1' || path.startsWith('/v1/') || path === '/v1beta' || path.startsWith('/v1beta/');
}

export class CpaTraffic {
  private server: ReturnType<typeof Bun.serve> | undefined;
  private paused = false;
  private closed = false;
  private active = 0;
  private readonly drainMs: number;
  private readonly queueMs: number;
  private readonly doFetch: typeof fetch;

  constructor(private readonly opts: CpaTrafficOptions) {
    this.drainMs = opts.drainMs ?? 10 * 60_000;
    this.queueMs = opts.queueMs ?? 15_000;
    this.doFetch = opts.fetch ?? fetch;
  }

  /** Root URL of the relay, e.g. http://127.0.0.1:41234. */
  start(): string {
    this.server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (req) => this.handle(req),
      error: () => fail(502, 'relay error'),
    });
    return `http://127.0.0.1:${this.server.port}`;
  }

  /**
   * Close the queue first, then wait (yielding, up to drainMs) until no
   * answer is streaming. Throws DrainTimeout and lets requests through
   * again when answers are still streaming after drainMs.
   */
  async pause(): Promise<void> {
    this.paused = true;
    const until = Date.now() + this.drainMs;
    while (this.active > 0 && !this.closed && Date.now() < until) {
      await new Promise((r) => setTimeout(r, TICK_MS));
    }
    if (this.active > 0 && !this.closed) {
      this.paused = false;
      throw new DrainTimeout(`${this.active} answer(s) still streaming after ${this.drainMs}ms`);
    }
  }

  resume(): void {
    this.paused = false;
  }

  close(): void {
    this.closed = true;
    this.paused = false;
    this.server?.stop(true);
  }

  private async handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    if (!passes(path) || !METHODS.has(req.method)) return fail(404, 'Not found');
    const key = this.opts.key?.();
    const given = AUTH_HEADERS.map((h) => req.headers.get(h) ?? '');
    // Only authorization carries "Bearer "; x-api-key and x-goog-api-key are the bare key.
    const bearer = (value: string, bare: boolean) => (!bare && value.startsWith('Bearer ') ? value.slice(7) : value);
    if (!key || !given.some((value, i) => value !== '' && sameSecret(bearer(value, i > 0), key))) {
      return fail(401, 'Invalid API key');
    }
    if (!(await this.waitForResume(req))) return fail(503, 'Pausing, retry');
    const base = this.opts.target?.();
    if (!base) return fail(503, 'Pausing, retry');
    this.active++;
    let streamed = false;
    try {
      const out = await this.forward(req, path + url.search, base);
      streamed = out.streamed;
      return out.response;
    } catch {
      // The client going away is not an upstream outcome.
      if (!req.signal.aborted) this.opts.observe?.(false, 'upstream_unreachable');
      return fail(502, 'Upstream unreachable');
    } finally {
      // A streamed answer is counted until its body ends; everything else is done here.
      if (!streamed) this.active--;
    }
  }

  /** False when the queue timed out, the relay closed or the client went away. */
  private async waitForResume(req: Request): Promise<boolean> {
    const until = Date.now() + this.queueMs;
    while (this.paused && !this.closed) {
      if (req.signal.aborted || Date.now() >= until) return false;
      await new Promise((r) => setTimeout(r, TICK_MS));
    }
    return !this.closed && !req.signal.aborted;
  }

  /**
   * Streams one answer body out, counted until its end, an error or a
   * cancel. `prefix` is the part already read from it, whose outcome was
   * already reported, so its end is not reported again. A cancel is not an
   * upstream outcome and is not reported.
   */
  private pipe(reader: ReadableStreamDefaultReader<Uint8Array>, prefix?: Uint8Array): ReadableStream<Uint8Array> {
    let finished = false;
    const alreadyReported = prefix !== undefined;
    const end = (ok: boolean, reason?: string) => {
      if (finished) return;
      finished = true;
      this.active--;
      if (ok || reason) this.opts.observe?.(ok, reason);
    };
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        // Bun also settles the pending read when the body is cancelled; the cancel wins.
        if (finished) return;
        try {
          if (prefix) {
            controller.enqueue(prefix);
            prefix = undefined;
            return;
          }
          const { value, done: eof } = await reader.read();
          if (eof) {
            // An error body past the cap was already reported as a failure.
            if (alreadyReported) end(false); else end(true);
            controller.close();
          } else controller.enqueue(value);
        } catch (error) {
          end(false, 'stream_error');
          controller.error(error);
        }
      },
      cancel(reason) {
        end(false);
        reader.cancel(reason).catch(() => { /* upstream already gone */ });
      },
    });
  }

  /** Reads a whole body up to `cap`. `rest` is undefined when it all fit. */
  private async readUpTo(reader: ReadableStreamDefaultReader<Uint8Array>, cap: number): Promise<{ all: Uint8Array; rest?: ReadableStreamDefaultReader<Uint8Array> }> {
    const parts: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { value, done: eof } = await reader.read();
      if (eof) break;
      parts.push(value);
      size += value.length;
      if (size >= cap) return { all: concat(parts, size), rest: reader };
    }
    return { all: concat(parts, size) };
  }

  private async forward(req: Request, path: string, base: string): Promise<{ response: Response; streamed: boolean }> {
    const headers = new Headers(req.headers);
    for (const h of HOP_HEADERS) headers.delete(h);
    const init: RequestInit = { method: req.method, headers, signal: req.signal, redirect: 'manual' };
    if (req.method !== 'GET' && req.method !== 'HEAD') init.body = await req.arrayBuffer();
    const upstream = await this.doFetch(base.replace(/\/$/, '') + path, init);
    const reader = upstream.body?.getReader();
    if (upstream.ok) {
      if (!reader) {
        this.opts.observe?.(true);
        return { response: new Response(null, upstream), streamed: false };
      }
      return { response: new Response(this.pipe(reader), upstream), streamed: true };
    }
    // An error is small JSON: read up to the cap to classify it. Beyond the
    // cap its body streams on. Status and headers (rate limits, retry-after)
    // go back as they came; only the redirect target is dropped, so the
    // client's own fetch cannot carry its key to another host.
    const read = reader ? await this.readUpTo(reader, ERROR_CAP) : undefined;
    const bytes = read?.all ?? new Uint8Array();
    const head = new TextDecoder().decode(bytes);
    const reason = /auth_unavailable|no auth available/i.test(head) ? 'auth_unavailable'
      : /unknown provider/i.test(head) ? 'unknown_provider'
      : upstream.status >= 500 ? 'http_5xx' : undefined;
    // A 3xx or another 4xx is the client's doing, not the provider's health: not reported.
    if (reason) this.opts.observe?.(false, reason);
    const out = new Headers(upstream.headers);
    out.delete('location');
    if (!read?.rest) {
      out.delete('content-encoding');
      out.delete('content-length');
      return { response: new Response(Uint8Array.from(bytes), { status: upstream.status, statusText: upstream.statusText, headers: out }), streamed: false };
    }
    return { response: new Response(this.pipe(read.rest!, bytes), { status: upstream.status, statusText: upstream.statusText, headers: out }), streamed: true };
  }
}

export class DrainTimeout extends Error {}

function concat(parts: Uint8Array[], size: number): Uint8Array {
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
