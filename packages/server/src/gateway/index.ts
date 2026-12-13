/**
 * Model gateway: a pass-through proxy so Claude Code, Codex, OpenCode and
 * friends can send their model calls through the hub. Usage and rate limits
 * show up in Conclave without the CLIs knowing about it.
 *
 *   ANTHROPIC_BASE_URL=<hub>/gw/anthropic   ANTHROPIC_API_KEY=cgw_...
 *   OPENAI_BASE_URL=<hub>/gw/openai/v1      OPENAI_API_KEY=cgw_...
 *   <hub>/gw/gemini/v1beta/models/...       x-goog-api-key: cgw_...
 *   <hub>/gw/p/<providerId>/...             any configured provider by id
 *
 * Bodies are forwarded as received (except a model alias rewrite) and the
 * response streams back chunk for chunk while a tap reads usage from it.
 * Request bodies are never logged.
 */
import type { EngineApi } from '@conclave/core/engine/api.ts';
import type { GatewayRouteId, ProviderConfig } from '@conclave/core/config/schema.ts';
import type { LimitState, UsageRecord } from '@conclave/core/types.ts';
import type { GatewayKey } from '@conclave/core/storage/repos.ts';
import { newId } from '@conclave/core/util/ids.ts';
import { logger } from '@conclave/core/util/log.ts';
import { accountsOf } from '@conclave/core/accounts/attached.ts';
import { GATEWAY_KEY_PREFIX, type Auth } from '../auth';
import { AliasResolver, gatewayConfig, type GatewayConfig } from './aliases';
import { UpstreamLimiter } from './limiter';
import { limitFromHeaders, retryAfterMs } from './limits';
import { UsageTap, type WireType } from './usage';
import { checkBudget, checkStatic, currentPeriod, keyPeer, planWindow, type Refusal } from './keyPolicy';
import { OWNER_ID } from '@conclave/core/people/context.ts';
import { assistantOf } from '@conclave/core/assistant/registry.ts';
import { hubZone } from '@conclave/core/assistant/time.ts';

export { UsageTap, type WireType } from './usage';
export { limitFromHeaders } from './limits';
export { type GatewayConfig } from './aliases';

const log = logger('gateway');

export const DEFAULT_BASE_URLS: Record<WireType, string> = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com',
};

/** Provider id tried first for each wire type. */
const DEFAULT_PROVIDER: Record<WireType, string[]> = {
  anthropic: ['anthropic'],
  openai: ['openai'],
  gemini: ['google', 'gemini'],
};

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
]);

export interface GatewayOptions {
  engine: EngineApi;
  auth: Auth;
  /** Called once per metered response. Default: insert into repos.usage and emit usage.recorded. */
  onUsage?: (record: UsageRecord) => void;
  /** Called with limits parsed from response headers. Default: repos.usage.setLimit and emit limit.updated. */
  onLimit?: (limit: LimitState) => void;
  /** Upstream fetch, for tests. */
  fetch?: typeof fetch;
  /** The owner turned on remote access: a model API key with network "any" needs it. */
  remoteOn?: () => boolean;
}

export interface GatewayRoute {
  /** Wire type from the URL (/gw/anthropic...). Unset for /gw/p/<provider>. */
  type?: WireType;
  provider?: string;
  /** Path after the route prefix, starting with "/". */
  path: string;
  /** The call came from the internet (a tunnel or proxy), not this machine or its network. Relaying then needs a gateway key unless gateway.relay is "open". */
  remote?: boolean;
  /** The socket peer's address (never a forwarded header): model API keys check their network on it. */
  peer?: string;
  /** The caller as a trusted proxy forwarded it (http.ts clientIp); used only when the socket peer is loopback and remote access is on. */
  forwarded?: string;
}

/** A plan window is this full: the owner's own chat turns go first, key requests wait (SPEC §4). */
const OWNER_FIRST_PERCENT = 90;
/** Two reports of one window may differ by seconds in their reset time. */
const SAME_WINDOW_MS = 5 * 60_000;

interface Target {
  id: string;
  cfg: ProviderConfig;
  type: WireType;
  /** Upstream for this wire when it is not cfg.baseUrl (anthropicBaseUrl). */
  baseUrl?: string;
}

/** Anthropic Messages paths, for /gw/p/<id> on a provider that has an anthropicBaseUrl. */
const MESSAGES_PATH = /^\/(v1\/)?messages(\/|$)/;

/**
 * Where a provider takes Anthropic-format requests. The zai default names
 * api.z.ai; a baseUrl on bigmodel.cn (Z.ai's mainland site) gets its own shim
 * instead of inheriting that. `baseUrl` is the expanded cfg.baseUrl.
 */
export function anthropicBase(cfg: ProviderConfig, baseUrl = cfg.baseUrl): string | undefined {
  if (!cfg.anthropicBaseUrl) return undefined;
  if (/^https:\/\/api\.z\.ai\//.test(cfg.anthropicBaseUrl) && /^https?:\/\/([^/]+\.)?bigmodel\.cn(:\d+)?(\/|$)/.test(baseUrl ?? '')) return 'https://open.bigmodel.cn/api/anthropic';
  return cfg.anthropicBaseUrl;
}

class GatewayError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly headers?: Record<string, string>,
  ) {
    super(message);
  }
}

/** Error body in the shape the calling SDK expects. All shapes have an "error" key. */
export function wireError(type: WireType | undefined, status: number, message: string, headers?: Record<string, string>): Response {
  let body: unknown;
  if (type === 'anthropic') {
    const kind =
      status === 401 ? 'authentication_error' : status === 403 ? 'permission_error' : status === 404 ? 'not_found_error' : status === 429 ? 'rate_limit_error' : status >= 500 ? 'api_error' : 'invalid_request_error';
    body = { type: 'error', error: { type: kind, message } };
  } else if (type === 'gemini') {
    body = { error: { code: status, message, status: status === 401 ? 'UNAUTHENTICATED' : status === 403 ? 'PERMISSION_DENIED' : status === 429 ? 'RESOURCE_EXHAUSTED' : 'INVALID_ARGUMENT' } };
  } else {
    body = { error: { message, type: status === 429 ? 'rate_limit_error' : status === 401 ? 'invalid_api_key' : 'invalid_request_error', code: null } };
  }
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...(headers ?? {}) } });
}

/** Join base URL and request path, dropping a repeated version segment (/v1 + /v1/messages). */
export function joinUpstream(baseUrl: string, path: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  const p = path.startsWith('/') ? path : `/${path}`;
  const last = /\/(v\d+[a-z0-9]*)$/i.exec(base)?.[1];
  if (last && (p === `/${last}` || p.startsWith(`/${last}/`))) return base + p.slice(last.length + 1);
  return base + p;
}

/** Which CLI sent this, from the user agent. Used as the usage purpose when no key name is known. */
function clientName(ua: string | null): string | undefined {
  if (!ua) return undefined;
  const u = ua.toLowerCase();
  if (u.includes('claude-cli') || u.includes('claude-code')) return 'claude-code';
  if (u.includes('codex')) return 'codex';
  if (u.includes('opencode')) return 'opencode';
  if (u.includes('gemini-cli') || u.includes('geminicli')) return 'gemini-cli';
  if (u.includes('crush')) return 'crush';
  return undefined;
}

/** Which on/off switch (config gateway.routes) a request falls under. */
export function routeId(route: GatewayRoute): GatewayRouteId {
  return route.type ?? 'provider';
}

/** A route is on unless config turns it off. */
export function routeEnabled(cfg: GatewayConfig, id: GatewayRouteId): boolean {
  return cfg.routes?.[id] !== false;
}

export const ROUTE_PATHS: Record<GatewayRouteId, string> = {
  anthropic: '/gw/anthropic',
  openai: '/gw/openai',
  gemini: '/gw/gemini',
  provider: '/gw/p/<provider>',
};

export class Gateway {
  private readonly engine: EngineApi;
  private readonly auth: Auth;
  private readonly fetchImpl: typeof fetch;
  readonly onUsage: (record: UsageRecord) => void;
  readonly onLimit: (limit: LimitState) => void;
  private readonly aliases: AliasResolver;
  private limiters = new Map<string, UpstreamLimiter>();
  private lastLimitAt = new Map<string, number>();
  private readonly remoteOn: () => boolean;

  constructor(opts: GatewayOptions) {
    this.engine = opts.engine;
    this.remoteOn = opts.remoteOn ?? (() => false);
    this.auth = opts.auth;
    this.fetchImpl = opts.fetch ?? fetch;
    this.aliases = new AliasResolver(opts.engine);
    this.onUsage =
      opts.onUsage ??
      ((r) => {
        this.engine.repos.usage.insert(r);
        this.engine.bus.emit({ type: 'usage.recorded', record: r });
      });
    this.onLimit =
      opts.onLimit ??
      ((l) => {
        this.engine.repos.usage.setLimit(l);
        this.engine.bus.emit({ type: 'limit.updated', limit: l });
      });
  }

  async handle(req: Request, route: GatewayRoute): Promise<Response> {
    const id = routeId(route);
    if (!routeEnabled(gatewayConfig(this.engine), id)) {
      return wireError(route.type, 403, `The ${ROUTE_PATHS[id]} gateway route is off on this hub. Turn it on in Settings, Gateway keys.`);
    }
    try {
      return await this.relay(req, route);
    } catch (err) {
      if (err instanceof GatewayError) return wireError(route.type, err.status, err.message, err.headers);
      if ((err as Error)?.name === 'AbortError' || req.signal.aborted) return wireError(route.type, 499, 'client closed request');
      log.warn(`relay failed: ${(err as Error)?.message ?? err}`);
      return wireError(route.type, 502, `upstream request failed: ${(err as Error)?.message ?? 'unknown error'}`);
    }
  }

  private pickProvider(route: GatewayRoute, header: string | null): Target {
    const providers = this.engine.config.get().providers;
    const wanted = header?.trim() || route.provider;
    const asTarget = (id: string): Target | undefined => {
      const cfg = providers[id];
      if (!cfg || cfg.type === 'acp') return undefined;
      // Anthropic-format requests to a provider with an Anthropic upstream next to its own wire (Z.ai)
      const anthropic = cfg.type !== 'anthropic' && cfg.anthropicBaseUrl && (route.type ? route.type === 'anthropic' : MESSAGES_PATH.test(route.path));
      if (anthropic) return { id, cfg, type: 'anthropic', baseUrl: anthropicBase(cfg, cfg.baseUrl && this.engine.config.expand(cfg.baseUrl)) };
      return { id, cfg, type: cfg.type as WireType };
    };
    if (wanted) {
      const t = asTarget(wanted);
      if (!t) throw new GatewayError(404, `unknown provider "${wanted}"`);
      if (route.type && t.type !== route.type) throw new GatewayError(400, `provider "${wanted}" is ${t.type}, not ${route.type}`);
      if (t.cfg.enabled === false) throw new GatewayError(403, `provider "${wanted}" is disabled`);
      return t;
    }
    if (!route.type) throw new GatewayError(400, 'no provider given');
    for (const id of DEFAULT_PROVIDER[route.type]) {
      const t = asTarget(id);
      if (t && t.type === route.type && t.cfg.enabled !== false) return t;
    }
    const any = Object.keys(providers)
      .map(asTarget)
      .find((t): t is Target => !!t && t.type === route.type && t.cfg.enabled !== false);
    if (!any) throw new GatewayError(404, `no ${route.type} provider configured`);
    return any;
  }

  private limiter(key: string, max: number): UpstreamLimiter {
    let l = this.limiters.get(key);
    if (!l) this.limiters.set(key, (l = new UpstreamLimiter(max)));
    l.max = max;
    return l;
  }

  private async relay(req: Request, route: GatewayRoute): Promise<Response> {
    const started = Date.now();
    const url = new URL(req.url);
    const gcfg = gatewayConfig(this.engine);
    let target = this.pickProvider(route, req.headers.get('x-conclave-provider'));
    const type = target.type;

    // --- credentials: find our key, note foreign upstream credentials ---
    const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization')?.trim() ?? '')?.[1]?.trim();
    const creds = {
      conclave: req.headers.get('x-conclave-key') ?? undefined,
      xApiKey: req.headers.get('x-api-key') ?? undefined,
      bearer,
      goog: req.headers.get('x-goog-api-key') ?? undefined,
      query: url.searchParams.get('key') ?? undefined,
    };
    const isOurs = (v: string | undefined) => !!v && v.startsWith(GATEWAY_KEY_PREFIX);
    const ourKey = [creds.conclave, creds.xApiKey, creds.bearer, creds.goog, creds.query].find(isOurs);
    let key: GatewayKey | undefined;
    if (ourKey) {
      key = this.auth.checkGatewayKey(ourKey, { gateway: true });
      if (!key) throw new GatewayError(401, 'invalid or revoked gateway key');
    }
    const foreign = {
      xApiKey: creds.xApiKey && !isOurs(creds.xApiKey) ? creds.xApiKey : undefined,
      bearer: creds.bearer && !isOurs(creds.bearer) ? creds.bearer : undefined,
      goog: creds.goog && !isOurs(creds.goog) ? creds.goog : undefined,
      query: creds.query && !isOurs(creds.query) ? creds.query : undefined,
    };
    const hasForeign = !!(foreign.xApiKey || foreign.bearer || foreign.goog || foreign.query);

    // --- what no body could let through, refused before the body is read (up to 128 MB from anyone) ---
    // the same answers as "decide auth mode" below: without a gateway key these fail whichever provider a model alias picks
    if (!key) {
      const hubKey = !!this.engine.config.apiKey(target.id);
      const relayClosed = gcfg.relay === 'key' || (route.remote && gcfg.relay !== 'open');
      if (hubKey && !hasForeign) throw new GatewayError(401, 'gateway key required');
      if (hubKey && relayClosed) throw new GatewayError(401, 'this provider uses the hub key; send a gateway key (cgw_...)');
      if (!hubKey && !hasForeign) throw new GatewayError(401, `provider "${target.id}" has no API key on the hub and the request carries none`);
      if (!hubKey && gcfg.relay === 'key') throw new GatewayError(401, 'gateway key required (relay mode is "key")');
      if (!hubKey && relayClosed) throw new GatewayError(401, "calls through the hub's remote address need a gateway key (cgw_...). Make one in Settings, Gateway keys");
    }

    // --- body and model alias ---
    const method = req.method.toUpperCase();
    let body: ArrayBuffer | undefined = method === 'GET' || method === 'HEAD' ? undefined : await req.arrayBuffer();
    let path = route.path || '/';
    let requestModel: string | undefined;
    let json: Record<string, unknown> | undefined;
    if (body && body.byteLength && body.byteLength < 32 * 1024 * 1024 && (req.headers.get('content-type') ?? '').includes('json')) {
      try {
        const parsed = JSON.parse(new TextDecoder().decode(body));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) json = parsed;
      } catch {
        /* not JSON after all; forward as is */
      }
    }
    if (type === 'gemini') {
      const m = /\/models\/([^/:]+)(:[A-Za-z]+)?/.exec(path);
      if (m) {
        requestModel = decodeURIComponent(m[1]);
        const alias = await this.aliases.resolve(requestModel, type, target.id);
        if (alias) {
          path = path.replace(m[0], `/models/${encodeURIComponent(alias.model)}${m[2] ?? ''}`);
          requestModel = alias.model;
          if (alias.provider && alias.provider !== target.id) target = this.pickProvider({ ...route, type, provider: alias.provider }, null);
        }
      }
    } else if (json && typeof json.model === 'string') {
      requestModel = json.model;
      const alias = await this.aliases.resolve(json.model, type, target.id);
      if (alias) {
        json.model = alias.model;
        requestModel = alias.model;
        body = new TextEncoder().encode(JSON.stringify(json)).buffer as ArrayBuffer;
        if (alias.provider && alias.provider !== target.id) target = this.pickProvider({ ...route, type, provider: alias.provider }, null);
      }
    }

    // --- decide auth mode ---
    const providerKey = this.engine.config.apiKey(target.id);
    let relayMode = false;
    if (providerKey) {
      if (!key) throw new GatewayError(401, hasForeign ? 'this provider uses the hub key; send a gateway key (cgw_...)' : 'gateway key required');
    } else {
      if (!hasForeign) throw new GatewayError(401, `provider "${target.id}" has no API key on the hub and the request carries none`);
      if (!key && gcfg.relay === 'key') throw new GatewayError(401, 'gateway key required (relay mode is "key")');
      if (!key && route.remote && gcfg.relay !== 'open') throw new GatewayError(401, "calls through the hub's remote address need a gateway key (cgw_...). Make one in Settings, Gateway keys");
      relayMode = true;
    }

    // --- model API keys (owner and job keys; a legacy key has no kind and skips this) ---
    const limitId = this.limitProvider(target, relayMode ? foreign.bearer : undefined);
    const gate = key?.kind ? this.admitKey(key, { route, method, ref: requestModel ? `${target.id}/${requestModel}` : undefined, paid: !!providerKey && !this.isPlan(target), limitId: limitId.id }) : undefined;

    // --- upstream request ---
    const raw = target.baseUrl ?? target.cfg.baseUrl;
    const base = raw ? this.engine.config.expand(raw) : DEFAULT_BASE_URLS[type];
    const upstream = new URL(joinUpstream(base, path));
    url.searchParams.forEach((v, k) => {
      if (k === 'key' && (isOurs(v) || !relayMode)) return;
      upstream.searchParams.append(k, v);
    });

    const headers = new Headers();
    req.headers.forEach((v, k) => {
      const name = k.toLowerCase();
      if (HOP_BY_HOP.has(name) || name.startsWith('x-conclave-') || name === 'cookie' || name === 'accept-encoding') return;
      if (name === 'forwarded' || name.startsWith('x-forwarded-') || name === 'x-real-ip') return;
      if (name === 'x-api-key' || name === 'authorization' || name === 'x-goog-api-key') {
        // only foreign credentials survive, and only in relay mode
        if (!relayMode) return;
        if (name === 'x-api-key' && !foreign.xApiKey) return;
        if (name === 'authorization' && !foreign.bearer) return;
        if (name === 'x-goog-api-key' && !foreign.goog) return;
      }
      headers.append(k, v);
    });
    // keep the body readable for the usage tap
    headers.set('accept-encoding', 'identity');
    if (providerKey) {
      if (type === 'anthropic') headers.set('x-api-key', providerKey);
      else if (type === 'openai') headers.set('authorization', `Bearer ${providerKey}`);
      else headers.set('x-goog-api-key', providerKey);
    }
    for (const [k, v] of Object.entries(this.engine.config.expandRecord(target.cfg.headers) ?? {})) headers.set(k, v);

    // --- concurrency gate and cooldown ---
    const maxWait = gcfg.maxQueueWaitMs ?? 120_000;
    const limiter = this.limiter(`${target.id}|${base}`, Math.max(1, gcfg.concurrency ?? 8));
    const left = limiter.cooldownLeft();
    if (left > maxWait) {
      gate?.untake();
      throw new GatewayError(429, `upstream ${target.id} is rate limited for ${Math.ceil(left / 1000)}s`, { 'retry-after': String(Math.ceil(left / 1000)) });
    }
    const waitAbort = new AbortController();
    const onClientAbort = () => waitAbort.abort();
    req.signal.addEventListener('abort', onClientAbort, { once: true });
    const waitTimer = setTimeout(() => waitAbort.abort(), maxWait);
    let release: () => void;
    try {
      release = await limiter.acquire(waitAbort.signal);
    } catch {
      gate?.untake();
      if (req.signal.aborted) throw new GatewayError(499, 'client closed request');
      throw new GatewayError(429, `upstream ${target.id} queue is full`, { 'retry-after': String(Math.ceil(Math.max(1000, limiter.cooldownLeft()) / 1000)) });
    } finally {
      clearTimeout(waitTimer);
      req.signal.removeEventListener('abort', onClientAbort);
    }

    let res: Response;
    try {
      res = await this.fetchImpl(upstream, {
        method,
        headers,
        body,
        signal: req.signal,
        redirect: 'manual',
      });
    } catch (err) {
      release();
      gate?.untake();
      throw err;
    }

    // --- limits ---
    if (gate) this.countShare(key!, gate, limitId, res);
    if (res.status === 429) limiter.cooldown(retryAfterMs(res.headers) ?? 5_000);
    this.reportLimits(limitId.id, limitId.label, res);

    const outHeaders = new Headers();
    res.headers.forEach((v, k) => {
      const name = k.toLowerCase();
      if (HOP_BY_HOP.has(name) || name === 'content-encoding') return;
      outHeaders.append(k, v);
    });

    const meter = res.status < 400;
    const purpose = key?.agent ?? key?.name ?? clientName(req.headers.get('user-agent')) ?? 'relay';
    const finish = (tap: UsageTap | undefined) => {
      release();
      if (!tap) return;
      let usage;
      try {
        usage = tap.finish();
      } catch {
        usage = undefined;
      }
      if (!usage || usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens === 0) return;
      const record: UsageRecord = {
        id: newId('use'),
        ts: Date.now(),
        source: 'gateway',
        provider: target.id,
        model: usage.model ?? requestModel ?? 'unknown',
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens,
        cacheWriteTokens: usage.cacheWriteTokens,
        reasoningTokens: usage.reasoningTokens,
        costUsd: 0,
        latencyMs: Date.now() - started,
        purpose,
        ...(key?.device ? { device: key.device } : {}),
      };
      // the account it billed: an API key's account; a relayed client's own key is no account of the hub's
      const account = relayMode ? undefined : accountsOf(this.engine)?.accountFor(target.id, record.model);
      if (account) record.account = account;
      if (gate) {
        // shortcut: token cap may overshoot by one response, reserve if abused
        const tokens = usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
        let usd = 0;
        if (gate.paid) {
          try {
            const reg = this.engine.providersFor(OWNER_ID);
            usd = reg.costOf(reg.resolve(`${target.id}/${record.model}`).info, usage);
          } catch {
            usd = 0;
          }
          record.costUsd = usd;
        }
        try {
          this.engine.repos.gatewayKeys.addUse(key!.id, tokens, usd);
          // never the prompt: key, model, tokens and the socket peer
          this.engine.repos.audit.add({ actor: `key:${key!.id}`, action: 'gateway.key.use', detail: `${key!.kind} ${key!.prefix} ${record.model} ${tokens} tokens from ${keyPeer(route.peer ?? "", route.forwarded, this.remoteOn()) || "unknown"}${key!.jobId ? ` job ${key!.jobId}` : ''}` });
        } catch (err) {
          log.warn(`key usage not counted: ${(err as Error).message}`);
        }
      }
      try {
        this.onUsage(record);
      } catch (err) {
        log.warn(`usage callback failed: ${(err as Error).message}`);
      }
    };

    if (!res.body || method === 'HEAD') {
      finish(undefined);
      return new Response(null, { status: res.status, statusText: res.statusText, headers: outHeaders });
    }

    const tap = meter ? new UsageTap(type, res.headers.get('content-type')) : undefined;
    const reader = res.body.getReader();
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      finish(tap);
    };
    const stream = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          try {
            const { done: eof, value } = await reader.read();
            if (eof) {
              controller.close();
              end();
              return;
            }
            if (tap) {
              try {
                tap.push(value);
              } catch {
                /* metering must never break the relay */
              }
            }
            controller.enqueue(value);
          } catch (err) {
            end();
            controller.error(err);
          }
        },
        cancel(reason) {
          end();
          return reader.cancel(reason).catch(() => {});
        },
      },
      { highWaterMark: 0 },
    );
    return new Response(stream, { status: res.status, statusText: res.statusText, headers: outHeaders });
  }

  /** A subscription plan (CLIProxyAPI, or a provider billed to a plan), not a pay-per-token API key. */
  private isPlan(target: Target): boolean {
    return target.id === 'cliproxy' || !!target.cfg.subscription;
  }

  /** The fullest plan window of a limit id now (every account of it), from what the hub last read. */
  private windowNow(limitId: string, now: number): { usedPercent: number; resetsAt?: number } | undefined {
    let best: { usedPercent: number; resetsAt?: number } | undefined;
    for (const l of this.engine.repos.usage.limits()) {
      if (l.provider !== limitId) continue;
      const w = planWindow(l.windows.filter((x) => !x.resetsAt || x.resetsAt > now));
      if (w?.usedPercent !== undefined && (!best || w.usedPercent > best.usedPercent)) best = { usedPercent: w.usedPercent, resetsAt: w.resetsAt };
    }
    return best;
  }

  /** A paid call of this model can be priced: its model has token prices. */
  private priceable(ref: string | undefined): boolean {
    if (!ref) return false;
    try {
      const info = this.engine.providersFor(OWNER_ID).resolve(ref).info;
      return info.inputPrice > 0 && info.outputPrice > 0;
    } catch {
      return false;
    }
  }

  /**
   * Admit one request of a model API key, or throw the refusal with when the
   * key frees up. Takes one request off max_requests with a conditional
   * UPDATE, so the cap is exact however many calls race; untake() gives it
   * back when the call never reached upstream.
   */
  private admitKey(
    found: GatewayKey,
    c: { route: GatewayRoute; method: string; ref?: string; paid: boolean; limitId: string },
  ): { untake: () => void; before?: { usedPercent: number; resetsAt?: number }; paid: boolean; share: boolean } {
    const now = Date.now();
    const refuse = (r: Refusal): never => {
      const retry = r.until ? { 'retry-after': String(Math.max(1, Math.ceil((r.until - now) / 1000))) } : undefined;
      throw new GatewayError(r.status, r.message, retry);
    };
    const repo = this.engine.repos.gatewayKeys;
    // the row as it is now, after the body was read: a pause or revoke meanwhile counts
    let key = repo.get(found.id);
    if (!key || key.revoked) return refuse({ status: 401, message: 'invalid or revoked gateway key' });
    const peer = keyPeer(c.route.peer ?? '', c.route.forwarded, this.remoteOn());
    const s = checkStatic(key, { now, peer, remoteCall: !!c.route.remote, remoteOn: this.remoteOn(), ref: c.ref, method: c.method });
    if (s) refuse(s);
    let periodEnd: number | undefined;
    if (key.budgetPeriod) {
      const p = currentPeriod(key.createdAt, key.budgetPeriod, now, assistantOf(this.engine)?.zone() ?? hubZone());
      periodEnd = p.end;
      if ((key.periodStart ?? key.createdAt) < p.start) {
        repo.rollover(key.id, p.start);
        key = repo.get(key.id) ?? key;
      }
    }
    const b = checkBudget(key, { paid: c.paid, periodEnd });
    if (b) refuse(b);
    if (c.paid && !this.priceable(c.ref)) refuse({ status: 403, message: `${c.ref ?? 'this model'} has no price on the hub, so this API key's dollar budget cannot be kept; paid fallback refused` });
    const before = c.paid ? undefined : this.windowNow(c.limitId, now);
    const share = key.maxWindowShare !== undefined && !c.paid;
    // a capped key never runs blind: no window data for this route yet means no call
    if (share && !before?.resetsAt) refuse({ status: 503, message: 'the hub has no plan window reading for this route yet, so this API key\'s window share cannot be kept; try again after a chat on this plan' });
    if (before && before.usedPercent >= OWNER_FIRST_PERCENT) refuse({ status: 429, message: `the plan window is ${Math.round(before.usedPercent)}% used; the owner's own chats go first`, until: before.resetsAt });
    if (share) {
      const cap = key.maxWindowShare! * 100;
      if (!repo.takeShareSlot(key.id, before!.resetsAt!, cap, now)) {
        const row = repo.get(key.id);
        const full = row && row.shareReset !== undefined && Math.abs(row.shareReset - before!.resetsAt!) < SAME_WINDOW_MS && (row.shareUsed ?? 0) >= cap;
        refuse(full ? { status: 429, message: `this API key used its ${Math.round(cap)}% of the plan window`, until: before!.resetsAt } : { status: 429, message: 'another call of this API key is in flight; a window share is metered one call at a time', until: now + 1000 });
      }
    }
    if (!repo.takeRequest(key.id)) {
      if (share) repo.releaseShare(key.id);
      refuse({ status: 429, message: `this API key used its ${key.maxRequests} requests`, until: periodEnd });
    }
    const id = key.id;
    return {
      untake: () => {
        repo.untakeRequest(id);
        if (share) repo.releaseShare(id);
      },
      before,
      paid: c.paid,
      share,
    };
  }

  /** What this response moved the plan window: added to the key's share of that window. */
  private countShare(key: GatewayKey, gate: { before?: { usedPercent: number; resetsAt?: number }; share: boolean }, limitId: { id: string; label: string }, res: Response): void {
    if (!gate.share) return;
    const repo = this.engine.repos.gatewayKeys;
    try {
      const before = gate.before!;
      const after = planWindow(limitFromHeaders(limitId.id, limitId.label, res.headers, res.status)?.windows ?? []);
      if (after?.usedPercent === undefined || !after.resetsAt) return;
      // a new window starts the share at zero; other callers' use in between counts against the key, which errs strict
      const delta = before.resetsAt && Math.abs(before.resetsAt - after.resetsAt) < SAME_WINDOW_MS ? Math.max(0, after.usedPercent - before.usedPercent) : after.usedPercent;
      repo.addShare(key.id, after.resetsAt, delta, SAME_WINDOW_MS);
    } catch {
      /* metering must never break the relay */
    } finally {
      repo.releaseShare(key.id);
    }
  }

  /** LimitState id: the provider's subscription when set, or the Claude subscription for relayed OAuth tokens. */
  private limitProvider(target: Target, relayedBearer: string | undefined): { id: string; label: string } {
    if (target.type === 'anthropic' && relayedBearer?.startsWith('sk-ant-oat')) return { id: 'claude-max', label: 'Claude subscription' };
    const id = target.cfg.subscription ?? target.id;
    return { id, label: target.cfg.name ?? target.id };
  }

  private reportLimits(provider: string, label: string, res: Response): void {
    let limit: LimitState | undefined;
    try {
      limit = limitFromHeaders(provider, label, res.headers, res.status);
    } catch {
      return;
    }
    if (!limit) return;
    const now = Date.now();
    // headers come with every response; store at most every 5s unless blocked
    if (!limit.blocked && now - (this.lastLimitAt.get(provider) ?? 0) < 5_000) return;
    this.lastLimitAt.set(provider, now);
    try {
      this.onLimit(limit);
    } catch (err) {
      log.warn(`limit callback failed: ${(err as Error).message}`);
    }
  }
}
