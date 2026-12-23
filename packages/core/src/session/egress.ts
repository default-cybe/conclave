/**
 * One egress gateway (security/gateway.ts) per hunt: the topmost scope-guard
 * session of a chain (session/scope-guard.ts guardAnchor). Its shell, its Task
 * children (sec-validator) and the workflow lib.exec calls it starts get the
 * gateway as HTTP(S)_PROXY. Grants come from kv GRANTS_KV under the hunt's
 * id, and each request the gateway lets through counts on its grant.
 *
 * In-process in the hub (v1). The design's per-hunt container on Madx would
 * make the proxy the only way out; that needs Docker networks per hunt and a
 * device per container, so v1 runs the proxy here and states the gap: a
 * program that ignores the proxy variables is still stopped only by the
 * scope guard's command check.
 */
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Session } from '../types';
import { EgressGateway, gatewayDecide, type GatewayVerdict } from '../security/gateway';
import { countUse, grantsOf, type GrantKv } from '../security/grants';
import { GRANT_MAX_REQUESTS, classify, classifyAll, type ScopeState } from '../security/scope';
import { SCOPE_TTL_MS, guardAnchor, loadScope, type ScopeGuardHost } from './scope-guard';

export interface EgressHost extends ScopeGuardHost {
  repos: { kv: GrantKv };
}

const gateways = new WeakMap<object, Map<string, Promise<EgressGateway>>>();

/** The scope file that lists the host, else the first one. */
const scopeIndex = (st: Extract<ScopeState, { kind: 'ok' }>, host: string) => Math.max(0, st.scopes.findIndex((s) => classify(s, host) !== 'unknown'));

/** The hunt's name in findings/<t>-...: the target folder of the scope file that lists the host, else its program. */
function huntTarget(st: ScopeState, host: string): string {
  let t = 'hunt';
  if (st.kind === 'ok') {
    const i = scopeIndex(st, host);
    const m = /[/\\]targets[/\\]([^/\\]+)[/\\]scope\.ya?ml$/.exec(st.files[i] ?? '');
    t = m?.[1] ?? st.scopes[i]?.program ?? t;
  }
  return t.replace(/[^\w.-]+/g, '-');
}

/** The folder egress.log goes to: findings/<t>-hunt. */
export function egressLogPath(cwd: string, st: ScopeState, host: string): string {
  return join(cwd, 'findings', `${huntTarget(st, host)}-hunt`, 'egress.log');
}

function startFor(host: EgressHost, anchor: Session, member: boolean): Promise<EgressGateway> {
  let cached: { at: number; st: Promise<ScopeState> } | undefined;
  const scope = () => {
    // lab tools (a fuzzer on the lab stack) send many requests: the scope files are read at most this often
    if (!cached || Date.now() - cached.at > SCOPE_TTL_MS) cached = { at: Date.now(), st: loadScope(host.machineFor(anchor), anchor.cwd) };
    return cached.st;
  };
  let chain: Promise<unknown> = Promise.resolve();
  const gw = new EgressGateway({
    scope,
    // members are lab-only in v1: their gateway sees no grant
    grants: () => (member ? [] : grantsOf(host.repos.kv, anchor.id)),
    count: (id) => void countUse(host.repos.kv, anchor.id, id),
    log: (line, h) => {
      // in order, one after another; a failed write never stops the hunt
      chain = chain
        .then(async () => {
          const path = egressLogPath(anchor.cwd, await scope(), h);
          await mkdir(dirname(path), { recursive: true });
          await appendFile(path, `${line}\n`);
        })
        .catch(() => {});
    },
  });
  return gw.start().then(() => gw);
}

/**
 * The proxy variables for a call of this session on this device, or undefined
 * when the session is not in a hunt. Throws when the gateway cannot start, so
 * the caller fails closed.
 */
export async function egressEnv(host: EgressHost, session: Session, device = session.device): Promise<Record<string, string> | undefined> {
  const anchor = guardAnchor(host, session);
  if (!anchor) return undefined;
  // shortcut: the gateway listens on the hub's loopback, so only calls on the hub's own device use it; a paired device keeps the scope guard only. Upgrade with the per-hunt Madx container (design 4.2).
  if ((device && device !== 'local') || (anchor.device && anchor.device !== 'local')) return undefined;
  const url = (await gatewayFor(host, anchor, host.isMemberSession(anchor) || host.isMemberSession(session))).url;
  return { HTTP_PROXY: url, HTTPS_PROXY: url, ALL_PROXY: url, http_proxy: url, https_proxy: url, all_proxy: url, NO_PROXY: '', no_proxy: '' };
}

/** The hunt's one gateway, started on first use. */
function gatewayFor(host: EgressHost, anchor: Session, member: boolean): Promise<EgressGateway> {
  const key = member ? `${anchor.id}:member` : anchor.id;
  let byHunt = gateways.get(host);
  if (!byHunt) gateways.set(host, (byHunt = new Map()));
  let gw = byHunt.get(key);
  if (!gw) {
    gw = startFor(host, anchor, member);
    byHunt.set(key, gw);
    gw.catch(() => byHunt.delete(key));
  }
  return gw;
}

/** The hunt's gateway as a hub tool that sends its own requests asks it (tools/llm-probe.ts). */
export interface HuntGate {
  /** The gateway's answer now, with nothing counted: the rate, the requests left, and the folder findings go to. */
  peek(host: string, path: string): Promise<GatewayVerdict & { rateRps: number; left: number; dir: string }>;
  /** One request: decided, rated, counted on its grant and written to egress.log. */
  check(method: string, host: string, port: number, path: string): Promise<GatewayVerdict>;
  /** The hunt folder, and per host its recorded traffic's folder and whether the scope covers the host and path. Asks for no grant: nothing is sent. */
  traffic(): Promise<{ cwd: string; at(host: string, path?: string): { dir: string; covered: boolean } }>;
}

/** The session's gate, or why it has none. */
export async function huntGate(host: EgressHost, session: Session): Promise<HuntGate | { refused: string }> {
  const anchor = guardAnchor(host, session);
  if (!anchor) return { refused: 'it runs only in a Security session, inside a hunt folder with scope.yaml' };
  // the hub sends these requests, so "localhost" is the hub: never a member's to reach, and not a paired device's lab
  if (host.isMemberSession(anchor) || host.isMemberSession(session)) return { refused: "it sends from the hub, so it is for the owner's sessions only" };
  if ([session.device, anchor.device].some((d) => d && d !== 'local')) return { refused: 'it sends from the hub, and this hunt runs on another device. Start the hunt on the hub' };
  const gw = await gatewayFor(host, anchor, false);
  return {
    check: (method, h, port, path) => gw.check(method, h, port, path),
    peek: async (h, path) => {
      const st = await loadScope(host.machineFor(anchor), anchor.cwd);
      const v = gatewayDecide(st, grantsOf(host.repos.kv, anchor.id), h, path, Date.now());
      const rateRps = v.grant?.rateRps ?? (st.kind === 'ok' ? st.scopes[scopeIndex(st, h)].rateLimitRps : 1);
      const left = v.grant ? v.grant.requestBudget - (v.grant.used ?? 0) : GRANT_MAX_REQUESTS;
      return { ...v, rateRps, left, dir: join(anchor.cwd, 'findings', `${huntTarget(st, h)}-llm`) };
    },
    traffic: async () => {
      const st = await loadScope(host.machineFor(anchor), anchor.cwd);
      const scopes = st.kind === 'ok' ? st.scopes : [];
      return { cwd: anchor.cwd, at: (h, path) => ({ dir: join(anchor.cwd, 'findings', `${huntTarget(st, h)}-traffic`), covered: ['lab', 'in'].includes(classifyAll(scopes, h, path)) }) };
    },
  };
}

/** Stop every gateway of a hub (shutdown, tests). */
export async function stopEgress(host: object): Promise<void> {
  const byHunt = gateways.get(host);
  gateways.delete(host);
  for (const gw of byHunt?.values() ?? []) (await gw.catch(() => undefined))?.stop();
}
