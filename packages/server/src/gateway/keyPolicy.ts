/**
 * Rules for model API keys (SPEC §4): owner keys and job keys are gateway keys
 * with a kind. A legacy key (no kind) skips all of this. Pure functions; the
 * gateway's relay() calls them after the model alias step.
 */
import type { GatewayKey, KeyNetwork } from '@conclave/core/storage/repos.ts';
import { addDays, atLocal, localDate } from '@conclave/core/assistant/time.ts';
import { isLoopback, isPrivateV4 } from '../remote/lan';

export interface Refusal {
  status: number;
  message: string;
  /** When the key frees up, epoch ms. */
  until?: number;
}

/** Tailscale: 100.64.0.0/10 and its IPv6 range fd7a:115c:a1e0::/48. */
export function isTailscale(ip: string): boolean {
  const s = ip.trim().toLowerCase().replace(/^::ffff:/, '');
  const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(s);
  if (m) return Number(m[1]) === 100 && Number(m[2]) >= 64 && Number(m[2]) <= 127;
  return s.startsWith('fd7a:115c:a1e0:');
}

/** The caller is in one of the networks. Loopback is only "loopback"; an unknown caller is only in "any". */
export function peerAllowed(peer: string, network: KeyNetwork[]): boolean {
  if (network.includes('any')) return true;
  if (!peer) return false;
  return network.some((n) => (n === 'loopback' ? isLoopback(peer) : n === 'lan' ? isPrivateV4(peer) : n === 'tailscale' ? isTailscale(peer) : false));
}

/**
 * The address a key's network is checked on. A non-loopback socket peer is
 * the caller, whatever its headers say. A loopback peer is Tailscale serve,
 * a tunnel or the hub's own reverse proxy when remote access is on: then the
 * address that proxy forwarded (http.ts clientIp) is the caller. Otherwise
 * the caller is this machine, and only a "loopback" key admits it.
 */
export function keyPeer(socket: string, forwarded: string | undefined, behindProxy: boolean): string {
  if (socket && !isLoopback(socket)) return socket;
  if (behindProxy && forwarded && forwarded !== 'local' && forwarded !== socket) return forwarded;
  return socket;
}

/** "provider/model" is in the allowlist: exact, or under a "prefix/*" entry. */
export function modelAllowed(models: string[], ref: string): boolean {
  return models.some((m) => (m.endsWith('/*') ? ref.startsWith(m.slice(0, -1)) : m === ref));
}

/** YYYY-MM-DD of day `day` in month `m` (1-12) of `y`, clamped to the month's last day. */
function clampedDate(y: number, m: number, day: number): string {
  const t = new Date(Date.UTC(y, m - 1, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

/**
 * The budget period that holds `now`, in the hub's zone: a day from local
 * midnight, a week from Monday 00:00, a month from the key's day of month
 * (`anchor`, its creation) at 00:00, clamped to the month's last day.
 */
export function currentPeriod(anchor: number, period: 'day' | 'week' | 'month', now: number, tz: string): { start: number; end: number } {
  const today = localDate(now, tz);
  const at = (d: string) => atLocal(d, '00:00', tz);
  if (period === 'day') return { start: at(today), end: at(addDays(today, 1)) };
  if (period === 'week') {
    const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
    return { start: at(monday), end: at(addDays(monday, 7)) };
  }
  const day = Number(localDate(anchor, tz).slice(8, 10));
  const [y, m] = today.split('-').map(Number);
  let s = clampedDate(y, m, day);
  if (s > today) s = clampedDate(y, m - 1, day);
  const [sy, sm] = s.split('-').map(Number);
  return { start: at(s), end: at(clampedDate(sy, sm + 1, day)) };
}

const when = (t: number | undefined) => (t ? ` until ${new Date(t).toISOString()}` : '');

/**
 * Checks that need no counters: pause, expiry, network, model. A key never
 * reaches a member's plans by construction: the gateway resolves every
 * provider from the hub's own config (the owner's), never a member's view.
 * `peer`: keyPeer().
 * `remoteOn`: the owner turned on remote access, which "any" needs.
 * `remoteCall`: the request came through a tunnel or proxy, by its headers;
 * headers can only make a key stricter here, never let a call in.
 */
export function checkStatic(
  key: GatewayKey,
  c: { now: number; peer: string; remoteCall: boolean; remoteOn: boolean; ref?: string; method: string },
): Refusal | undefined {
  if (key.paused) return { status: 403, message: 'this API key is paused; resume it in Settings' };
  if (key.expiresAt !== undefined && key.expiresAt <= c.now) return { status: 401, message: 'this API key has expired' };
  const net = key.network ?? ['loopback'];
  if (net.includes('any') && !c.remoteOn) return { status: 403, message: 'this API key allows any network, which needs remote access on' };
  if (!peerAllowed(c.peer, net) || (c.remoteCall && !net.includes('any'))) return { status: 403, message: `this API key is limited to ${net.join(' + ')}` };
  if (key.models) {
    if (!c.ref) {
      // a listing (GET /v1/models) carries no model; anything else must name one
      if (c.method !== 'GET') return { status: 403, message: 'this API key needs a model in the request' };
    } else if (!modelAllowed(key.models, c.ref)) return { status: 403, message: `this API key may not use ${c.ref}` };
  }
  return undefined;
}

/** Counter checks after the period rollover: tokens and dollars (requests are taken atomically by the caller). */
export function checkBudget(key: GatewayKey, c: { paid: boolean; periodEnd?: number }): Refusal | undefined {
  if (key.maxTokens !== undefined && (key.usedTokens ?? 0) >= key.maxTokens) return { status: 429, message: `this API key used its ${key.maxTokens} tokens${when(c.periodEnd)}`, until: c.periodEnd };
  if (c.paid) {
    if (key.kind === 'job') return { status: 403, message: 'job keys never use paid API routes' };
    if (!key.paidFallback) return { status: 403, message: 'this API key does not allow paid API routes' };
    if (key.maxUsd === undefined || (key.usedUsd ?? 0) >= key.maxUsd) return { status: 429, message: `this API key spent its $${key.maxUsd ?? 0}${when(c.periodEnd)}`, until: c.periodEnd };
  }
  return undefined;
}

const NETWORKS: KeyNetwork[] = ['loopback', 'lan', 'tailscale', 'any'];
const posInt = (v: unknown, name: string): number | undefined => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new Error(`${name} must be a whole number above 0`);
  return v;
};

/**
 * An owner key from POST /api/gateway/keys (SPEC §4 API): checked field by
 * field, since the body is the client's. Throws a message for a 400.
 * Defaults: no expiry, no budget, any of the owner's plan models (paid routes
 * stay closed without paidFallback), Tailscale + LAN.
 */
export function ownerKeyFields(body: Record<string, unknown>, remoteOn: boolean, now = Date.now()): Partial<GatewayKey> {
  if (body.kind !== 'owner') throw new Error('kind must be "owner"; job keys are made by Conclave');
  const out: Partial<GatewayKey> = { kind: 'owner' };
  if (body.expires !== undefined && body.expires !== null) {
    if (typeof body.expires !== 'number' || !Number.isFinite(body.expires) || body.expires <= now) throw new Error('expires must be a time in the future (epoch ms) or null');
    out.expiresAt = body.expires;
  }
  if (body.models !== undefined && body.models !== null) {
    if (!Array.isArray(body.models) || !body.models.length || body.models.some((m) => typeof m !== 'string' || !m.includes('/') || m.length > 200)) throw new Error('models must be a list of "provider/model" or "provider/prefix/*"');
    out.models = body.models as string[];
  }
  const net = body.network ?? ['tailscale', 'lan'];
  if (!Array.isArray(net) || !net.length || net.some((n) => !NETWORKS.includes(n as KeyNetwork))) throw new Error(`network must be a list of ${NETWORKS.join(', ')}`);
  if (net.includes('any') && !remoteOn) throw new Error('network "any" needs remote access on (Settings, Remote access)');
  out.network = [...new Set(net as KeyNetwork[])];
  const b = (body.budget ?? {}) as Record<string, unknown>;
  if (typeof b !== 'object' || Array.isArray(b)) throw new Error('budget must be an object');
  if (b.period !== undefined && b.period !== null) {
    if (b.period !== 'day' && b.period !== 'week' && b.period !== 'month') throw new Error('budget.period must be day, week or month');
    out.budgetPeriod = b.period;
  }
  out.maxRequests = posInt(b.maxRequests, 'budget.maxRequests');
  out.maxTokens = posInt(b.maxTokens, 'budget.maxTokens');
  if (b.maxWindowShare !== undefined && b.maxWindowShare !== null) {
    if (typeof b.maxWindowShare !== 'number' || !(b.maxWindowShare > 0 && b.maxWindowShare <= 1)) throw new Error('budget.maxWindowShare must be above 0 and at most 1');
    out.maxWindowShare = b.maxWindowShare;
  }
  if (b.maxUsd !== undefined && b.maxUsd !== null) {
    if (typeof b.maxUsd !== 'number' || !(b.maxUsd > 0)) throw new Error('budget.maxUsd must be above 0');
    out.maxUsd = b.maxUsd;
  }
  out.paidFallback = body.paidFallback === true;
  if (out.paidFallback && out.maxUsd === undefined) throw new Error('paid fallback needs budget.maxUsd');
  for (const k of Object.keys(out) as (keyof GatewayKey)[]) if (out[k] === undefined) delete out[k];
  return out;
}

/** The short plan window to measure: 5h when the vendor reports it, else the soonest to reset. */
export function planWindow<T extends { name: string; usedPercent?: number; resetsAt?: number }>(windows: T[]): T | undefined {
  const used = windows.filter((w) => w.usedPercent !== undefined);
  return used.find((w) => w.name === '5h') ?? [...used].sort((a, b) => (a.resetsAt ?? Infinity) - (b.resetsAt ?? Infinity))[0];
}
