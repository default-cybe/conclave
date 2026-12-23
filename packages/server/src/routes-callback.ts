/**
 * The public endpoint out-of-band callbacks land on (core security/callback-desk.ts):
 *
 *   ANY /cb/<token>/<anything>     no sign-in, any method
 *
 * Targets and strangers call it, so it gives nothing back: the same plain "ok" for a known, an
 * unknown and an expired token, nothing of the request in it, no cookie, no HTML. Requests over
 * the limit get a 429 whatever the token. It only ever writes capped rows for a live token.
 */
import type { Context, Hono } from 'hono';
import { callbacksOf } from '@conclave/core/security/callback-desk.ts';
import { CALLBACK_MAX } from '@conclave/core/security/callbacks.ts';
import { logger } from '@conclave/core/util/log.ts';
import { RateLimiter } from './auth';
import type { HonoEnv, ServerContext } from './context';
import { clientIp } from './http';

const log = logger('callbacks');
const PER_ADDRESS = 120;
/** From everywhere together, so many addresses cannot keep the database busy. */
const PER_HUB = 1200;
const BODY_MS = 5_000;

export function registerCallbackRoute(app: Hono<HonoEnv>, ctx: ServerContext): void {
  const each = new RateLimiter(PER_ADDRESS, 60_000);
  const all = new RateLimiter(PER_HUB, 60_000);
  const land = async (c: Context<HonoEnv>) => {
    const source = clientIp(c);
    if (!each.hit(source) || !all.hit('all')) return c.text('ok\n', 429, { 'cache-control': 'no-store' });
    const body = await bodyStart(c.req.raw);
    const url = new URL(c.req.url);
    const m = /^\/cb\/([0-9a-f]{40})(\/.*)?$/s.exec(url.pathname);
    try {
      // Hono turns HEAD into GET, so the method comes from the request itself
      if (m) callbacksOf(ctx.engine)?.http(m[1], { method: c.req.raw.method, path: (m[2] ?? '') + url.search, headers: c.req.raw.headers, body, source });
    } catch (err) {
      // a failed write must not tell a live token from an unknown one
      log.warn('a callback hit was not stored', err);
    }
    return c.text('ok\n', 200, { 'cache-control': 'no-store' });
  };
  app.all('/cb', land);
  app.all('/cb/*', land);
}

/** The first bytes of a body, for at most 5 seconds; the rest is never read. */
async function bodyStart(req: Request): Promise<string> {
  const reader = req.body?.getReader();
  if (!reader) return '';
  const parts: Uint8Array[] = [];
  let size = 0;
  const stop = setTimeout(() => void reader.cancel().catch(() => {}), BODY_MS);
  try {
    while (size < CALLBACK_MAX.body) {
      const { value, done } = await reader.read();
      if (done) break;
      parts.push(value);
      size += value.byteLength;
    }
  } catch {
    /* the sender went away: what came counts */
  } finally {
    clearTimeout(stop);
    void reader.cancel().catch(() => {});
  }
  return Buffer.concat(parts).subarray(0, CALLBACK_MAX.body).toString('utf8');
}
