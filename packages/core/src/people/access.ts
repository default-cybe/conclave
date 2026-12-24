/**
 * Which key pays for a member's call, and the budget on the hub's keys
 * (docs/design/ACCOUNTS.md 6). The owner always uses the hub's keys. A
 * member uses their own key for a provider when they have one, else the
 * hub's when the owner allowed that provider, else nothing. Budgets count
 * only the hub's money: usage rows with paid_by = 'hub', and the calls on
 * the hub's key still running, each at an estimate of its cost until its
 * row is written (reserve), so calls started together cannot overshoot.
 */
import type { ConfigStore } from '../config';
import type { Db } from '../storage/db';
import type { ProviderConfig } from '../config/schema';
import type { Provider } from '../providers/types';
import { createProvider, isLocalUrl, type RegistryOverlay } from '../providers/registry';
import { OWNER_ID } from './context';
import type { PeopleStore } from './store';
import type { AccountUsage } from '../client/people';
import type { AccountSecrets } from './secrets';
import { MemberPlanProvider, PLAN_PROVIDER, SHARED_PREFIX, SharedPlanProvider, entryServes, isShared, memberPlanConfig, type LentPlan, type MemberPlanEntry, type MemberPlans } from './plans';
import { ProviderError } from '../providers/types';

export type KeySource = 'hub' | 'own' | 'none';

interface Lender {
  id: string;
  name: string;
  entry: MemberPlanEntry;
  plans: LentPlan[];
}

export interface ProviderAccessInfo {
  provider: string;
  name: string;
  /** Whose key a call would use now. */
  source: KeySource;
  /** The owner allows the hub's key. */
  hubAllowed: boolean;
  /** The member has a key of their own. */
  ownKey: boolean;
  /** Plans the member signed in themselves (cliproxy only, docs/design/ACCOUNTS.md 12). */
  ownPlans?: number;
  /** Monthly cap on the hub's key in USD; undefined is no cap. */
  monthlyUsd?: number;
  /** Spent on the hub's key since the first of the month. */
  spentUsd: number;
  /** When the budget starts again. */
  resetsAt: number;
}

export class AccessError extends Error {
  constructor(
    /** closed: a lent plan whose rule is shut now; the call goes on as at a usage limit. */
    readonly kind: 'no_access' | 'budget' | 'closed',
    message: string,
    readonly resetAt?: number,
  ) {
    super(message);
    this.name = 'AccessError';
  }
}

/** The first of this month and of next month, in the hub's local time. */
export function monthWindow(now = Date.now()): { from: number; to: number } {
  const d = new Date(now);
  return { from: new Date(d.getFullYear(), d.getMonth(), 1).getTime(), to: new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime() };
}

/** This Monday 00:00 in the hub's local time. */
export function weekStart(now = Date.now()): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime();
}

/** An account's tokens (in + out, and each apart), cache reads and writes, calls and cost this week and this month, whoever's key paid. */
export function usageSummary(db: Db, accountId: string, now = Date.now()): AccountUsage {
  const sum = (from: number) => {
    const r = db
      .query('SELECT COALESCE(SUM(input_tokens), 0) AS i, COALESCE(SUM(output_tokens), 0) AS o, COALESCE(SUM(cache_read_tokens), 0) AS cr, COALESCE(SUM(cache_write_tokens), 0) AS cw, COUNT(*) AS n, COALESCE(SUM(cost_usd), 0) AS c FROM usage WHERE account_id = ? AND ts >= ? AND ts <= ?')
      .get(accountId, from, now) as { i: number; o: number; cr: number; cw: number; n: number; c: number };
    return { from, tokens: r.i + r.o, costUsd: Math.round(r.c * 10_000) / 10_000, inputTokens: r.i, outputTokens: r.o, cacheReadTokens: r.cr, cacheWriteTokens: r.cw, calls: r.n };
  };
  return { week: sum(weekStart(now)), month: sum(monthWindow(now).from) };
}

export class ProviderAccess {
  /** A member's calls on the hub's key in flight, per account and provider: their estimated cost and how many. In memory: a restart ends them all. */
  private readonly inFlight = new Map<string, { usd: number; calls: number }>();
  /** Members' own signed in plans (people/plans.ts), when the server runs them. */
  private memberPlans?: MemberPlans;
  private offPlans?: () => void;
  private ownerLending?: (borrower: string) => LentPlan[];
  private readonly lentCache = new Map<string, { at: number; lenders: Map<string, Lender> }>();
  private readonly planListeners = new Set<(accountId: string) => void>();

  constructor(
    private readonly deps: {
      db: Db;
      config: ConfigStore;
      people: PeopleStore;
      secrets: AccountSecrets;
    },
  ) {}

  private label(provider: string): string {
    return this.deps.config.get().providers[provider]?.name ?? provider;
  }

  /** A provider that needs no key of anyone's: an agent harness on the session's own device. */
  private keyless(provider: string): boolean {
    return this.deps.config.get().providers[provider]?.type === 'acp';
  }

  /**
   * The hub has something of its own to share for this provider: a key, or
   * no need of one (a local server, and CLIProxyAPI once subscriptions are
   * set up, which turns it on). Only these can be granted to a member.
   */
  hubHas(provider: string): boolean {
    const p = this.deps.config.get().providers[provider];
    if (!p || this.keyless(provider) || p.enabled === false) return false;
    return this.deps.config.hasProviderKey(provider) || isLocalUrl(p.baseUrl);
  }

  /** Why the owner cannot let a member use the hub's key for this provider, or undefined when they can. */
  grantRefusal(provider: string): string | undefined {
    if (this.hubHas(provider)) return undefined;
    if (this.keyless(provider)) return `${this.label(provider)} runs on each person's own device with their own sign in. There is no hub key to share.`;
    return `The hub has no key for ${this.label(provider)}. Add one in Settings, Providers first.`;
  }

  // -------------------------------------------------------------------------
  // Members' own plans (docs/design/ACCOUNTS.md 12)
  // -------------------------------------------------------------------------

  /** The server's members' own CLIProxyAPIs. A change of one member's tells the listeners (their registry is built again). */
  setPlans(plans: MemberPlans | undefined): void {
    this.offPlans?.();
    this.memberPlans = plans;
    this.offPlans = plans?.onChange((id) => {
      for (const fn of this.planListeners) fn(id);
    });
  }

  get plans(): MemberPlans | undefined {
    return this.memberPlans;
  }

  /** fn(accountId) after a member's own plans changed. Returns the unsubscribe. */
  onPlansChange(fn: (accountId: string) => void): () => void {
    this.planListeners.add(fn);
    return () => this.planListeners.delete(fn);
  }

  /**
   * True when this call goes to the member's own plan: a member, the plans
   * provider, and (with a model) one of their own plans lists it; without a
   * model, they have their own CLIProxyAPI running. Never the owner's.
   */
  ownPlan(accountId: string, provider: string, model?: string): boolean {
    if (accountId === OWNER_ID || provider !== PLAN_PROVIDER || !this.memberPlans) return false;
    const entry = this.memberPlans.entry(accountId);
    return model === undefined ? !!entry : entryServes(entry, model);
  }

  // -------------------------------------------------------------------------
  // Plans people on this hub lend each other (accounts/share.ts)
  // -------------------------------------------------------------------------

  /** The owner's side of lentTo (the hub's AccountsService). */
  setOwnerLending(fn: (borrower: string) => LentPlan[]): void {
    this.ownerLending = fn;
  }

  /** The people this account may share plans with: the owner and the members models.planSharing names, when it is one of them. Empty everywhere else. */
  sharesWith(accountId: string): Array<{ id: string; name: string }> {
    const named = this.deps.config.get().models?.planSharing;
    if (!Array.isArray(named) || !named.length) return [];
    // by id only: a member can rename themselves to a name that is listed
    const circle = this.deps.people.list().filter((p) => !p.disabled && (p.id === OWNER_ID || named.includes(p.id)));
    return circle.some((p) => p.id === accountId) ? circle.filter((p) => p.id !== accountId).map((p) => ({ id: p.id, name: p.name })) : [];
  }

  /** Who lends this account plans, by provider id, with where their CLIProxyAPI answers. */
  private lenders(borrower: string): Map<string, Lender> {
    const hit = this.lentCache.get(borrower);
    // read several times per call: a second old is fine for lists, and lentPlan reads the rule itself
    if (hit && Date.now() - hit.at < 1000) return hit.lenders;
    const out = new Map<string, Lender>();
    for (const p of this.sharesWith(borrower)) {
      const plans = this.lentFrom(p.id, borrower);
      const entry = plans.length ? this.lenderEntry(p.id) : undefined;
      if (entry) out.set(`${SHARED_PREFIX}${p.id}`, { id: p.id, name: p.name, entry, plans });
    }
    this.lentCache.set(borrower, { at: Date.now(), lenders: out });
    return out;
  }

  private lentFrom(lender: string, borrower: string): LentPlan[] {
    return (lender === OWNER_ID ? this.ownerLending?.(borrower) : this.memberPlans?.lentTo?.(lender, borrower)) ?? [];
  }

  private lenderEntry(lender: string): MemberPlanEntry | undefined {
    if (lender !== OWNER_ID) return this.memberPlans?.entry(lender);
    const { config } = this.deps;
    const cfg = config.get().providers[PLAN_PROVIDER];
    if (!cfg || !this.hubHas(PLAN_PROVIDER)) return undefined;
    const at = <T extends { baseUrl?: string }>(w: T | undefined): T | undefined => (w?.baseUrl ? { ...w, baseUrl: config.expand(w.baseUrl) } : w);
    return { config: { ...at(cfg)!, anthropicWire: at(cfg.anthropicWire), geminiWire: at(cfg.geminiWire) }, apiKey: config.apiKey(PLAN_PROVIDER) ?? '' };
  }

  /** The lent plan a call on a shared provider goes to, open or not, read now; undefined when none lends this model. */
  lentPlan(borrower: string, provider: string, model: string): (LentPlan & { lender: string }) | undefined {
    if (!isShared(provider)) return undefined;
    const lender = provider.slice(SHARED_PREFIX.length);
    if (!this.sharesWith(borrower).some((p) => p.id === lender)) return undefined;
    const plan = this.lentFrom(lender, borrower).find((p) => p.models.includes(model));
    return plan && { ...plan, open: plan.open && !plan.limited?.includes(model), lender };
  }

  /** Refs of a model on the plans lent to this account that are open now. */
  lentRefs(borrower: string, model: string): Array<{ ref: string; label: string }> {
    return [...this.lenders(borrower)].flatMap(([provider, l]) =>
      this.lentFrom(l.id, borrower)
        .filter((p) => p.open && p.models.includes(`${p.prefix}/${model}`) && !p.limited?.includes(`${p.prefix}/${model}`))
        .map((p) => ({ ref: `${provider}/${p.prefix}/${model}`, label: `${l.name}'s plan` })),
    );
  }

  /** A lent plan hit its limit: its lender's accounts say so, so it closes. */
  noteLentLimit(borrower: string, provider: string, model: string, resetAt: number | undefined, ownerLimit: () => void): void {
    const plan = this.lentPlan(borrower, provider, model);
    if (plan?.lender === OWNER_ID) ownerLimit();
    else if (plan) this.memberPlans?.noteLimit?.(plan.lender, { model, resetAt });
  }

  /** The lenders' plans as providers of this account's registry: the open ones' models only. */
  sharedOverlay(borrower: string): RegistryOverlay {
    return {
      configs: () =>
        Object.fromEntries(
          [...this.lenders(borrower)].map(([id, l]) => {
            const listed = l.entry.config.models;
            const models = l.plans.filter((p) => p.open).flatMap((p) => p.models).filter((m) => !listed?.length || listed.includes(m));
            return [id, { ...l.entry.config, name: `${l.name}'s plans`, models, enabled: true }];
          }),
        ),
      make: (provider, cfg) => {
        const any = (): Provider => {
          const l = this.lenders(borrower).get(provider);
          const p = l && createPlanProvider(provider, { ...(this.sharedOverlay(borrower).configs()[provider] ?? cfg) }, l.entry.apiKey);
          if (!p) throw new ProviderError('quota', NOT_SHARED, { provider, code: 'access' });
          return p;
        };
        return new SharedPlanProvider(
          provider,
          (model) => {
            this.checkLent(borrower, provider, model);
            return any();
          },
          any,
          () => this.sharedOverlay(borrower).configs()[provider]?.models ?? [],
        );
      },
    };
  }

  /** Throw unless the lender's rule lets this call through now. */
  private checkLent(borrower: string, provider: string, model?: string): void {
    if (model === undefined) {
      if (!this.lenders(borrower).has(provider)) throw new AccessError('no_access', NOT_SHARED);
      return;
    }
    const plan = this.lentPlan(borrower, provider, model);
    if (!plan) throw new AccessError('no_access', NOT_SHARED);
    if (!plan.open) throw new AccessError('closed', `${this.deps.people.get(plan.lender)?.name ?? 'The lender'}'s plan is not shared right now.`);
  }

  /** The owner lets this member use the hub's own entry of a provider (a grant, and the hub has something to share). */
  private hubGranted(accountId: string, provider: string): boolean {
    return accountId === OWNER_ID || (!!this.deps.people.get(accountId)?.settings.providers?.[provider] && this.hubHas(provider));
  }

  /**
   * What a member's registry uses: their keys, which providers they may use,
   * and their own plans over the hub's `cliproxy` (people/plans.ts).
   */
  registryKeys(accountId: string): { apiKey: (provider: string) => string | undefined; allowed: (provider: string) => boolean; overlay: RegistryOverlay } {
    const lent = this.sharedOverlay(accountId);
    return {
      apiKey: (provider) => this.apiKey(accountId, provider),
      allowed: (provider) => this.source(accountId, provider) !== 'none',
      overlay: {
        configs: (): Record<string, ProviderConfig> => {
          const shared = lent.configs();
          const entry = this.memberPlans?.entry(accountId);
          if (!entry) return shared;
          const hub = this.deps.config.get().providers[PLAN_PROVIDER];
          return { ...shared, [PLAN_PROVIDER]: memberPlanConfig(entry, hub, this.hubGranted(accountId, PLAN_PROVIDER)) };
        },
        make: (provider, cfg, hub) => {
          if (isShared(provider)) return lent.make(provider, cfg, undefined);
          const entry = this.memberPlans?.entry(accountId);
          if (!entry || provider !== PLAN_PROVIDER) return undefined;
          // the member's own CLIProxyAPI, on its own key; the overlay entry's address is the member's
          const own = createPlanProvider(provider, { ...entry.config, name: cfg.name ?? entry.config.name }, entry.apiKey);
          if (!own) return undefined;
          return new MemberPlanProvider(provider, own, hub, {
            serves: (model) => entryServes(this.memberPlans?.entry(accountId), model),
            hubAllowed: () => this.hubGranted(accountId, provider),
            refusal: () => noAccess(this.label(provider)),
          });
        },
      },
    };
  }

  /** Whose key a call by this account to this provider uses now. With a model, a member's own plan that lists it counts as their own. */
  source(accountId: string, provider: string, model?: string): KeySource {
    // a lent plan is not the hub's money: no budget, no hub limits, for the owner too
    if (isShared(provider)) return this.lenders(accountId).has(provider) ? 'own' : 'none';
    if (accountId === OWNER_ID || this.keyless(provider)) return 'hub';
    if (this.ownPlan(accountId, provider, model)) return 'own';
    if (this.deps.secrets.providerKey(accountId, provider)) return 'own';
    // a grant on what the hub does not have now (no key, turned off: its CLIProxyAPI by default) reaches nothing, as MemberPlanProvider says
    return this.hubGranted(accountId, provider) ? 'hub' : 'none';
  }

  /** The API key this account's call uses, or undefined (no access, or the provider needs none). */
  apiKey(accountId: string, provider: string): string | undefined {
    if (isShared(provider)) return this.lenders(accountId).get(provider)?.entry.apiKey;
    const src = this.source(accountId, provider);
    if (src === 'own') return this.ownPlan(accountId, provider) ? this.memberPlans?.entry(accountId)?.apiKey : this.deps.secrets.providerKey(accountId, provider);
    if (src === 'hub') return this.deps.config.apiKey(provider);
    return undefined;
  }

  /** USD this account spent on the hub's key for a provider since `from`. */
  spent(accountId: string, provider: string, from = monthWindow().from): number {
    const r = this.deps.db
      .query("SELECT COALESCE(SUM(cost_usd), 0) AS usd FROM usage WHERE account_id = ? AND provider = ? AND (paid_by IS NULL OR paid_by = 'hub') AND ts >= ?")
      .get(accountId, provider, from) as { usd: number };
    return r.usd;
  }

  /** USD the account's calls on the hub's key for a provider hold while they run. */
  reserved(accountId: string, provider: string): number {
    return this.inFlight.get(`${accountId}\u0000${provider}`)?.usd ?? 0;
  }

  /**
   * Hold `usd`, an estimate of a call's cost, against a member's budget on
   * the hub's key while the call runs: check() counts it as spent, so calls
   * started together do not all pass on the same total. Returns the release,
   * for when the call's usage row is written or it ends; a second call does
   * nothing. The owner has no budget, so nothing is held.
   */
  reserve(accountId: string, provider: string, usd: number): () => void {
    if (accountId === OWNER_ID || !(usd > 0)) return () => {};
    const key = `${accountId}\u0000${provider}`;
    const cur = this.inFlight.get(key) ?? { usd: 0, calls: 0 };
    this.inFlight.set(key, { usd: cur.usd + usd, calls: cur.calls + 1 });
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      const now = this.inFlight.get(key);
      if (!now || now.calls <= 1) this.inFlight.delete(key);
      else this.inFlight.set(key, { usd: Math.max(0, now.usd - usd), calls: now.calls - 1 });
    };
  }

  info(accountId: string, provider: string): ProviderAccessInfo {
    const grant = this.deps.people.get(accountId)?.settings.providers?.[provider];
    const win = monthWindow();
    const cap = typeof grant?.monthlyUsd === 'number' ? grant.monthlyUsd : undefined;
    // counted from the member's own CLIProxyAPI folder, also while it is not running
    const plans = accountId !== OWNER_ID && provider === PLAN_PROVIDER ? (this.memberPlans?.count(accountId) ?? 0) : 0;
    return {
      provider,
      name: this.label(provider),
      source: this.source(accountId, provider),
      hubAllowed: accountId === OWNER_ID || !!grant,
      ownKey: accountId !== OWNER_ID && !!this.deps.secrets.providerKey(accountId, provider),
      ...(plans ? { ownPlans: plans } : {}),
      ...(cap !== undefined ? { monthlyUsd: cap } : {}),
      spentUsd: this.spent(accountId, provider, win.from),
      resetsAt: win.to,
    };
  }

  /** Every provider in the hub's config that takes a key, as this account may use it (agent harnesses need none; turned off ones are left out). */
  list(accountId: string): ProviderAccessInfo[] {
    return Object.entries(this.deps.config.get().providers)
      .filter(([id, p]) => !this.keyless(id) && (p as { enabled?: boolean }).enabled !== false)
      .map(([id]) => this.info(accountId, id));
  }

  /**
   * Throw when this account may not call the provider now: no key of its own
   * and no allowance on the hub's, or the month's budget on the hub's key is spent.
   */
  check(accountId: string, provider: string, model?: string): KeySource {
    // a disabled account's routines, watches and queued turns stop at their next model call
    if (accountId !== OWNER_ID && this.deps.people.get(accountId)?.disabled) throw new AccessError('no_access', 'This account is disabled. Ask the owner of the hub.');
    if (isShared(provider)) {
      this.checkLent(accountId, provider, model);
      return 'own';
    }
    const src = this.source(accountId, provider, model);
    if (src === 'none') throw new AccessError('no_access', noAccess(this.label(provider)));
    if (src === 'own' || accountId === OWNER_ID) return src;
    const grant = this.deps.people.get(accountId)?.settings.providers?.[provider];
    const cap = grant?.monthlyUsd;
    if (typeof cap === 'number') {
      const win = monthWindow();
      const spent = this.spent(accountId, provider, win.from);
      if (spent >= cap) {
        const when = new Date(win.to).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
        throw new AccessError('budget', `You reached your $${cap} monthly budget for ${this.label(provider)}. It resets on ${when}. Add your own key in Settings, Providers, or ask the owner.`, win.to);
      }
      // calls still running count at their estimate: what is left may be theirs once they finish
      if (spent + this.reserved(accountId, provider) >= cap) {
        throw new AccessError('budget', `Calls running now use the rest of your $${cap} monthly budget for ${this.label(provider)}. Try again when they finish, add your own key in Settings, Providers, or ask the owner.`);
      }
    }
    return src;
  }
}

const NOT_SHARED = 'That plan is not shared with you any more. Pick another model.';

/** What a call says when this account may not use a provider. */
function noAccess(label: string): string {
  return `You can't use ${label} on this hub. Add your own key in Settings, Providers, or ask the owner.`;
}

/** A provider for a member's own CLIProxyAPI entry, on its own key. */
function createPlanProvider(id: string, cfg: ProviderConfig, apiKey: string): Provider | undefined {
  return createProvider(id, cfg, { apiKey });
}
