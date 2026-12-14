/**
 * Account health (SPEC §9). The 1-minute credentials poll hands the accounts
 * here; problems are worked out from what it already read, so no quota is
 * spent. The owner hears once when a problem starts and once when it ends:
 * open problems are kept in kv by account and reason, so a restart does not
 * tell again. The daily check (POST /api/accounts/health) sends a 1-token
 * test call only to the plans `suspects` names.
 */
import type { AccountAlertDto, AccountDto, AccountHealthResult } from '../client/accounts';
import type { Routine } from '../types';
import type { RoutineService } from '../scheduler/types';
import { compareVersions } from '../update/manifest';
import { OWNER_ID } from '../people/context';

export const KV_HEALTH = 'accounts.health';
const HOUR = 3_600_000;

export interface HealthProblem {
  key: string;
  account?: string;
  reason: AccountAlertDto['reason'];
  title: string;
  body: string;
  /** A ToS refusal: the account is paused at once. */
  urgent?: boolean;
  /** Tell only once it has lasted this long (codex-models failing for 24 h). */
  after?: number;
}

// explicit ToS evidence only: a bare 403 or "Forbidden" is often a model the plan lacks, not a ban
const TOS = /terms of service|\btos\b|acceptable use|banned|suspended|violat/i;
const SIGNIN = /sign.?in|log.?in|expired|unauthori[sz]ed|\b401\b|refresh token|invalid_grant|re-?auth|auth_unavailable/i;

/** True when an error text says the vendor refused the account for its terms. */
export const isTos = (text: string): boolean => TOS.test(text);

function errorReason(a: AccountDto): 'tos' | 'signin' | 'error' {
  const d = a.detail ?? '';
  return TOS.test(d) ? 'tos' : SIGNIN.test(d) || a.gone ? 'signin' : 'error';
}

/**
 * The problems the accounts show now, by a key that stays the same while the problem lasts.
 * `open`: keys already told; a vendor block opens at 2 h left and stays open until routing resumes.
 */
export function problemsOf(accounts: AccountDto[], now: number, open: Set<string> = new Set()): HealthProblem[] {
  const out: HealthProblem[] = [];
  for (const a of accounts) {
    if (!a.enabled) continue;
    if (a.state === 'error') {
      const d = a.detail ?? '';
      const reason = errorReason(a);
      const title = reason === 'tos' ? `${a.label}: refused by ${a.vendorName}` : reason === 'signin' ? `${a.label}: sign-in expired` : `${a.label} stopped working`;
      out.push({
        key: `${a.id}:${reason}`,
        account: a.id,
        reason,
        title,
        body: reason === 'tos' ? `${d || 'A terms of service refusal.'} The hub is pausing it so no other call goes to it.` : reason === 'signin' ? 'Sign in again in Settings > Accounts.' : d || 'Open Settings > Accounts.',
        ...(reason === 'tos' ? { urgent: true } : {}),
      });
    }
    if (a.modelError) out.push({ key: `${a.id}:models`, account: a.id, reason: 'models', title: `${a.label}: model list fails`, body: `For a day now: ${a.modelError}`, after: 24 * HOUR });
    const soon = a.resets?.credits?.find((c) => c.expiresAt && c.expiresAt > now && c.expiresAt - now <= 48 * HOUR);
    if (soon) out.push({ key: `${a.id}:reset:${soon.id}`, account: a.id, reason: 'reset', title: `${a.label}: a saved reset expires soon`, body: `Use it before ${new Date(soon.expiresAt!).toISOString().slice(0, 16).replace('T', ' ')} UTC, or it is gone.` });
  }
  // every enabled account of a vendor blocked for 2 h or more
  for (const vendor of new Set(accounts.map((a) => a.vendor))) {
    const on = accounts.filter((a) => a.vendor === vendor && a.enabled);
    const min = open.has(`vendor:${vendor}:blocked`) ? 1 : 2 * HOUR;
    if (on.length && on.every((a) => (a.state === 'limited' || a.state === 'budget') && (a.until ?? 0) - now >= min)) {
      out.push({ key: `vendor:${vendor}:blocked`, reason: 'blocked', title: `Every ${on[0].vendorName} account is blocked`, body: `The first one opens again in ${Math.round((Math.min(...on.map((a) => a.until!)) - now) / HOUR)} h. Saved resets follow your reset policy.` });
    }
  }
  return out;
}

export interface HealthStore {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
}

/**
 * Tells the owner when a problem starts and once when it ends. `scope` keeps
 * the problems of different sources apart (the plans, the provider keys), so
 * one source's pass never closes another's.
 */
export class HealthWatch {
  constructor(
    private readonly store: HealthStore,
    private readonly notify: (p: { title: string; body: string; level: 'warning' | 'error' | 'info' }) => void,
  ) {}

  /** The problems the owner was told about and that are still open. */
  open(): AccountAlertDto[] {
    return Object.values(this.read())
      .filter((a) => a.told)
      .map(({ scope: _s, told: _t, ...a }) => a);
  }

  private read(): Record<string, Entry> {
    return { ...this.store.get<Record<string, Entry>>(KV_HEALTH, {}) };
  }

  /**
   * The problems one source sees now. Returns the ones told this time.
   * `paused`: accounts paused now; their problems stay open, since pausing is no recovery.
   */
  observe(scope: string, problems: HealthProblem[], now: number, paused: Set<string> = new Set(), opts: { group?: boolean } = {}): HealthProblem[] {
    const all = this.read();
    const seen = new Set(problems.map((p) => p.key));
    const told: HealthProblem[] = [];
    let changed = false;
    for (const p of problems) {
      let e = all[p.key];
      if (!e) {
        e = all[p.key] = { key: p.key, ...(p.account ? { account: p.account } : {}), reason: p.reason, title: p.title, since: now, scope, told: false };
        changed = true;
      }
      if (e.told || now - e.since < (p.after ?? 0)) continue;
      e.told = true;
      changed = true;
      told.push(p);
    }
    // group: several new at once are one message (the first catalog gaps after an update)
    const say = opts.group && told.length > 1 ? [{ ...told[0], title: `${told[0].title} and ${told.length - 1} more` }] : told;
    for (const p of say) this.notify({ title: p.title, body: p.body, level: p.urgent || p.reason === 'signin' ? 'error' : 'warning' });
    for (const [k, a] of Object.entries(all)) {
      if (a.scope !== scope || seen.has(k) || (a.account && paused.has(a.account))) continue;
      delete all[k];
      changed = true;
      // a saved reset that expired or was used is no recovery worth a message; an untold problem ends quietly
      if (a.told && !QUIET_END.has(a.reason)) this.notify({ title: `${a.title.replace(/:.*$/, '').replace(/ stopped working$/, '').replace(/^Every (.+) account is blocked$/, '$1')}: working again`, body: 'The problem the hub told you about is gone.', level: 'info' });
    }
    if (changed) this.store.set(KV_HEALTH, all);
    return told;
  }
}

type Entry = AccountAlertDto & { scope: string; told: boolean };

/** Problems whose end is no news: a reset used or expired, a plugin updated, a gap closed ("New model ready" says it). */
const QUIET_END = new Set<AccountAlertDto['reason']>(['reset', 'plugin', 'gap']);

/** Installed CLIProxyAPI plugins older than the version the hub reviewed. `pins` is keyed by the plugin's provider id. */
export function pluginProblems(installed: Array<{ id: string; name: string; version?: string }>, pins: Record<string, { version: string }>): HealthProblem[] {
  return installed
    .filter((p) => p.version && Object.hasOwn(pins, p.id) && compareVersions(p.version, pins[p.id].version) < 0)
    .map((p) => ({ key: `plugin:${p.id}:${pins[p.id].version}`, reason: 'plugin' as const, title: `${p.name} plugin ${p.version} is behind ${pins[p.id].version}`, body: `Install ${pins[p.id].version} from its sign-in card in Settings > Accounts.` }));
}

/** Models a plan lists but this CLIProxyAPI cannot route yet (Find new models). */
export function gapProblems(ids: string[]): HealthProblem[] {
  return ids.map((id) => ({ key: `gap:${id}`, reason: 'gap' as const, title: `CLIProxyAPI cannot route ${id} yet`, body: 'Open Find new models to update CLIProxyAPI, add the model by hand, or wait.' }));
}

/**
 * The plans the daily check tests with one token (SPEC §9): a sign-in failure
 * (auth_unavailable) in the last day, a ToS refusal, or no successful request
 * in 7 days. `used`: the plans with a recorded call in the last 7 days. Paused
 * and healthy plans spend nothing.
 */
export function suspects(accounts: AccountDto[], open: AccountAlertDto[], now: number, used: Set<string>): AccountDto[] {
  const bad = new Set(open.filter((a) => a.account && (a.reason === 'signin' || a.reason === 'tos') && now - a.since <= 24 * HOUR).map((a) => a.account!));
  return accounts.filter((a) => a.kind === 'subscription' && a.enabled && a.credential && !a.gone && ((a.state === 'error' && errorReason(a) !== 'error') || bad.has(a.id) || !used.has(a.id)));
}

/** Provider API keys that were rejected or ran out of credit. */
export function keyProblems(pools: Array<{ provider: string; name: string; keys: Array<{ label?: string; last4: string; status: string }> }>): HealthProblem[] {
  return pools.flatMap((p) =>
    p.keys
      .filter((k) => k.status === 'rejected' || k.status === 'credit')
      .map((k) => {
        const name = `${p.name} key ${k.label ?? `…${k.last4}`}`;
        return { key: `key:${p.provider}:${k.last4}:${k.status}`, reason: 'key' as const, title: `${name}: ${k.status === 'rejected' ? 'rejected' : 'out of credit'}`, body: k.status === 'rejected' ? 'The provider refused it. Replace it in Settings > Accounts.' : 'Add credit with the provider; the next key takes the calls meanwhile.' };
      }),
  );
}

/** The account-health routine, run in code (engine/create.ts): one line, and a notice when a check failed. */
export async function runHealthRoutine(
  accounts: { checkHealth(): Promise<AccountHealthResult> },
  routine: Pick<Routine, 'name' | 'notify' | 'accountId'>,
  notify: (n: { title: string; body: string; level: 'error' | 'success' }) => void,
): Promise<{ sessionId: string; summary?: string; error?: string }> {
  // the check spends the owner's quota and names the owner's plans
  if (routine.accountId && routine.accountId !== OWNER_ID) return { sessionId: '', error: "The account-health routine is the hub owner's." };
  try {
    const r = await accounts.checkHealth();
    const bad = r.checked.filter((c) => !c.ok);
    const summary = `STATUS: ${bad.length ? 'attention' : 'ok'}\n${r.note ?? `${r.checked.length} checked, ${bad.length} failing, ${r.skipped} healthy and not called.`}${bad.map((c) => `\n${c.label}: ${c.detail ?? 'failed'}`).join('')}`;
    if (routine.notify === 'always') notify({ title: `Routine: ${routine.name}`, body: summary.replace(/^STATUS: \w+\n/, ''), level: 'success' });
    return { sessionId: '', summary };
  } catch (err) {
    const msg = (err as Error)?.message ?? String(err);
    if (routine.notify !== 'never') notify({ title: `Routine failed: ${routine.name}`, body: msg, level: 'error' });
    return { sessionId: '', error: msg };
  }
}

export const KV_HEALTH_ROUTINE = 'accounts.healthRoutine';

/** Make the daily 08:00 account-health routine once. Deleting it is respected: the kv mark stays. */
export function ensureHealthRoutine(routines: Pick<RoutineService, 'list' | 'create'>, kv: HealthStore): void {
  if (kv.get(KV_HEALTH_ROUTINE, false) || routines.list().some((r) => r.builtin === 'account-health')) return;
  routines.create({
    name: 'Account health',
    schedule: '0 8 * * *',
    builtin: 'account-health',
    agent: 'assistant',
    sessionPolicy: 'new',
    notify: 'on_error',
    prompt: 'Built in: the hub checks your plans every morning. Only plans that look broken (an error in the last day, a refusal, or no use for 7 days) get a 1-token test call; healthy ones spend nothing.',
  });
  kv.set(KV_HEALTH_ROUTINE, true);
}

/** "6 ready · 1 limited · 1 needs attention". */
export function summaryOf(accounts: AccountDto[]): { ready: number; limited: number; attention: number } {
  let ready = 0;
  let limited = 0;
  let attention = 0;
  for (const a of accounts) {
    if (!a.enabled) continue;
    if (a.state === 'ready' || a.state === 'unknown') ready++;
    else if (a.state === 'error' || a.gone) attention++;
    else limited++;
  }
  return { ready, limited, attention };
}
