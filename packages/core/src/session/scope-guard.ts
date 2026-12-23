/**
 * The scope guard (docs/design/SECURITY-MODE.md 4.4): an in-hub PreToolUse
 * hook for Security mode sessions. It is the early warning, not the boundary;
 * the egress gateway on Madx (PR 1b) is.
 *
 * - On for a session whose agent lists the `scope-guard` recipe or whose
 *   Security switch is on (chat.security), and for every
 *   session below one (Task children, Delegate sessions on other devices), so
 *   handing a network task to a child or a device does not drop the guard.
 * - The scope and the grants come from the topmost guarded session in the
 *   chain (the security session): scope.yaml and targets/<t>/scope.yaml in its
 *   folder, read on its device; grants from the hub's kv (GRANTS_KV), keyed by
 *   that session's id. No tool writes grants. scope.yaml is a file in the
 *   hunt folder, so the guard asks before a file tool or a writing shell
 *   command changes it.
 * - Workflow lib.exec and lib.capture skip PreToolUse; workflows/run.ts calls
 *   scopeGuardCheck for them.
 * - It runs in the hub, so it also covers members' sessions, where hook
 *   commands do not run. A member's in-scope call is denied: lab only in v1.
 * - "Auto-approve unlisted hosts" (chat.autoApproveUnlisted on that topmost
 *   session, set by the owner only) drops an ask whose one cause is an
 *   unlisted host, in bypass mode. It is read at each check, never copied, so
 *   a change reaches agents that already run. Each call it lets pass is audited.
 * - The decision itself is security/scope.ts decide().
 */
import { join } from 'node:path';
import type { BypassAsk } from '../config/schema';
import type { Hooks } from '../extensions/hooks';
import type { AgentDef, HookInput, HookOutcome } from '../extensions/types';
import type { BrowserManager } from '../browser/manager';
import type { BrowserScope } from '../browser/scope-fence';
import type { Machine } from '../machine/types';
import type { Session } from '../types';
import type { EventBus } from '../util/bus';
import { wantsScopeGuard } from '../extensions/agent-hooks';
import { gatewayDecide } from '../security/gateway';
import { countUse, grantsOf, type GrantKv } from '../security/grants';
import { oneLine } from '../util/text';
import { loadHuntFolders, markHunt } from './hunt-folders';
import { isUntrusted } from './untrusted';
import { GRANTS_KV, ScopeError, classifyAll, decide, guardedTool, parseScope, scopeExpired, type Scope, type ScopeGrant, type ScopeState } from '../security/scope';

export interface ScopeGuardHost {
  getSession(id: string): Session | undefined;
  agentFor(session: Session): AgentDef;
  machineFor(session: Session): Machine;
  isMemberSession(session: Session): boolean;
  repos: { kv: { get<T>(key: string, fallback: T): T } };
  audit?(sessionId: string, action: string, detail: string): void;
  /** Whether the owner let bypass mode go on without these asks (session/bypass.ts). */
  bypasses?(sessionId: string, asks: BypassAsk[]): boolean;
}

/** The topmost session in the chain whose agent turns the guard on, or undefined when none does. */
export function guardAnchor(host: ScopeGuardHost, session: Session): Session | undefined {
  let anchor: Session | undefined;
  let s: Session | undefined = session;
  for (let i = 0; s && i < 32; i++) {
    // the Security switch arms it too, whatever agent the session runs (SECURITY-MODE.md 1.1)
    if (s.chat?.security || wantsScopeGuard(host.agentFor(s))) anchor = s;
    s = s.parentId ? host.getSession(s.parentId) : undefined;
  }
  return anchor;
}

/** Mark the folder of the hunt this session belongs to, if it is in one, before the hub runs git there. */
export function markHuntOf(host: ScopeGuardHost, session: Session): void {
  const anchor = guardAnchor(host, session);
  if (anchor) markHunt(host, anchor);
}

async function readIf(m: Machine, path: string): Promise<string | undefined> {
  try {
    return (await m.stat(path)) ? await m.readText(path) : undefined;
  } catch {
    return undefined;
  }
}

/** scope.yaml in the folder and targets/<t>/scope.yaml below it. An invalid or expired file makes the whole state bad. */
export async function loadScope(m: Machine, cwd: string, now = Date.now()): Promise<ScopeState> {
  const files = [join(cwd, 'scope.yaml')];
  try {
    for (const e of await m.readdir(join(cwd, 'targets'))) if (e.type === 'dir') files.push(join(cwd, 'targets', e.name, 'scope.yaml'));
  } catch {
    /* no targets folder */
  }
  const scopes: Scope[] = [];
  const found: string[] = [];
  for (const f of files) {
    const text = await readIf(m, f);
    if (text === undefined) continue;
    let s: Scope;
    try {
      s = parseScope(text);
    } catch (err) {
      return { kind: 'bad', why: `${f}: ${err instanceof ScopeError ? err.message : (err as Error).message}` };
    }
    if (scopeExpired(s, now)) return { kind: 'bad', why: `${f} expired on ${s.expires}` };
    scopes.push(s);
    found.push(f);
  }
  return scopes.length ? { kind: 'ok', scopes, files: found } : { kind: 'none' };
}

/** A scope read longer ago than this is read again, here and in session/egress.ts. */
export const SCOPE_TTL_MS = 2_000;
/** Each hunt's scope as the guard last read it and when, by anchor id: the browser checks a page's requests against it without waiting on a file. */
const lastRead = new WeakMap<object, Map<string, { at: number; st: ScopeState }>>();

async function readScope(host: ScopeGuardHost, anchor: Session): Promise<ScopeState> {
  const at = Date.now();
  let scope: ScopeState;
  try {
    scope = await loadScope(host.machineFor(anchor), anchor.cwd);
  } catch (err) {
    scope = { kind: 'bad', why: `could not read the hunt folder: ${(err as Error).message}` };
  }
  let read = lastRead.get(host);
  if (!read) lastRead.set(host, (read = new Map()));
  // a slow read that started earlier never replaces a newer one
  if ((read.get(anchor.id)?.at ?? 0) <= at) read.set(anchor.id, { at, st: scope });
  return scope;
}

/** The scope a guarded session's tabs are checked against (browser/scope-fence.ts), by the egress gateway's rules. */
function browserScope(host: ScopeGuardHost, anchor: Session, member: boolean): BrowserScope {
  const kv = host.repos.kv as GrantKv;
  const state = (): ScopeState => {
    const st: ScopeState = lastRead.get(host)?.get(anchor.id)?.st ?? { kind: 'bad', why: 'it was not read yet' };
    const old = st.kind === 'ok' && st.scopes.find((s) => scopeExpired(s, Date.now()));
    return old ? { kind: 'bad', why: `the scope of ${old.program} expired on ${old.expires}` } : st;
  };
  let reading: Promise<unknown> | undefined;
  /** Read the files again when the last read is old. Never rejects. */
  const refresh = (): Promise<unknown> | undefined => {
    if (Date.now() - (lastRead.get(host)?.get(anchor.id)?.at ?? 0) <= SCOPE_TTL_MS) return undefined;
    return (reading ??= readScope(host, host.getSession(anchor.id) ?? anchor).finally(() => (reading = undefined)));
  };
  return {
    load: async () => void (await refresh()),
    check: (h, path) => {
      // a page that keeps polling gets an edited scope.yaml too: this request goes by the last read, the next ones by the new
      void refresh();
      // members are lab-only in v1, as in session/egress.ts
      const v = gatewayDecide(state(), member ? [] : grantsOf(kv, anchor.id), h, path, Date.now());
      if (v.allow && v.grant) countUse(kv, anchor.id, v.grant.id);
      return v;
    },
    listed: (h, path) => {
      const st = state();
      return st.kind === 'ok' && ['in', 'lab'].includes(classifyAll(st.scopes, h, path));
    },
    unusable: () => {
      const st = state();
      return st.kind === 'ok' ? undefined : st.kind === 'none' ? 'the hunt folder has no scope.yaml' : `the scope file is not usable (${st.why})`;
    },
    saveCapture: async (target, name, text) => {
      if (!/^\w[\w.-]{0,79}$/.test(target)) throw new Error(`"${target}" is not a target folder name`);
      // the session may have moved to another folder since
      const now = host.getSession(anchor.id) ?? anchor;
      const path = join(now.cwd, 'targets', target, name);
      await host.machineFor(now).writeFile(path, text);
      return path;
    },
  };
}

/** Whether the owner lets this session reach unlisted hosts without a card: the hunt's switch as it is now, both sessions in bypass mode, neither a member's nor untrusted. */
function autoApproves(host: ScopeGuardHost, anchorId: string, sessionId: string): boolean {
  const anchor = host.getSession(anchorId);
  if (!anchor?.chat?.security || !anchor.chat.autoApproveUnlisted) return false;
  return [anchor, host.getSession(sessionId)].every((s) => s?.permissionMode === 'bypass' && !host.isMemberSession(s) && !isUntrusted(s, host.agentFor(s).untrusted));
}

/** The scope guard's PreToolUse function. Returns undefined when the session is not guarded or the call passes. */
export async function scopeGuardCheck(host: ScopeGuardHost, input: HookInput): Promise<Partial<HookOutcome> | undefined> {
  const tool = input.tool_name ?? '';
  if (!guardedTool(tool)) return undefined;
  const session = host.getSession(input.session_id);
  if (!session) return undefined;
  const anchor = guardAnchor(host, session);
  if (!anchor) return undefined;
  try {
    markHunt(host, anchor);
  } catch (err) {
    // a hook that throws lets the call through
    return { blocked: true, permissionDecision: 'deny', reason: `Scope guard: the hunt folder could not be set up: ${(err as Error).message}` };
  }
  const scope = await readScope(host, anchor);
  const member = host.isMemberSession(anchor) || host.isMemberSession(session);
  const all = host.repos.kv.get<Record<string, ScopeGrant[]>>(GRANTS_KV, {});
  const grants = Array.isArray(all[anchor.id]) ? all[anchor.id] : [];
  const v = decide({ tool, input: input.tool_input ?? {}, scope, grants, member });
  if (!v) return undefined;
  const auto = !!v.unlisted && autoApproves(host, anchor.id, session.id);
  // nobody would be asked, so a name that hides the host is refused: it could be an out-of-scope one, and the agent can write it out
  if (v.hidden && (auto || host.bypasses?.(session.id, v.asks ?? []))) {
    return { blocked: true, permissionDecision: 'deny', reason: `Scope guard: ${v.hidden} does not show which host this reaches, so it cannot be checked against scope.yaml. Write the host out in the command and run it again; a variable in the port or the path is fine.` };
  }
  if (v.unlisted && auto) {
    const what = [input.tool_input?.description, input.tool_input?.command].find((x) => typeof x === 'string' && x.trim()) as string | undefined;
    host.audit?.(session.id, 'security.unlisted-host', `${tool} to ${v.unlisted.join(', ')} not asked about${what ? `: ${oneLine(what, 200)}` : ''}`);
    // no decision, not an allow: ask rules, the destructive-command check and other hooks still have their say
    return undefined;
  }
  return v.decision === 'deny' ? { blocked: true, permissionDecision: 'deny', reason: v.reason } : { permissionDecision: 'ask', reason: v.reason, asks: v.asks };
}

/** Register the scope guard on the hook runner, and give the hub's browser the scope of guarded sessions. Returns a function that removes the hook. */
export function attachScopeGuard(host: ScopeGuardHost, hooks: Hooks): () => void {
  loadHuntFolders(host);
  // engine/create.ts puts the browser on the engine before this
  const { browser, bus } = host as { browser?: BrowserManager; bus?: EventBus };
  if (browser) {
    const scopes = new Map<string, BrowserScope>();
    browser.scopeFor = (id) => {
      const session = host.getSession(id);
      const anchor = session && guardAnchor(host, session);
      if (!anchor) return undefined;
      const member = host.isMemberSession(anchor) || host.isMemberSession(session);
      const key = `${anchor.id}${member ? ':member' : ''}`;
      let scope = scopes.get(key);
      if (!scope) scopes.set(key, (scope = browserScope(host, anchor, member)));
      return scope;
    };
    bus?.on((e) => {
      if (e.type === 'session.updated') return browser.recheckScopes();
      if (e.type !== 'session.deleted') return;
      browser.captures.delete(e.sessionId);
      lastRead.get(host)?.delete(e.sessionId);
      scopes.delete(e.sessionId);
      scopes.delete(`${e.sessionId}:member`);
    });
  }
  return hooks.register('PreToolUse', (input) => scopeGuardCheck(host, input), undefined, 'scope-guard');
}
