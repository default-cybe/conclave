/**
 * Subscription sign-in through CLIProxyAPI (github.com/router-for-me/CLIProxyAPI,
 * MIT, a separate project). Hub config models.cliproxy.mode:
 *
 *   off       Nothing runs. providers.cliproxy stays as the owner set it.
 *   builtin   The hub downloads the pinned release into <home>/bin, writes
 *             its config under <home>/cliproxy (auth folder 0700), runs it on
 *             127.0.0.1 on a free port with a random management key and
 *             client key from the secrets store, restarts it with backoff
 *             when it dies, stops it with the hub, and stops one a killed
 *             hub left behind.
 *   external  One the owner already runs: its url and a client key, and
 *             optionally its management key for sign-in and accounts.
 *
 * Either way, while it answers, the runtime config layer "cliproxy" holds
 * providers.cliproxy: Claude models over /v1/messages, the rest over
 * /v1/chat/completions, the model list from /v1/models (ids like
 * neu/claude-opus-5-5 are a second account). Ids such as
 * cliproxy/claude-opus-5-5 work the same in both modes.
 *
 * Sign-in goes through its management API, which only the hub reaches: the
 * hub asks for the provider's sign-in address, the browser opens it, the
 * hub polls the status. The provider ends by sending the browser to
 * localhost. On the hub's own computer the hub catches that (catcher.ts);
 * anywhere else the page asks for the address from the browser bar and the
 * hub posts it as redirect_url.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { setFetchGate } from '@conclave/core/providers/http.ts';
import type { EngineApi } from '@conclave/core/engine/api.ts';
import type { CliproxyConfig, ConclaveConfig, ProviderConfig } from '@conclave/core/config/index.ts';
import type {
  ModelDiscovery,
  ModelFinding,
  ModelUpdateConfirm,
  SignInStartDto,
  SignInStatusDto,
  SubscriptionAccountDto,
  SubscriptionAccountState,
  SubscriptionModelGroupDto,
  SubscriptionModelExtra,
  SubscriptionModelExtras,
  SubscriptionProviderDto,
  SubscriptionsMode,
  SubscriptionsSettingsInput,
  SubscriptionsState,
  SubscriptionsStatus,
} from '@conclave/core/client/index.ts';
import { lookupModel } from '@conclave/core/providers/catalog.ts';
import { splitAccount, wirePattern } from '@conclave/core/providers/split.ts';
import { parseRateLimitHeaders } from '@conclave/core/providers/errors.ts';
import { ensureAccounts } from '@conclave/core/accounts/attached.ts';
import { AccountsError, type AccountsService, type CliproxyCredentialFacts } from '@conclave/core/accounts/service.ts';
import { prefixProblem } from '@conclave/core/accounts/prefix.ts';
import { annotateWindow, governing, mergeWindows } from '@conclave/core/accounts/windows.ts';
import { mapClaudeOAuthUsage, mapClaudeProfile } from '@conclave/core/usage/readers/claude-oauth.ts';
import { mapWhamUsage } from '@conclave/core/usage/readers/codex-usage.ts';
import { antigravityProject, mapAntigravityQuota, mapAntigravityUsage } from '@conclave/core/usage/readers/antigravity.ts';
import { mapKiroQuota } from '@conclave/core/usage/readers/kiro.ts';
import { CHATGPT_RESET_WARNING, CREDIT_ID, RESET_LINKS, autoInputs, autoPick, availableResets, consumeCode, parseResetCredits, pendingSettled, redeemFor, type RedeemEntry } from '@conclave/core/accounts/resets.ts';
import type { AccountAlertDto, AccountHealthResult, ResetCredit, ResetsDto } from '@conclave/core/client/accounts.ts';
import { HealthWatch, ensureHealthRoutine, gapProblems, isLimit, isTos, keyProblems, pluginProblems, problemsOf, suspects } from '@conclave/core/accounts/health.ts';
import { providerKeyPools } from '@conclave/core/providers/pooled.ts';
import type { LimitWindow } from '@conclave/core/types.ts';
import { markHubPrivate } from '@conclave/core/machine/private.ts';
import { logger } from '@conclave/core/util/log.ts';
import { HttpError } from '../http';
import { isLoopbackHost } from '../oauth/checks';
import { PidFile, processMatches } from '../remote/pids';
import { catchRedirect, type Catcher, type CatchOptions } from './catcher';
import { cliproxyEnv, cliproxyFiles, ensurePrivateDirs, writeConfig, type CliproxyFiles } from './config';
import { CpaUpdater, SwapGate, WATCH_MS } from './updater';
import { Management, ManagementError, SUBSCRIPTION_PLUGINS, codexModels, listModels, splitPrefixed, type CodexModel, type RawCredential } from './management';
import { RETIRED_ALIASES, hardwareKeyWords, type CyberProgram } from '@conclave/core/providers/access-programs.ts';
import { CATALOG_MS, CLAUDE_SECTION, claudeExtras, codexSection, dropCatalogs, fetchCatalog, modelTemplate, ownerCatalogExtra, readModelExtras, validateModelExtra, withExtras, writeCatalog, writeModelExtras, type Catalog, type CatalogExtra } from './catalog';
import {
  CLIPROXY_REPO,
  PINS,
  ReleaseError,
  compareVersions,
  installRelease,
  installedBinary,
  managedPath,
  readReceipt,
  ensureManagedBinary,
  pluginHostProblem,
  type PluginHost,
  newestPin,
  parseVersion,
  pinFor,
  rollback,
  type BinaryInfo,
  type Pin,
} from './release';
import { CliRunner, RunnerError, defaultSpawn, runHelp, type CliSpawner } from './runner';
import { DISCOVER_MS, KV_DISCOVERY, KV_SNAPSHOT, MAX_PROBES, MAX_RESEARCH, PROBE_BACKOFF_MS, RESEARCH_MODEL, RESEARCH_SYSTEM, classifyProbe, diffSnapshot, parseResearch, researchPrompt, ruleVerdict, searchGithub, settled, type ModelSnapshot } from './discover';

const log = logger('cliproxy');

export const MODES: SubscriptionsMode[] = ['off', 'builtin', 'external'];
/** Secrets store names (values). */
export const MGMT_SECRET = 'cliproxy.managementKey';
export const CLIENT_SECRET = 'cliproxy.clientKey';
export const EXT_KEY_SECRET = 'cliproxy.external.key';
export const EXT_MGMT_SECRET = 'cliproxy.external.managementKey';
const KV_PORT = 'cliproxy.port';
/** Per credential, the models its plan cannot run and until when (index.ts notEntitled). */
const KV_NOT_ON = 'cliproxy.notOn';
/** Credential names whose sign-in lacks the hardware key Daybreak needs (markHardwareKey), with when: until they are signed in again or HARDWARE_KEY_MS passes. */
const KV_HARDWARE_KEY = 'cliproxy.hardwareKey';
/** Credential names the hub disabled in CLIProxyAPI for a long block, with when it ends (syncParked). The owner's own pauses are never here. */
const KV_PARKED = 'cliproxy.parked';
/** A block longer than this is mirrored into CLIProxyAPI as disabled; a shorter one stays with CLIProxyAPI's own cooldown and retries. */
export const PARK_MIN_MS = 15 * 60_000;
/** Per credential, the saved reset use in flight (resets.ts RedeemEntry): written before the call so a retry sends the same redeem id. */
const KV_REDEEM = 'cliproxy.redeem';
/** How long a hardware-key mark holds without a new sign-in: a one-off error lets Daybreak be tried again after a day. */
const HARDWARE_KEY_MS = 24 * 3_600_000;
export const PROVIDER_ID = 'cliproxy';
/** Models that go over the Anthropic Messages wire. */
export const ANTHROPIC_MODELS = ['claude-*', '*/claude-*'];
/** Models that go over the Responses wire (Codex speaks it natively, tool-result images stay inside function_call_output). */
export const RESPONSES_MODELS = ['gpt-*', '*/gpt-*'];
/** Models that go over the native Gemini wire (functionResponse by name, thought signatures kept). Bare ids only. */
export const GEMINI_MODELS = ['gemini-*'];
const DEFAULT_BASE = 'http://127.0.0.1:8317/v1';

/** What each sign-in gives, in words. Anything else the running version or a plugin offers gets its own id as the name. */
export const PROVIDER_INFO: Record<string, { name: string; plan: string; flow: 'redirect' | 'device'; more?: boolean }> = {
  claude: { name: 'Claude', plan: 'Claude Pro or Max', flow: 'redirect' },
  codex: { name: 'ChatGPT', plan: 'ChatGPT Plus or Pro, through Codex', flow: 'redirect' },
  antigravity: { name: 'Google', plan: 'Google AI Pro or Ultra, through Antigravity', flow: 'redirect' },
  xai: { name: 'Grok', plan: 'SuperGrok, through Grok Build', flow: 'device' },
  kimi: { name: 'Kimi', plan: 'Kimi Code plan on kimi.com', flow: 'device' },
  meta: { name: 'Muse', plan: 'Muse Code, with a Meta login', flow: 'device' },
  'kimi-ai': { name: 'Kimi', plan: 'Kimi Code plan on kimi.ai', flow: 'device', more: true },
  devin: { name: 'Devin', plan: 'A Devin account', flow: 'redirect', more: true },
  copilot: { name: 'GitHub Copilot', plan: 'GitHub Copilot subscription', flow: 'device', more: true },
  kiro4cpa: { name: 'Kiro', plan: 'Kiro with AWS Builder ID, through a CLIProxyAPI plugin', flow: 'device', more: true },
  'kiro4cpa-social': { name: 'Kiro', plan: 'Kiro with a Google or GitHub login, through a CLIProxyAPI plugin', flow: 'redirect', more: true },
};

/** Cards that sign in through another provider's plugin; their accounts are listed under that provider. */
export const SIGN_IN_VIA: Record<string, string> = { 'kiro4cpa-social': 'kiro4cpa' };
const withVia = (ids: string[]) => ids.flatMap((id) => [id, ...Object.keys(SIGN_IN_VIA).filter((k) => SIGN_IN_VIA[k] === id)]);

/** Cards for a runtime not started yet; capability comes from the managed host. */
export function subscriptionCards(pin: Pin, installable: boolean): SubscriptionProviderDto[] {
  const ids = [...pin.providers, ...(installable ? Object.keys(SUBSCRIPTION_PLUGINS) : [])];
  return [...new Set(withVia(ids))].map((id) => ({ id, ...PROVIDER_INFO[id], accounts: 0 }));
}

/** Account types CLIProxyAPI lists under another name than the sign-in that made them. */
const ACCOUNT_PROVIDER: Record<string, string> = { anthropic: 'claude', 'gemini-cli': 'antigravity' };

export interface CliproxyOptions extends PluginHost {
  engine: EngineApi;
  fetch?: typeof fetch;
  /** Starts CLIProxyAPI and runs its -h (tests pass a fake). */
  spawn?: CliSpawner;
  /** Pinned releases (tests pin a fake one). */
  pins?: Pin[];
  /** Release download base (tests serve a fake release). */
  releaseBase?: string;
  platform?: string;
  arch?: string;
  /** Members share only this managed binary home, not its config or secrets. */
  binaryHome?: string;
  /** Waits before starting it again after it stopped or failed. */
  backoffMs?: number[];
  readyTimeoutMs?: number;
  /** How often models and accounts are read again while it runs. Default 5 minutes. */
  syncMs?: number;
  /** How often the credentials (quota signals, cooldowns, priorities) are read. Default 60 seconds. */
  credentialsMs?: number;
  /** Each account's plan usage is read every this many ms, picked at random in the range. Default 5 to 10 minutes. */
  usageMs?: [number, number];
  /** How often each account's model list is read. Default 10 minutes. */
  modelsMs?: number;
  /** How often a ChatGPT plan's own model list is read (with its entity tag). Default 1 hour; Refresh models reads it now. */
  ownModelsMs?: number;
  /** Jitter source (tests pin it). */
  random?: () => number;
  /** Listens for the provider's localhost redirect (tests pass their own). */
  catcher?: (opts: CatchOptions) => Catcher | undefined;
  /** Where the official model catalog is read (catalog.ts; tests serve their own). */
  catalogUrls?: string[];
  /** GitHub API root for the release list (tests serve their own). */
  githubApi?: string;
  /** Clock for the update window and the release age (tests pin it). */
  now?: () => number;
  /** Update: wait this long for answers still streaming (10 min), hold new calls this long (15 s), watch this long (30 min). */
  drainMs?: number;
  holdMs?: number;
  watchMs?: number;
  /** Find new models' research call (tests pass a fake; default: RESEARCH_MODEL, no tools). */
  askModel?: (system: string, prompt: string) => Promise<string>;
}

interface SignIn {
  state: string;
  provider: string;
  flow: 'redirect' | 'device';
  url: string;
  userCode?: string;
  expiresAt: number;
  status: SignInStatusDto['status'];
  error?: string;
  account?: SubscriptionAccountDto;
  before: Set<string>;
  catcher?: Catcher;
  callbackHost?: string;
  caught: boolean;
  mgmt: Management;
  /** Who started it, for the audit log. */
  actor: string;
  /** Each credential's last write when it started: one of the same type written since is the one signed in again. */
  stamps: Map<string, number | undefined>;
  done?: number;
}

const mb = (n: number) => (n / (1024 * 1024)).toFixed(0);

/** What the hub knows of one credential besides /credentials: its plan usage, plan and models. */
interface CredState {
  /** From the usage endpoint, with observedAt. */
  windows: LimitWindow[];
  plan?: string;
  planAt?: number;
  /** Its models, each once (credentials/models lists a plan with a prefix twice). */
  models?: Array<{ id: string; name?: string }>;
  modelsAt?: number;
  /** The last failed model list read: Find new models keeps the account's last good snapshot. */
  modelsFailedAt?: number;
  /**
   * Its prefix (the plan's short name), from its model list, or as the hub
   * just wrote it. "" when it has none. CLIProxyAPI's credentials list never
   * says (8.0.32 to 8.0.64 keep it in the auth file only).
   */
  prefix?: string;
  /** The prefix the hub last wrote, and when: it stands until the model list shows it (CLIProxyAPI lists the old ids for a while) or PREFIX_SETTLE_MS pass. */
  wrote?: { prefix: string; at: number };
  /** A ChatGPT plan's own model list (the Codex app's, catalog.ts), hidden ones marked. */
  own?: CodexModel[];
  /** When the plan's own list was last read, and its entity tag (a 304 keeps the list). */
  ownAt?: number;
  ownEtag?: string;
  /** A failed Codex model read, without changing account availability. */
  modelError?: string;
  /** Next usage read. */
  usageNext: number;
  /** Wait after the last 429 from the usage endpoint; doubles up to an hour. */
  backoff: number;
  usageError?: string;
  /** Models this plan cannot run (its plan refused them, or CLIProxyAPI cooled them as not supported here): until when. */
  notOn?: Map<string, number>;
  /** Cooldowns (model and retry time) that were there when it was signed in again: they say nothing about the new sign-in. */
  stale?: Set<string>;
  /** ChatGPT saved resets: the count from wham/usage, the list, the last use, and why the last use failed. */
  resets?: { available?: number; credits?: ResetCredit[]; error?: string; last?: { at: number; code: string; auto?: boolean } };
}

/** Paused by the owner. A plan the hub parked for a limit is limited, not paused: it keeps its models. */
function paused(c: RawCredential, parked: Record<string, number>): boolean {
  return !!c.disabled && !(c.name in parked);
}

/** The models a plan cannot run now (a day-old entry no longer counts). */
function notOnNow(s: CredState | undefined, now = Date.now()): Set<string> {
  return new Set([...(s?.notOn ?? [])].filter(([, until]) => until > now).map(([m]) => m));
}

/**
 * An account's models as the Accounts page and the routing read them:
 * CLIProxyAPI's list (its catalog's names, "GPT 6.0 Astra") with the plan's
 * own names ("GPT-6-Astra"), without what the plan hides (codex-auto-review)
 * or a retiring Daybreak alias.
 */
function planModels(s: CredState): Array<{ id: string; name?: string }> | undefined {
  const own = new Map((s.own ?? []).map((m) => [m.id, m]));
  // a model the plan cannot run is not one it offers: routing, the order and "your Claude plans" leave it out
  const not = notOnNow(s);
  return s.models
    ?.filter((m) => !own.get(m.id)?.hidden && !RETIRED_ALIASES[m.id] && !not.has(m.id))
    .map((m) => (own.get(m.id)?.name ? { ...m, name: own.get(m.id)!.name } : m));
}

/** The Daybreak programs a plan is approved for: its own list has their alias. */
function daybreakOf(s: CredState | undefined): CyberProgram[] {
  return [...new Set((s?.own ?? []).filter((m) => !m.hidden && RETIRED_ALIASES[m.id]).map((m) => RETIRED_ALIASES[m.id].cyber))];
}

/** The plan's usage endpoint per credential type. */
const USAGE_KIND: Record<string, 'claude-usage' | 'codex-usage' | 'antigravity-usage'> = { claude: 'claude-usage', anthropic: 'claude-usage', codex: 'codex-usage', antigravity: 'antigravity-usage' };
/**
 * Credential types whose plugin reads the plan's usage itself (management.ts pluginQuota), by plugin id.
 * Copilot is not here: its plugin (0.1.1) has no quota provider, and api-call cannot put its GitHub token
 * in (CLIProxyAPI's $TOKEN$ reads access_token, the plugin keeps github_access_token), so it shows "Usage not reported".
 */
const QUOTA_PLUGIN: Record<string, string> = { kiro4cpa: SUBSCRIPTION_PLUGINS.kiro4cpa.id };
const DAY_MS = 86_400_000;
/** How long a short name the hub wrote outlasts a model list that does not show it yet. */
const PREFIX_SETTLE_MS = 5 * 60_000;
/** How long a model a plan refused stays greyed out, unless Refresh models asks again. */
const REFUSED_MS = DAY_MS;
/** CLIProxyAPI's reasons for a model cooldown on one credential that mean the plan cannot run the model (sdk/cliproxy/auth/cooldown_view.go): a 404 or its model-support check. */
const NOT_ON_PLAN = new Set(['model_not_supported', 'not_found']);
const STATUS_WORDS: Record<string, string> = { error: 'Failing', refreshing: 'Refreshing its sign-in', pending: 'Waiting to sign in' };

/** "http://host:8317/v1/" -> "http://host:8317". Undefined for anything that is not a plain http(s) base. */
export function cleanRoot(v: unknown): string | undefined {
  if (typeof v !== 'string' || !v.trim()) return undefined;
  let u = v.trim();
  if (!/^[a-z]+:\/\//i.test(u)) u = `http://${u}`;
  try {
    const p = new URL(u);
    if (p.protocol !== 'http:' && p.protocol !== 'https:') return undefined;
    if (p.search || p.hash || p.username || p.password) return undefined;
    const path = p.pathname.replace(/\/+$/, '').replace(/\/v1$/, '');
    return `${p.protocol}//${p.host}${path}`;
  } catch {
    return undefined;
  }
}

/** The redirect_uri inside a provider's sign-in address. */
function redirectOf(authUrl: string): URL | undefined {
  try {
    const r = new URL(authUrl).searchParams.get('redirect_uri');
    if (!r) return undefined;
    const u = new URL(r);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The address pasted from the browser bar after the provider's localhost
 * redirect did not load. Browsers hide the http:// part, so it may be
 * missing. It must point at localhost and carry code or error.
 */
export function pastedCallback(raw: unknown, state: string | undefined): string {
  if (typeof raw !== 'string' || !raw.trim()) throw new HttpError(400, 'Paste the address from the browser bar.');
  const text = raw.trim();
  if (text.length > 8192) throw new HttpError(400, 'That is longer than any sign-in address. Copy the address from the browser bar again.');
  let u: URL;
  try {
    u = new URL(/^[a-z]+:\/\//i.test(text) ? text : `http://${text}`);
  } catch {
    throw new HttpError(400, 'That is not an address. Copy the whole address from the browser bar, starting with localhost.');
  }
  if (!isLoopbackHost(u.hostname)) throw new HttpError(400, `That address goes to ${u.hostname}. Paste the one that starts with localhost, from the tab that did not load.`);
  const code = u.searchParams.get('code');
  const error = u.searchParams.get('error') ?? u.searchParams.get('error_description');
  if (!code && !error) throw new HttpError(400, 'That address has no sign-in code in it. Paste the address of the page that did not load, after the provider sent you back.');
  const s = u.searchParams.get('state');
  if (s && state && s !== state) throw new HttpError(400, 'That address belongs to another sign-in. Start again and paste the address from that tab.');
  return u.toString();
}

function freePort(want?: number): Promise<number | undefined> {
  return new Promise((resolve) => {
    try {
      const l = Bun.listen({ hostname: '127.0.0.1', port: want ?? 0, socket: { data() {} } });
      const port = l.port;
      l.stop(true);
      resolve(port);
    } catch {
      resolve(undefined);
    }
  });
}

export class CliproxyManager {
  private attached = false;
  private closing = false;
  private state: SubscriptionsState = 'off';
  private since = Date.now();
  private detail?: string;
  private error?: string;
  private applied?: string;
  private appliedMode?: SubscriptionsMode;
  private gen = 0;
  private runner?: CliRunner;
  /** The start in progress. A restart waits for it to give up first. */
  private startRun?: Promise<void>;
  private port?: number;
  private binary?: BinaryInfo;
  private version?: string;
  private restartTimer?: ReturnType<typeof setTimeout>;
  /** A member's restart on the owner's new program: one at a time, and its retry while answers stream. */
  private programRun: Promise<void> = Promise.resolve();
  private programRetry?: ReturnType<typeof setTimeout>;
  private restartAttempt = 0;
  private startedAt = 0;
  private syncTimer?: ReturnType<typeof setInterval>;
  private mgmt?: Management;
  private mgmtNote?: string;
  private root?: string;
  private accounts: SubscriptionAccountDto[] = [];
  private modelIds: Array<{ id: string; ownedBy?: string }> = [];
  private plugins: Array<{ id: string; name: string; version?: string }> = [];
  private signIns = new Map<string, SignIn>();
  private pids?: PidFile;
  private offConfig?: () => void;
  private configQueued = false;
  private lastEvent = '';
  private lastFailure?: string;
  private updating = false;
  private lastProgress = 0;
  /** The credentials as last read, with their signals and cooldowns. */
  private raw: RawCredential[] = [];
  private credAt?: number;
  private creds = new Map<string, CredState>();
  private credTimer?: ReturnType<typeof setInterval>;
  private hitTimer?: ReturnType<typeof setTimeout>;
  private usageRun?: Promise<void>;
  private priorityRun?: Promise<void>;
  private parkRun?: Promise<void>;
  private parkQueue: Promise<unknown> = Promise.resolve();
  /** A park was lifted: the next credentials read re-reads those plans' models now. */
  private lifted = false;
  /** A saved reset being used: one at a time. */
  private resetRun?: Promise<string>;
  /** When the hub last used a saved reset by itself: everything is read again after it before another. */
  private autoAt = 0;
  /** The model catalog the hub gave its own CLIProxyAPI (catalog.ts): the official one it read, the file, what it added. */
  private catalog: { base?: Catalog; baseAt?: number; path?: string; added: Set<string>; failedAt?: number } = { added: new Set() };
  /** Models a plan refused (id as called, prefixed for one plan): why, and until when the pickers grey them out. */
  private refused = new Map<string, { reason: string; until: number }>();
  /** What every plan could not run at the last credentials read: a change applies the provider again. */
  private notOnSig = '';
  /** Bare ids a plan refused while several plans list them: which one the next credentials read must say, else every plan greys them out. */
  private pendingBare = new Map<string, { reason: string; at: number }>();
  /** Credentials marked as needing a hardware-key sign-in for Daybreak (kv KV_HARDWARE_KEY), read on first use. */
  private keyMarks?: Map<string, number>;
  private catalogRun?: Promise<void>;
  private offAccounts: Array<() => void> = [];
  readonly files: CliproxyFiles;
  /** Accounts and their order (core/src/accounts): this manager feeds it the credentials. */
  readonly accountService: AccountsService;

  /** Unhooks Refresh models (engine.onRefreshModels). */
  private offRefresh?: () => void;
  /** The owner's CLIProxyAPI updates itself (updater.ts); a member's runs the owner's program. */
  readonly updater?: CpaUpdater;
  /** Provider calls to it: counted, held during a swap, failures watched after one. */
  readonly gate = new SwapGate(
    () => (this.opts.now ?? Date.now)(),
    () => {
      if (this.gate.failing() && !this.updating) void this.rollbackNow('hub', 'More CLIProxyAPI calls failed after the update than before it.').catch(() => undefined);
    },
  );
  private watchTimer?: ReturnType<typeof setTimeout>;
  private autoRun = false;
  private healthWatch?: HealthWatch;
  /** Plans a ToS refusal is being paused for now. */
  private readonly pausing = new Set<string>();
  /** When each plugin's update to its pin was last tried (updatePlugins). */
  private readonly pluginTried = new Map<string, number>();
  /** Restarts the members' CLIProxyAPI on the program now installed, one at a time (app.ts: MemberPlansManager.restartAll). */
  restartMembers?: () => Promise<void>;

  constructor(private readonly opts: CliproxyOptions) {
    this.files = cliproxyFiles(opts.engine.config.paths.home);
    this.accountService = ensureAccounts(opts.engine);
    if (!opts.binaryHome)
      this.updater = new CpaUpdater({ file: join(this.files.dir, 'update.json'), known: this.pins, api: opts.githubApi, base: opts.releaseBase, fetch: opts.fetch, platform: opts.platform, arch: opts.arch, glibcVersion: opts.glibcVersion, now: opts.now });
    // Refresh models (Settings, Subscriptions): the shared list and each account's own list, now
    this.offRefresh = opts.engine.onRefreshModels?.(() => this.readModels());
  }

  /**
   * Read the models again now: /v1/models, then each signed in account's own
   * list (credentials/models), so a model an account offers before
   * CLIProxyAPI's shared list has it (a new model on a ChatGPT plan) shows in
   * the picker. Nothing when CLIProxyAPI is off or not answering: the last
   * lists stay.
   */
  async readModels(): Promise<void> {
    if (this.mode() === 'off' || !this.root || this.state !== 'on') return;
    await this.syncModels();
    if (this.mgmt) await this.refreshModels(true);
    this.applyProvider();
    this.publish();
  }

  private get engine(): EngineApi {
    return this.opts.engine;
  }

  private get pins(): Pin[] {
    return this.opts.pins ?? PINS;
  }

  private get f(): typeof fetch {
    return this.opts.fetch ?? fetch;
  }

  private get spawn(): CliSpawner {
    return this.opts.spawn ?? defaultSpawn;
  }

  private cfg(): CliproxyConfig {
    return this.engine.config.get().models?.cliproxy ?? {};
  }

  /** The config that decides what runs: the reset switch restarts nothing. */
  private runCfg(): CliproxyConfig {
    const { autoResets: _, ...rest } = this.cfg();
    return rest;
  }

  mode(): SubscriptionsMode {
    const m = this.cfg().mode;
    return m && MODES.includes(m) ? m : 'off';
  }

  private secret(name: string): string | undefined {
    return this.engine.config.expand(`\${secret:${name}}`) || undefined;
  }

  private audit(action: string, detail: string, actor = 'hub'): void {
    try {
      this.engine.repos.audit.add({ actor, action, detail });
    } catch {
      /* auditing must not break sign-in */
    }
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  /** Called once the hub listens: stop what a killed hub left behind, then start what the config asks for. */
  attach(): void {
    if (this.attached) return;
    this.attached = true;
    markHubPrivate(this.files.dir);
    this.pids = new PidFile(this.files.pids);
    // a hub that was killed leaves its CLIProxyAPI running; stop it (only one started with this hub's config)
    if (existsSync(this.files.pids)) {
      const config = this.files.config;
      const stale = this.pids.reap({ isOurs: (pid) => processMatches(pid, (cmd) => cmd.includes(config)) });
      if (stale.length) log.info(`stopped ${stale.length} CLIProxyAPI left by an earlier run (pid ${stale.join(', ')})`);
    }
    this.recover();
    this.offConfig = this.engine.config.onChange(() => this.onConfig());
    this.syncTimer = setInterval(() => void this.tick(), this.opts.syncMs ?? 300_000);
    (this.syncTimer as { unref?: () => void }).unref?.();
    // the credentials every minute: last seen limit headers, cooldowns, priorities; plan usage when due
    this.credTimer = setInterval(() => void this.credTick(), this.opts.credentialsMs ?? 60_000);
    (this.credTimer as { unref?: () => void }).unref?.();
    // a 429 on the gateway: read again now, so the next call goes to an account that has room
    this.offAccounts.push(this.accountService.onLimitHit(() => this.soon()));
    // a plan refused one model: grey it out in the pickers with the reason, until Refresh models or a day passes
    this.offAccounts.push(
      this.accountService.onModelRefused((provider, model, reason, account) => {
        if (provider !== PROVIDER_ID) return;
        // one plan refused it (a prefixed id, a pinned call): only that plan stops offering it
        const cred = account ? this.accountService.credentialOf(account)?.name : undefined;
        if (cred) return void this.notEntitled(cred, splitAccount(model).model);
        // a bare id several plans list: CLIProxyAPI's cooldown names the plan that refused it (learnNotOn), read soon
        const listers = this.raw.filter((c) => !c.disabled && this.creds.get(c.name)?.models?.some((m) => m.id === model) && !notOnNow(this.creds.get(c.name)).has(model));
        if (!model.includes('/') && listers.length > 1) {
          log.warn(`${PROVIDER_ID}/${model}: ${reason}; reading which plan refused it`);
          this.pendingBare.set(model, { reason, at: Date.now() });
          this.soon();
          return;
        }
        this.refused.set(model, { reason, until: Date.now() + REFUSED_MS });
        log.warn(`${PROVIDER_ID}/${model}: ${reason}; the pickers show it as unavailable`);
        this.applyProvider();
      }),
    );
    // Daybreak failed for want of the account's hardware key: mark the plan, so Daybreak skips it until it is signed in again
    this.offAccounts.push(
      this.accountService.onHardwareKey((account) => {
        const cred = this.accountService.credentialOf(account)?.name;
        // the name the owner gave the plan, as the chat's error says it
        if (cred) this.markHardwareKey(cred, this.accountService.account(account)?.label);
      }),
    );
    // the owner changed the order: write the priorities
    this.offAccounts.push(this.accountService.onChange(() => void this.syncPriorities()));
    // the window starter reads an account around a reset (core/src/accounts/starter.ts)
    this.accountService.setReader((id, o) => this.readAccount(id, o));
    this.offAccounts.push(() => this.accountService.setReader(undefined));
    // the daily account-health routine (08:00) tests suspect plans only; the owner's hub makes it once
    if (this.updater) {
      this.accountService.setHealthCheck(() => this.healthCheck());
      this.offAccounts.push(() => this.accountService.setHealthCheck(undefined));
      try {
        ensureHealthRoutine(this.engine.routines, this.engine.repos.kv);
      } catch (err) {
        log.warn(`could not make the account-health routine: ${(err as Error).message}`);
      }
    }
    this.reconcile();
  }

  /** True while a sign-in is still waiting; ended ones stay in signIns two minutes for polling only. */
  hasSignIns(): boolean {
    for (const s of this.signIns.values()) if (s.status === 'wait') return true;
    return false;
  }

  /** The hub is shutting down: stop CLIProxyAPI and every sign-in listener. */
  async close(): Promise<void> {
    this.offRefresh?.();
    this.offRefresh = undefined;
    this.closing = true;
    this.gen++;
    this.offConfig?.();
    for (const off of this.offAccounts) off();
    if (this.restartTimer) clearTimeout(this.restartTimer);
    if (this.programRetry) clearTimeout(this.programRetry);
    if (this.syncTimer) clearInterval(this.syncTimer);
    if (this.credTimer) clearInterval(this.credTimer);
    if (this.hitTimer) clearTimeout(this.hitTimer);
    if (this.watchTimer) clearTimeout(this.watchTimer);
    if (this.root) setFetchGate(this.root, undefined);
    for (const s of this.signIns.values()) s.catcher?.stop();
    this.signIns.clear();
    await this.stopRunner();
  }

  private onConfig(): void {
    if (this.configQueued || this.closing) return;
    this.configQueued = true;
    queueMicrotask(() => {
      this.configQueued = false;
      if (JSON.stringify(this.runCfg()) !== this.applied) this.reconcile();
      // the reset switch changes only what the rows say
      else this.feedAccounts();
    });
  }

  /** Make what runs match models.cliproxy. A mode change from the config file is audited here; the route audits its own. */
  private reconcile(fromRoute = false): Promise<void> | undefined {
    if (!this.attached || this.closing) return;
    const cfg = this.cfg();
    const key = JSON.stringify(this.runCfg());
    const before = this.applied ? (JSON.parse(this.applied) as CliproxyConfig) : undefined;
    const mode = this.mode();
    const changed = this.appliedMode !== undefined && this.appliedMode !== mode;
    this.applied = key;
    this.appliedMode = mode;
    if (changed && !fromRoute) this.audit('subscriptions.mode', mode);
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = undefined;
    this.restartAttempt = 0;
    if (mode !== 'builtin') {
      this.gen++;
      void this.stopRunner();
    }
    if (mode === 'off') {
      this.root = undefined;
      this.mgmt = undefined;
      this.mgmtNote = undefined;
      this.accounts = [];
      this.modelIds = [];
      this.plugins = [];
      this.version = undefined;
      this.raw = [];
      this.creds.clear();
      this.accountService.setCliproxy(undefined);
      this.endSignIns();
      this.engine.config.setRuntime({}, PROVIDER_ID);
      this.setState('off');
      return;
    }
    if (mode === 'builtin') {
      const busy = !!this.runner || !!this.startRun;
      const restart = busy && (before?.binary !== cfg.binary || before?.port !== cfg.port || before?.mode !== 'builtin');
      if (restart) {
        this.gen++;
        // a start in progress gives up on the old gen; starting before it has would find it busy and do nothing
        void Promise.all([this.stopRunner(), this.startRun]).then(() => (this.runner ? undefined : this.start()));
      } else if (!busy) void this.start();
      else this.publish();
      return;
    }
    // external
    this.endSignIns();
    this.binary = undefined;
    return this.connectExternal(++this.gen);
  }

  private setState(state: SubscriptionsState, detail?: string, error?: string): void {
    if (state !== this.state) this.since = Date.now();
    this.state = state;
    this.detail = detail;
    this.error = error;
    this.publish();
  }

  private publish(): void {
    if (this.closing) return;
    const st = this.status();
    const { since: _since, ...rest } = st;
    const key = JSON.stringify(rest);
    if (key === this.lastEvent) return;
    this.lastEvent = key;
    this.engine.bus.emit({ type: 'subscriptions.updated', status: st });
  }

  private nextBackoff(): number {
    const steps = this.opts.backoffMs ?? [1_000, 2_000, 5_000, 15_000, 30_000, 60_000, 120_000, 300_000];
    const ms = steps[Math.min(this.restartAttempt, steps.length - 1)];
    this.restartAttempt++;
    return ms;
  }

  private schedule(fn: () => void, ms: number): void {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = undefined;
      if (!this.closing) fn();
    }, ms);
    (this.restartTimer as { unref?: () => void }).unref?.();
  }

  // -------------------------------------------------------------------------
  // builtin
  // -------------------------------------------------------------------------

  /** The two keys, made on first use and kept in the secrets store. */
  private keys(): { mgmt: string; client: string } {
    let mgmt = this.secret(MGMT_SECRET);
    if (!mgmt) {
      mgmt = randomBytes(32).toString('base64url');
      this.engine.config.setSecret('values', MGMT_SECRET, mgmt);
    }
    let client = this.secret(CLIENT_SECRET);
    if (!client) {
      client = `cpk-${randomBytes(24).toString('base64url')}`;
      this.engine.config.setSecret('values', CLIENT_SECRET, client);
    }
    return { mgmt, client };
  }

  private env(): Record<string, string> {
    return cliproxyEnv(process.env, this.files.dir);
  }

  /** `<bin> -h` prints the version line first. */
  private async probe(path: string): Promise<string | undefined> {
    ensurePrivateDirs(this.files);
    const r = await runHelp(this.spawn, path, this.env(), this.files.dir).catch(() => undefined);
    return r ? parseVersion(r.out) : undefined;
  }

  /** models.cliproxy.binary, else the copy in <home>/bin, else download the pinned release. */
  private async ensureBinary(gen: number): Promise<BinaryInfo> {
    const override = this.cfg().binary;
    if (override) {
      if (!existsSync(override)) throw new ReleaseError(`models.cliproxy.binary points at ${override}, which does not exist. Fix the path or remove the setting to let the hub download CLIProxyAPI.`);
      const version = await this.probe(override);
      if (!version) throw new ReleaseError(`${override} does not start as CLIProxyAPI (\`-h\` printed no version). Fix models.cliproxy.binary.`);
      return { path: override, version, managed: false, verified: false };
    }
    const home = this.opts.binaryHome ?? this.engine.config.paths.home;
    const pin = newestPin(this.pins);
    return ensureManagedBinary({
      home,
      pin,
      base: this.opts.releaseBase,
      fetch: this.opts.fetch,
      platform: this.opts.platform,
      arch: this.opts.arch,
      glibcVersion: this.opts.glibcVersion,
      probe: (p) => this.probe(p),
      onProgress: (done, total) => {
        const now = Date.now();
        if (gen !== this.gen || (now - this.lastProgress < 400 && done !== total)) return;
        this.lastProgress = now;
        this.setState('installing', total ? `Downloading CLIProxyAPI ${pin.version}, ${mb(done)} of ${mb(total)} MB` : `Downloading CLIProxyAPI ${pin.version}, ${mb(done)} MB`);
      },
    });
  }

  private async pickPort(): Promise<number> {
    const fixed = this.cfg().port;
    if (fixed) return fixed;
    let last: number | undefined;
    try {
      last = this.engine.repos.kv.get<number | null>(KV_PORT, null) ?? undefined;
    } catch {
      /* no kv */
    }
    if (last && (await freePort(last))) return last;
    const any = await freePort();
    if (!any) throw new RunnerError('No free port on 127.0.0.1 for CLIProxyAPI.');
    return any;
  }

  /** Install if needed, write the config, start it, wait until it answers. Throws; no retries. */
  private async launch(gen: number): Promise<void> {
    const keys = this.keys();
    if (this.state !== 'installing') this.setState('starting', this.binary ? 'Starting CLIProxyAPI' : 'Getting CLIProxyAPI ready');
    const bin = await this.ensureBinary(gen);
    if (gen !== this.gen || this.closing) return;
    this.binary = bin;
    this.setState('starting', `Starting CLIProxyAPI ${bin.version ?? ''}`.trim());
    const port = await this.pickPort();
    if (gen !== this.gen || this.closing) return;
    // the management key never sits in a file: CLIProxyAPI reads its bcrypt hash
    const managementHash = await Bun.password.hash(keys.mgmt, { algorithm: 'bcrypt', cost: 10 });
    // close() may have run (and its folder been removed) during the awaits: write nothing, start nothing
    if (gen !== this.gen || this.closing) return;
    writeConfig(this.files, { port, managementHash, clientKey: keys.client, authDir: this.files.auth, pluginsEnabled: !bin.receipt?.asset.includes('_no-plugin') });
    // the config starts on CLIProxyAPI's own catalog; the plans' own models go in again once they are read
    this.catalog.path = undefined;
    this.catalog.added.clear();
    dropCatalogs(this.files.dir);
    const runner = new CliRunner({
      bin: bin.path,
      args: ['-config', this.files.config],
      env: this.env(),
      cwd: this.files.dir,
      port,
      spawn: this.opts.spawn,
      readyTimeoutMs: this.opts.readyTimeoutMs,
      secrets: () => [keys.mgmt, keys.client],
      onWarning: (line) => log.warn(line),
      pids: this.pids,
    });
    this.runner = runner;
    try {
      await runner.start();
    } catch (err) {
      if (this.runner === runner) this.runner = undefined;
      throw err;
    }
    if (gen !== this.gen || this.closing) {
      if (this.runner === runner) this.runner = undefined;
      await runner.stop();
      return;
    }
    runner.events.onExit = (_code, why) => this.onExit(runner, why);
    this.port = port;
    try {
      this.engine.repos.kv.set(KV_PORT, port);
    } catch {
      /* no kv */
    }
    if (this.root) setFetchGate(this.root, undefined);
    this.root = `http://127.0.0.1:${port}`;
    // a member's too: its restart on a new program waits for its answers in flight (restartProgram)
    setFetchGate(this.root, this.gate.fetch);
    this.mgmt = new Management(this.root, keys.mgmt, this.f);
    this.mgmtNote = undefined;
    this.startedAt = Date.now();
    this.version = bin.version;
    this.applyProvider();
    await this.sync();
    if (gen !== this.gen) return;
    this.lastFailure = undefined;
    log.info(`CLIProxyAPI ${bin.version ?? ''} on 127.0.0.1:${port}`);
    this.setState('on');
  }

  /** Start with retries: a failed start waits (backoff) and tries again. One at a time. */
  private start(): Promise<void> {
    if (this.startRun || this.closing || this.mode() !== 'builtin') return Promise.resolve();
    const run = this.startOnce(++this.gen).finally(() => {
      if (this.startRun === run) this.startRun = undefined;
    });
    this.startRun = run;
    return run;
  }

  private async startOnce(gen: number): Promise<void> {
    try {
      await this.launch(gen);
    } catch (err) {
      if (gen !== this.gen || this.closing) return;
      const msg = (err as Error).message || String(err);
      if (msg !== this.lastFailure) {
        this.lastFailure = msg;
        log.warn(`CLIProxyAPI did not start: ${msg}`);
        this.audit('subscriptions.error', msg);
      }
      // a bad download or a wrong path will not fix itself by waiting a few seconds, but GitHub and ports can
      const permanent = err instanceof ReleaseError && !/download|GitHub|Try again|checksums file/i.test(msg);
      if (permanent) this.setState('error', undefined, msg);
      else {
        const wait = this.nextBackoff();
        this.setState('error', `Trying again in ${Math.max(1, Math.round(wait / 1000))} seconds.`, msg);
        this.schedule(() => {
          if (this.mode() === 'builtin' && !this.runner) void this.start();
        }, wait);
      }
    }
  }

  /** It died: say so and start it again after a backoff. */
  private onExit(runner: CliRunner, why: string): void {
    if (this.runner !== runner || this.closing || this.updating) return;
    this.runner = undefined;
    if (Date.now() - this.startedAt > 120_000) this.restartAttempt = 0;
    const wait = this.nextBackoff();
    log.warn(`CLIProxyAPI stopped (${why}); starting it again in ${Math.round(wait / 1000)}s`);
    this.audit('subscriptions.stopped', `CLIProxyAPI stopped (${why})`);
    this.setState('starting', `CLIProxyAPI stopped (${why}). Starting it again.`);
    this.schedule(() => {
      if (this.mode() === 'builtin' && !this.runner) void this.start();
    }, wait);
  }

  /** A member's: the owner's program changed (an update passed its watch, or went back). Start again on it, one restart at a time. */
  restartProgram(): Promise<void> {
    const run = this.programRun.then(() => this.doRestartProgram());
    this.programRun = run.catch(() => undefined);
    return run;
  }

  private async doRestartProgram(): Promise<void> {
    if (this.programRetry) clearTimeout(this.programRetry);
    this.programRetry = undefined;
    if (!this.attached || this.closing || this.mode() !== 'builtin' || this.cfg().binary) return;
    // as the owner's update: answers still streaming finish first; a busy one waits and tries again, the other members go on
    if (!(await this.gate.drain(this.opts.drainMs ?? 600_000))) {
      log.warn(`a member's CLIProxyAPI waits to restart: ${this.gate.active} still running`);
      this.programRetry = setTimeout(() => void this.restartProgram().catch((err) => log.warn(`a member's CLIProxyAPI did not restart: ${(err as Error).message}`)), 1_000);
      (this.programRetry as { unref?: () => void }).unref?.();
      return;
    }
    // new calls wait for the restart
    this.gate.hold(this.opts.holdMs ?? 15_000);
    try {
      this.gen++;
      await Promise.all([this.stopRunner(), this.startRun]);
      this.binary = undefined;
      await this.start();
    } finally {
      this.gate.release();
    }
  }

  private async stopRunner(): Promise<void> {
    const r = this.runner;
    this.runner = undefined;
    if (r) await r.stop().catch(() => undefined);
  }

  // -------------------------------------------------------------------------
  // external
  // -------------------------------------------------------------------------

  /** The client key for external mode: models.cliproxy.key, else the key providers.cliproxy already had. */
  private externalKey(): string | undefined {
    const k = this.cfg().key;
    if (k) return this.engine.config.expand(k) || undefined;
    const user = this.engine.config.getUser().providers?.[PROVIDER_ID];
    if (user?.apiKey) return this.engine.config.expand(user.apiKey) || undefined;
    return this.engine.config.secretNames().providers.includes(PROVIDER_ID) || process.env.CLIPROXY_API_KEY ? this.engine.config.apiKey(PROVIDER_ID) : undefined;
  }

  private async connectExternal(gen: number): Promise<void> {
    const cfg = this.cfg();
    const root = cleanRoot(cfg.url);
    if (!root) {
      this.root = undefined;
      this.engine.config.setRuntime({}, PROVIDER_ID);
      this.setState('error', undefined, 'Add the address of your CLIProxyAPI, for example http://192.168.1.10:8317.');
      return;
    }
    const key = this.externalKey();
    if (!key) {
      this.setState('error', undefined, 'Add a client key: one of access.api-keys in its config.yaml.');
      return;
    }
    this.root = root;
    if (this.state !== 'on') this.setState('starting', `Reaching ${root}`);
    try {
      const models = await listModels(root, key, this.f);
      if (gen !== this.gen) return;
      this.modelIds = models;
      const mk = cfg.managementKey ? this.engine.config.expand(cfg.managementKey) : '';
      this.mgmt = mk ? new Management(root, mk, this.f) : undefined;
      this.mgmtNote = mk ? undefined : 'Add its management key to sign in and see the accounts from here. Models work without it.';
      if (this.mgmt) {
        try {
          await this.mgmt.detect();
        } catch (err) {
          this.mgmtNote = (err as Error).message;
          this.mgmt = undefined;
        }
      }
      if (gen !== this.gen) return;
      this.applyProvider();
      await this.syncAccounts();
      await this.refreshModels();
      await this.refreshUsage();
      await this.syncPriorities();
      this.version = this.mgmt?.version ?? this.version;
      this.restartAttempt = 0;
      this.lastFailure = undefined;
      this.setState('on');
    } catch (err) {
      if (gen !== this.gen || this.closing) return;
      const msg = (err as Error).message;
      if (msg !== this.lastFailure) {
        this.lastFailure = msg;
        log.warn(`CLIProxyAPI at ${root}: ${msg}`);
        this.audit('subscriptions.error', `${root}: ${msg}`);
      }
      // keep the provider with the models it had, so refs resolve and say what failed
      this.applyProvider();
      const wait = this.nextBackoff();
      this.setState('error', `Trying again in ${Math.max(1, Math.round(wait / 1000))} seconds.`, msg);
      this.schedule(() => {
        if (this.mode() === 'external' && gen === this.gen) void this.connectExternal(gen);
      }, wait);
    }
  }

  // -------------------------------------------------------------------------
  // Provider entry, models, accounts
  // -------------------------------------------------------------------------

  /** providers.cliproxy in the runtime layer, pointing at what runs now. */
  private applyProvider(): void {
    const mode = this.mode();
    if (mode === 'off' || !this.root) {
      this.engine.config.setRuntime({}, PROVIDER_ID);
      return;
    }
    const entry: ProviderConfig = {
      type: 'openai',
      baseUrl: `${this.root}/v1`,
      enabled: true,
      models: this.allModels().map((m) => m.id),
      ...(Object.keys(this.planMeta()).length ? { modelMeta: this.planMeta() } : {}),
      anthropicWire: { baseUrl: this.root, models: ANTHROPIC_MODELS },
      geminiWire: { baseUrl: this.root, models: GEMINI_MODELS },
      responsesWire: { models: RESPONSES_MODELS },
      responsesApi: false,
      // signed in plans: no per-token price, limits grouped under one id
      subscription: PROVIDER_ID,
      // one id per Conclave session: CLIProxyAPI's session affinity keeps it on one account, so its prompt cache holds
      sessionHeader: 'X-Session-ID',
      // the Codex backend routes its prompt cache by prompt_cache_key; X-Session-ID is not forwarded and stops CLIProxyAPI deriving one
      promptCacheKey: true,
    };
    if (mode === 'builtin') entry.apiKey = `\${secret:${CLIENT_SECRET}}`;
    else if (this.cfg().key) entry.apiKey = this.cfg().key;
    this.engine.config.setRuntime({ providers: { [PROVIDER_ID]: entry } } as Partial<ConclaveConfig>, PROVIDER_ID);
  }

  /**
   * The models to offer: /v1/models, then what each account's own list adds
   * (with the account's prefix when it has one), each id once. An account can
   * offer a model before CLIProxyAPI's shared list knows it.
   */
  private allModels(): Array<{ id: string; ownedBy?: string }> {
    // what a ChatGPT plan hides from the Codex app (gpt-reserve, codex-auto-review) and the retiring Daybreak aliases are not offered
    const hidden = new Set<string>(Object.keys(RETIRED_ALIASES));
    for (const s of this.creds.values()) for (const m of s.own ?? []) if (m.hidden) hidden.add(m.id);
    const out = this.modelIds.filter((m) => !hidden.has(splitAccount(m.id).model));
    const seen = new Set(out.map((m) => m.id));
    const parked = this.parked();
    for (const c of this.raw) {
      if (paused(c, parked)) continue;
      const prefix = this.prefixOf(c);
      // what this plan hides, not what another plan (one of the same email) hides; every plan's until its own list is read
      const ownList = this.creds.get(c.name)?.own;
      const hides = ownList ? new Set(ownList.filter((m) => m.hidden).map((m) => m.id)) : hidden;
      for (const m of this.creds.get(c.name)?.models ?? []) {
        const bare = splitAccount(m.id).model;
        if (hides.has(bare) || RETIRED_ALIASES[bare]) continue;
        const id = prefix && !m.id.includes('/') ? `${prefix}/${m.id}` : m.id;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({ id });
      }
      // a plan approved for Daybreak lists its alias: a "Daybreak Blue" row on that plan, which runs a named model with the program (registry.resolve)
      // shortcut: a plan without a prefix gets the bare alias, so CLIProxyAPI may pick another plan; marking it "Use when a model refuses" names it
      for (const m of this.creds.get(c.name)?.own ?? []) {
        if (m.hidden || !RETIRED_ALIASES[m.id]) continue;
        const id = prefix ? `${prefix}/${m.id}` : m.id;
        if (!seen.has(id)) (seen.add(id), out.push({ id }));
      }
    }
    return out;
  }

  /** What the ChatGPT plans say of their models (ProviderConfig.modelMeta): name, Effort levels, default. The first plan that lists one speaks for it. */
  private planMeta(): NonNullable<ProviderConfig['modelMeta']> {
    const out: NonNullable<ProviderConfig['modelMeta']> = {};
    const now = Date.now();
    for (const [id, r] of this.refused) {
      if (r.until > now) out[id] = { unavailable: r.reason };
      else this.refused.delete(id);
    }
    // a model one plan cannot run: its row on that plan waits in Not available; the bare id too once no plan that lists it can
    const listers = new Map<string, RawCredential[]>();
    const parked = this.parked();
    for (const c of this.raw) {
      if (paused(c, parked)) continue;
      for (const m of this.creds.get(c.name)?.models ?? []) if (!m.id.includes('/')) listers.set(m.id, [...(listers.get(m.id) ?? []), c]);
    }
    for (const [model, creds] of listers) {
      const not = creds.filter((c) => notOnNow(this.creds.get(c.name), now).has(model));
      for (const c of not) {
        const prefix = this.prefixOf(c);
        if (prefix) out[`${prefix}/${model}`] = { ...out[`${prefix}/${model}`], unavailable: `Not on the ${prefix} plan` };
      }
      if (not.length && not.length === creds.length && !out[model]?.unavailable) out[model] = { ...out[model], unavailable: not.length === 1 ? `Not on the ${this.planName(not[0])} plan` : 'Not on any of your plans' };
    }
    for (const c of this.raw) {
      if (paused(c, parked)) continue;
      for (const m of this.creds.get(c.name)?.own ?? []) {
        if (m.hidden || (out[m.id] && !out[m.id].unavailable)) continue;
        const meta = { ...(m.name ? { name: m.name } : {}), ...(m.efforts ? { efforts: m.efforts } : {}), ...(m.defaultEffort ? { defaultEffort: m.defaultEffort } : {}) };
        if (Object.keys(meta).length) out[m.id] = { ...meta, ...out[m.id] };
      }
    }
    // a plan whose sign-in lacks the hardware key: its Daybreak rows wait in Not available until it is signed in again
    for (const c of this.raw) {
      const prefix = this.prefixOf(c);
      if (!prefix || !this.marks().has(c.name)) continue;
      for (const m of this.creds.get(c.name)?.own ?? []) if (RETIRED_ALIASES[m.id]) out[`${prefix}/${m.id}`] = { ...out[`${prefix}/${m.id}`], unavailable: 'Daybreak needs a hardware-key sign-in' };
    }
    return out;
  }

  /** A credential's prefix: what its list says, when a CLIProxyAPI lists it, else what its models say. */
  private prefixOf(c: RawCredential): string | undefined {
    if (c.prefix !== undefined) return c.prefix || undefined;
    return this.creds.get(c.name)?.prefix || undefined;
  }

  private clientKey(): string | undefined {
    return this.mode() === 'builtin' ? this.secret(CLIENT_SECRET) : this.externalKey();
  }

  private async syncModels(): Promise<void> {
    const key = this.clientKey();
    if (!this.root || !key) return;
    const models = await listModels(this.root, key, this.f);
    const changed = JSON.stringify(models) !== JSON.stringify(this.modelIds);
    this.modelIds = models;
    if (changed) this.applyProvider();
  }

  private toAccount(c: RawCredential): SubscriptionAccountDto {
    const provider = ACCOUNT_PROVIDER[c.provider] ?? c.provider;
    const st = (c.status ?? '').toLowerCase();
    // CLIProxyAPI also says "error" for a plan at its limit: that is limited, not failed or signed out
    const spent = st === 'error' && isLimit(c.statusMessage ?? '');
    const state: SubscriptionAccountState = c.disabled || st === 'disabled' ? 'disabled' : spent ? 'unavailable' : st === 'error' ? 'error' : c.unavailable ? 'unavailable' : st === 'refreshing' || st === 'pending' ? 'refreshing' : st === 'active' || st === '' ? 'active' : 'unknown';
    const label = c.email ?? c.account ?? (c.label && !/ user$/i.test(c.label) ? c.label : undefined);
    return {
      name: c.name,
      provider,
      providerName: PROVIDER_INFO[provider]?.name ?? c.provider,
      label,
      state,
      detail: state === 'active' ? undefined : c.statusMessage,
      canRefresh: !c.runtimeOnly,
      updatedAt: c.updatedAt,
      ...(this.marks().has(c.name) ? { hardwareKey: true } : {}),
    };
  }

  private async syncAccounts(): Promise<void> {
    if (!this.mgmt) {
      this.accounts = [];
      this.raw = [];
      this.feedAccounts();
      return;
    }
    try {
      await this.readCredentials();
      this.plugins = await this.mgmt.oauthPlugins();
      this.feedAccounts();
      if (this.mgmt.version) this.version = this.mgmt.version;
      if (this.mode() === 'external') this.mgmtNote = undefined;
    } catch (err) {
      this.mgmtNote = (err as Error).message;
    }
  }

  /** GET /credentials: the accounts list, each one's signals, cooldowns and priority. */
  private async readCredentials(): Promise<void> {
    if (!this.mgmt) return;
    const list = await this.mgmt.credentials();
    const before = this.allModels().map((m) => m.id).join('\n');
    this.raw = list;
    this.credAt = Date.now();
    this.accounts = list.map((c) => this.toAccount(c));
    for (const name of [...this.creds.keys()]) if (!list.some((c) => c.name === name)) this.creds.delete(name);
    // a removed credential takes its mark; a new one (another file) starts without
    const marks = this.marks();
    // an empty list (CLIProxyAPI restarting) keeps them
    if (list.length && [...marks.keys()].some((n) => !list.some((c) => c.name === n))) {
      for (const n of [...marks.keys()]) if (!list.some((c) => c.name === n)) marks.delete(n);
      this.saveMarks();
    }
    this.learnNotOn();
    this.feedAccounts();
    void this.syncParked();
    // a plan that cannot run a model, or can again (a day passed), changes the pickers
    const sig = [...this.creds].map(([n, s]) => `${n}:${[...notOnNow(s)].sort().join(',')}`).join('\n');
    const notOnChanged = sig !== this.notOnSig;
    this.notOnSig = sig;
    // an account that left (or was paused) takes the models only its own list had
    if (notOnChanged || this.allModels().map((m) => m.id).join('\n') !== before) this.applyProvider();
    // a plan back from a park (reset, Try now, Resume, sign-in, fresh read): its models and prefix now, not at the next 10 minute read
    if (this.lifted) {
      this.lifted = false;
      void this.refreshModels()
        .then(() => this.applyProvider())
        .catch((err) => log.debug(`models after a park: ${(err as Error).message}`));
    }
  }

  /** A model cooldown CLIProxyAPI put on one credential because the plan cannot run the model: that plan stops offering it. */
  private learnNotOn(): void {
    const now = Date.now();
    // a day-old entry goes: the plan is asked again
    let gone = false;
    for (const s of this.creds.values()) for (const [m, until] of s.notOn ?? []) if (until <= now) (s.notOn!.delete(m), (gone = true));
    if (gone) this.saveNotOn();
    for (const c of this.raw) {
      for (const cd of c.cooldowns ?? []) {
        if (cd.scope !== 'model' || !cd.model || !NOT_ON_PLAN.has(cd.reason) || !cd.retryAt || cd.retryAt <= now) continue;
        const model = splitAccount(cd.model).model;
        if (this.creds.get(c.name)?.stale?.has(`${model}@${cd.retryAt}`)) continue;
        this.notEntitled(c.name, model, false);
        this.pendingBare.delete(model);
      }
    }
    // a refused bare id no plan's cooldown named after a read: grey it out everywhere, as before
    for (const [model, p] of this.pendingBare) {
      // shortcut: a read already under way may predate the refusal, so give it 3 s; a slower read would grey it out early
      if (now - p.at < 3_000) continue;
      this.pendingBare.delete(model);
      this.refused.set(model, { reason: p.reason, until: now + REFUSED_MS });
      log.warn(`${PROVIDER_ID}/${model}: ${p.reason}; no plan was named, the pickers show it as unavailable`);
    }
  }

  /**
   * Record that a plan cannot run a model, for a day (a plan upgrade shows the
   * next day, or at once when the account is signed in again). False when the
   * credential is unknown or it was already recorded. `apply`: tell the
   * accounts and the pickers now.
   */
  private notEntitled(cred: string, model: string, apply = true): boolean {
    const c = this.raw.find((x) => x.name === cred);
    if (!c) return false;
    const s = this.cred(cred);
    if (notOnNow(s).has(model)) return false;
    (s.notOn ??= new Map()).set(model, Date.now() + REFUSED_MS);
    this.saveNotOn();
    log.warn(`${PROVIDER_ID}: ${this.planName(c)} cannot run ${model}; it stays off that plan for a day or until it is signed in again`);
    if (apply) {
      this.feedAccounts();
      this.applyProvider();
    }
    return true;
  }

  /** Keep what each plan cannot run across a restart (an update), so its next turn does not fail again. */
  private saveNotOn(): void {
    try {
      // an account not read yet keeps its entry; one that is gone loses it
      const out = Object.fromEntries(Object.entries(this.engine.repos.kv.get<Record<string, Record<string, number>>>(KV_NOT_ON, {})).filter(([name]) => !this.creds.has(name) && this.raw.some((c) => c.name === name)));
      for (const [name, s] of this.creds) if (s.notOn?.size) out[name] = Object.fromEntries(s.notOn);
      if (Object.keys(out).length) this.engine.repos.kv.set(KV_NOT_ON, out);
      else this.engine.repos.kv.delete(KV_NOT_ON);
    } catch (err) {
      log.warn(`could not save the models a plan cannot run: ${(err as Error).message}`);
    }
  }

  /** Credential name to when it was marked; marks older than HARDWARE_KEY_MS are dropped on read. */
  private marks(): Map<string, number> {
    this.keyMarks ??= new Map(Object.entries(this.engine.repos.kv.get<Record<string, number>>(KV_HARDWARE_KEY, {}) ?? {}));
    const now = Date.now();
    const size = this.keyMarks.size;
    for (const [n, at] of this.keyMarks) if (!(typeof at === 'number' && now - at < HARDWARE_KEY_MS)) this.keyMarks.delete(n);
    if (this.keyMarks.size !== size) this.saveMarks();
    return this.keyMarks;
  }

  private saveMarks(): void {
    try {
      if (this.marks().size) this.engine.repos.kv.set(KV_HARDWARE_KEY, Object.fromEntries(this.marks()));
      else this.engine.repos.kv.delete(KV_HARDWARE_KEY);
    } catch (err) {
      log.warn(`could not save the hardware-key marks: ${(err as Error).message}`);
    }
  }

  /**
   * Daybreak failed on a credential because its sign-in did not use the
   * account's hardware key: Daybreak skips it until it is signed in again, and
   * the owner is told once (a mark survives a restart, so no second notice).
   * A mark lapses after HARDWARE_KEY_MS, in case the error was a one-off.
   * False when it was marked already or is unknown.
   */
  markHardwareKey(cred: string, name?: string): boolean {
    const c = this.raw.find((x) => x.name === cred);
    if (!c || this.marks().has(cred)) return false;
    this.marks().set(cred, Date.now());
    this.saveMarks();
    // the Subscriptions row says it now, not at the next credentials read
    this.accounts = this.raw.map((x) => this.toAccount(x));
    const label = name ?? this.toAccount(c).label ?? this.planName(c);
    log.warn(`${PROVIDER_ID}: ${label} needs a hardware-key sign-in for Daybreak; Daybreak skips it until it is signed in again`);
    this.engine.notifyEvent?.('errors', { title: `${label}: Daybreak needs a hardware-key sign-in`, body: hardwareKeyWords(label), level: 'warning', link: '/settings/accounts#cliproxy' });
    this.feedAccounts();
    this.applyProvider();
    this.publish();
    return true;
  }

  /** A plan's name in the pickers' words: its short name, else its label, else (two plans of one email) its credential. */
  private planName(c: RawCredential): string {
    const label = this.toAccount(c).label;
    const shared = !!label && this.raw.some((x) => x.name !== c.name && this.toAccount(x).label === label);
    return this.prefixOf(c) ?? (shared ? undefined : label) ?? c.name;
  }

  // -------------------------------------------------------------------------
  // Accounts: usage, models, priorities (core/src/accounts)
  // -------------------------------------------------------------------------

  private cred(name: string): CredState {
    let s = this.creds.get(name);
    if (!s) {
      // a new account: its usage and models are read on the next pass; what it could not run before a restart still holds
      const saved = Object.entries(this.engine.repos.kv.get<Record<string, Record<string, number>>>(KV_NOT_ON, {})[name] ?? {}).filter(([, until]) => until > Date.now());
      s = { windows: [], usageNext: 0, backoff: 0, ...(saved.length ? { notOn: new Map(saved) } : {}) };
      this.creds.set(name, s);
    }
    return s;
  }

  private jitter(): number {
    const [lo, hi] = this.opts.usageMs ?? [5 * 60_000, 10 * 60_000];
    return lo + Math.floor((this.opts.random ?? Math.random)() * Math.max(0, hi - lo));
  }

  /** Windows from the signals CLIProxyAPI saw on the account's last response, through the same parser as live headers. */
  private signalWindows(c: RawCredential): LimitWindow[] {
    if (!c.signals) return [];
    const at = c.signalsAt ?? this.credAt ?? Date.now();
    return parseRateLimitHeaders(c.provider, c.signals, at).map((w) => annotateWindow(w, { source: 'headers', observedAt: at }));
  }

  /** The credentials, merged with what the hub read itself, to the accounts service. */
  private feedAccounts(): void {
    if (this.mode() === 'off' || !this.root) {
      this.accountService.setCliproxy(undefined);
      return;
    }
    const now = Date.now();
    const credentials: CliproxyCredentialFacts[] = this.raw.map((c) => {
      const s = this.creds.get(c.name);
      const cooldowns = (c.cooldowns ?? []).filter((x) => x.retryAt && x.retryAt > now).map((x) => ({ ...(x.scope === 'model' && x.model ? { model: x.model } : {}), reason: x.reason, until: x.retryAt! }));
      if (!cooldowns.length && c.unavailable && c.nextRetryAfter && c.nextRetryAfter > now) cooldowns.push({ reason: 'unknown', until: c.nextRetryAfter });
      const st = (c.status ?? '').toLowerCase();
      // at its limit: the windows and cooldowns say so, with the reset
      const error = st === 'error' && !isLimit(c.statusMessage ?? '') ? (c.statusMessage ?? STATUS_WORDS.error) : undefined;
      const a = this.toAccount(c);
      return {
        name: c.name,
        ...(c.authIndex ? { authIndex: c.authIndex } : {}),
        provider: a.provider,
        ...(this.plugins.find((p) => p.id === c.provider)?.version ? { pluginVersion: this.plugins.find((p) => p.id === c.provider)!.version } : {}),
        ...(c.email ? { email: c.email } : {}),
        ...(a.label ? { label: a.label } : {}),
        ...(s?.plan ? { plan: s.plan } : {}),
        ...(this.prefixOf(c) ? { prefix: this.prefixOf(c) } : {}),
        ...(c.priority !== undefined ? { priority: c.priority } : {}),
        // a plan the hub parked is limited, not paused: its block shows, and it comes back at the reset
        disabled: (!!c.disabled || st === 'disabled') && !(c.name in this.parked()),
        ...(error ? { error } : {}),
        ...(s?.modelError ? { modelError: s.modelError } : {}),
        windows: mergeWindows(this.signalWindows(c), s?.windows ?? []),
        cooldowns,
        ...(s?.models ? { models: planModels(s) } : {}),
        ...(notOnNow(s, now).size ? { notOn: [...notOnNow(s, now)] } : {}),
        ...(daybreakOf(s).length ? { daybreak: daybreakOf(s) } : {}),
        ...(this.marks().has(c.name) ? { hardwareKey: true } : {}),
        ...(c.signalsAt || s?.windows.length ? { observedAt: Math.max(c.signalsAt ?? 0, ...(s?.windows ?? []).map((w) => w.observedAt ?? 0)) } : {}),
        ...(this.resetsOf(c.provider, s) ? { resets: this.resetsOf(c.provider, s, c.name) } : {}),
      };
    });
    this.accountService.setCliproxy({ provider: PROVIDER_ID, credentials, management: !!this.mgmt && this.state !== 'error', ...(this.credAt ? { refreshedAt: this.credAt } : {}) });
  }

  /** The minute timer: credentials, then plan usage and models that are due. */
  private async credTick(): Promise<void> {
    // provider keys do not depend on CLIProxyAPI: checked even while it is off or unreadable
    this.watchKeys();
    if (this.state !== 'on' || this.updating || !this.mgmt) return;
    try {
      await this.readCredentials();
    } catch (err) {
      log.debug(`credentials: ${(err as Error).message}`);
      return;
    }
    await this.refreshUsage();
    await this.refreshModels();
    this.watchHealth();
  }

  /** Account health alerts (core accounts/health.ts); the owner's hub only, a member's plans are not the owner's to hear about. */
  private get health(): HealthWatch | undefined {
    if (!this.updater) return undefined;
    this.healthWatch ??= new HealthWatch(this.engine.repos.kv, (n) => this.engine.notifyEvent?.('errors', { ...n, link: '/settings/accounts' }));
    return this.healthWatch;
  }

  /** Provider keys rejected or out of credit, on the minute timer. */
  private watchKeys(): void {
    const health = this.health;
    if (!health) return;
    try {
      const cfg = this.engine.config.get().providers ?? {};
      health.observe('keys', keyProblems(providerKeyPools(this.engine.providersFor(undefined).keyPool(), cfg)), Date.now());
    } catch (err) {
      log.warn(`key health: ${(err as Error).message}`);
    }
  }

  /** After each credentials pass: tell the owner what changed, once. A ToS refusal pauses the plan at once. */
  private watchHealth(): void {
    const health = this.health;
    if (!health) return;
    try {
      const now = Date.now();
      const { accounts } = this.accountService.status();
      const paused = new Set(accounts.filter((a) => !a.enabled).map((a) => a.id));
      health.observe('plans', problemsOf(accounts, now), now, paused);
      health.observe('plugins', pluginProblems(this.plugins, SUBSCRIPTION_PLUGINS), now);
      this.updatePlugins(now);
      this.enforceRefusals();
    } catch (err) {
      log.warn(`account health: ${(err as Error).message}`);
    }
  }

  /**
   * Bring an installed plugin older than its reviewed pin up to it (the same
   * checked install a sign-in does), tried once a day: an old Kiro plugin
   * calls addresses Kiro no longer answers. Its open problem shows until then.
   */
  private updatePlugins(now: number): void {
    const mgmt = this.mgmt;
    if (this.mode() !== 'builtin' || !mgmt || this.pluginInstallProblem()) return;
    for (const p of this.plugins) {
      if (!pluginProblems([p], SUBSCRIPTION_PLUGINS).length || now - (this.pluginTried.get(p.id) ?? -Infinity) < DAY_MS) continue;
      this.pluginTried.set(p.id, now);
      void mgmt
        .ensureSubscriptionPlugin(p.id)
        .then(async () => {
          this.plugins = await mgmt.oauthPlugins();
          log.info(`${p.name} plugin updated from ${p.version} to ${SUBSCRIPTION_PLUGINS[p.id].version}`);
        })
        .catch((err) => log.warn(`could not update the ${p.name} plugin, trying again tomorrow: ${(err as Error).message}`));
    }
  }

  /**
   * Pause every plan with an open ToS refusal that is still on. Runs on each
   * pass, not only when the refusal is first told, so a failed write is tried
   * again next minute.
   */
  private enforceRefusals(): void {
    const on = new Set(this.accountService.status().accounts.filter((a) => a.enabled).map((a) => a.id));
    for (const a of this.health?.open() ?? []) {
      const id = a.account;
      if (a.reason !== 'tos' || !id || !on.has(id) || this.pausing.has(id)) continue;
      this.pausing.add(id);
      void this.setPaused(id, true)
        .then(() => this.accountService.patch(id, { enabled: false }))
        .catch((err) => log.warn(`could not pause ${id} after a refusal, trying again next minute: ${(err as Error).message}`))
        .finally(() => this.pausing.delete(id));
    }
  }

  /** Installed CLIProxyAPI plugins (Kiro and the rest), for the Accounts page. */
  pluginList(): Array<{ id: string; name: string; version?: string }> {
    return this.plugins;
  }

  /** Open health problems, for the Accounts page. */
  healthAlerts(): AccountAlertDto[] {
    return this.health?.open() ?? [];
  }

  /**
   * The daily check (POST /api/accounts/health, routine account-health): one
   * 1-token credentials/verify per suspect plan only. Healthy plans spend nothing.
   */
  async healthCheck(): Promise<AccountHealthResult> {
    const mgmt = this.mgmt;
    if (this.state !== 'on' || !mgmt) return { checked: [], skipped: 0, note: 'CLIProxyAPI is not running, so no plan was checked.' };
    await this.readCredentials().catch(() => undefined);
    const now = Date.now();
    const plans = this.accountService.status().accounts.filter((a) => a.kind === 'subscription');
    // a recorded call in the last 7 days is a successful request (SPEC §9); a usage read is not
    const used = new Set(this.engine.repos.usage.aggregate('account', { from: now - 7 * 86_400_000 }).map((b) => b.key));
    const list = suspects(plans, this.healthAlerts(), now, used);
    const refused = new Set<string>();
    const checked: AccountHealthResult['checked'] = [];
    for (const a of list) {
      // small models first: every plan has one. A model the plan does not run says nothing about the plan, so a few are tried
      const small = (id: string) => /mini|haiku|flash|lite/i.test(id);
      const models = [...new Set(a.models.map((m) => splitAccount(m.id).model))].sort((x, y) => Number(small(y)) - Number(small(x))).slice(0, 4);
      if (!models.length || !a.credential) {
        checked.push({ account: a.id, label: a.label, ok: false, detail: 'It lists no model to test with.' });
        continue;
      }
      try {
        let r: Awaited<ReturnType<typeof mgmt.probeModel>>;
        for (const model of models) {
          r = await mgmt.probeModel(a.credential, model);
          if (!r || isTos(r.text) || (r.status !== 404 && classifyProbe(r.status, r.text) !== 'not_on_plan')) break;
        }
        if (!r) return { checked, skipped: plans.length - list.length, note: 'This CLIProxyAPI cannot test a plan. Update it.' };
        if (r.status !== 200 && isTos(r.text)) refused.add(a.id);
        // at its limit, or answering that it lacks the model, is signed in and working
        const ok = r.status === 200 || (!isTos(r.text) && (r.status === 429 || isLimit(r.text) || classifyProbe(r.status, r.text) === 'not_on_plan'));
        checked.push({ account: a.id, label: a.label, ok, ...(ok ? {} : { detail: refused.has(a.id) ? `Refused for its terms of service (HTTP ${r.status}).` : `The test call failed (HTTP ${r.status}).` }) });
      } catch (err) {
        checked.push({ account: a.id, label: a.label, ok: false, detail: (err as Error).message });
      }
    }
    // a plan not tested this time keeps its failure until a test passes
    const tested = new Set(checked.map((c) => c.account));
    const untested = new Set(plans.filter((a) => !tested.has(a.id)).map((a) => a.id));
    this.health?.observe(
      'probe',
      checked
        .filter((c) => !c.ok)
        .map((c) =>
          refused.has(c.account)
            ? { key: `${c.account}:tos`, account: c.account, reason: 'tos' as const, title: `${c.label}: refused by its vendor`, body: `${c.detail} The hub is pausing it so no other call goes to it.`, urgent: true }
            : { key: `${c.account}:probe`, account: c.account, reason: 'probe' as const, title: `${c.label}: test call failed`, body: c.detail ?? '' },
        ),
      now,
      untested,
    );
    this.enforceRefusals();
    this.audit('accounts.health', `${checked.length} checked, ${checked.filter((c) => !c.ok).length} failing`);
    return { checked, skipped: plans.length - list.length };
  }

  /** Soon after a 429: the credentials and the usage of the accounts that may be blocked. Debounced. */
  private soon(): void {
    if (this.hitTimer || this.closing) return;
    this.hitTimer = setTimeout(() => {
      this.hitTimer = undefined;
      if (this.state !== 'on' || !this.mgmt) return;
      void this.readCredentials()
        .then(() => this.refreshUsage({ due: true }))
        .catch((err) => log.debug(`after a limit: ${(err as Error).message}`));
    }, 2_000);
    (this.hitTimer as { unref?: () => void }).unref?.();
  }

  /**
   * Read each Claude, ChatGPT and Google (Antigravity) account's plan usage through api-call (the
   * allowlisted addresses only), and each Kiro account's through its plugin's quota read, when it is due: every 5 to 10 minutes per
   * account with jitter, longer after a 429 from the usage endpoint. `due`
   * (after a 429 on a call) and `force` (Refresh) read now; a backoff still holds.
   */
  refreshUsage(opts: { force?: boolean; due?: boolean; only?: string } = {}): Promise<void> {
    // a read running now may have skipped this account or read it before the change: force and due wait for it, then read themselves
    if (this.usageRun && (opts.force || opts.due)) return this.usageRun.catch(() => undefined).then(() => this.refreshUsage(opts));
    this.usageRun ??= this.doRefreshUsage(opts).finally(() => (this.usageRun = undefined));
    return this.usageRun;
  }

  /**
   * Read one account again now, for the window starter: the credentials
   * (the headers of its last response, the starter's own included), and its
   * plan usage when asked. A usage backoff still holds.
   */
  async readAccount(id: string, opts: { usage?: boolean } = {}): Promise<void> {
    if (this.state !== 'on' || !this.mgmt || this.closing) return;
    try {
      await this.readCredentials();
    } catch (err) {
      log.debug(`credentials for one account: ${(err as Error).message}`);
      return;
    }
    if (!opts.usage) return;
    const name = this.accountService.credentialOf(id)?.name;
    if (!name) return;
    // a read of every account may be running: this one comes after it
    if (this.usageRun) await this.usageRun;
    await this.refreshUsage({ due: true, only: name });
  }

  private async doRefreshUsage(opts: { force?: boolean; due?: boolean; only?: string }): Promise<void> {
    const mgmt = this.mgmt;
    if (!mgmt || mgmt.apiVersion !== 'v8') return;
    const now = Date.now();
    let changed = false;
    for (const c of this.raw) {
      if (opts.only && c.name !== opts.only) continue;
      const kind = USAGE_KIND[c.provider];
      const plugin = QUOTA_PLUGIN[c.provider];
      if ((!kind && !plugin) || !c.authIndex || c.disabled) continue;
      const s = this.cred(c.name);
      const held = s.backoff > 0 && now < s.usageNext;
      if (held || (!opts.force && !opts.due && now < s.usageNext)) continue;
      try {
        const r = kind ? await mgmt.usageCall(kind, c.authIndex, { chatgptAccountId: c.chatgptAccountId }) : await mgmt.pluginQuota(plugin, c.authIndex);
        if (r.status === 429) {
          s.backoff = Math.min(60 * 60_000, Math.max(10 * 60_000, s.backoff * 2));
          s.usageNext = Date.now() + Math.max(s.backoff, r.retryAfterMs ?? 0);
          s.usageError = 'The plan\'s usage page asked to wait';
          continue;
        }
        if (r.status < 200 || r.status >= 300 || !r.json || typeof r.json !== 'object') {
          s.usageNext = Date.now() + this.jitter();
          s.usageError = `The plan's usage page answered ${r.status}`;
          continue;
        }
        const at = Date.now();
        // Antigravity credits are informational paid-spending balances, not subscription quota windows.
        const mapped = !kind
          ? mapKiroQuota(r.json as Record<string, any>)
          : kind === 'claude-usage'
            ? mapClaudeOAuthUsage(r.json as Record<string, any>, at)
            : kind === 'antigravity-usage'
              ? mapAntigravityUsage(r.json as Record<string, any>)
              : mapWhamUsage(r.json as Record<string, any>, at);
        if (kind === 'codex-usage') await this.readResets(mgmt, c, s, r.json);
        const windows = [...mapped.windows];
        if (kind === 'antigravity-usage') {
          // the quota buckets; a failed read leaves the credits and plan as they are
          const projectId = c.projectId ?? antigravityProject(r.json as Record<string, any>);
          const answers = await Promise.all(
            (['antigravity-quota-daily', 'antigravity-quota'] as const).map((q) =>
              mgmt.usageCall(q, c.authIndex!, { projectId }).then((a) => (a.status >= 200 && a.status < 300 && a.json && typeof a.json === 'object' ? (a.json as Record<string, any>) : undefined), () => undefined),
            ),
          );
          windows.push(...mapAntigravityQuota(answers));
        }
        s.windows = windows.map((w) => annotateWindow(w, { source: 'oauth', observedAt: at }));
        if (kind === 'codex-usage') this.settlePending(c.name, s.windows);
        if (kind !== 'claude-usage') s.plan = (mapped as { plan?: string }).plan ?? s.plan;
        s.backoff = 0;
        s.usageError = undefined;
        s.usageNext = at + this.jitter();
        changed = true;
        // the plan from the profile, once a day or on Refresh (an upgrade); a failed read is tried again
        if (kind === 'claude-usage' && (opts.force || !s.planAt || at - s.planAt > DAY_MS)) {
          const p = await mgmt.usageCall('claude-profile', c.authIndex).catch(() => undefined);
          const plan = p && p.status === 200 && p.json && typeof p.json === 'object' ? mapClaudeProfile(p.json as Record<string, any>) : undefined;
          if (plan) {
            s.plan = plan;
            s.planAt = at;
          }
        }
      } catch (err) {
        // never the request or its headers: only that it failed
        s.usageNext = Date.now() + this.jitter();
        s.usageError = (err as Error).message;
        log.debug(`plan usage for one ${c.provider} account: ${(err as Error).message}`);
      }
    }
    if (changed) {
      this.feedAccounts();
      // after this run ends: autoReset reads the plan again itself
      void Promise.resolve().then(() => this.autoReset());
    }
  }

  // -------------------------------------------------------------------------
  // Saved resets (core/src/accounts/resets.ts)
  // -------------------------------------------------------------------------

  /** The list of a ChatGPT plan's saved resets, only when wham/usage says it has some. */
  private async readResets(mgmt: Management, c: RawCredential, s: CredState, usage: unknown): Promise<void> {
    const r = (s.resets ??= {});
    const available = availableResets(usage);
    r.available = available;
    // no count: the old ids are not offered any more
    if (!available) {
      r.credits = available === 0 ? [] : undefined;
      return;
    }
    const l = await mgmt.usageCall('codex-reset-credits', c.authIndex!, { chatgptAccountId: c.chatgptAccountId }).catch(() => undefined);
    const parsed = l && l.status >= 200 && l.status < 300 ? parseResetCredits(l.json) : undefined;
    // a failed list keeps the count but drops the old ids: a use then names no credit and ChatGPT picks one
    r.credits = parsed?.credits;
  }

  /** Attempts with no confirmed answer yet, by credential (kv, so a restart keeps them). */
  private pendingResets(): Record<string, RedeemEntry> {
    return this.engine.repos.kv.get<Record<string, RedeemEntry>>(KV_REDEEM, {});
  }

  /** A fresh read with no full window after a pending attempt: it went through (or the window reset), so the next use is a new one. */
  private settlePending(name: string, windows: LimitWindow[]): void {
    const all = this.pendingResets();
    if (!all[name] || !pendingSettled(all[name], windows)) return;
    delete all[name];
    this.engine.repos.kv.set(KV_REDEEM, all);
  }

  /** What a plan's row says about saved resets. */
  private resetsOf(provider: string, s: CredState | undefined, name?: string): ResetsDto | undefined {
    if (provider === 'claude' || provider === 'anthropic') return { how: 'link', link: RESET_LINKS.claude, note: 'Use Reset for free in Claude Settings > Usage.' };
    if (provider === 'antigravity') return { how: 'none', note: 'Use saved resets in the Antigravity app.' };
    if (provider !== 'codex') return undefined;
    const r = s?.resets;
    const pending = !!name && !!this.pendingResets()[name];
    // a pending attempt stays usable here: the retry resends it unchanged
    const api = this.mgmt?.apiVersion === 'v8' && (!r?.error || pending);
    return {
      how: api ? 'api' : 'link',
      link: RESET_LINKS.chatgpt,
      ...(r?.available !== undefined ? { available: r.available } : {}),
      ...(r?.credits ? { credits: r.credits } : {}),
      ...(r?.error ? { error: r.error } : {}),
      ...(this.resetRun ? { busy: true } : {}),
      ...(r?.last ? { last: r.last } : {}),
      ...(pending ? { pending: true } : {}),
      // the owner's switch; a member's hub never uses one by itself
      ...(this.opts.binaryHome ? {} : { auto: this.cfg().autoResets !== false }),
      warning: CHATGPT_RESET_WARNING,
    };
  }

  /**
   * Use one saved reset on a ChatGPT plan (the owner approved it, or
   * autoReset). The redeem id is in kv before the call, so a retry after a
   * lost answer gets already_redeemed instead of spending a second one. An
   * unexpected answer leaves the ChatGPT link as the way. Returns the code.
   */
  async useReset(id: string, creditId?: unknown, opts: { auto?: boolean; actor?: string } = {}): Promise<string> {
    if (creditId !== undefined && (typeof creditId !== 'string' || !CREDIT_ID.test(creditId))) throw new HttpError(400, 'creditId is not a saved reset id.');
    const mgmt = this.requireMgmt();
    const f = this.credentialOrThrow(id);
    const c = this.raw.find((x) => x.name === f.name);
    if (!c || c.provider !== 'codex') throw new HttpError(400, 'Conclave uses saved resets on ChatGPT plans only. Use the link for the others.');
    if (!c.authIndex) throw new HttpError(409, 'CLIProxyAPI has not given this account an index yet. Try again in a minute.');
    // one at a time: the second would race the first for the same credit
    if (this.resetRun) throw new HttpError(409, 'A saved reset is being used already. Wait for it to finish.');
    const run = this.consume(mgmt, c, id, creditId as string | undefined, opts);
    this.resetRun = run;
    this.feedAccounts();
    try {
      return await run;
    } finally {
      this.resetRun = undefined;
      this.feedAccounts();
    }
  }

  private async consume(mgmt: Management, c: RawCredential, id: string, creditId: string | undefined, opts: { auto?: boolean; actor?: string }): Promise<string> {
    const s = this.cred(c.name);
    const r = (s.resets ??= {});
    const kv = this.engine.repos.kv;
    const saved = kv.get<Record<string, RedeemEntry>>(KV_REDEEM, {});
    // a pending attempt goes again unchanged: its credit may be spent and gone from the list
    // no fresh list (its read failed): a named credit cannot be checked, so it is not sent
    if (!saved[c.name] && creditId && !r.credits?.some((x) => x.id === creditId)) throw new HttpError(409, 'That saved reset is not in the last list. Refresh and try again.');
    const fresh = redeemFor(saved[c.name], creditId ?? r.credits?.[0]?.id ?? '', Date.now(), randomUUID);
    const { reused } = fresh;
    const full = governing(s.windows).filter((w) => (w.usedPercent ?? 0) >= 100).map((w) => w.name);
    const entry = reused ? fresh.entry : { ...fresh.entry, ...(full.length ? { wasFull: true, full } : {}) };
    const credit = entry.creditId || undefined;
    kv.set(KV_REDEEM, { ...saved, [c.name]: entry });
    let code: string | undefined;
    let why = '';
    try {
      const a = await mgmt.usageCall('codex-reset-consume', c.authIndex!, { chatgptAccountId: c.chatgptAccountId, consume: { redeem_request_id: entry.id, ...(credit ? { credit_id: credit } : {}) } });
      code = consumeCode(a.status, a.json);
      if (!code) why = `ChatGPT answered ${a.status}`;
    } catch (err) {
      why = (err as Error).message.replace(/\.$/, '');
    }
    const label = this.accountService.account(id)?.label ?? id;
    if (code) {
      // the attempt is settled: the next use gets a new redeem id
      const left = kv.get<Record<string, RedeemEntry>>(KV_REDEEM, {});
      delete left[c.name];
      kv.set(KV_REDEEM, left);
      r.error = undefined;
    } else r.error = `${why}. Use it on the ChatGPT usage page.`;
    r.last = { at: Date.now(), code: code ?? 'failed', ...(opts.auto ? { auto: true } : {}) };
    this.audit('accounts.reset', `${label}: ${code ?? `failed, ${why}`}${reused ? ', same redeem id as the last try' : ''}${opts.auto ? ', used by itself: every ChatGPT plan was blocked 2 hours or more' : ''}`, opts.actor ?? 'hub');
    const words: Record<string, string> = { reset: 'Saved reset used: its limits are reset.', nothing_to_reset: 'Nothing to reset: no saved reset was spent.', no_credit: 'No saved reset left.', already_redeemed: 'That saved reset was already used.' };
    this.engine.notifyEvent?.('limitReset', { title: `${label}: ${opts.auto ? 'saved reset used by itself' : 'saved reset'}`, body: code ? words[code] : r.error!, level: code === 'reset' ? 'info' : 'warning', link: '/settings/accounts' });
    const unblock = async () => {
      this.accountService.clearBlock(id);
      await mgmt.resetCooldown(c.authIndex!).catch(() => undefined);
    };
    if (code === 'reset' || code === 'already_redeemed') {
      // already_redeemed says an earlier try went through, not that the plan has room now: only a fresh read below unblocks it
      if (code === 'reset') {
        await unblock();
        // the full windows are reset: kept until the read below, they would park the plan again
        s.windows = s.windows.filter((w) => (w.usedPercent ?? 0) < 100);
      }
      s.backoff = 0;
      // as Try now: a parked plan is enabled before the read (a disabled one is not read); a window still full parks it again
      await this.parkSerial(async () => {
        if (!(c.name in this.parked())) return;
        await mgmt.setFields(c.name, { disabled: false }).then(() => this.unpark(c.name), (err) => log.warn(`could not enable one account after its saved reset: ${(err as Error).message}`));
      });
    }
    // read it again: the windows, the count and the list
    const readAt = Date.now();
    if (this.usageRun) await this.usageRun;
    await this.readCredentials().catch(() => undefined);
    await this.refreshUsage({ due: true, only: c.name });
    const plan = governing(this.cred(c.name).windows);
    if (code === 'already_redeemed' && plan.length && plan.every((w) => (w.observedAt ?? 0) >= readAt && typeof w.usedPercent === 'number' && w.usedPercent < 100)) await unblock();
    return code ?? 'failed';
  }

  /**
   * Use a saved reset by itself: only when every enabled ChatGPT plan has a
   * fresh quota block of 2 hours or more (resets.ts autoPick), one at a
   * time, and not again before everything was read after the last one. The
   * owner's hub only: a member's plans are theirs to decide.
   */
  private async autoReset(now = Date.now()): Promise<void> {
    if (this.opts.binaryHome || this.resetRun || this.closing || !this.mgmt || this.cfg().autoResets === false) return;
    const listed = this.raw.filter((c) => c.provider === 'codex').map((c) => c.name);
    const plans = autoInputs(this.accountService.status().accounts, listed, this.pendingResets());
    if (!plans.length) return;
    const { pick, why } = autoPick(plans, now, this.autoAt);
    if (!pick) return void log.debug(`saved reset not used by itself: ${why}`);
    this.autoAt = now;
    await this.useReset(pick.id, pick.creditId || undefined, { auto: true }).catch((err) => log.warn(`saved reset by itself: ${(err as Error).message}`));
  }

  /** Each account's models, on sign-in and every 10 minutes. */
  private async refreshModels(force = false, catalog = true, retryRefused = force): Promise<void> {
    // Refresh models asks the plans again: a model one refused gets another try
    if (retryRefused && this.refused.size) (this.refused.clear(), this.applyProvider());
    const mgmt = this.mgmt;
    if (!mgmt || mgmt.apiVersion !== 'v8') return;
    const every = this.opts.modelsMs ?? 10 * 60_000;
    let changed = false;
    let own = false;
    let diagnostic = false;
    for (const c of this.raw) {
      const s = this.cred(c.name);
      if (!force && s.modelsAt && Date.now() - s.modelsAt < every) continue;
      s.modelsAt = Date.now();
      try {
        // a plan with a short name has each model twice ("gpt-6-astra", "work/gpt-6-astra"): that is how the hub learns the name
        // the name the hub wrote or last saw wins while CLIProxyAPI lists the old one next to it
        const split = splitPrefixed(await mgmt.credentialModels(c.name), s.wrote?.prefix ?? s.prefix);
        // an empty list (a parked or re-registering credential) says nothing about the plan: keep the last good one and its prefix
        if (!split.models.length) throw new Error('the account listed no models');
        s.modelsFailedAt = undefined;
        const models = split.models.map((m) => ({ id: m.id, ...(m.name ? { name: m.name } : {}) }));
        const listed = split.prefix ?? '';
        if (s.wrote && (listed === s.wrote.prefix || Date.now() - s.wrote.at >= PREFIX_SETTLE_MS)) s.wrote = undefined;
        const prefix = s.wrote?.prefix ?? listed;
        if (JSON.stringify(models) !== JSON.stringify(s.models) || prefix !== s.prefix) {
          s.models = models;
          s.prefix = prefix;
          changed = true;
        }
      } catch (err) {
        s.modelsFailedAt = Date.now();
        log.debug(`models of one account: ${(err as Error).message}`);
      }
      // a ChatGPT plan's own list, as the Codex app reads it: CLIProxyAPI lists only what its catalog has for the plan
      // read once an hour (Refresh models reads it now), with its entity tag: a 304 keeps the list
      if (USAGE_KIND[c.provider] === 'codex-usage' && c.authIndex && !c.disabled && (force || !s.ownAt || Date.now() - s.ownAt >= (this.opts.ownModelsMs ?? 60 * 60_000))) {
        s.ownAt = Date.now();
        const previousError = s.modelError;
        try {
          const r = await mgmt.usageCall('codex-models', c.authIndex, { chatgptAccountId: c.chatgptAccountId, ...(s.own && s.ownEtag ? { etag: s.ownEtag } : {}) });
          if (r.status >= 200 && r.status < 300) {
            if (!Array.isArray((r.json as { models?: unknown } | undefined)?.models)) {
              s.modelError = 'codex-models returned an invalid model list.';
            } else {
              const list = codexModels(r.json);
              s.ownEtag = r.etag;
              if (JSON.stringify(list) !== JSON.stringify(s.own)) {
                s.own = list;
                own = true;
              }
              s.modelError = undefined;
            }
          } else if (r.status === 304 && s.own) {
            s.modelError = undefined;
          } else {
            s.modelError = `codex-models answered ${r.status}.`;
          }
        } catch (err) {
          // once an hour per plan at most: a failed read keeps the last good names and hidden models
          s.modelError = 'codex-models could not be read. Try Refresh models again.';
          log.warn(`a ChatGPT plan's own models: ${(err as Error).message}`);
        }
        if (s.modelError) log.warn(s.modelError);
        if (previousError !== s.modelError) diagnostic = true;
      }
    }
    if (changed || own || diagnostic) this.feedAccounts();
    if (changed || own) {
      // a model only an account's own list has joins the provider's list (allModels); a plan's names and levels go with it
      this.applyProvider();
    }
    if (catalog && (own || changed)) await this.syncCatalog();
  }

  private modelExtraRun: Promise<unknown> = Promise.resolve();

  /** GET uses only cached catalogs/lists and the extras file, never credentials or secrets. */
  modelExtras(): SubscriptionModelExtras {
    const templates = Object.entries(this.extraTemplates()).flatMap(([vendor, list]) => Array.isArray(list) ? list.map((m) => modelTemplate(vendor, m)) : []);
    const extras = readModelExtras(this.files.dir);
    return { extras, templates, existingIds: [...this.knownModelIds(extras)].sort() };
  }

  private sectionOf(c: RawCredential): string {
    return c.provider === 'codex' ? codexSection(c.planType) : c.provider === 'anthropic' ? CLAUDE_SECTION : c.provider;
  }

  private extraTemplates(): Catalog {
    return this.catalog.base ?? {};
  }

  private knownModelIds(extras = readModelExtras(this.files.dir)): Set<string> {
    const ids = new Set(extras.map((e) => e.id));
    for (const m of this.modelIds) ids.add(m.id);
    for (const list of Object.values(this.catalog.base ?? {})) {
      if (Array.isArray(list)) for (const m of list) ids.add(String(m.id));
    }
    for (const s of this.creds.values()) {
      for (const m of [...(s.models ?? []), ...(s.own ?? [])]) ids.add(m.id);
    }
    return ids;
  }

  private rejectKnownModel(id: string): void {
    if (this.knownModelIds().has(id)) throw new HttpError(409, 'This model id already exists.');
  }

  private requireExtraRuntime(): Management {
    if (this.mode() !== 'builtin') throw new HttpError(409, 'Extra subscription models are builtin-only.');
    if (!this.mgmt || this.closing) throw new HttpError(409, 'Start built-in subscriptions before adding a model.');
    return this.mgmt;
  }

  private async probeModelExtra(value: unknown): Promise<{ ok: true }> {
    const mgmt = this.requireExtraRuntime();
    // Reject malformed input before any network access.
    const shape = validateModelExtra(value);
    this.rejectKnownModel(shape.id);
    if (!this.raw.some((c) => !c.disabled && this.sectionOf(c) === shape.vendor)) throw new HttpError(409, 'No signed-in account for this model route.');
    if (!this.catalog.base) {
      try {
        this.catalog.base = await fetchCatalog(this.f, this.opts.catalogUrls);
        this.catalog.baseAt = Date.now();
      } catch { throw new HttpError(502, 'The upstream model catalog is unavailable. Refresh models and try again.'); }
    }
    const e = validateModelExtra(shape, this.extraTemplates());
    this.rejectKnownModel(e.id);
    const account = this.raw.find((c) => !c.disabled && !c.unavailable && this.sectionOf(c) === e.vendor);
    if (!account) throw new HttpError(409, 'No available signed-in account for this model route.');
    try {
      if (await mgmt.verifyModel(account.name, e.id)) return { ok: true };
      throw new HttpError(409, 'Update CLIProxyAPI in Settings first (needs 8.0.64 or newer)');
    } catch (err) {
      if (err instanceof HttpError) throw err;
      // Provider responses can echo credentials: expose no upstream body.
      throw new HttpError(502, 'Model probe failed on the selected account. Nothing was saved.');
    }
  }

  private changeModelExtras(change: () => Promise<SubscriptionModelExtras>): Promise<SubscriptionModelExtras> {
    const run = this.modelExtraRun.then(change);
    this.modelExtraRun = run.catch(() => undefined);
    return run;
  }

  addModelExtra(value: unknown): Promise<SubscriptionModelExtras> {
    return this.changeModelExtras(async () => {
      // A sync in flight snapshots the overrides: let it prune first, so it cannot overwrite this save.
      await this.catalogRun;
      await this.probeModelExtra(value); // Every save performs a fresh server-side probe.
      const e = validateModelExtra(value, this.extraTemplates());
      await this.catalogRun;
      const previous = readModelExtras(this.files.dir);
      this.rejectKnownModel(e.id);
      const extras = [...previous, e];
      writeModelExtras(this.files.dir, extras);
      try {
        // No await between the write and this call: it reads the overrides before its first await.
        await this.syncCatalog(false, true);
      } catch (err) {
        writeModelExtras(this.files.dir, previous);
        throw err;
      }
      return this.modelExtras();
    });
  }

  removeModelExtra(vendor: string, id: string): Promise<SubscriptionModelExtras> {
    return this.changeModelExtras(async () => {
      this.requireExtraRuntime();
      validateModelExtra({ vendor, id, like: id });
      await this.catalogRun;
      const previous = readModelExtras(this.files.dir);
      writeModelExtras(this.files.dir, previous.filter((e) => e.vendor !== vendor || e.id !== id));
      try {
        await this.syncCatalog(false, true);
      } catch (err) {
        writeModelExtras(this.files.dir, previous);
        throw err;
      }
      return this.modelExtras();
    });
  }

  // -------------------------------------------------------------------------
  // Find new models (SPEC §6, discover.ts)
  // -------------------------------------------------------------------------

  private discoverRun?: Promise<ModelDiscovery>;

  /** The last run, as saved. */
  discovery(): ModelDiscovery {
    const d = this.engine.repos.kv.get<ModelDiscovery | null>(KV_DISCOVERY, null) ?? { findings: [], gone: [], probes: 0 };
    return { ...d, ...(this.discoverRun ? { running: true } : {}) };
  }

  /**
   * Refresh every account's list, diff it against the last snapshot, probe
   * each new id once (1 token, one healthy account), classify, research the
   * ids CLIProxyAPI cannot route. `manual`: the button, which researches every
   * open gap; the 3-hourly run researches only a new gap. One run at a time.
   */
  discover(manual: boolean): Promise<ModelDiscovery> {
    if (manual) this.requireMgmt();
    this.discoverRun ??= this.doDiscover(manual).finally(() => (this.discoverRun = undefined));
    return this.discoverRun;
  }

  /** The 3-hourly run (tick) and the run after a CLIProxyAPI update. */
  private autoDiscover(force = false): void {
    if (this.mode() === 'off' || this.state !== 'on' || !this.mgmt || this.discoverRun) return;
    const at = this.engine.repos.kv.get<ModelDiscovery | null>(KV_DISCOVERY, null)?.at ?? 0;
    if (!force && Date.now() - at < DISCOVER_MS) return;
    void this.discover(false).catch((err) => log.warn(`find new models: ${(err as Error).message}`));
  }

  private async doDiscover(manual: boolean): Promise<ModelDiscovery> {
    const mgmt = this.mgmt;
    const kv = this.engine.repos.kv;
    const now = Date.now();
    const old = new Map((kv.get<ModelDiscovery | null>(KV_DISCOVERY, null)?.findings ?? []).map((f) => [f.id, f]));
    if (!mgmt) return this.discovery();
    // 1. refresh: each account's list and each ChatGPT plan's own list (codex-models); a model a plan refused stays refused
    await this.refreshModels(true, true, false);
    // 2. diff against the last snapshot; an account whose read failed keeps its last good list
    const read: Record<string, string[] | undefined> = {};
    for (const c of this.raw) {
      const s = this.creds.get(c.name);
      // an empty list is a failed read too, never "every model gone"
      read[c.name] = !s?.models?.length || (s.modelsFailedAt ?? 0) >= now ? undefined : s.models.map((m) => m.id);
    }
    const { snapshot, added, gone } = diffSnapshot(kv.get<ModelSnapshot | null>(KV_SNAPSHOT, null) ?? undefined, read, now);
    kv.set(KV_SNAPSHOT, snapshot);
    // a plan lists it, CLIProxyAPI does not
    const unknown = this.raw.flatMap((c) => {
      const s = this.creds.get(c.name);
      const listed = new Set((s?.models ?? []).map((m) => m.id));
      return c.disabled ? [] : (s?.own ?? []).filter((m) => !m.hidden && !RETIRED_ALIASES[m.id] && !listed.has(m.id)).map((m) => m.id);
    });
    const ids = [...new Set([...added, ...unknown, ...[...old.values()].filter((f) => !settled(f)).map((f) => f.id)])];
    // never probed first, then the longest ago: the same early ids cannot take every probe
    ids.sort((a, b) => (old.get(a)?.probedAt ?? 0) - (old.get(b)?.probedAt ?? 0));
    // 3. probe: one 1-token credentials/verify per id, on a healthy account that lists it; a suspect account is never probed
    const suspect = (c: RawCredential) => !!(c.disabled || c.unavailable || c.status === 'error' || (c.nextRetryAfter ?? 0) > now || this.marks().has(c.name));
    const findings: ModelFinding[] = [];
    let probes = 0;
    for (const id of ids) {
      const prev = old.get(id);
      const lists = this.raw.filter((c) => [...(this.creds.get(c.name)?.models ?? []), ...(this.creds.get(c.name)?.own ?? [])].some((m) => m.id === id));
      const c = lists.find((x) => !suspect(x));
      const base = { id, vendor: c ? this.sectionOf(c) : lists[0] ? this.sectionOf(lists[0]) : prev?.vendor ?? '', firstSeen: prev?.firstSeen ?? now, checkedAt: now, ...(prev?.probedAt ? { probedAt: prev.probedAt, probedOn: prev.probedOn } : {}), ...(prev?.waiting ? { waiting: true } : {}) };
      if (!lists.length) continue; // no plan lists it any more
      if (!c) {
        findings.push({ ...base, probe: 'error', note: 'Not probed: every account that lists it is unhealthy or limited.' });
        continue;
      }
      const on = `${c.name}@${this.version ?? this.binary?.version ?? ''}`;
      // the timer leaves an unchanged answer on the same account and CLIProxyAPI alone: settled stands, a gap waits a day; the button probes, and so does a model new in the catalog
      const unchanged = !manual && prev && !prev.waiting && !added.includes(id) && prev.probedOn === on && (settled(prev) || ((prev.probe === 'catalog_gap' || prev.probe === 'needs_newer_cpa') && now - (prev.probedAt ?? 0) < PROBE_BACKOFF_MS));
      if (unchanged) {
        findings.push(prev);
        continue;
      }
      if (probes >= MAX_PROBES) {
        // a model new in the catalog stays to be probed, even when an old answer was settled
        findings.push({ ...base, account: c.label || c.provider, probe: added.includes(id) && settled(prev) ? 'error' : prev?.probe ?? 'error', note: 'Not probed yet: the run probes at most 10 models.' });
        continue;
      }
      probes++;
      let probe: ModelFinding['probe'] = 'error';
      let note: string | undefined;
      try {
        const r = await mgmt.probeModel(c.name, id);
        if (r) probe = classifyProbe(r.status, r.text);
        else note = 'This CLIProxyAPI cannot probe a model. Update it to 8.0.64 or newer.';
      } catch {
        note = 'The probe got no answer.';
      }
      // a plan refused it: the pickers grey it out (the plan's own list may still name it)
      if (probe === 'not_on_plan') this.notEntitled(c.name, id);
      findings.push({ ...base, account: c.label || c.provider, probe, probedAt: now, probedOn: on, ...(note ? { note } : {}), ...(prev?.research && prev.probe === probe ? { research: prev.research } : {}) });
    }
    // settled findings from earlier runs stay a week
    for (const f of old.values()) if (settled(f) && !findings.some((x) => x.id === f.id) && now - f.checkedAt < 7 * DAY_MS) findings.push(f);
    // 4. research: the button researches every gap; the timer only a new one; at most MAX_RESEARCH a run
    const gap = (f: ModelFinding) => f.probe === 'catalog_gap' || f.probe === 'needs_newer_cpa';
    let researched = 0;
    for (const f of findings) {
      const fresh = gap(f) && old.get(f.id)?.probe !== f.probe;
      if (!gap(f) || !(manual || fresh) || researched >= MAX_RESEARCH || now < this.githubUntil) continue;
      researched++;
      // GitHub did not answer: the last research stands, not the rule fallback over nothing
      const r = await this.research(f);
      const prev = old.get(f.id)?.research;
      if (r) f.research = r;
      else if (prev) f.research = prev;
    }
    const out: ModelDiscovery = { at: now, findings: findings.slice(0, 50), gone, probes };
    kv.set(KV_DISCOVERY, out);
    // a verified new model is in the picker already (it is on the plan's list); say so once
    const ready = findings.filter((f) => f.probe === 'ok' && old.get(f.id)?.probe !== 'ok');
    if (ready.length) this.engine.notifyEvent?.('updates', { title: ready.length === 1 ? `New model ready: ${ready[0].id}` : `${ready.length} new models ready`, body: `${ready.map((f) => f.id).join(', ')} answered a test call and is in the model picker. Your default models did not change.`, level: 'info', link: '/settings/accounts#cliproxy' });
    // a catalog gap shows on the Accounts page (health watch); a member's hub has none
    this.health?.observe('gaps', gapProblems(findings.filter(gap).map((f) => f.id)), now);
    this.audit('models.discover', `${probes} probes, ${added.length} new, ${gone.length} gone`);
    if (ready.length) this.applyProvider();
    this.publish();
    return out;
  }

  /** After a GitHub 403 or 429: no research until then (doubles up to 6 h). */
  private githubUntil = 0;
  private githubBackoff = 0;

  /** GitHub search, then one tool-less call to RESEARCH_MODEL over it as fenced data; the release-note rules when that fails. Undefined when GitHub did not answer. */
  private async research(f: ModelFinding): Promise<ModelFinding['research'] | undefined> {
    const { items, failed, limited } = await searchGithub(f.id, this.version ?? this.binary?.version, this.f, this.opts.githubApi);
    if (limited) {
      this.githubBackoff = Math.min(Math.max(this.githubBackoff * 2, 3_600_000), 6 * 3_600_000);
      this.githubUntil = Date.now() + this.githubBackoff;
    } else if (!failed) this.githubBackoff = 0;
    if (failed) return undefined;
    try {
      const text = await this.askModel(RESEARCH_SYSTEM, researchPrompt(f.id, f.probe, items));
      return parseResearch(text, items) ?? ruleVerdict(f.id, f.probe, items);
    } catch (err) {
      log.warn(`find new models research: ${(err as Error).message}`);
      return ruleVerdict(f.id, f.probe, items);
    }
  }

  private async askModel(system: string, prompt: string): Promise<string> {
    if (this.opts.askModel) return this.opts.askModel(system, prompt);
    const { streamCompletion } = await import('@conclave/core/session/stream.ts');
    // pinned: this model and no other (owner, 2026-12-13); no tools, so GitHub text cannot make it act
    const r = await streamCompletion(this.engine as unknown as Parameters<typeof streamCompletion>[0], RESEARCH_MODEL, { system: [{ text: system }], messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }], maxTokens: 800, signal: AbortSignal.timeout(120_000) }, { purpose: 'chore', pin: { provider: PROVIDER_ID, model: RESEARCH_MODEL.slice(PROVIDER_ID.length + 1) } });
    return r.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('');
  }

  /**
   * Update CPA on a finding: the release its research named, through the
   * updater (update()). A tag that fails the automatic updater's gates (age,
   * trust, major) is not installed until the owner confirms what it is: the
   * tag came from text on GitHub.
   */
  async updateForModel(actor: string, id: string, confirm = false): Promise<SubscriptionsStatus | ModelUpdateConfirm> {
    const tag = this.discovery().findings.find((f) => f.id === id)?.research?.tag;
    if (!tag) throw new HttpError(409, 'No CLIProxyAPI release is known to add this model. Run Find new models again.');
    if (!this.updater) throw new HttpError(409, 'Only the CLIProxyAPI the hub runs updates itself.');
    let g: Awaited<ReturnType<CpaUpdater['gates']>>;
    try {
      g = await this.updater.gates(tag, this.version ?? this.binary?.version);
    } catch (err) {
      throw new HttpError(502, (err as Error).message);
    }
    if (g.why.length && !confirm) return { confirm: { tag, ...(g.publishedAt ? { publishedAt: g.publishedAt } : {}), major: g.major, why: g.why } };
    return this.update(actor, tag);
  }

  /** Wait on a finding: the 3-hourly run probes it again. */
  waitForModel(id: string): ModelDiscovery {
    const d = this.discovery();
    const f = d.findings.find((x) => x.id === id);
    if (!f) throw new HttpError(404, 'That model is not in the last Find new models run.');
    f.waiting = true;
    delete d.running;
    this.engine.repos.kv.set(KV_DISCOVERY, d);
    return this.discovery();
  }

  /**
   * The models ChatGPT plans offer that CLIProxyAPI's catalog lacks (catalog.ts):
   * in the plan's section, by the plan's own list. With a Claude account signed
   * in, the Claude models of Conclave's catalog it lacks, in the claude section. Models only the hub's
   * catalog gives CLIProxyAPI still count as missing, so the list stays put.
   */
  private catalogExtras(): CatalogExtra[] {
    const out: CatalogExtra[] = [];
    const parked = this.parked();
    // Vendor-owned live lists precede Conclave's catalog; CPA's own lists are not a new source.
    for (const c of this.raw) {
      const s = this.creds.get(c.name);
      if (!s?.own?.length || paused(c, parked)) continue;
      const section = codexSection(c.planType);
      const listed = new Set((s.models ?? []).map((m) => m.id).filter((id) => !this.catalog.added.has(`${section} ${id}`)));
      for (const m of s.own) {
        // a hidden model and a retiring Daybreak alias (a saved ref runs on its named model) are not added
        if (m.hidden || RETIRED_ALIASES[m.id]) continue;
        if (!listed.has(m.id) && !out.some((e) => e.section === section && e.id === m.id)) out.push({ section, id: m.id, ...(m.name ? { name: m.name } : {}) });
      }
    }
    // a Claude plan has no list of its own: Conclave's catalog fills the claude section, once a signed in Claude account's list was read
    const claude = this.raw.filter((c) => USAGE_KIND[c.provider] === 'claude-usage' && !c.disabled && this.creds.get(c.name)?.models);
    if (claude.length) {
      const listed = new Set(claude.flatMap((c) => this.creds.get(c.name)!.models!.map((m) => m.id)).filter((id) => !this.catalog.added.has(`${CLAUDE_SECTION} ${id}`)));
      out.push(...claudeExtras(listed));
    }
    return out.sort((a, b) => a.section.localeCompare(b.section) || a.id.localeCompare(b.id));
  }

  /** builtin: give CLIProxyAPI the official catalog plus the plans' own models, or its own sources when there are none. One run at a time. */
  syncCatalog(force = false, strict = false): Promise<void> {
    this.catalogRun ??= this.doSyncCatalog(force, strict).finally(() => (this.catalogRun = undefined));
    return this.catalogRun;
  }

  private async doSyncCatalog(force: boolean, strict: boolean): Promise<void> {
    const mgmt = this.mgmt;
    if (this.mode() !== 'builtin' || !mgmt || mgmt.apiVersion !== 'v8' || this.closing) {
      if (strict) throw new HttpError(409, 'A running v8 built-in subscription service is required.');
      return;
    }
    const extras = this.catalogExtras();
    let ownerExtras: SubscriptionModelExtra[] = [];
    try { ownerExtras = readModelExtras(this.files.dir); }
    catch {
      if (strict) throw new HttpError(409, 'Could not read models.extra.json; repair it before saving models.');
      log.warn('Could not read models.extra.json; syncing plan models without manual extras.');
    }
    const before = this.catalog.path;
    if (!extras.length && !ownerExtras.length) {
      if (!before) return;
      try {
        await mgmt.setCatalog(undefined);
        this.catalog.path = undefined;
        this.catalog.added.clear();
        dropCatalogs(this.files.dir);
      } catch (err) {
        log.warn(`could not give CLIProxyAPI its own model catalog back: ${(err as Error).message}`);
        if (strict) throw new HttpError(502, 'Could not restore the upstream model catalog.');
        return;
      }
      await this.afterCatalog();
      return;
    }
    const now = Date.now();
    if (force || !this.catalog.base || now - (this.catalog.baseAt ?? 0) > CATALOG_MS) {
      // a failed read waits 10 minutes; the last good one stays
      if (!force && this.catalog.failedAt && now - this.catalog.failedAt < 10 * 60_000) {
        if (!this.catalog.base) return;
      } else {
        try {
          this.catalog.base = await fetchCatalog(this.f, this.opts.catalogUrls);
          this.catalog.baseAt = now;
          this.catalog.failedAt = undefined;
        } catch (err) {
          this.catalog.failedAt = now;
          log.warn(`${(err as Error).message}; a plan's own models stay out of CLIProxyAPI until it can be read`);
          if (!this.catalog.base) return;
        }
      }
    }
    const automatic = withExtras(this.catalog.base!, extras);
    const remaining = ownerExtras.filter((e) => !this.catalog.base![e.vendor]?.some((m) => m.id === e.id));
    const owner: CatalogExtra[] = [];
    for (const e of remaining) {
      try { owner.push(ownerCatalogExtra(e, this.catalog.base!)); }
      catch { log.warn('An extra model template changed upstream; keeping its saved override but not expanding its capabilities.'); }
    }
    const merged = withExtras(automatic.catalog, owner);
    const catalog = merged.catalog;
    const added = [...automatic.added, ...merged.added];
    const path = writeCatalog(this.files.dir, catalog);
    if (path === before) {
      if (remaining.length !== ownerExtras.length) writeModelExtras(this.files.dir, remaining);
      return;
    }
    try {
      await mgmt.setCatalog(path);
      this.catalog.path = path;
      this.catalog.added = new Set(added.map((e) => `${e.section} ${e.id}`));
      log.info(`CLIProxyAPI now knows ${added.map((e) => e.id).join(', ') || 'no new model'} from the plans' own model lists`);
    } catch (err) {
      log.warn(`could not give CLIProxyAPI the plans' own models: ${(err as Error).message}`);
      if (strict) throw new HttpError(502, 'Could not activate the model catalog. The previous catalog is unchanged.');
      return;
    }
    // Publication succeeded: only now can files used by the previous source go.
    try { dropCatalogs(this.files.dir, basename(path)); }
    catch { log.warn('Could not remove old model catalog files.'); }
    if (remaining.length !== ownerExtras.length) {
      try { writeModelExtras(this.files.dir, remaining); }
      catch { log.warn('Could not prune upstream-owned model overrides; retrying on the next refresh.'); }
    }
    await this.afterCatalog();
  }

  /** CLIProxyAPI registers the accounts' models again at once: read its lists, so the picker has what it now serves. */
  private async afterCatalog(): Promise<void> {
    await this.syncModels().catch((err) => log.debug(`model list after a catalog change: ${(err as Error).message}`));
    for (const c of this.raw) {
      const s = this.creds.get(c.name);
      if (s) s.modelsAt = 0;
    }
    await this.refreshModels(false, false);
    this.applyProvider();
    this.publish();
  }

  /** Write each credential's priority from the owner's order, where it differs. One run at a time. */
  syncPriorities(): Promise<void> {
    this.priorityRun ??= this.doSyncPriorities().finally(() => (this.priorityRun = undefined));
    return this.priorityRun;
  }

  private async doSyncPriorities(): Promise<void> {
    const mgmt = this.mgmt;
    if (!mgmt || this.closing || mgmt.apiVersion !== 'v8') return;
    // the owner's own CLIProxyAPI serves other tools too: change its priorities only once the owner set an order here
    if (this.mode() === 'external' && !this.accountService.ownerOrdered()) return;
    const want = this.accountService.credentialPriorities();
    let wrote = 0;
    for (const c of this.raw) {
      const p = want.get(c.name);
      if (p === undefined || p === c.priority) continue;
      try {
        await mgmt.setFields(c.name, { priority: p });
        c.priority = p;
        wrote++;
      } catch (err) {
        log.warn(`could not set the order of one account: ${(err as Error).message}`);
      }
    }
    if (wrote) this.feedAccounts();
  }

  private parked(): Record<string, number> {
    const p = this.engine.repos.kv.get<Record<string, number>>(KV_PARKED, {});
    return p && typeof p === 'object' ? p : {};
  }

  private saveParked(p: Record<string, number>): void {
    if (Object.keys(p).length) this.engine.repos.kv.set(KV_PARKED, p);
    else this.engine.repos.kv.delete(KV_PARKED);
  }

  /**
   * One cooldown authority (the hub's accounts): a plan blocked for more than
   * PARK_MIN_MS is disabled in CLIProxyAPI, so fill-first never sends it a
   * request, and enabled again once the block ends. The record survives a
   * crash, so the first read after a restart enables what is due. Accounts
   * the owner paused are disabled already and never recorded. One run at a time.
   */
  syncParked(): Promise<void> {
    this.parkRun ??= this.parkSerial(() => this.doSyncParked()).finally(() => (this.parkRun = undefined));
    return this.parkRun;
  }

  /** Park syncs and the owner's pause or Try now run one after another: a sync's copy of the record never undoes a pause made while it awaited. */
  private parkSerial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.parkQueue.then(fn, fn);
    this.parkQueue = run.catch(() => undefined);
    return run;
  }

  private async doSyncParked(): Promise<void> {
    const mgmt = this.mgmt;
    if (!mgmt || this.closing || mgmt.apiVersion !== 'v8' || !this.raw.length) return;
    const now = Date.now();
    const parked = this.parked();
    const blocks = this.accountService.gatewayBlocks();
    let changed = false;
    for (const c of this.raw) {
      const until = blocks.get(c.name);
      if (c.name in parked) {
        // a later block (another window full) keeps it parked longer
        if (until && until > parked[c.name]) {
          parked[c.name] = until;
          changed = true;
        }
        // held only while a fresh usage read still shows the window full: a read that shows room, or none recent, enables it now (and it is read again)
        if (until && parked[c.name] > now) continue;
        const why = parked[c.name] <= now ? 'its limit reset' : 'no fresh usage read shows it full';
        try {
          if (c.disabled) await mgmt.setFields(c.name, { disabled: false });
          delete parked[c.name];
          this.liftModels(c.name);
          changed = true;
          log.info(`${this.planName(c)} is back in CLIProxyAPI: ${why}`);
        } catch (err) {
          log.warn(`could not enable one account after its reset: ${(err as Error).message}`);
        }
      } else if (until && until - now > PARK_MIN_MS && !c.disabled && this.mode() !== 'external') {
        // the owner's own CLIProxyAPI serves other tools too: its accounts are only ever enabled again, never parked
        try {
          // recorded first: a crash between the two calls leaves an entry to clean up, never an account disabled with no record
          parked[c.name] = until;
          this.saveParked(parked);
          await mgmt.setFields(c.name, { disabled: true });
          changed = true;
          log.info(`${this.planName(c)} is parked in CLIProxyAPI until ${new Date(until).toISOString()}`);
        } catch (err) {
          delete parked[c.name];
          changed = true;
          log.warn(`could not park one account: ${(err as Error).message}`);
        }
      }
    }
    // a credential that is gone takes its entry
    for (const name of Object.keys(parked)) if (!this.raw.some((c) => c.name === name)) (delete parked[name], (changed = true));
    if (changed) {
      this.saveParked(parked);
      await this.readCredentials().catch((err) => log.debug(`credentials after parking: ${(err as Error).message}`));
    }
  }

  /** Drop a credential from the parked record: the owner decided about it. */
  private unpark(name: string): void {
    const p = this.parked();
    if (!(name in p)) return;
    delete p[name];
    this.saveParked(p);
    this.liftModels(name);
  }

  /** Its models are due: read at the next credentials read (a parked plan listed none, or an old prefix). */
  private liftModels(name: string): void {
    const s = this.cred(name);
    s.modelsAt = 0;
    s.ownAt = 0;
    this.lifted = true;
  }

  /** Read everything now: credentials, every account's plan usage and models. For the Refresh button. */
  async refreshAll(): Promise<void> {
    if (this.state !== 'on' || !this.mgmt) return;
    try {
      await this.readCredentials();
    } catch (err) {
      throw new HttpError(502, (err as Error).message);
    }
    await this.refreshUsage({ force: true });
    await this.refreshModels(true);
    await this.syncPriorities();
  }

  private credentialOrThrow(id: string): CliproxyCredentialFacts {
    const f = this.accountService.credentialOf(id);
    if (!f) throw new HttpError(404, 'That account is not signed in here any more. Reload the list.');
    return f;
  }

  /** Pause or resume a signed in account: CLIProxyAPI stops or starts using it. */
  async setPaused(id: string, paused: boolean): Promise<void> {
    const mgmt = this.requireMgmt();
    const f = this.credentialOrThrow(id);
    await this.parkSerial(async () => {
      try {
        await mgmt.setFields(f.name, { disabled: paused });
      } catch (err) {
        this.wrap(err);
      }
      // the owner's pause wins over the hub's park, and a resume brings it back now
      this.unpark(f.name);
    });
    await this.readCredentials().catch(() => undefined);
  }

  /**
   * A signed in plan's short name: its CLIProxyAPI prefix, so its models also
   * read neu/claude-opus-5-5 and Conclave can keep a request on it. Empty
   * removes it. Then the accounts and models are read again, as Refresh
   * models does. Returns the name as saved.
   */
  async setPrefix(id: string, raw: unknown): Promise<string> {
    if (typeof raw !== 'string') throw new HttpError(400, 'prefix must be text. Empty removes the short name.');
    const prefix = raw.trim();
    const format = prefixProblem(prefix);
    if (format) throw new HttpError(400, format.message);
    if (this.accountService.account(id)?.kind === 'api') throw new HttpError(400, 'A short name is for a signed in plan. An API key is picked by its own provider.');
    const mgmt = this.requireMgmt();
    const f = this.credentialOrThrow(id);
    const taken = this.raw.filter((c) => c.name !== f.name && this.prefixOf(c)).map((c) => this.prefixOf(c)!);
    const clash = prefixProblem(prefix, taken);
    if (clash) throw new HttpError(409, clash.message);
    if (prefix !== (f.prefix ?? '')) {
      try {
        await mgmt.setFields(f.name, { prefix });
      } catch (err) {
        this.wrap(err);
      }
    }
    // the credentials list does not carry it: the hub knows it now, and the models read below confirms it
    this.cred(f.name).prefix = prefix;
    this.cred(f.name).wrote = { prefix, at: Date.now() };
    await this.readCredentials().catch((err) => log.debug(`credentials after a short name: ${(err as Error).message}`));
    await this.readModels().catch((err) => log.warn(`model list after a short name: ${(err as Error).message}`));
    return prefix;
  }

  /** "Try now": clear CLIProxyAPI's cooldown on the account and read it again. */
  async tryNow(id: string): Promise<void> {
    const mgmt = this.requireMgmt();
    const f = this.credentialOrThrow(id);
    if (!f.authIndex) throw new HttpError(409, 'CLIProxyAPI has not given this account an index yet. Try again in a minute.');
    await this.parkSerial(async () => {
      try {
        await mgmt.resetCooldown(f.authIndex!);
        if (f.name in this.parked()) await mgmt.setFields(f.name, { disabled: false });
      } catch (err) {
        this.wrap(err);
      }
      this.unpark(f.name);
    });
    this.accountService.clearBlock(id);
    await this.readCredentials().catch(() => undefined);
    const s = this.creds.get(f.name);
    if (s) s.backoff = 0;
    await this.refreshUsage({ due: true });
  }

  /** An AccountsError from the service as an HttpError. */
  static http(err: unknown): never {
    if (err instanceof AccountsError) throw new HttpError(err.status, err.message);
    throw err;
  }

  private async sync(): Promise<void> {
    await this.syncModels().catch((err) => log.warn(`model list: ${(err as Error).message}`));
    await this.syncAccounts();
    // new accounts: their models and plan usage now, and their place in the order
    await this.refreshModels();
    await this.refreshUsage();
    await this.syncPriorities();
    this.publish();
  }

  /** The sync timer: models and accounts again, finished sign-ins forgotten, an external one checked. */
  private async tick(): Promise<void> {
    const now = Date.now();
    for (const [k, s] of this.signIns) {
      if ((s.done && now - s.done > 120_000) || now > s.expiresAt + 120_000) {
        s.catcher?.stop();
        this.signIns.delete(k);
      }
    }
    if (this.state !== 'on' || this.updating) return;
    try {
      await this.syncModels();
      await this.syncAccounts();
      // the official catalog under the plans' own models, read again as often as CLIProxyAPI reads its own
      if (this.catalog.path) await this.syncCatalog();
      this.publish();
      void this.autoUpdate();
      // Find new models: refresh, diff and probe every 3 hours
      this.autoDiscover();
    } catch (err) {
      if (this.mode() === 'external') {
        const gen = this.gen;
        const wait = this.nextBackoff();
        this.setState('error', `Trying again in ${Math.max(1, Math.round(wait / 1000))} seconds.`, (err as Error).message);
        this.schedule(() => {
          if (this.mode() === 'external' && gen === this.gen) void this.connectExternal(gen);
        }, wait);
      }
    }
  }

  private pluginInstallProblem(): string | undefined {
    return this.cfg().binary
      ? 'This CLIProxyAPI is an explicit binary override. Enable the plugins in that runtime yourself, or remove the override to use the managed plugin-capable release.'
      : pluginHostProblem(this.opts);
  }

  private providerCards(): SubscriptionProviderDto[] {
    const pin = pinFor(this.version ?? this.binary?.version, this.pins);
    const installable = this.mode() === 'builtin' && !this.pluginInstallProblem() ? Object.keys(SUBSCRIPTION_PLUGINS) : [];
    const ids = [...new Set(withVia([...pin.providers, ...this.plugins.map((p) => p.id), ...installable]))];
    return ids.map((id) => {
      const info = PROVIDER_INFO[id];
      const plugin = this.plugins.find((p) => p.id === id);
      return {
        id,
        name: info?.name ?? plugin?.name ?? id,
        plan: info?.plan ?? 'Added by a CLIProxyAPI plugin',
        flow: info?.flow ?? 'redirect',
        accounts: this.accounts.filter((a) => a.provider === id).length,
        ...(info?.more || !info ? { more: true } : {}),
      };
    });
  }

  private modelGroups(): SubscriptionModelGroupDto[] {
    const anthropic = ANTHROPIC_MODELS.map(wirePattern);
    const order = (id: string) => {
      const m = splitAccount(id).model.toLowerCase();
      const i = ['claude', 'gpt', 'o', 'gemini', 'grok', 'kimi', 'muse'].findIndex((p) => m.startsWith(p));
      return i < 0 ? 9 : i;
    };
    const groups = new Map<string, SubscriptionModelGroupDto>();
    for (const m of [...this.allModels()].sort((a, b) => order(a.id) - order(b.id) || a.id.localeCompare(b.id))) {
      const { account } = splitAccount(m.id);
      const g = groups.get(account) ?? { account, label: account || 'Main accounts', models: [] };
      groups.set(account, g);
      // the same name the model picker shows (SplitWireProvider.model): "Claude Opus 5.5, neu"
      const name = lookupModel(PROVIDER_ID, m.id).name;
      g.models.push({ id: m.id, ref: `${PROVIDER_ID}/${m.id}`, name: account && name !== m.id ? `${name}, ${account}` : name, wire: anthropic.some((re) => re.test(m.id)) ? 'anthropic' : 'openai', ...(m.ownedBy ? { ownedBy: m.ownedBy } : {}) });
    }
    return [...groups.values()].sort((a, b) => (a.account ? 1 : 0) - (b.account ? 1 : 0) || a.account.localeCompare(b.account));
  }

  /** A providers.cliproxy the owner set up by hand: the external form starts from it. */
  private suggested(): SubscriptionsStatus['suggested'] {
    if (this.mode() === 'external') return undefined;
    const user = this.engine.config.getUser().providers?.[PROVIDER_ID];
    if (!user?.baseUrl && user?.enabled !== true) return undefined;
    const url = cleanRoot(user.baseUrl ?? DEFAULT_BASE);
    if (!url) return undefined;
    const key = !!user.apiKey || this.engine.config.secretNames().providers.includes(PROVIDER_ID) || !!process.env.CLIPROXY_API_KEY;
    return { url, key };
  }

  status(): SubscriptionsStatus {
    const mode = this.mode();
    const cfg = this.cfg();
    const newest = newestPin(this.pins);
    const b = this.binary;
    return {
      mode,
      state: this.state,
      since: this.since,
      detail: this.detail,
      error: this.error,
      provider: PROVIDER_ID,
      version: mode === 'off' ? undefined : (this.version ?? b?.version),
      binary: mode === 'builtin' && b ? { path: b.path, version: b.version, managed: b.managed, verified: b.verified, sha256: b.sha256 } : undefined,
      pinned: { version: newest.version, repo: `github.com/${CLIPROXY_REPO}`, license: 'MIT' },
      updater: this.updateStatus(),
      external: mode === 'external' ? { url: cleanRoot(cfg.url) ?? cfg.url ?? '', key: !!this.externalKey(), managementKey: !!(cfg.managementKey && this.engine.config.expand(cfg.managementKey)) } : undefined,
      management: !!this.mgmt && this.state === 'on',
      managementNote: mode === 'off' ? undefined : this.mgmtNote,
      providers: mode === 'off' ? this.offCards() : this.providerCards(),
      accounts: this.accounts,
      models: this.modelGroups(),
      suggested: this.suggested(),
    };
  }

  /** Off: the cards of the version this hub would install, so the page can say what turning it on gives. */
  private offCards(): SubscriptionProviderDto[] {
    return subscriptionCards(newestPin(this.pins), !this.pluginInstallProblem());
  }

  // -------------------------------------------------------------------------
  // Owner actions (routes)
  // -------------------------------------------------------------------------

  async set(input: SubscriptionsSettingsInput): Promise<SubscriptionsStatus> {
    if (input.mode !== undefined && !MODES.includes(input.mode)) throw new HttpError(400, `mode must be one of ${MODES.join(', ')}`);
    for (const k of ['url', 'key'] as const) if (input[k] !== undefined && typeof input[k] !== 'string') throw new HttpError(400, `${k} must be a string`);
    if (input.managementKey !== undefined && input.managementKey !== null && typeof input.managementKey !== 'string') throw new HttpError(400, 'managementKey must be a string or null');
    const cur = this.cfg();
    const mode = input.mode ?? cur.mode ?? 'off';
    let url = cur.url;
    if (input.url !== undefined) {
      if (!input.url.trim()) url = undefined;
      else {
        url = cleanRoot(input.url);
        if (!url) throw new HttpError(400, 'Use an address like http://192.168.1.10:8317, with no ? or # part.');
      }
    }
    const next: CliproxyConfig = { ...cur, mode };
    if (url) next.url = url;
    else delete next.url;
    if (mode === 'external') {
      if (!url) throw new HttpError(400, 'Type the address of your CLIProxyAPI, for example http://192.168.1.10:8317.');
      const key = input.key?.trim();
      if (key) {
        this.engine.config.setSecret('values', EXT_KEY_SECRET, key);
        next.key = `\${secret:${EXT_KEY_SECRET}}`;
      }
      const hasKey = !!key || !!(next.key && this.engine.config.expand(next.key)) || !!this.externalKey();
      if (!hasKey) throw new HttpError(400, 'Paste a client key: one of access.api-keys in its config.yaml.');
    }
    if (input.managementKey === null) {
      this.engine.config.setSecret('values', EXT_MGMT_SECRET, undefined);
      delete next.managementKey;
    } else if (input.managementKey?.trim()) {
      this.engine.config.setSecret('values', EXT_MGMT_SECRET, input.managementKey.trim());
      next.managementKey = `\${secret:${EXT_MGMT_SECRET}}`;
    }
    const user = structuredClone(this.engine.config.getUser()) as Record<string, any>;
    user.models = { ...(user.models ?? {}), cliproxy: next };
    this.engine.config.replace(user);
    // external: answer once the hub reached it (or could not), so the form shows the result
    await this.reconcile(true);
    return this.status();
  }

  updateStatus(): SubscriptionsStatus['updater'] {
    const b = this.binary;
    if (!this.updater || this.mode() !== 'builtin' || !b?.managed) return undefined;
    return this.updater.status(this.version ?? b.version, existsSync(`${managedPath(this.engine.config.paths.home, this.opts.platform)}.prev`));
  }

  setChannel(input: { channel?: unknown; trust?: unknown }): SubscriptionsStatus['updater'] {
    if (!this.updater) throw new HttpError(409, 'Only the CLIProxyAPI the hub runs updates itself.');
    if (input.channel !== 'stable' && input.channel !== 'off') throw new HttpError(400, 'channel must be stable or off');
    if (input.trust !== undefined && typeof input.trust !== 'boolean') throw new HttpError(400, 'trust must be true or false');
    this.updater.setChannel(input.channel, input.trust);
    this.publish();
    return this.updateStatus() ?? this.updater.status(undefined, false);
  }

  private canSwap(): CpaUpdater {
    if (this.mode() !== 'builtin' || !this.updater) throw new HttpError(409, 'Update is for the CLIProxyAPI the hub runs. Pick "Run it on the hub" first.');
    if (this.cfg().binary) throw new HttpError(409, 'The hub runs your own copy (models.cliproxy.binary). Update that copy yourself.');
    if (this.updating || this.startRun) throw new HttpError(409, 'CLIProxyAPI is starting. Try again in a moment.');
    return this.updater;
  }

  /** The Update button: `tag` or the newest stable release, any age, a major version too. */
  async update(actor: string, tag?: unknown): Promise<SubscriptionsStatus> {
    const u = this.canSwap();
    if (tag !== undefined && (typeof tag !== 'string' || !/^v\d+\.\d+\.\d+$/.test(tag))) throw new HttpError(400, 'tag must look like v8.1.23');
    let pin: Pin;
    try {
      pin = await u.manual(tag, this.binary?.version);
    } catch (err) {
      throw new HttpError(409, (err as Error).message);
    }
    return this.swapTo(pin, actor);
  }

  /** The sync timer: install the release the updater says is due (updater.ts: trust, age, major, 02:00-06:00). */
  async autoUpdate(): Promise<void> {
    const u = this.updater;
    if (!u || this.autoRun || this.updating || this.state !== 'on' || this.mode() !== 'builtin' || this.cfg().binary || !this.binary?.managed) return;
    this.autoRun = true;
    try {
      let pin: Pin | undefined;
      try {
        pin = await u.due(this.version ?? this.binary.version);
        u.save();
      } catch (err) {
        u.end('failed', (err as Error).message);
        log.warn(`CLIProxyAPI update: ${(err as Error).message}`);
      }
      if (pin) await this.swapTo(pin, 'hub').catch(() => undefined);
    } finally {
      this.autoRun = false;
      this.publish();
    }
  }

  /**
   * Install, test-start on a side port with an empty auth folder, wait for
   * answers in flight, hold new calls, restart on the new program, then check
   * the accounts, the models and one 1-token call per vendor. Any failure puts
   * the old program back and marks the release bad.
   */
  private async swapTo(pin: Pin, actor: string): Promise<SubscriptionsStatus> {
    const u = this.canSwap();
    const home = this.engine.config.paths.home;
    const from = this.binary?.version;
    const names = this.raw.map((c) => c.name);
    const models = this.modelIds.map((m) => m.id);
    this.updating = true;
    const gen = ++this.gen;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    try {
      u.begin(from, pin.tag);
      this.setState('installing', `Downloading CLIProxyAPI ${pin.version}`);
      let step = 'install' as 'install' | 'test' | 'busy';
      try {
        await installRelease({
          home,
          pin,
          base: this.opts.releaseBase,
          fetch: this.opts.fetch,
          platform: this.opts.platform,
          arch: this.opts.arch,
          glibcVersion: this.opts.glibcVersion,
          probe: (p) => this.probe(p),
          onProgress: (done, total) => {
            const now = Date.now();
            if (now - this.lastProgress < 400 && done !== total) return;
            this.lastProgress = now;
            this.setState('installing', total ? `Downloading CLIProxyAPI ${pin.version}, ${mb(done)} of ${mb(total)} MB` : `Downloading CLIProxyAPI ${pin.version}`);
          },
          // test-start cli-proxy-api.new, wait for answers in flight, hold new calls; only then it takes the name
          beforeSwap: async (staged) => {
            step = 'test';
            await this.preflight(staged);
            step = 'busy';
            const n = (await this.gate.drain(this.opts.drainMs ?? 600_000)) ? 0 : this.gate.active;
            if (n) throw new Error(`${n} ${n === 1 ? 'request is' : 'requests are'} still running`);
            step = 'install';
            this.gate.hold(this.opts.holdMs ?? 15_000);
          },
        });
      } catch (err) {
        // the old one keeps running; a build that does not start is never tried again
        this.gate.release();
        const e = (err as Error).message;
        const msg = step === 'test' ? `CLIProxyAPI ${pin.version} failed its test start (${e}). Nothing was changed.` : step === 'busy' ? `CLIProxyAPI ${pin.version} waits: ${e}. Nothing was changed.` : e;
        // busy: the night run tries again on its next tick
        if (step === 'busy') u.end('staged', msg);
        else u.end('failed', msg, step === 'test' ? pin.tag : undefined);
        this.audit('subscriptions.update', msg, actor);
        this.setState(this.runner ? 'on' : 'error', undefined, this.runner ? undefined : this.error);
        throw step === 'busy' ? new HttpError(409, `${e}. Try the update again when they finish.`) : new HttpError(502, msg);
      }
      let why: string | undefined;
      try {
        await this.stopRunner();
        this.binary = undefined;
        await this.launch(gen);
        why = await this.postChecks(names, models);
      } catch (err) {
        why = `did not start (${(err as Error).message})`;
      }
      if (why) {
        await this.revert(pin.tag, `${pin.version} ${why}`, actor);
        this.gate.release();
        throw new HttpError(502, `CLIProxyAPI ${pin.version} ${why}. The hub went back to ${this.version ?? from}.`);
      }
      this.gate.release();
      u.watching();
      this.gate.startWatch();
      if (this.watchTimer) clearTimeout(this.watchTimer);
      this.watchTimer = setTimeout(() => {
        this.gate.watch = undefined;
        if (u.s.phase === 'watching') u.end('idle');
        this.publish();
        // the watch passed: members move to the new program, one at a time (SPEC §3.7)
        void this.restartMembers?.().catch(() => undefined);
      }, this.opts.watchMs ?? WATCH_MS);
      (this.watchTimer as { unref?: () => void }).unref?.();
      this.audit('subscriptions.update', `${from ?? 'none'} -> ${pin.version}`, actor);
      // a new CLIProxyAPI may route models the old one could not
      this.autoDiscover(true);
      return this.status();
    } finally {
      this.updating = false;
    }
  }

  /** The staged program on a free port with an empty auth folder (refresh tokens are single use): /healthz, management v8, /v1/models. */
  private async preflight(bin: string): Promise<void> {
    const dir = join(this.files.dir, 'preflight');
    rmSync(dir, { recursive: true, force: true });
    const files = { dir, config: join(dir, 'config.yaml'), auth: join(dir, 'auth'), pids: join(dir, 'pids') };
    const port = await freePort();
    if (!port) throw new Error('no free port');
    const keys = this.keys();
    writeConfig(files, { port, managementHash: await Bun.password.hash(keys.mgmt, { algorithm: 'bcrypt', cost: 10 }), clientKey: keys.client, authDir: files.auth, pluginsEnabled: false });
    // pids: a hub killed during the test start reaps it on its next start (recover)
    const runner = new CliRunner({ bin, args: ['-config', files.config], env: cliproxyEnv(process.env, dir), cwd: dir, port, spawn: this.opts.spawn, readyTimeoutMs: this.opts.readyTimeoutMs, secrets: () => [keys.mgmt, keys.client], onWarning: () => undefined, pids: new PidFile(files.pids) });
    try {
      await runner.start();
      const root = `http://127.0.0.1:${port}`;
      if ((await new Management(root, keys.mgmt, this.f).detect()) !== 'v8') throw new Error('its management API does not answer');
      const r = await this.f(`${root}/v1/models`, { headers: { authorization: `Bearer ${keys.client}` }, signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`/v1/models answered ${r.status}`);
    } finally {
      await runner.stop().catch(() => undefined);
      rmSync(dir, { recursive: true, force: true });
    }
  }

  /** After a swap: the same accounts, no model gone, one 1-token verify per vendor with a ready account. Undefined when all pass. */
  private async postChecks(names: string[], models: string[]): Promise<string | undefined> {
    const now = new Set(this.raw.map((c) => c.name));
    const lost = names.filter((n) => !now.has(n));
    if (lost.length) return `lost ${lost.length} signed-in ${lost.length === 1 ? 'account' : 'accounts'}`;
    const ids = new Set(this.modelIds.map((m) => m.id));
    const gone = models.filter((m) => !ids.has(m));
    if (gone.length) return `no longer lists ${gone.slice(0, 3).join(', ')}`;
    const done = new Set<string>();
    for (const c of this.raw) {
      const vendor = this.sectionOf(c);
      const model = this.creds.get(c.name)?.models?.[0]?.id;
      if (done.has(vendor) || c.disabled || c.unavailable || !model) continue;
      done.add(vendor);
      try {
        // false: this CLIProxyAPI has no verify route; the checks above stand
        await this.mgmt!.verifyModel(c.name, splitAccount(model).model);
      } catch {
        return `failed its test call on a ${vendor} account`;
      }
    }
    return undefined;
  }

  /** Put the program from before the update back and start it, then the members. The auth folder is never touched. */
  private async revert(bad: string, why: string, actor: string): Promise<void> {
    const home = this.engine.config.paths.home;
    await this.stopRunner();
    const back = rollback(home, this.opts.platform);
    this.updater?.end(back ? 'rolledback' : 'failed', why, bad);
    this.audit('subscriptions.update', `${why}${back ? `; back on ${installedBinary(home, this.opts.platform)?.version ?? 'the copy before'}` : ''}`, actor);
    if (actor === 'hub') this.engine.notifyEvent?.('errors', { title: 'CLIProxyAPI update rolled back', body: why, level: 'error', link: '/settings/accounts#cliproxy' });
    this.binary = undefined;
    await this.launch(++this.gen).catch((e) => this.setState('error', undefined, (e as Error).message));
    // a member restarted during the watch runs the new program
    if (back) void this.restartMembers?.().catch(() => undefined);
  }

  /** Roll back: the button, or the watch after an update. The version it leaves is not installed again. */
  async rollbackNow(actor: string, why?: string): Promise<SubscriptionsStatus> {
    this.canSwap();
    if (!existsSync(`${managedPath(this.engine.config.paths.home, this.opts.platform)}.prev`)) throw new HttpError(409, 'There is no earlier CLIProxyAPI to go back to.');
    this.updating = true;
    this.gate.watch = undefined;
    if (this.watchTimer) clearTimeout(this.watchTimer);
    const cur = this.version ?? this.binary?.version ?? '';
    try {
      await this.revert(`v${cur}`, why ?? `went back from ${cur}`, actor);
    } finally {
      this.updating = false;
    }
    return this.status();
  }

  /** A hub stopped during a swap: the test start goes, the new program goes and the old one comes back. */
  private recover(): void {
    const u = this.updater;
    if (!u) return;
    const home = this.engine.config.paths.home;
    const pf = join(this.files.dir, 'preflight');
    if (existsSync(join(pf, 'pids'))) {
      const stale = new PidFile(join(pf, 'pids')).reap({ isOurs: (pid) => processMatches(pid, (cmd) => cmd.includes(join(pf, 'config.yaml'))) });
      if (stale.length) log.info(`stopped ${stale.length} CLIProxyAPI test start left by an earlier run (pid ${stale.join(', ')})`);
    }
    rmSync(pf, { recursive: true, force: true });
    // killed between the two renames (release.ts install): no program, the old one is .prev
    const restored = !existsSync(managedPath(home, this.opts.platform)) && rollback(home, this.opts.platform);
    if (restored) log.warn('CLIProxyAPI was missing after an interrupted update; the copy before it is back');
    if (u.s.phase === 'watching') u.end('idle');
    const swap = u.s.swap;
    if (!swap) return;
    const now = restored ? undefined : readReceipt(managedPath(home, this.opts.platform))?.version;
    const back = restored || (!!now && compareVersions(now, swap.to) === 0 && rollback(home, this.opts.platform));
    const why = `The hub stopped while it installed CLIProxyAPI ${swap.to}${back ? `; back on ${swap.from ?? 'the copy before'}` : ''}.`;
    u.end(back ? 'rolledback' : 'failed', why, back ? swap.to : undefined);
    this.audit('subscriptions.update', why);
  }

  private requireMgmt(): Management {
    if (this.mode() === 'off') throw new HttpError(409, 'Subscriptions are off. Run CLIProxyAPI on the hub, or connect the one you run, first.');
    if (!this.mgmt || this.state !== 'on') throw new HttpError(409, this.mgmtNote ?? (this.state === 'on' ? 'Sign-in is not available here.' : 'CLIProxyAPI is not running yet. Wait until it is on.'));
    return this.mgmt;
  }

  private wrap(err: unknown): never {
    if (err instanceof HttpError) throw err;
    if (err instanceof ManagementError) throw new HttpError(err.status === 400 ? 400 : err.status === 409 ? 409 : err.status === 0 ? 502 : err.status >= 500 ? 502 : 409, err.message);
    throw err;
  }

  private dto(s: SignIn): SignInStatusDto {
    return { state: s.state, status: s.status, ...(s.error ? { error: s.error } : {}), ...(s.account ? { account: s.account } : {}) };
  }

  private endSignIns(): void {
    for (const s of this.signIns.values()) {
      s.catcher?.stop();
      if (s.status === 'wait') {
        s.status = 'cancelled';
        s.done = Date.now();
      }
    }
  }

  /**
   * Start a sign-in. `local`: the request came from the hub's own computer,
   * so the hub may catch the provider's localhost redirect itself.
   */
  async startSignIn(provider: unknown, local: boolean, actor: string): Promise<SignInStartDto> {
    if (typeof provider !== 'string' || !provider.trim()) throw new HttpError(400, 'provider is required');
    const id = provider.trim().toLowerCase();
    const via = SIGN_IN_VIA[id] ?? id;
    const mgmt = this.requireMgmt();
    // 8.1.0+ signs in to Copilot itself and its executor wins over the plugin's: never install the plugin there
    const native = pinFor(this.version ?? this.binary?.version, this.pins).providers.includes(via);
    const plugin = !native && Object.hasOwn(SUBSCRIPTION_PLUGINS, via);
    if (plugin && this.mode() === 'builtin' && !this.plugins.some((p) => p.id === via)) {
      const problem = this.pluginInstallProblem();
      if (problem) throw new HttpError(400, problem);
    }
    if (!this.providerCards().some((p) => p.id === id)) throw new HttpError(400, `This CLIProxyAPI does not sign in to ${id}. Pick one of the cards.`);
    await this.syncAccounts();
    let start;
    try {
      if (this.mode() === 'builtin' && plugin) await mgmt.ensureSubscriptionPlugin(via);
      start = await mgmt.authUrl(id);
    } catch (err) {
      this.wrap(err);
    }
    const ttl = start.expiresIn ? start.expiresIn * 1000 : 10 * 60_000;
    const s: SignIn = { state: start.state, provider: id, flow: start.flow, url: start.url, userCode: start.userCode, expiresAt: Date.now() + ttl, status: 'wait', before: new Set(this.accounts.map((a) => a.name)), caught: false, mgmt, actor, stamps: new Map(this.raw.map((c) => [c.name, c.updatedAt])) };
    if (start.flow === 'redirect') {
      const r = redirectOf(start.url);
      if (r) {
        s.callbackHost = r.host;
        const port = Number(r.port || (r.protocol === 'https:' ? 443 : 80));
        // Kiro's social redirect carries the plugin's own state on another path: always pasted
        if (local && isLoopbackHost(r.hostname) && via === id) {
          if (this.mode() === 'builtin' && port === this.port) s.caught = true; // CLIProxyAPI itself answers there
          else if (r.protocol === 'http:') {
            const catcher = (this.opts.catcher ?? catchRedirect)({
              port,
              path: r.pathname,
              state: start.state,
              onHit: async (url) => {
                try {
                  await this.finishSignIn(start.state, url);
                  const done = await this.waitFor(start.state, 15_000);
                  return done.status === 'ok' ? { ok: true, message: 'You can close this tab and go back to Conclave.' } : done.status === 'wait' ? { ok: true, message: 'The hub has it. Go back to Conclave; the account shows up in a moment.' } : { ok: false, message: done.error ?? 'Go back to Conclave and start the sign-in again.' };
                } catch (err) {
                  return { ok: false, message: (err as Error).message };
                }
              },
            });
            if (catcher) {
              s.catcher = catcher;
              s.caught = true;
            }
          }
        }
      }
    }
    this.signIns.set(s.state, s);
    return { state: s.state, provider: id, url: s.url, flow: s.flow, ...(s.userCode ? { userCode: s.userCode } : {}), expiresAt: s.expiresAt, caught: s.caught, ...(s.callbackHost ? { callbackHost: s.callbackHost } : {}) };
  }

  private session(state: string): SignIn {
    const s = this.signIns.get(state);
    if (!s) throw new HttpError(404, 'That sign-in ended or was not started here. Start it again.');
    return s;
  }

  private finish(s: SignIn, status: 'ok' | 'error' | 'cancelled', error?: string): void {
    s.status = status;
    s.error = error;
    s.done = Date.now();
    s.catcher?.stop();
    s.catcher = undefined;
  }

  /** Poll once: wait, ok (the account is saved), error. */
  async signIn(state: string): Promise<SignInStatusDto> {
    const s = this.session(state);
    if (s.status !== 'wait') return this.dto(s);
    if (Date.now() > s.expiresAt) {
      await s.mgmt.cancel(state);
      this.finish(s, 'error', 'The sign-in timed out. Start it again.');
      return this.dto(s);
    }
    let st;
    try {
      st = await s.mgmt.status(state);
    } catch (err) {
      // CLIProxyAPI restarting: keep waiting, the next poll may answer
      if (err instanceof ManagementError && err.status === 0) return this.dto(s);
      this.wrap(err);
    }
    if (s.status !== 'wait') return this.dto(s);
    if (st.status === 'wait') return this.dto(s);
    if (st.status === 'error') {
      this.finish(s, 'error', st.error);
      return this.dto(s);
    }
    await this.syncModels().catch(() => undefined);
    await this.syncAccounts();
    // signed in again (its file written since, same type): what it could not run is asked again (a plan upgrade).
    // shortcut: a token refresh of a same-type plan during the sign-in looks the same; it costs one refused turn
    let again = false;
    const type = SIGN_IN_VIA[s.provider] ?? s.provider;
    for (const c of this.raw) {
      const st = this.creds.get(c.name);
      if (!st?.notOn?.size || c.provider !== type || !s.stamps.has(c.name) || c.updatedAt === s.stamps.get(c.name)) continue;
      st.notOn.clear();
      // its old not-supported cooldowns stay in the proxy (a reset would clear its quota ones too): they are not read again
      st.stale = new Set((c.cooldowns ?? []).filter((cd) => cd.scope === 'model' && cd.model && NOT_ON_PLAN.has(cd.reason)).map((cd) => `${splitAccount(cd.model!).model}@${cd.retryAt}`));
      again = true;
      log.info(`${PROVIDER_ID}: ${this.planName(c)} was signed in again; the models it could not run are offered again`);
    }
    if (again) (this.saveNotOn(), this.feedAccounts(), this.applyProvider());
    // signed in again: the owner wants it now, so the hub's park goes and its old windows with it; a fresh read that is still full parks it again
    const reparked = this.raw.filter((c) => c.name in this.parked() && c.provider === type && (!s.stamps.has(c.name) || c.updatedAt !== s.stamps.get(c.name)));
    if (reparked.length) {
      await this.parkSerial(async () => {
        for (const c of reparked) {
          await this.mgmt?.setFields(c.name, { disabled: false }).catch((err) => log.warn(`could not enable one account after its sign-in: ${(err as Error).message}`));
          this.unpark(c.name);
          const st = this.creds.get(c.name);
          if (st) (st.windows = [], (st.usageNext = 0), (st.backoff = 0));
          log.info(`${PROVIDER_ID}: ${this.planName(c)} was signed in again; it is no longer parked`);
        }
      });
      await this.readCredentials().catch(() => undefined);
    }
    // signed in again here (its file written since): Daybreak is tried on it again, with the hardware key the owner used
    // shortcut: a token refresh of a same-type plan during the sign-in looks the same; it costs one failed Daybreak call
    const marked = this.raw.filter((c) => this.marks().has(c.name) && c.provider === type && (!s.stamps.has(c.name) || c.updatedAt !== s.stamps.get(c.name)));
    for (const c of marked) {
      this.marks().delete(c.name);
      log.info(`${PROVIDER_ID}: ${this.planName(c)} was signed in again; Daybreak is tried on it again`);
    }
    if (marked.length) ((this.accounts = this.raw.map((c) => this.toAccount(c))), this.saveMarks(), this.feedAccounts(), this.applyProvider());
    const added = this.accounts.filter((a) => !s.before.has(a.name));
    s.account = added.find((a) => a.provider === (SIGN_IN_VIA[s.provider] ?? s.provider)) ?? added[0];
    // the new account's models, plan usage and place in the order
    void this.refreshModels()
      .then(() => this.refreshUsage())
      .then(() => this.syncPriorities())
      .catch(() => undefined);
    this.finish(s, 'ok');
    const name = PROVIDER_INFO[s.provider]?.name ?? s.provider;
    this.audit('subscriptions.signin', `${name}${s.account?.label ? ` ${s.account.label}` : ''}`, s.actor);
    this.publish();
    return this.dto(s);
  }

  /** Poll until it is no longer waiting, or ms pass. */
  private async waitFor(state: string, ms: number): Promise<SignInStatusDto> {
    const end = Date.now() + ms;
    let last = await this.signIn(state);
    while (last.status === 'wait' && Date.now() < end) {
      await Bun.sleep(250);
      last = await this.signIn(state);
    }
    return last;
  }

  /** The address from the browser bar (or the catcher): give it to CLIProxyAPI as redirect_url. */
  async finishSignIn(state: string, pasted: unknown): Promise<SignInStatusDto> {
    const s = this.session(state);
    if (s.status !== 'wait') return this.dto(s);
    if (s.flow !== 'redirect') throw new HttpError(400, 'This sign-in finishes on the provider\'s page with the code. There is no address to paste.');
    // a Kiro social address carries the plugin's own state; the plugin checks it
    const url = pastedCallback(pasted, SIGN_IN_VIA[s.provider] ? undefined : state);
    try {
      await s.mgmt.callback(s.provider, state, url);
    } catch (err) {
      this.wrap(err);
    }
    // the code exchange runs in CLIProxyAPI; it usually finishes within a second or two
    return this.waitFor(state, 3_000);
  }

  async cancelSignIn(state: string): Promise<SignInStatusDto> {
    const s = this.session(state);
    if (s.status === 'wait') {
      await s.mgmt.cancel(state);
      this.finish(s, 'cancelled');
    }
    return this.dto(s);
  }

  private account(name: string): SubscriptionAccountDto {
    const a = this.accounts.find((x) => x.name === name);
    if (!a) throw new HttpError(404, 'That account is not signed in here any more. Reload the list.');
    return a;
  }

  async removeAccount(name: string, actor: string): Promise<SubscriptionsStatus> {
    const mgmt = this.requireMgmt();
    await this.syncAccounts();
    const a = this.account(name);
    try {
      await mgmt.remove(name);
    } catch (err) {
      this.wrap(err);
    }
    // the saved account, its place in every order and refusal fallback entries pinned to it go too
    const id = this.accountService.status().accounts.find((x) => x.credential === name)?.id;
    if (id) this.accountService.forget(id);
    this.audit('subscriptions.remove', `${a.providerName}${a.label ? ` ${a.label}` : ''}`, actor);
    await this.sync();
    return this.status();
  }

  async refreshAccount(name: string, actor: string): Promise<SubscriptionsStatus> {
    const mgmt = this.requireMgmt();
    const a = this.account(name);
    if (!a.canRefresh) throw new HttpError(409, 'This account cannot be refreshed. Remove it and sign in again.');
    try {
      await mgmt.refresh(name);
    } catch (err) {
      this.wrap(err);
    }
    this.audit('subscriptions.refresh', `${a.providerName}${a.label ? ` ${a.label}` : ''}`, actor);
    await this.sync();
    return this.status();
  }
}
