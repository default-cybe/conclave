import type { ContentBlock, Session, StopReason, Usage } from '../types';
import type { ChatRequest, ModelInfo, ProviderMessage } from '../providers/types';
import { ProviderError, parseModelRef } from '../providers/types';
import { SHORT_LIMIT_MS, modelRefusal, statedOutputLimit } from '../providers/errors';
import type { Engine } from '../engine/engine';
import { accountsOf } from '../accounts/attached';
import { blockChars, sleep } from '../util/text';
import { logger } from '../util/log';
import { guardTranscript } from './pairing';
import { hiddenWords } from '../config/hidden';
import { OWNER_ID, currentAccount, isMember } from '../people/context';
import { PLAN_PROVIDER, isShared } from '../people/plans';
import { AccessError } from '../people/access';
import { catalogCost } from '../usage/value';
import { checkFallback, recordAutoSwitch, reserveFallback } from './limit-tree';
import { hardwareKeyWords, retiredAlias, servedNotice, type CyberProgram } from '../providers/access-programs';
import { fitThinking } from '../providers/effort';
import { splitAccount } from '../providers/split';
import { vendorName, vendorOfModel } from '../accounts/vendors';
import { adaptiveOn, routesOf } from '../limits/attached';
import { workflowsOf } from '../workflows/attached';
import { routeOf } from '../limits/overflow';
import { classOf, waitWords, type RouteClass, type RouteLimiter, type RouteSlot } from '../limits/routes';

/** Drop replayed thinking another vendor's account signed: its signature fails on this one (a 400). Unmarked thinking stays. */
export function dropForeignThinking(messages: ProviderMessage[], vendor: string | undefined): ProviderMessage[] {
  if (!vendor) return messages;
  const foreign = (b: ContentBlock) => (b.type === 'thinking' || b.type === 'redacted_thinking') && !!b.signedBy && b.signedBy !== vendor;
  if (!messages.some((m) => m.content.some(foreign))) return messages;
  return messages.map((m) => (m.content.some(foreign) ? { ...m, content: m.content.filter((b) => !foreign(b)) } : m));
}

/** Every replayed thinking block left out: the retry after a thinking_bound 400 (runner.ts). */
export function dropThinking(messages: ProviderMessage[]): ProviderMessage[] {
  const thinking = (b: ContentBlock) => b.type === 'thinking' || b.type === 'redacted_thinking';
  return messages.map((m) => (m.content.some(thinking) ? { ...m, content: m.content.filter((b) => !thinking(b)) } : m));
}

/** "session asked served" pairs already told: a served program the plan cannot change is said once. */
const servedNoted = new Set<string>();

/** Per session, the destinations a fallback notice already named: the same one again says nothing (the log still does). */
const fallbackNoted = new Map<string, Set<string>>();

/** The session's calls moved on (session/limits.ts switchBack): the next fallback says so again. */
export function forgetFallbackNotice(sessionId: string): void {
  fallbackNoted.delete(sessionId);
}

/**
 * The plan or key the session's own model last ran on (meta.boundAccount), so
 * the chat's limits show the plan the hub keeps it on (accounts accountFor's
 * sticky pick), not only the order's first. Written when it changes; the
 * owner's sessions only, a member never sees an owner's account id.
 */
function keepBound(engine: Engine, sessionId: string, modelRef: string, account: string): void {
  const s = engine.repos.sessions.get(sessionId);
  // the session's owner, not only the caller: a member's own session never holds an owner's plan id
  if (!s || s.model !== modelRef || isMember(s.accountId)) return;
  const was = s.meta?.boundAccount as { model?: string; account?: string } | undefined;
  if (was?.model === modelRef && was.account === account) return;
  engine.patchMeta(sessionId, { boundAccount: { model: modelRef, account } });
  const next = engine.repos.sessions.get(sessionId);
  if (next) engine.bus.emit({ type: 'session.updated', session: next });
}

/** Post a fallback notice unless one already named this destination for the session. */
function fallbackNotice(engine: Engine, sessionId: string | undefined, dest: string, text: string): void {
  if (!sessionId) return;
  const seen = fallbackNoted.get(sessionId) ?? new Set<string>();
  if (seen.has(dest)) return;
  // insertion order: the oldest session's entry goes first
  if (!fallbackNoted.has(sessionId) && fallbackNoted.size >= 1000) fallbackNoted.delete(fallbackNoted.keys().next().value!);
  fallbackNoted.set(sessionId, seen.add(dest));
  engine.notice(sessionId, text, 'warning');
}

const log = logger('stream');

/** Each model call's time to first token and whole stream time, per session, until its turn line takes them (runner logTurnLine). */
const callTimings = new Map<string, { ttftMs: number[]; streamMs: number[] }>();

function noteCallTiming(sessionId: string, ttftMs: number, streamMs: number): void {
  let t = callTimings.get(sessionId);
  if (!t) {
    // a session whose turn line never comes (a chore, a crash) cannot grow this
    if (callTimings.size >= 500) callTimings.delete(callTimings.keys().next().value as string);
    t = { ttftMs: [], streamMs: [] };
    callTimings.set(sessionId, t);
  }
  if (t.ttftMs.length >= 50) return;
  t.ttftMs.push(ttftMs);
  t.streamMs.push(streamMs);
}

/** The call timings noted for a session since the last take, and forget them. */
export function takeCallTimings(sessionId: string): { ttftMs: number[]; streamMs: number[] } | undefined {
  const t = callTimings.get(sessionId);
  callTimings.delete(sessionId);
  return t;
}

/** Longest retry-after the retry loop sleeps on; a longer one is a usage limit. */
const MAX_RETRY_WAIT_MS = 60_000;

/** How long a per-minute limit is retried in place in total, the first backoff (doubling to 30 s), and the cap on the one retry after CLIProxyAPI's own (its max-retry-interval). Tests shorten them. */
export const shortLimitTiming = { budgetMs: SHORT_LIMIT_MS, baseMs: 2000, cpaOnceMs: 90_000 };

/** Kiro's first token deadline includes headers; tests shorten both limits. */
export const kiroTiming = { firstTokenMs: 60_000, idleMs: 90_000 };

/** Per account (or provider), the sessions that hit a per-minute limit lately, and when the hub last suggested fewer at once. */
const shortHits = new Map<string, Map<string, number>>();
const shortHinted = new Map<string, number>();

/** Two or more sessions on one account hit its per-minute limit together: one notice, at most every 15 minutes per account. */
function noteShortHit(engine: Engine, sessionId: string, key: string, label: string, now = Date.now()): void {
  const hits = shortHits.get(key) ?? new Map<string, number>();
  hits.set(sessionId, now);
  for (const [s, t] of hits) if (now - t > 120_000) hits.delete(s);
  shortHits.set(key, hits);
  if (hits.size < 2 || now - (shortHinted.get(key) ?? 0) < 15 * 60_000) return;
  shortHinted.set(key, now);
  engine.notice(sessionId, `${hits.size} sessions on ${label} hit its per-minute rate limit together. Running fewer heavy sessions at once avoids this.`, 'info');
}

export interface StreamResult {
  content: ContentBlock[];
  stopReason: StopReason;
  /** The vendor's reason when stopReason is 'error' (providers/types.ts done). */
  stopDetail?: string;
  usage: Usage;
  latencyMs: number;
  /** Who answered: the provider and model id on the wire, and the account when the hub knows it (the usage row's). */
  served?: Served;
}

/** The provider and model id a call went to, and its account (accounts/service.ts) when known. */
export interface Served {
  provider: string;
  model: string;
  account?: string;
  /** The vendor whose account answered (anthropic for a Claude plan or key, gemini for Antigravity): its thinking signatures replay only there. */
  vendor?: string;
  /** The Cyber access program the call asked for: a refusal retries on the same plan with Daybreak only when it was not asked already. */
  cyber?: CyberProgram;
}

/**
 * Keep a call on one provider, model id and account: a refusal fallback entry
 * the owner named (session/refusal-fallback.ts). The owner's account order
 * does not move it, and a limit or a refused sign in is not passed to the
 * next account: the caller moves to its next entry instead.
 */
export interface StreamPin {
  provider: string;
  /** The model id on the wire, with a CLIProxyAPI account prefix when the plan has one ("neu/claude-opus-5-5"). */
  model: string;
  /** The account the usage row names, when the pin reaches exactly that one. */
  account?: string;
}

export interface StreamTarget {
  sessionId?: string;
  /** Whose call: its keys, budget and usage row (docs/design/ACCOUNTS.md 6). Left out, the session's account, then the account the work runs for, then the owner's. */
  accountId?: string;
  /** Message receiving live deltas. When omitted nothing is streamed to clients. */
  messageId?: string;
  purpose: string;
  /** Run on exactly this provider and account (a refusal fallback entry). */
  pin?: StreamPin;
  /** A committed automatic selection; checked and recorded only immediately before the wire. */
  autoSwitchFrom?: string;
  /** Fairness class at the route gate (limits/routes.ts); left out, worked out from the session. */
  priority?: RouteClass;
  /** Fairness key at the route gate: the workflow run id, else the root session id. */
  fairKey?: string;
}

/**
 * The class and fair key of a call at the route gate (spec 2.4): a workflow
 * agent is 2 under its run, a routine, loop or unattended tree 3, a Task or
 * Delegate child 1, an owner or member chat turn 0.
 */
export function gateClass(engine: Engine, session: Session | undefined, target: Pick<StreamTarget, 'priority' | 'fairKey'>): { cls: RouteClass; fairKey: string } {
  let root = session;
  let unattended = false;
  for (let i = 0; root && i < 16; i++) {
    if (root.routineId || root.mode === 'loop' || (root.tags ?? []).includes('routine')) unattended = true;
    if (!root.parentId) break;
    const up = engine.repos.sessions.get(root.parentId);
    if (!up) break;
    root = up;
  }
  const wf = session?.meta?.workflow as { runId?: string } | undefined;
  const cls = target.priority ?? classOf({ workflow: !!wf?.runId, unattended, child: !!session?.parentId });
  return { cls, fairKey: target.fairKey ?? wf?.runId ?? root?.id ?? 'hub' };
}

/** Output tokens a call holds on a member's budget on top of its input while it runs: about one reply. */
const HELD_OUTPUT_TOKENS = 1000;

/**
 * One model call with streaming to clients, usage accounting, rate-limit
 * capture and retries for transient failures. Long limits (quota windows)
 * are thrown as ProviderError so the caller can wait or fall back.
 */
export async function streamCompletion(
  engine: Engine,
  modelRef: string,
  req: Omit<ChatRequest, 'model'>,
  target: StreamTarget,
): Promise<StreamResult> {
  // a member's call on the hub's key holds its estimated cost on their budget until it ends (people/access.ts)
  const held: { release?: () => void } = {};
  try {
    return await streamCall(engine, modelRef, req, target, held);
  } finally {
    held.release?.();
  }
}

async function streamCall(
  engine: Engine,
  modelRef: string,
  req: Omit<ChatRequest, 'model'>,
  target: StreamTarget,
  held: { release?: () => void },
): Promise<StreamResult> {
  const session = target.sessionId ? engine.repos.sessions.get(target.sessionId) : undefined;
  // the one path to a model API: whose keys, whose budget, whose usage row
  const accountId = target.accountId ?? session?.accountId ?? currentAccount() ?? OWNER_ID;
  const member = isMember(accountId);
  const registry = engine.providersFor(accountId);
  // a session saved on a model the owner (or this member, for themselves) hid since says so, never switches on its own
  if (engine.hiddenFor(modelRef, accountId)) throw new ProviderError('bad_request', hiddenWords(modelRef));
  // a pinned call skips the owner's account order: the entry names its provider and account
  let resolved = target.pin ? registry.resolveAt(target.pin.provider, target.pin.model) : registry.resolve(modelRef);
  if (resolved.acp) throw new ProviderError('bad_request', `${modelRef} is an agent harness, not a model API`);
  /** Whose key pays: the hub's, or the member's own (a key, or a plan of theirs that lists the model). Throws when the member may not call this provider now. */
  const payer = (provider: string): 'hub' | 'own' => {
    // a plan someone lends is checked for the owner as well (accounts/share.ts)
    if (!member && !isShared(provider)) return 'hub';
    try {
      return engine.access.check(accountId, provider, resolved.model) === 'own' ? 'own' : 'hub';
    } catch (err) {
      // the lender's rule closed: go on as at a usage limit (session/limits.ts)
      if (err instanceof AccessError && err.kind === 'closed') throw new ProviderError('quota', err.message, { provider, code: 'plan_closed' });
      if (err instanceof AccessError) throw new ProviderError('auth', err.message, { provider, code: err.kind === 'budget' ? 'budget' : 'access', ...(err.resetAt ? { resetAt: err.resetAt } : {}) });
      throw err;
    }
  };
  /**
   * Right after payer() passed, with nothing awaited between: hold an estimate
   * of this call (its input and about one reply) on a member's budget for the
   * hub's key, so parallel calls see it in their check. Released when the
   * usage row is written or the call ends.
   */
  const hold = () => {
    held.release?.();
    held.release = undefined;
    if (!member || paidBy !== 'hub') return;
    const maxOut = req.maxTokens ?? resolved.info.maxOutput;
    const usd = engine.providers.costOf(resolved.info, { inputTokens: estimateInput(req), outputTokens: Math.min(maxOut, HELD_OUTPUT_TOKENS), cacheReadTokens: 0, cacheWriteTokens: 0 });
    held.release = engine.access.reserve(accountId, resolved.provider, usd);
  };
  let paidBy = payer(resolved.provider);
  hold();
  let provider = registry.get(resolved.provider);
  if (!provider) throw new ProviderError('auth', `Provider "${resolved.provider}" is not configured. Add an API key in Settings.`);
  // the owner's account order and its limits are about the hub's keys; a member's own key stays out of them
  const accounts = paidBy === 'own' ? undefined : accountsOf(engine);
  /** Providers this call already tried and that refused it for a limit. */
  const tried = new Set<string>();
  /** The model as routed, before a plan's own id replaced it: what another provider gets. */
  const base = resolved.model;
  /** Gateway accounts this call already went to (a bare id reaches several at once). */
  const triedPlans = new Set<string>();
  let planAccount: string | undefined;
  /**
   * The next gateway plan in the owner's order this call has not tried: the
   * bare id, or a plan's own prefixed id when CLIProxyAPI never gives it the
   * bare one (Opus on Antigravity lists claude-opus-5-5-high). The plan, when
   * one is left; the call then goes there.
   */
  const toPlanWire = (): { label: string; account: string } | undefined => {
    // a member never gets one of the owner's plans by name
    if (member || target.pin || !accounts || resolved.provider !== accounts.gateway) return undefined;
    const cyber = req.accessPrograms?.cyber ?? retiredAlias(base)?.cyber;
    const p = accounts.planWire(base, triedPlans, !!session?.chat?.security, !!cyber && cyber !== 'standard');
    if (!p) return undefined;
    planAccount = p.account;
    for (const id of p.covers) triedPlans.add(id);
    if (p.wire !== resolved.model) resolved = registry.resolveAt(resolved.provider, p.wire);
    return p;
  };
  toPlanWire();
  let switchFrom = target.autoSwitchFrom;
  /** This call left the model it was asked for on its own: every attempt is checked against the task's fallback policy (switchFrom only logs the switch once). */
  let automatic = !!switchFrom;
  /** The vendor of the account this attempt goes to: a prefixed id names its plan; otherwise the model's maker. */
  const signer = (): string | undefined => {
    const acct = resolved.provider === accounts?.gateway && splitAccount(resolved.model).account ? accounts.accountFor(resolved.provider, resolved.model) : undefined;
    return (acct ? accounts?.vendorOf(acct) : undefined) ?? vendorOfModel(splitAccount(resolved.model).model);
  };

  /** A failover inside this call that stuck: keep it for the session (session/limits.ts switchBack), when this call runs the session's own model. */
  const stickFailover = (resetAt?: number): void => {
    if (!target.sessionId || member || target.pin) return;
    const s = engine.repos.sessions.get(target.sessionId);
    if (!s || isMember(s.accountId) || s.model !== modelRef) return;
    const dest = `${resolved.provider}/${resolved.model}`;
    try {
      engine.updateSession(target.sessionId, { model: dest });
      // a chain of failovers keeps the ref the owner chose
      const prev = s.meta?.limitSwitch as { from: string; to: string; at?: number; until?: number } | undefined;
      const chain = prev?.to === modelRef ? prev : undefined;
      const until = resetAt ?? chain?.until;
      engine.patchMeta(target.sessionId, { limitSwitch: { from: chain?.from ?? modelRef, to: dest, at: chain?.at ?? Date.now(), ...(until ? { until } : {}) } });
      log.info(`${target.sessionId}: keeping ${dest} for the session`);
    } catch (e) {
      log.warn(`${target.sessionId}: could not keep ${dest}: ${(e as Error).message}`);
    }
  };

  let kiroOutput = false;
  /** The next provider in the owner's account order after `from` refused, or undefined. `resetAt`: the window that caused it, when known. */
  const fallback = (from: string, why: string, resetAt?: number): boolean => {
    // a pinned call stays on its account: the refusal fallback moves to its next entry instead
    if (target.pin || kiroOutput) return false;
    // the gateway refused: its next ready plan in the order this call has not tried takes it, one by one, before any key
    const plan = toPlanWire();
    if (plan) {
      // the task's fallback policy (ideas item 8): a destination it does not allow ends the failover, so the caller parks or errors instead
      const dest = `${resolved.provider}/${resolved.model}`;
      const input = estimateInput(req);
      const check = checkFallback(engine, session, resolved, input, outputCap(resolved.info, req.maxTokens, input));
      if (!check.ok) {
        log.info(`${from}/${base}: plan failover to ${dest} denied by policy: ${check.why}`);
        return false;
      }
      switchFrom = `${from}/${base}`;
      automatic = true;
      fallbackNotice(engine, target.sessionId, plan.account, `${why} Using ${plan.label} for this call.`);
      log.info(`${from}/${base}: ${why} trying ${resolved.model}`);
      stickFailover(resetAt);
      hold();
      return true;
    }
    const next = accounts?.fallbackFor(from, base, tried);
    const p = next ? registry.get(next) : undefined;
    if (!next || !p) return false;
    // the task's fallback policy (ideas item 8): allowed destinations, paid rule, cost ceiling
    const destination = registry.resolveAt(next, base);
    const input = estimateInput(req);
    const check = checkFallback(engine, session, destination, input, outputCap(destination.info, req.maxTokens, input));
    if (!check.ok) {
      log.info(`${from}/${base}: fallback to ${next} denied by policy: ${check.why}`);
      return false;
    }
    switchFrom = `${from}/${base}`;
    automatic = true;
    // a member falls back only to a provider they may use, and pays as that one says
    if (member) {
      try {
        paidBy = payer(next);
      } catch {
        return false;
      }
    }
    tried.add(from);
    fallbackNotice(engine, target.sessionId, next, `${why} Using ${engine.providerLabel(next)} for this call.`);
    if (target.messageId) {
      // reset a partly streamed reply on clients
      const msg = engine.repos.messages.get(target.messageId);
      if (msg) engine.bus.emit({ type: 'message.updated', message: { ...msg, content: [] } });
    }
    log.info(`${from}/${resolved.model}: ${why} falling back to ${next}`);
    resolved = destination;
    // the effort was set for the route that refused: fit it to this one
    req = { ...req, thinking: fitThinking(req.thinking, destination.info) };
    planAccount = undefined;
    provider = p;
    stickFailover(resetAt);
    hold();
    return true;
  };

  const maxRetries = engine.config.get().limits.maxRetries;
  // caching off holds for every caller (meetings, chores), not only the session runner
  if (!engine.config.get().context.promptCaching) req = { ...req, promptCache: false, cacheKey: undefined, cacheTtl: undefined };
  let fullRef = `${resolved.provider}/${resolved.model}`;
  let attempt = 0;
  /** A per-minute limit on this route: when the first hit came, and the retries since. */
  let shortSince = 0;
  let shortTries = 0;
  /** The output limit a 400 stated for this route ("max_tokens is too large"): asked for once more at this size. */
  let statedCap: { route: string; tokens: number } | undefined;
  /** An attempt already wrote part of an answer: one more try at most, since each replays the whole prompt. */
  let outputBegun = false;
  let replayed = false;
  // last line before the wire: ends with a user turn, every tool_use paired with its result
  const guarded = guardTranscript(req.messages);
  if (guarded.repairs.length) {
    log.warn(`${fullRef} ${target.purpose}: repaired the transcript before sending: ${[...new Set(guarded.repairs)].join('; ')}`);
    req = { ...req, messages: guarded.messages };
  }

  // the route gate (limits/routes.ts, #419): one slot per attempt, none while a retry sleeps; workflows.adaptive false skips it
  const gates = adaptiveOn(engine.config.get()) ? routesOf(engine) : undefined;
  const gate = gates ? gateClass(engine, session, target) : undefined;
  let route: RouteLimiter | undefined;
  let slot: RouteSlot | undefined;

  for (;;) {
    const inputTokens = estimateInput(req);
    const maxTokens = Math.min(outputCap(resolved.info, req.maxTokens, inputTokens), statedCap?.route === `${resolved.provider}/${resolved.model}` ? statedCap.tokens : Infinity);
    if (!Number.isSafeInteger(maxTokens) || maxTokens <= 0) throw new ProviderError('bad_request', 'Output token limit must be a positive integer.');
    // Daybreak on a plan marked for a hardware-key sign-in never goes on the wire again (a failure can come after ~100k tokens): every path (pin, Delegate, roles, workflows) stops here
    const program = req.accessPrograms?.cyber ?? retiredAlias(resolved.model)?.cyber;
    const keyAcct = accounts && program && program !== 'standard' ? ((target.pin?.provider === resolved.provider ? target.pin.account : undefined) ?? (splitAccount(resolved.model).account ? accounts.accountFor(resolved.provider, resolved.model) : undefined)) : undefined;
    if (keyAcct && accounts!.needsHardwareKey(keyAcct)) throw new ProviderError('auth', hardwareKeyWords(accounts!.account(keyAcct)?.label ?? keyAcct), { provider: resolved.provider, code: 'hardware_key' });
    if (gates && gate) {
      try {
        const r = routeOf(engine, resolved.provider, resolved.model, accountId, paidBy === 'own');
        route = gates.route(r.key, r.ready, r.label);
      } catch (err) {
        // a route that cannot be worked out never stops the call
        route = undefined;
        log.warn(`${fullRef}: no route gate: ${(err as Error).message}`);
      }
      if (route) {
        const wf = session?.meta?.workflow as { runId?: string; seq?: number } | undefined;
        const call = wf?.runId && typeof wf.seq === 'number' ? { runId: wf.runId, seq: wf.seq } : undefined;
        // the run view shows a waiting call's route and place in line (workflows/run.ts noteRouteWait)
        const live = call ? workflowsOf(engine)?.live.get(call.runId) : undefined;
        try {
          slot = await gates.acquire(route.key, route.ready, {
            cls: gate.cls,
            fairKey: gate.fairKey,
            signal: req.signal,
            ...(call ? { tag: `${call.runId}#${call.seq}` } : {}),
            onWait: (w) => {
              if (!call) return;
              live?.noteRouteWait(call.seq, w.route, w.label);
              engine.bus.emit({ type: 'workflow.progress', runId: call.runId, callSeq: call.seq, lastTool: waitWords(w) });
            },
          });
        } catch {
          throw new ProviderError('aborted', 'aborted');
        } finally {
          if (call) live?.clearRouteWait(call.seq);
        }
      }
    }
    let settleBudget: ReturnType<typeof reserveFallback>;
    try {
      // read once admitted, on every attempt: a policy or a budget may have changed while this call waited or slept
      const liveSession = target.sessionId ? engine.getSession(target.sessionId) : session;
      const check = checkFallback(engine, liveSession, resolved, inputTokens, maxTokens);
      if (automatic && !check.ok) throw new ProviderError('bad_request', check.why!, { code: 'fallback_policy' });
      // the owner's budget for an API key stops calls on it until the reset; another account may take the call.
      // A call queued behind another may find the budget spent by it
      const stop = accounts?.budgetStop(resolved.provider);
      if (stop) {
        slot?.release();
        slot = undefined;
        if (fallback(resolved.provider, `${stop.label} has spent its $${stop.usd} budget.`)) {
          fullRef = `${resolved.provider}/${resolved.model}`;
          attempt = 0;
          continue;
        }
        throw new ProviderError('quota', `${stop.label} has spent its $${stop.usd} budget. It resets ${new Date(stop.until).toLocaleString()}.`, { provider: resolved.provider, resetAt: stop.until, code: 'budget' });
      }
      settleBudget = reserveFallback(engine, liveSession, resolved, inputTokens, req.thinking ? resolved.info.maxOutput : maxTokens);
      if (switchFrom) {
        recordAutoSwitch(engine, target.sessionId, switchFrom, `${resolved.provider}/${resolved.model}`, { estimateUsd: check.estimateUsd, paid: check.paid, costUnknown: check.costUnknown });
        switchFrom = undefined;
      }
    } catch (err) {
      // nothing went on the wire (a denial, a failed read): the slot goes back
      slot?.release();
      slot = undefined;
      throw err;
    }
    const started = Date.now();
    // what this attempt got before it ended: the model began (its input is billed) and wrote this much
    let begun = false;
    let written = 0;
    let firstAt = 0;
    let output = false;
    const attemptAccount = (target.pin?.provider === resolved.provider ? target.pin.account : undefined) ?? planAccount ?? accounts?.accountFor(resolved.provider, resolved.model, target.sessionId);
    const pinnedAccount = target.pin?.provider === resolved.provider ? target.pin.account : undefined;
    const kiro = resolved.provider === accounts?.gateway && (pinnedAccount ? accounts.vendorOf(pinnedAccount) : accounts.wireVendor(resolved.provider, resolved.model)) === 'kiro4cpa';
    const lifecycle = { account: attemptAccount, pluginVersion: attemptAccount ? accounts?.pluginVersionOf(attemptAccount) ?? 'unknown' : 'unknown' };
    const ctrl = kiro ? new AbortController() : undefined;
    const signal = ctrl ? (req.signal ? AbortSignal.any([req.signal, ctrl.signal]) : ctrl.signal) : req.signal;
    let deadline: ReturnType<typeof setTimeout> | undefined;
    let stalled: ProviderError | undefined;
    if (kiro) {
      log.info('kiro sent', lifecycle);
      deadline = setTimeout(() => {
        stalled = new ProviderError('network', 'kiro stalled before first token', { provider: resolved.provider });
        ctrl!.abort(stalled);
      }, kiroTiming.firstTokenMs);
    }
    let final: StreamResult | undefined;
    /** The Cyber access program asked for and the one served, when they differ: noticed after the answer is in. */
    let servedOther: { asked: CyberProgram; served: string } | undefined;
    // when each block began, so a thinking block can say how long it took ("Thought for 12s")
    const blockStart = new Map<number, number>();
    try {
      // the session id rides along, so a gateway with session affinity keeps this conversation on one account
      for await (const ev of provider!.stream({ ...req, signal, ...(kiro ? { idleTimeoutMs: kiroTiming.idleMs, onHeaders: () => { log.info('kiro headers', { ...lifecycle, ms: Date.now() - started }); req.onHeaders?.(); } } : {}), messages: dropForeignThinking(req.messages, signer()), model: resolved.model, maxTokens, session: req.session ?? target.sessionId })) {
        if (req.signal?.aborted) throw new ProviderError('aborted', 'aborted');
        if (stalled) throw stalled;
        begun = true;
        const hasOutput = ((ev.type === 'text_delta' || ev.type === 'thinking_delta') && ev.text.length > 0) || ev.type === 'tool_use_start' || (ev.type === 'tool_use_delta' && ev.partialJson.length > 0);
        if (hasOutput && !output) {
          output = true;
          if (kiro) {
            kiroOutput = true;
            clearTimeout(deadline);
            log.info('kiro first-token', { ...lifecycle, ms: Date.now() - started });
          }
        }
        if (ev.type === 'text_delta' || ev.type === 'thinking_delta') written += ev.text.length;
        else if (ev.type === 'tool_use_delta') written += ev.partialJson.length;
        if ((ev.type === 'text_delta' || ev.type === 'thinking_delta' || ev.type === 'tool_use_start') && !blockStart.has(ev.index)) blockStart.set(ev.index, Date.now());
        if (!firstAt && (ev.type === 'text_delta' || ev.type === 'thinking_delta' || ev.type === 'tool_use_start')) firstAt = Date.now();
        if (target.messageId && target.sessionId) {
          if (ev.type === 'text_delta') engine.bus.emit({ type: 'message.delta', sessionId: target.sessionId, messageId: target.messageId, index: ev.index, kind: 'text', text: ev.text });
          else if (ev.type === 'thinking_delta') engine.bus.emit({ type: 'message.delta', sessionId: target.sessionId, messageId: target.messageId, index: ev.index, kind: 'thinking', text: ev.text });
          else if (ev.type === 'tool_use_start') engine.bus.emit({ type: 'message.delta', sessionId: target.sessionId, messageId: target.messageId, index: ev.index, kind: 'tool_input', text: JSON.stringify({ start: true, id: ev.id, name: ev.name }) });
          else if (ev.type === 'tool_use_delta') engine.bus.emit({ type: 'message.delta', sessionId: target.sessionId, messageId: target.messageId, index: ev.index, kind: 'tool_input', text: ev.partialJson });
        }
        if (ev.type === 'rate_limit' && ev.windows.length) route?.observe(ev.windows, 0);
        if (ev.type === 'rate_limit' && ev.windows.length && paidBy === 'hub') {
          // a gateway's headers belong to whichever account served the call: the accounts read them per account from CLIProxyAPI instead
          if (accounts?.hasAccounts(resolved.provider)) {
            // nothing to store here
          } else if (!accounts?.observeHeaders(resolved.provider, ev.windows)) {
            engine.usage.setLimit({ provider: resolved.provider, label: engine.providerLabel(resolved.provider), windows: ev.windows, updatedAt: Date.now(), source: 'headers' });
          }
        }
        if (ev.type === 'done') {
          final = { content: ev.content, stopReason: ev.stopReason, ...(ev.stopDetail ? { stopDetail: ev.stopDetail } : {}), usage: ev.usage, latencyMs: Date.now() - started };
          const ttftMs = (firstAt || Date.now()) - started;
          if (target.sessionId) noteCallTiming(target.sessionId, ttftMs, final.latencyMs);
          // the apps' end-of-reply tok/s rides on the message's usage (types.ts Usage)
          final.usage = { ...final.usage, ttftMs, streamMs: final.latencyMs };
          // asked for a Cyber access program and served another (no approval on this plan): one notice per session and pair
          const asked = req.accessPrograms?.cyber;
          const served = ev.accessPrograms?.cyber;
          if (asked && served && served !== asked) servedOther = { asked, served };
          // the answer is in: nothing after it (a local write, the stream's close) may send the request again
          break;
        }
      }
      if (stalled) throw stalled;
      if (!final) throw new ProviderError('network', 'Stream ended without a final event');
      if (kiro) log.info('kiro end', { ...lifecycle, ms: Date.now() - started });
      // input-token windows count cache writes (Anthropic ITPM): fresh input plus writes, output kept apart
      route?.observe([], final.usage.inputTokens + (final.usage.cacheWriteTokens ?? 0), final.usage.outputTokens);
    } catch (err) {
      clearTimeout(deadline);
      const e = stalled ?? (err instanceof ProviderError ? err : new ProviderError('network', (err as Error)?.message ?? String(err)));
      if (kiro) {
        ctrl!.abort(e);
        log.warn(stalled ? 'kiro stalled before first token' : 'kiro error', { ...lifecycle, ms: Date.now() - started, kind: e.kind, status: e.status });
      }
      // An errored attempt may have been billed even without a streamed event; retain its full bound.
      // A limit or a refused sign in before any event is a rejection the provider does not bill.
      settleBudget?.(!begun && (e.kind === 'rate_limit' || e.kind === 'quota' || e.kind === 'auth') ? 0 : undefined);
      // a member's call on the hub's key that ended mid-answer (Stop, a dropped connection) still cost the hub its
      // input and what was written: count an estimate, so Stop is no way around the budget (docs/design/ACCOUNTS.md 6).
      // Any other begun attempt gets the same token estimate with no cost: the Usage page shows the work a retry threw away
      if (begun) {
        const usage: Usage = { inputTokens: estimateInput(req), outputTokens: Math.ceil(written / 4), cacheReadTokens: 0, cacheWriteTokens: 0 };
        const billed = member && paidBy === 'hub';
        try {
          engine.usage.record({
            sessionId: target.sessionId,
            source: session?.kind === 'chat' ? 'chat' : 'api',
            provider: resolved.provider,
            model: resolved.model,
            inputTokens: usage.inputTokens,
            outputTokens: usage.outputTokens,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            reasoningTokens: 0,
            costUsd: billed ? engine.providers.costOf(resolved.info, usage) : 0,
            ...(billed ? {} : { apiValueUsd: 0 }),
            latencyMs: Date.now() - started,
            purpose: `${target.purpose} (${req.signal?.aborted || e.kind === 'aborted' ? 'stopped' : 'partial'}, estimated)`,
            ...(session ? { device: session.device, cwd: session.cwd } : {}),
            accountId,
            paidBy,
          });
        } catch (recordErr) {
          log.warn('could not count a stopped call', recordErr);
        }
      }
      if (req.signal?.aborted || e.kind === 'aborted') throw new ProviderError('aborted', 'aborted');
      e.provider ??= resolved.provider;
      if (stalled) {
        if (!fallback(resolved.provider, 'Kiro stalled before first token.')) throw e;
        fullRef = `${resolved.provider}/${resolved.model}`;
        attempt = 0;
        continue;
      }
      // asked for more output than this model takes (a catalog maxOutput above the provider's real one): once more at the limit the error names, else the old 32K
      const stated = statedCap?.route !== `${resolved.provider}/${resolved.model}` && !begun && e.status === 400 ? statedOutputLimit(`${e.message} ${e.body ?? ''}`) : undefined;
      if (stated !== undefined && stated < maxTokens) {
        statedCap = { route: `${resolved.provider}/${resolved.model}`, tokens: stated };
        log.warn(`${fullRef}: max_tokens ${maxTokens} refused; retrying once with ${stated}`);
        continue;
      }
      // a per-minute limit (providers/errors.ts): retried here for about three minutes, never parked for the plan's window.
      // Through CLIProxyAPI (the hub's, or a member's own): its request-retry already retried it (cliproxy/config.ts), so the hub tries once more only
      const viaCpa = accounts ? resolved.provider === accounts.gateway : paidBy === 'own' && (isShared(resolved.provider) || engine.access.ownPlan(accountId, resolved.provider));
      let shortWait: number | undefined;
      // auth_unavailable that names no expired login: CLIProxyAPI also says it while the plan's window is spent
      const maybeSpent = e.code === 'sign_in' && !/expired|invalid_grant|unauthori[sz]ed|revoked/i.test(`${e.message} ${e.body ?? ''}`);
      const shortAcct = (e.code === 'short_limit' || maybeSpent) && accounts && paidBy === 'hub' ? ((target.pin?.provider === resolved.provider ? target.pin.account : undefined) ?? accounts.accountFor(resolved.provider, resolved.model, target.sessionId)) : undefined;
      // shortcut: a bare id on several plans clears only the account the hub inferred; CLIProxyAPI rotates to the others itself
      const shortLabel = (shortAcct ? accounts?.account(shortAcct)?.label : undefined) ?? engine.providerLabel(resolved.provider);
      if (e.code === 'short_limit' || maybeSpent) {
        // the plan's own usage read says the window this model draws from is spent: that is the limit to wait for
        const spent = shortAcct ? accounts!.planWindowSpent(shortAcct, resolved.model) : undefined;
        if (spent) {
          e.kind = 'quota';
          e.code = 'plan_window';
          e.resetAt = spent;
          e.retryAfterMs = Math.max(0, spent - Date.now());
        } else if (e.code === 'short_limit' && viaCpa) {
          // a safety net when CLIProxyAPI gave up before a Retry-After it could not wait out: once, after it, capped
          if (shortTries === 0) shortWait = Math.min(shortLimitTiming.cpaOnceMs, Math.max(shortLimitTiming.baseMs, e.retryAfterMs ?? 0));
        } else if (e.code === 'short_limit') {
          shortSince ||= Date.now();
          const base = shortLimitTiming.baseMs;
          const wait = Math.max(base / 2, e.retryAfterMs ?? 0, Math.min(30_000, base * 2 ** shortTries)) + Math.floor(Math.random() * (base / 2));
          if (Date.now() - shortSince + wait <= shortLimitTiming.budgetMs) shortWait = wait;
        }
      }
      const shortWords = `${signer() === 'anthropic' ? 'Claude' : engine.providerLabel(resolved.provider)} rate limit (too many requests per minute on ${shortLabel})`;
      // a wait past the cap is a usage limit, not a blip: the limit path below fails over or the runner parks, instead of sleeping for hours
      if (e.code !== 'short_limit' && e.retryable && e.retryAfterMs !== undefined && e.retryAfterMs > MAX_RETRY_WAIT_MS) {
        e.kind = 'rate_limit';
        e.resetAt ??= Date.now() + e.retryAfterMs;
      }
      // once an answer has begun, one more try at most: each retry sends the whole prompt again
      if (output) outputBegun = true;
      if (outputBegun) e.afterOutput = true;
      const retrying = !(outputBegun && replayed) && (shortWait !== undefined || (e.code !== 'short_limit' && e.retryable && attempt < maxRetries && (e.retryAfterMs ?? 0) <= MAX_RETRY_WAIT_MS));
      if (retrying && outputBegun) replayed = true;
      // AIMD (spec 2.3): a rate limit halves the route, an overload takes a quarter off; quota is noted below.
      // Only a request that tries again pauses the route, for the backoff it chose: one that fails over to the next plan must not wait on it
      if (route && (e.kind === 'rate_limit' || e.kind === 'overloaded') && (e.retryAfterMs ?? 0) <= MAX_RETRY_WAIT_MS) route.note(e.kind === 'rate_limit' ? 'rate' : 'overload', retrying ? { retryAfterMs: shortWait ?? e.retryAfterMs ?? Math.min(30_000, 1000 * 2 ** attempt) } : { pause: false });
      // the slot goes back after the route took this outcome (a pause set first holds the next waiter) and before any retry sleep
      slot?.release();
      slot = undefined;
      // one retry layer: a route's rate retries stay within 10 % of its recent requests; the owner's own turn is never cut off by it
      if (retrying && route && gate && gate.cls > 0 && (e.kind === 'rate_limit' || e.kind === 'overloaded') && !route.allowRetry()) {
        throw new ProviderError('rate_limit', `${route.label}: route retry budget spent. Try again in a few minutes.`, { provider: resolved.provider, status: e.status, code: 'short_limit' });
      }
      if (retrying) {
        const wait = shortWait ?? e.retryAfterMs ?? Math.min(30_000, 1000 * 2 ** attempt) + Math.floor(Math.random() * 500);
        if (shortWait !== undefined) {
          shortTries++;
          log.warn(`${fullRef} short rate limit: retry ${shortTries} in ${wait}ms`);
          if (target.sessionId) {
            if (shortTries === 1) engine.notice(target.sessionId, `${shortWords}. Retrying in ${Math.ceil(wait / 1000)}s…`, 'warning');
            noteShortHit(engine, target.sessionId, shortAcct ?? resolved.provider, shortLabel);
          }
        } else {
          attempt++;
          log.warn(`${fullRef} ${e.kind}: retry ${attempt}/${maxRetries} in ${wait}ms`);
        }
        if (target.messageId && target.sessionId) {
          // reset the partially streamed message on clients
          const msg = engine.repos.messages.get(target.messageId);
          if (msg) engine.bus.emit({ type: 'message.updated', message: { ...msg, content: [] } });
        }
        await sleep(wait, req.signal);
        if (member || isShared(resolved.provider)) {
          // a member's call pays on one side: a plan signed out (or in) since the last attempt refuses the retry instead of paying on the wrong side
          held.release?.();
          held.release = undefined;
          if (payer(resolved.provider) !== paidBy) throw new ProviderError('auth', 'Your plans changed during this call. Send it again.', { provider: resolved.provider, code: 'access' });
          hold();
        }
        continue;
      }
      if (e.code === 'short_limit') {
        // retries ran out: the next plan in the owner's order, else the caller's fallback (session/limits.ts), else stop
        if (viaCpa && target.sessionId) noteShortHit(engine, target.sessionId, shortAcct ?? resolved.provider, shortLabel);
        if (!begun && fallback(resolved.provider, `${shortWords}.`)) {
          fullRef = `${resolved.provider}/${resolved.model}`;
          attempt = 0;
          shortSince = 0;
          shortTries = 0;
          continue;
        }
        log.warn(`${fullRef} short rate limit: still limited after ${viaCpa ? "CLIProxyAPI's retries" : `${Math.round((Date.now() - shortSince) / 1000)}s`}`);
        const after = viaCpa ? "CLIProxyAPI's retries" : `${Math.max(1, Math.round(shortLimitTiming.budgetMs / 60_000))} minutes`;
        throw new ProviderError('rate_limit', `Stopped: still rate limited after ${after}. Send again or wait a minute.`, { provider: resolved.provider, status: e.status, code: 'short_limit' });
      }
      // a plan that refuses this one model: its picker row greys out with the reason, so the next turn is not sent to it again
      const refused = paidBy === 'hub' && accounts ? modelRefusal(e) : undefined;
      // the plan it went to, when the call named one (a pin, a prefixed id); a bare id's plan CLIProxyAPI's cooldown names
      if (refused) accounts!.noteRefusal(resolved.provider, resolved.model, refused, (target.pin?.provider === resolved.provider ? target.pin.account : undefined) ?? (splitAccount(resolved.model).account ? accounts!.accountFor(resolved.provider, resolved.model) : undefined));
      // CLIProxyAPI has no signed-in credential for the model (auth_unavailable): name the plan and where to sign in again
      let signInWords: string | undefined;
      if (e.code === 'sign_in') {
        const acct = (target.pin?.provider === resolved.provider ? target.pin.account : undefined) ?? accounts?.accountFor(resolved.provider, resolved.model, target.sessionId);
        const plan = (acct ? accounts?.account(acct)?.label : undefined) ?? engine.providerLabel(resolved.provider);
        const vendor = signer();
        signInWords = `${vendor ? vendorName(vendor) : 'The'} sign-in for ${plan} expired or is missing. Sign in again in Settings > Models > Subscriptions.`;
        e.message = `${signInWords} (${e.message})`;
      }
      // Daybreak on a sign-in without the account's hardware key: mark the plan (Daybreak skips it until it is signed in again) and name it
      if (e.code === 'hardware_key') {
        const acct = (target.pin?.provider === resolved.provider ? target.pin.account : undefined) ?? accounts?.accountFor(resolved.provider, resolved.model, target.sessionId);
        if (acct) accounts!.noteHardwareKey(acct);
        else if (paidBy === 'own') engine.access.plans?.noteHardwareKey?.(accountId, resolved.model);
        e.message = hardwareKeyWords((acct ? accounts?.account(acct)?.label : undefined) ?? (paidBy === 'own' ? 'Your ChatGPT plan' : undefined));
      }
      // a plan signed out, or a key refused: the next route in the owner's order takes the call (providers/merge.ts).
      // Not a missing hardware key: another route would serve Daybreak as standard or fail the same way
      if (e.kind === 'auth' && e.code !== 'hardware_key' && paidBy === 'hub' && accounts && !begun && fallback(resolved.provider, signInWords ?? `${engine.providerLabel(resolved.provider)} refused the sign in.`)) {
        fullRef = `${resolved.provider}/${resolved.model}`;
        attempt = 0;
        continue;
      }
      // a member's own plan at its limit: their CLIProxyAPI is read again soon, so their Accounts page shows why
      if ((e.kind === 'rate_limit' || e.kind === 'quota') && paidBy === 'own' && engine.access.ownPlan(accountId, resolved.provider, resolved.model)) engine.access.plans?.noteLimit?.(accountId);
      // a lent plan at its limit: its lender's accounts know, so it closes for everyone
      if (e.kind === 'rate_limit' || e.kind === 'quota') {
        const resetAt = e.resetAt ?? (e.retryAfterMs ? Date.now() + e.retryAfterMs : undefined);
        engine.access.noteLentLimit(accountId, resolved.provider, resolved.model, resetAt, () => accountsOf(engine)?.noteLimit(PLAN_PROVIDER, resolved.model, { resetAt }));
      }
      // a member's own key at its limit is the member's business: the hub's limits stay as they are
      if ((e.kind === 'rate_limit' || e.kind === 'quota') && paidBy === 'hub') {
        const resetAt = e.resetAt ?? (e.retryAfterMs ? Date.now() + e.retryAfterMs : undefined);
        if (accounts && (accounts.hasAccounts(resolved.provider) || accounts.accountFor(resolved.provider, resolved.model))) {
          // the accounts block it until the reset and read CLIProxyAPI again; the next account in the order takes the call
          accounts.noteLimit(resolved.provider, resolved.model, { resetAt, spendCap: e.code === 'spend_cap' });
          if (route && e.kind === 'quota') {
            // the plan is blocked now: the ceiling drops with the plans left, and with none left the route cools
            try {
              route.setReady(routeOf(engine, resolved.provider, resolved.model, accountId, false).ready);
            } catch {
              /* keep the old ceiling */
            }
            route.note('quota', { resetAt });
          }
          const why = e.code === 'spend_cap' ? `${engine.providerLabel(resolved.provider)} reached its spend limit.` : accounts.hasAccounts(resolved.provider) ? 'Your signed in plans are at their limit.' : `${engine.providerLabel(resolved.provider)} is at its limit.`;
          // an answer that began gets one more send at most: a failover is that send
          if (!(outputBegun && replayed) && fallback(resolved.provider, why, resetAt)) {
            if (outputBegun) replayed = true;
            fullRef = `${resolved.provider}/${resolved.model}`;
            attempt = 0;
            continue;
          }
          // an API key with nowhere to go: its account shows the block until the reset
          if (resetAt && !accounts.hasAccounts(resolved.provider)) accounts.observeHeaders(resolved.provider, [{ name: 'limit', usedPercent: 100, resetsAt: resetAt }]);
        } else {
          engine.usage.setLimit({
            provider: resolved.provider,
            label: engine.providerLabel(resolved.provider),
            windows: [{ name: 'limit', usedPercent: 100, resetsAt: resetAt }],
            updatedAt: Date.now(),
            blocked: true,
            source: 'error',
          });
        }
      }
      throw e;
    } finally {
      clearTimeout(deadline);
      // every exit returns the slot: the answer (with its time), a failover, an error
      slot?.release(final?.latencyMs);
      slot = undefined;
    }
    // the answer is in: nothing below sends the request again, a failed local write is logged instead
    timeThinking(final.content, blockStart, started);
    const costUsd = engine.providers.costOf(resolved.info, final.usage);
    final.usage.costUsd = costUsd;
    settleBudget?.(costUsd);
    const account = (target.pin?.provider === resolved.provider ? target.pin.account : undefined) ?? accounts?.accountFor(resolved.provider, resolved.model, target.sessionId);
    if (account && session && !member) keepBound(engine, session.id, modelRef, account);
    // a member's own plan bills nothing per token, as the hub's plans: its row shows what the call is worth at API prices
    const ownPlan = isShared(resolved.provider) || (member && paidBy === 'own' && engine.access.ownPlan(accountId, resolved.provider, resolved.model));
    let row: ReturnType<Engine['usage']['record']> = undefined;
    let recorded = false;
    try {
      row = engine.usage.record({
        sessionId: target.sessionId,
        // calls for a chat (its turns, its title) count under their own source on the Usage page
        source: session?.kind === 'chat' ? 'chat' : 'api',
        provider: resolved.provider,
        model: resolved.model,
        inputTokens: final.usage.inputTokens,
        outputTokens: final.usage.outputTokens,
        cacheReadTokens: final.usage.cacheReadTokens ?? 0,
        cacheWriteTokens: final.usage.cacheWriteTokens ?? 0,
        ...(final.usage.cacheWrite1hTokens ? { cacheWrite1hTokens: final.usage.cacheWrite1hTokens } : {}),
        reasoningTokens: final.usage.reasoningTokens ?? 0,
        costUsd,
        latencyMs: final.latencyMs,
        purpose: target.purpose,
        ...(account ? { account } : {}),
        ...(session ? { device: session.device, cwd: session.cwd } : {}),
        accountId,
        paidBy,
        ...(ownPlan ? { apiValueUsd: catalogCost(resolved.provider, resolved.model, final.usage, 'openai') } : {}),
      });
      recorded = true;
    } catch (err) {
      log.warn(`${fullRef}: could not record the usage of a finished call`, err);
    }
    // what the call is worth at API prices: the session's stats show it beside the bill
    if (row?.apiValueUsd !== undefined) final.usage.apiValueUsd = row.apiValueUsd;
    // the row counts now: the estimate goes. With no row the estimate stays held on the member's budget, so the spend still counts.
    // shortcut: held until the hub restarts, settle it against a late row if usage writes ever get a reconcile pass
    if (recorded) held.release?.();
    held.release = undefined;
    if (servedOther && target.sessionId && !servedNoted.has(`${target.sessionId} ${servedOther.asked} ${servedOther.served}`)) {
      servedNoted.add(`${target.sessionId} ${servedOther.asked} ${servedOther.served}`);
      try {
        engine.notice(target.sessionId, servedNotice(servedOther.asked, servedOther.served), 'info');
      } catch (err) {
        log.warn(`${fullRef}: could not post the access program notice`, err);
      }
    }
    const vendor = signer();
    final.served = { provider: resolved.provider, model: resolved.model, ...(account ? { account } : {}), ...(vendor ? { vendor } : {}), ...(req.accessPrograms?.cyber ? { cyber: req.accessPrograms.cyber } : {}) };
    return final;
  }
}

/** About how many tokens a request's input is (4 characters a token, a picture as 1500 characters), for a call that ended before its usage came. */
/**
 * Output tokens for one call: the caller's cap, else the model's own limit
 * (modelOverrides.maxOutput changes it), lowered to what the context window has
 * left, since the API rejects input + max_tokens above the window. The input is
 * an estimate, so it counts 3 characters a token here, plus 1K of framing. Never
 * below the old fixed 32K (or the caller's smaller cap): a nearly full window
 * gets what it got before and compaction makes room.
 */
export function outputCap(info: Pick<ModelInfo, 'maxOutput' | 'contextWindow'>, asked: number | undefined, inputTokens: number): number {
  const cap = Math.min(asked ?? info.maxOutput, info.maxOutput);
  const room = info.contextWindow - Math.ceil((inputTokens * 4) / 3) - 1024;
  return Number.isFinite(room) ? Math.min(cap, Math.max(room, Math.min(cap, 32_000))) : cap;
}

function estimateInput(req: Omit<ChatRequest, 'model'>): number {
  let chars = 0;
  for (const b of req.system ?? []) chars += b.text.length;
  for (const t of req.tools ?? []) chars += t.name.length + (t.description?.length ?? 0) + JSON.stringify(t.inputSchema ?? {}).length;
  for (const m of req.messages) for (const b of m.content) chars += blockChars(b);
  return Math.ceil(chars / 4);
}

/**
 * Stamp each thinking block with how long it ran: from the request (for a
 * first block) or its first delta, to the start of the block after it.
 */
export function timeThinking(content: ContentBlock[], blockStart: Map<number, number>, requestStart: number, now = Date.now()): void {
  const starts = [...blockStart.entries()].sort((a, b) => a[0] - b[0]);
  content.forEach((b, i) => {
    if (b.type !== 'thinking') return;
    const at = starts.findIndex(([idx]) => idx === i);
    const begin = i === 0 || at <= 0 ? requestStart : starts[at][1];
    const next = at >= 0 ? starts[at + 1]?.[1] : undefined;
    b.durationMs = Math.max(0, (next ?? now) - begin);
  });
}

/** Simple non-streaming text completion used for chores (titles, summaries, memory). */
export async function completeText(
  engine: Engine,
  opts: { model?: string; system?: string; prompt: string; maxTokens?: number; stopSequences?: string[]; signal?: AbortSignal; purpose?: string; sessionId?: string; accountId?: string },
): Promise<string> {
  const cfg = engine.config.get();
  const accountId = opts.accountId ?? (opts.sessionId ? engine.sessionAccount(opts.sessionId) : undefined) ?? currentAccount() ?? OWNER_ID;
  const prefs = isMember(accountId) ? engine.accountPrefs(accountId) : {};
  const small = prefs.smallModel ?? cfg.smallModel;
  const main = prefs.defaultModel ?? cfg.defaultModel;
  const requested = opts.model ?? small;
  let model = requested;
  // fall back to the default model when the small model's provider has no key (for this account)
  if (!engine.isUsable(model, accountId)) model = engine.isUsable(main, accountId) ? main : engine.firstUsableModel(accountId) ?? model;
  const run = (m: string, autoSwitchFrom?: string) =>
    streamCompletion(
      engine,
      m,
      {
        system: opts.system ? [{ text: opts.system }] : [],
        messages: [{ role: 'user', content: [{ type: 'text', text: opts.prompt }] }],
        maxTokens: opts.maxTokens ?? 2000,
        ...(opts.stopSequences?.length ? { stopSequences: opts.stopSequences } : {}),
        // a chore still waiting (or retrying) when the hub stops ends with it
        signal: opts.signal ? AbortSignal.any([opts.signal, engine.stopSignal]) : engine.stopSignal,
      },
      { purpose: opts.purpose ?? 'chore', sessionId: opts.sessionId, accountId, autoSwitchFrom },
    );
  let res;
  try {
    res = await run(model, model !== requested ? requested : undefined);
  } catch (err) {
    // a chore at a usage limit runs once more on the next model a limit falls back to (session/limits.ts)
    if (!(err instanceof ProviderError) || (err.kind !== 'rate_limit' && err.kind !== 'quota')) throw err;
    const next = (await import('./limits')).limitFallback(engine, accountId, model);
    if (!next) throw err;
    log.info(`chore on ${model} hit its limit; retrying on ${next}`);
    res = await run(next, model);
  }
  return res.content
    .filter((b) => b.type === 'text')
    .map((b) => (b as { text: string }).text)
    .join('')
    .trim();
}

export function providerOf(modelRef: string): string {
  return parseModelRef(modelRef).provider;
}
