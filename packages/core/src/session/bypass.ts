/**
 * What bypass mode answers for the owner (Settings > Permissions > Bypass
 * mode, config permissions.bypass). Bypass mode allows every ordinary call on
 * its own (session/permissions.ts). Some checks ask in every mode; each has a
 * name here, and the owner ticks the ones that should stop asking.
 *
 * - None is ticked by default. "Bypass everything" writes every name that
 *   exists then, so a check added later asks until the owner has seen it.
 * - It counts for a session whose top session is in bypass mode, and for
 *   every agent below that one. It is read at each ask, so a change reaches
 *   agents that already run.
 * - A refusal is not an ask: deny rules, plan mode and out-of-scope hosts stay
 *   as they are. Only a plugin's or the owner's own hook that blocks a call
 *   can be ticked away (hook-blocks).
 * - Never for a member's session: the setting is the owner's own risk.
 */
import type { BypassAsk } from '../config/schema';
import type { Engine } from '../engine/engine';
import { friendShareOf } from './friend-share';

/** Whether the owner lets this session go on without an answer to every one of these asks. */
export function bypassAnswers(engine: Engine, sessionId: string, asks: BypassAsk[]): boolean {
  const picked = new Set<string>(engine.config.get().permissions.bypass ?? []);
  if (!asks.length || !asks.every((a) => picked.has(a))) return false;
  const session = engine.repos.sessions.get(sessionId);
  const top = session && engine.repos.sessions.get(engine.askOrigin(sessionId).rootSessionId);
  if (!session || !top || top.permissionMode !== 'bypass') return false;
  // a read-only agent stays read-only
  if (session.permissionMode === 'plan') return false;
  if (session.permissionMode !== 'bypass' && !picked.has('agents')) return false;
  for (const s of [session, top]) {
    if (engine.isMemberSession(s)) return false;
    if (engine.isUntrusted(s) && !picked.has('untrusted')) return false;
    // a fork of a friend's share: nothing is approved ahead until the owner wrote in it (session/friend-share.ts)
    if (friendShareOf(s)?.guard) return false;
  }
  return true;
}
