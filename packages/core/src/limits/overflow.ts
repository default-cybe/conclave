/**
 * Cross-family overflow (#419): an agent whose model came from a tier word
 * (fast, smart, deep) starts on the same tier in another family when its own
 * route is cooling or badly queued. A model the owner named, Same model for
 * all work (chat.sameModel) and a Delegate's pinned model never move.
 */
import type { Engine } from '../engine/engine';
import type { Session } from '../types';
import { accountsOf } from '../accounts/attached';
import { vendorName, vendorOfModel } from '../accounts/vendors';
import { bareModel } from '../accounts/policy';
import { agentModelRef, isModelDead } from '../extensions/agent-model';
import { tierOf } from '../extensions/model-ref';
import { findCatalogEntry } from '../providers/catalog';
import { variantBase } from '../providers/model-id';
import { isMember } from '../people/context';
import { isShared } from '../people/plans';
import { memberCanUse } from '../session/member-fallbacks';
import { modelPin } from '../session/model-pin';
import { checkFallback } from '../session/limit-tree';
import { routeKey, ROUTE_TUNING, type RouteSnapshot } from './routes';
import { routesOf } from './attached';

import type { CallOverflow, ModelSource } from '../client/workflows';

export type { ModelSource };
export type OverflowRecord = CallOverflow;
export type OverflowReason = CallOverflow['reason'];

export const OVERFLOW_DEFAULTS = { waitSec: 15 };

/** Where a model came from: a tier word, a provider/model, or nothing (inherited). */
export function sourceOf(ask: string | undefined, pinned: boolean): ModelSource {
  if (pinned) return 'pin';
  if (!ask || ask === 'inherit' || ask === 'default') return 'inherited';
  if (tierOf(ask)) return 'tier';
  return ask.includes('/') ? 'explicit' : 'profile';
}

/** The model's family (anthropic, openai, zai...): the catalog's, else its vendor. */
export function familyOf(ref: string): string {
  const bare = variantBase(bareModel(ref));
  return findCatalogEntry(bare)?.family ?? vendorOfModel(bare) ?? ref.split('/')[0];
}

export interface RouteInfo {
  key: string;
  ready: number;
  label: string;
  /** A pool of subscription plans (not pay per token). */
  pool: boolean;
}

/** The route a resolved model counts against (spec 2.1), with its ready plans and label. `own`: a member's own plan or key pays. */
export function routeOf(engine: Engine, provider: string, model: string, accountId: string | undefined, own: boolean): RouteInfo {
  const accounts = isMember(accountId) ? undefined : accountsOf(engine);
  const gateway = accounts?.gateway ?? 'cliproxy';
  const vendor = vendorOfModel(bareModel(model));
  const key = routeKey({ provider, gateway, vendor, paidBy: own ? 'own' : 'hub', accountId });
  const plans = !own && provider === gateway && accounts ? accounts.readyAccounts(model).filter((a) => a.kind === 'subscription').length : undefined;
  // an API key the accounts track counts 0 while it is blocked (quota, spend cap), so its route cools instead of resetting on the next call
  const keyId = plans === undefined && !own ? accounts?.accountFor(provider, model) : undefined;
  const key$ = keyId ? accounts!.account(keyId) : undefined;
  const ready = plans ?? (key$?.kind === 'api' && (key$.state === 'limited' || key$.state === 'budget' || key$.state === 'paused') ? 0 : 1);
  const name = vendor ? vendorName(vendor) : engine.providerLabel(provider);
  const label = own ? `Own ${name}` : plans !== undefined ? `${vendor ? vendorName(vendor) : 'Other'} plans (${ready})` : `${engine.providerLabel(provider)} key`;
  return { key, ready, label, pool: plans !== undefined };
}

/** The route a model ref counts against for this account, or undefined when it does not resolve. */
export function routeFor(engine: Engine, ref: string, accountId?: string): RouteInfo | undefined {
  try {
    const resolved = engine.providersFor(accountId).resolve(ref);
    let own = false;
    if (isMember(accountId)) {
      try {
        own = engine.access.check(accountId!, resolved.provider, resolved.model) === 'own';
      } catch {
        own = false;
      }
    }
    return routeOf(engine, resolved.provider, resolved.model, accountId, own);
  } catch {
    return undefined;
  }
}

/**
 * Every usable model of a tier for the session's account, the tier's own pick
 * first, a maker not seen yet next. Empty with Same model for all work. A
 * member gets only models they can call (memberCanUse). Harnesses are left out.
 * lib.panel spreads its voters over the same list (workflows/agents.ts panelModels).
 */
export async function tierCandidates(engine: Engine, parentSessionId: string | undefined, tier: unknown): Promise<string[]> {
  const parent = parentSessionId ? engine.getSession(parentSessionId) : undefined;
  if (!parent || modelPin(engine, parent)) return [];
  const acct = engine.accountOf(parent);
  const can = (ref: string) => (isMember(acct) ? memberCanUse(engine, acct, ref) : engine.isUsable(ref) && !isModelDead(engine, ref));
  const base = (id: string) => {
    const v = variantBase(bareModel(id));
    return (findCatalogEntry(v)?.id ?? v).toLowerCase();
  };
  const seen = new Set<string>();
  const fresh = (ref: string) => !seen.has(base(ref)) && !!seen.add(base(ref));
  const t = tierOf(typeof tier === 'string' ? tier : undefined) ?? 'deep';
  const out: string[] = [];
  const pick = agentModelRef(engine, t, parent.model);
  // a note means the tier found no model of its own and fell back to the session model, which is not of the tier
  if (!pick.note && can(pick.model) && fresh(pick.model)) out.push(pick.model);
  const groups = await engine.listModels(acct).catch(() => []);
  const rest = groups
    // a plan someone lends is only for a chat at its own limit, or picked by hand
    .filter((g) => g.configured && g.enabled && g.type !== 'acp' && !isShared(g.provider))
    .flatMap((g) => g.models)
    .filter((m) => !m.sameAs && (m.tier ?? findCatalogEntry(variantBase(bareModel(m.id)))?.tier) === t && can(m.ref) && fresh(m.ref));
  const maker = (ref: string) => findCatalogEntry(variantBase(bareModel(ref)))?.family ?? ref.split('/')[0];
  // a maker not in the list yet first: different makers miss different things
  const makers = new Set(out.map(maker));
  const newMaker = rest.filter((m) => !makers.has(maker(m.ref)) && !!makers.add(maker(m.ref)));
  return [...out, ...newMaker.map((m) => m.ref), ...rest.filter((m) => !newMaker.includes(m)).map((m) => m.ref)];
}

/** True when this agent may move to another family: a tier model, no pin anywhere, overflow on globally and for the run. */
export function mayOverflow(engine: Engine, o: { source: ModelSource | undefined; parent?: Session; pinnedModel?: boolean; runToggle?: boolean }): boolean {
  if (o.source !== 'tier' || o.pinnedModel) return false;
  if (o.parent && (modelPin(engine, o.parent) || o.parent.meta?.pinnedModel)) return false;
  const cfg = engine.config.get();
  if (cfg.workflows?.adaptive === false || cfg.models?.overflow?.mode === 'off') return false;
  return o.runToggle !== false;
}

export interface OverflowNeeds {
  vision?: boolean;
  promptTokens?: number;
}

const STATE_RANK: Record<RouteSnapshot['state'], number> = { ok: 0, learning: 1, full: 2, backing_off: 3, cooling: 4 };

/**
 * The model to start on instead of `primary`, or undefined (spec 4.3, 4.4).
 * `primary` stays when its route is fine: not cooling for more than 120 s,
 * and its wait under models.overflow.waitSec or no candidate has a free slot.
 * `quota`: the primary hit its usage limit mid-agent, so any ready candidate.
 */
export async function pickOverflow(
  engine: Engine,
  o: { parentSessionId: string; primary: string; tier: string; needs?: OverflowNeeds; quota?: boolean; exclude?: readonly string[] },
): Promise<{ model: string; reason: OverflowReason; waitMs: number; route: string; record: OverflowRecord } | undefined> {
  const parent = engine.getSession(o.parentSessionId);
  if (!parent) return undefined;
  const acct = engine.accountOf(parent);
  const routes = routesOf(engine);
  if (!routes) return undefined;
  const cfg = engine.config.get().models?.overflow ?? {};
  const waitSec = typeof cfg.waitSec === 'number' ? cfg.waitSec : OVERFLOW_DEFAULTS.waitSec;
  const now = Date.now();
  const home = routeFor(engine, o.primary, acct);
  const homeRoute = home ? routes.route(home.key, home.ready, home.label) : undefined;
  const snap = homeRoute?.snapshot();
  const cooling = !!snap && snap.state === 'cooling' && (snap.until ?? 0) - now > ROUTE_TUNING.holdMaxMs;
  const waitMs = snap?.waitMs ?? 0;
  const busy = waitMs > waitSec * 1000;
  if (!o.quota && !cooling && !busy) return undefined;
  const reason: OverflowReason = o.quota ? 'quota' : cooling ? 'cooling' : 'full';

  const homeFamily = familyOf(o.primary);
  const excluded = new Set((cfg.exclude ?? []).map((f) => String(f).toLowerCase()));
  const order = (cfg.order ?? []).map((f) => String(f).toLowerCase());
  let primaryWindow = 0;
  try {
    primaryWindow = engine.providersFor(acct).resolve(o.primary).info.contextWindow;
  } catch {
    primaryWindow = 0;
  }
  const needCtx = Math.max(primaryWindow, Math.ceil(1.2 * (o.needs?.promptTokens ?? 0)));
  const accounts = isMember(acct) ? undefined : accountsOf(engine);

  type Cand = { ref: string; i: number; famRank: number; metered: boolean; rank: number; free: number };
  const list: Cand[] = [];
  // same tier only, never lower: tierCandidates lists only the asked tier's models
  const all = await tierCandidates(engine, o.parentSessionId, o.tier);
  for (let i = 0; i < all.length; i++) {
    const ref = all[i];
    const fam = familyOf(ref);
    if (fam === homeFamily || excluded.has(fam.toLowerCase()) || o.exclude?.includes(ref)) continue;
    let resolved;
    try {
      resolved = engine.providersFor(acct).resolve(ref);
    } catch {
      continue;
    }
    const info = resolved.info;
    if (!info.tools || (o.needs?.vision && !info.vision) || (needCtx && info.contextWindow < needCtx)) continue;
    const r = routeFor(engine, ref, acct);
    if (!r || r.ready === 0) continue;
    const check = checkFallback(engine, parent, ref, o.needs?.promptTokens, undefined, true);
    // pay per token: the policy says so, or a priced model off a plan pool (a free local model is not metered)
    const metered = !!check.paid || (!r.pool && info.inputPrice > 0);
    if (!check.ok) continue;
    if (metered && (cfg.metered !== true || accounts?.budgetStop(resolved.provider))) continue;
    const lim = routes.route(r.key, r.ready, r.label);
    const s = lim.snapshot();
    if (s.state === 'cooling') continue;
    const famIdx = order.indexOf(fam.toLowerCase());
    list.push({ ref, i, famRank: famIdx === -1 ? order.length : famIdx, metered, rank: STATE_RANK[s.state], free: lim.free });
  }
  // a full route is no better than waiting at home, unless home is cooling or out
  const usable = reason === 'full' ? list.filter((c) => c.free > 0) : list;
  usable.sort((a, b) => a.famRank - b.famRank || Number(a.metered) - Number(b.metered) || a.rank - b.rank || b.free - a.free || a.i - b.i);
  const best = usable[0];
  if (!best) return undefined;
  homeRoute?.noteOverflow();
  const record: OverflowRecord = {
    from: o.primary,
    to: best.ref,
    reason,
    waitMs,
    at: now,
    ...(reason === 'cooling' && snap?.until ? { until: snap.until } : {}),
    ...(home ? { fromLabel: home.label.replace(/ \(\d+\)$/, '') } : {}),
    ...(snap ? { queued: snap.queued } : {}),
  };
  return { model: best.ref, reason, waitMs, route: home?.key ?? '', record };
}

/** A model's display name. */
export function modelName(ref: string): string {
  return findCatalogEntry(variantBase(bareModel(ref)))?.name ?? bareModel(ref);
}

/** "Claude plans were cooling until 14:20; this agent runs on GPT-6.1 (same tier)." */
export function overflowNotice(r: OverflowRecord): string {
  const from = r.fromLabel ?? modelName(r.from);
  const why = r.reason === 'cooling' && r.until ? `were cooling until ${new Date(r.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : r.reason === 'quota' ? 'hit their usage limit' : 'were full';
  return `${from} ${why}; this agent runs on ${modelName(r.to)} (same tier).`;
}

/**
 * At an agent's start (workflow call, Task, Delegate): the model it runs on,
 * moved to another family when its own route is cooling or badly queued and
 * the agent may move (mayOverflow). Writes nothing; the caller stores the record.
 */
export async function overflowAtStart(
  engine: Engine,
  o: { parentSessionId: string; model: string; tier: string | undefined; source: ModelSource; pinnedModel?: boolean; runToggle?: boolean; needs?: OverflowNeeds },
): Promise<{ model: string; overflow?: OverflowRecord }> {
  const parent = engine.getSession(o.parentSessionId);
  if (!o.tier || !mayOverflow(engine, { source: o.source, parent, pinnedModel: o.pinnedModel, runToggle: o.runToggle })) return { model: o.model };
  try {
    const pick = await pickOverflow(engine, { parentSessionId: o.parentSessionId, primary: o.model, tier: o.tier, needs: o.needs });
    return pick ? { model: pick.model, overflow: pick.record } : { model: o.model };
  } catch {
    // a failed pick never stops the agent: it runs on its own model
    return { model: o.model };
  }
}
