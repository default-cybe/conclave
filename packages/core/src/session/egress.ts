/**
 * One egress gateway (security/gateway.ts) per hunt: the topmost scope-guard
 * session of a chain (session/scope-guard.ts guardAnchor). Its shell, its Task
 * children (sec-validator) and the workflow lib.exec calls it starts get the
 * gateway as HTTP(S)_PROXY. Grants come from kv GRANTS_KV under the hunt's
 * id, and each request the gateway lets through counts on its grant.
 *
 * The gateway runs in the hub. On the hub's own device with bwrap, the hunt's
 * commands run in its sandbox (security/sandbox.ts), where the gateway is the
 * only way out. Without bwrap (macOS, Windows), a program that ignores the
 * proxy variables is stopped only by the scope guard's command check.
 */
import { realpathSync } from 'node:fs';
import { appendFile, mkdir, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { EngineError } from '../engine/errors';
import { huntFolderOf } from '../machine/hunt-folders';
import type { ExecOptions } from '../machine/types';
import { HuntSandbox, bwrapPath } from '../security/sandbox';
import type { Session } from '../types';
import { EgressGateway, gatewayDecide, type GatewayVerdict } from '../security/gateway';
import { countUse, grantsOf, type GrantKv } from '../security/grants';
import { GRANT_MAX_REQUESTS, classify, classifyAll, type ScopeState } from '../security/scope';
import { homesOf, hubHomeOf, huntsIn, markHunt, sandboxDir, stopHuntFolders, stopIdleFolders, treesOf, unmark } from './hunt-folders';
import { SCOPE_TTL_MS, guardAnchor, loadScope, type ScopeGuardHost } from './scope-guard';

export interface EgressHost extends ScopeGuardHost {
  repos: { kv: GrantKv };
  config?: { paths: { home: string } };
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

/** The hunt's egress log: in the hub's home, where the hunt's shell can neither change it nor point it elsewhere. */
export function egressLogPath(home: string, hunt: string, st: ScopeState, host: string): string {
  return join(home, 'egress', hunt.replace(/[^\w.-]/g, '-'), `${huntTarget(st, host)}-hunt.log`);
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
          const path = egressLogPath(hubHomeOf(host), anchor.id, await scope(), h);
          await mkdir(dirname(path), { recursive: true, mode: 0o700 });
          await appendFile(path, `${line}\n`, { mode: 0o600 });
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
  // shortcut: the gateway listens on the hub's loopback, so only calls on the hub's own device use it; a paired device keeps the scope guard only. Upgrade with a gateway and sandbox in the daemon (design 4.2).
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
  /** One request: decided, rated, counted on its grant and written to the egress log. */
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

/** How a call of a hunt runs its shell commands. */
export interface HuntShell {
  env: Record<string, string>;
  /** Runs a command in the hunt's sandbox; missing where there is none. */
  wrap?: ExecOptions['wrap'];
  /** Said once per hunt: its commands run without a sandbox. */
  note?: string;
}

const sandboxes = new WeakMap<object, Map<string, Promise<HuntSandbox>>>();
const noted = new WeakMap<object, Set<string>>();

/**
 * The shell of a call of this session on this device, or undefined when the
 * session is not in a hunt. Throws when the gateway or the sandbox cannot
 * start, so the caller fails closed.
 */
export async function huntShell(host: EgressHost, session: Session, device = session.device): Promise<HuntShell | undefined> {
  const anchor = guardAnchor(host, session);
  if (!anchor) return undefined;
  markHunt(host, anchor);
  const env = await egressEnv(host, session, device);
  const bwrap = bwrapPath();
  if (!env || !bwrap) {
    let said = noted.get(host);
    if (!said) noted.set(host, (said = new Set()));
    const key = `${anchor.id}:${device}`;
    if (said.has(key)) return { env: env ?? {} };
    said.add(key);
    const why = env ? 'this hub has no bwrap (bubblewrap)' : 'it runs on a paired device';
    return { env: env ?? {}, note: `Note: this hunt's shell has no network sandbox, because ${why}. ${env ? 'The proxy variables and the scope guard' : 'Only the scope guard'} keep it in scope, and a program that opens its own sockets is not stopped.` };
  }
  const member = host.isMemberSession(anchor) || host.isMemberSession(session);
  const box = await sandboxFor(host, anchor, member, bwrap);
  const url = box.proxyUrl(env.HTTP_PROXY);
  return { env: Object.fromEntries(Object.entries(env).map(([k, v]) => [k, v && url])), wrap: box.wrap };
}

/** The hunt's one sandbox, started on first use and again when it ended or the hunt moved to another folder. */
async function sandboxFor(host: EgressHost, anchor: Session, member: boolean, bwrap: string): Promise<HuntSandbox> {
  const key = member ? `${anchor.id}:member` : anchor.id;
  let byHunt = sandboxes.get(host);
  if (!byHunt) sandboxes.set(host, (byHunt = new Map()));
  const machine = host.machineFor(anchor);
  const cwd = machine.resolve(anchor.cwd, '');
  const old = byHunt.get(key);
  const cur = await old?.catch(() => undefined);
  if (cur?.alive && cur.cwd === cwd) return cur;
  // another call started one while this one waited
  if (byHunt.get(key) !== old) return sandboxFor(host, anchor, member, bwrap);
  const next = (async () => {
    await cur?.stop();
    const gw = await gatewayFor(host, anchor, member);
    // shortcut: a hunt in a folder below a repository's root gets no writable worktrees: git there is the owner's, and the hunt must not reach it
    const trees = treesOf(realpathSync(cwd));
    await mkdir(trees, { recursive: true });
    return HuntSandbox.start({ bwrap, dir: sandboxDir(host, key), cwd, writable: [trees], hide: homesOf(host), listen: (socket) => gw.listen(socket) });
  })();
  byHunt.set(key, next);
  next.catch(() => byHunt.get(key) === next && byHunt.delete(key));
  return next;
}

/** A session was deleted: its hunt's sandbox, gateway and private /tmp go, and those of any hunt session deleted with it. */
export async function endHunt(host: EgressHost, sessionId: string): Promise<void> {
  const boxes = sandboxes.get(host);
  const gws = gateways.get(host);
  const gone = new Set([sessionId, `${sessionId}:member`]);
  for (const key of [...(boxes?.keys() ?? []), ...(gws?.keys() ?? [])]) if (!host.getSession(key.replace(/:member$/, ''))) gone.add(key);
  for (const key of gone) {
    const [box, gw] = [boxes?.get(key), gws?.get(key)];
    boxes?.delete(key);
    gws?.delete(key);
    await (await box?.catch(() => undefined))?.stop();
    (await gw?.catch(() => undefined))?.stop();
    await rm(sandboxDir(host, key), { recursive: true, force: true }).catch(() => {});
  }
  await stopIdleFolders(host);
}

/**
 * The owner trusts a folder a hunt worked in, so its files are theirs again:
 * end its mark. Refused while a session still hunts there. What a former hunt
 * left running in the folder stops first.
 */
export async function releaseHuntFolder(host: EgressHost, cwd: string): Promise<void> {
  const mark = huntFolderOf(cwd);
  if (!mark) return;
  const { root } = mark;
  // part of it, or one of its worktrees
  if (mark.dir !== resolve(cwd) || realpathSync(cwd) !== root) throw new EngineError(409, `${cwd} belongs to the hunt folder ${root}. Trust that folder instead.`);
  const hunts = () => huntsIn(host, root, (s) => guardAnchor(host, s)).length;
  const n = hunts();
  if (n) throw new EngineError(409, `${n} Security ${n === 1 ? 'session still uses' : 'sessions still use'} ${cwd}. Delete ${n === 1 ? 'it' : 'them'} or turn Security off there, then trust the folder.`);
  const boxes = sandboxes.get(host);
  for (const [key, box] of boxes ?? []) {
    const cur = await box.catch(() => undefined);
    if (!cur || huntFolderOf(cur.cwd)?.root !== root) continue;
    boxes?.delete(key);
    await cur.stop();
  }
  if (!(await unmark(host, root, () => hunts() > 0))) throw new EngineError(409, `Something started in ${cwd} meanwhile. Try again.`);
}

/** Stop every sandbox and gateway of a hub (shutdown, tests). */
export async function stopEgress(host: EgressHost): Promise<void> {
  const boxes = sandboxes.get(host);
  sandboxes.delete(host);
  for (const box of boxes?.values() ?? []) await (await box.catch(() => undefined))?.stop();
  await stopHuntFolders(host);
  const byHunt = gateways.get(host);
  gateways.delete(host);
  for (const gw of byHunt?.values() ?? []) (await gw.catch(() => undefined))?.stop();
}
