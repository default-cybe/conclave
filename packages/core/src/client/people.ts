/**
 * Accounts on one hub (docs/design/ACCOUNTS.md): who you are (/api/me) and,
 * for the owner, the people on the hub (/api/people).
 */

export type AccountRole = 'owner' | 'member';

/** Who a token signs in as. Pairing and login replies carry it. */
export interface AccountRef {
  id: string;
  /** The sign-in name: one word, unique on the hub. */
  name: string;
  /** What the apps show and greet by ("Kai Ahir"). Missing: none given (the owner's default account), or an older hub. */
  displayName?: string;
  role: AccountRole;
  /** Public profile image revision, fetched with authentication. */
  avatarVersion?: number;
}

/** What the owner's account is called until the owner gives a name (core people/migrate.ts). */
export const OWNER_DEFAULT_NAME = 'owner';

/** The longest display name, in characters. */
export const DISPLAY_NAME_MAX = 60;
/** What a display name may hold: letters of any script, digits, spaces and common punctuation. */
const DISPLAY_NAME_RE = /^[\p{L}\p{M}\p{N} .,'’‘"“”()&!?@+:;/#_~-]+$/u;

/** A display name as it is kept: trimmed, each run of spaces one space. */
export function tidyDisplayName(v: string): string {
  return v.trim().replace(/\s+/g, ' ');
}

/**
 * Why this cannot be a display name, or undefined when it can. Checked after
 * tidyDisplayName; empty is no display name, which is fine. The hub checks
 * the same (core people/store.ts checkDisplayName).
 */
export function displayNameProblem(v: string): string | undefined {
  const n = tidyDisplayName(v);
  if (!n) return undefined;
  if ([...n].length > DISPLAY_NAME_MAX) return `A display name has at most ${DISPLAY_NAME_MAX} characters.`;
  if (!DISPLAY_NAME_RE.test(n) || !/[\p{L}\p{N}]/u.test(n)) return 'Use letters, digits, spaces and common punctuation in a display name.';
  return undefined;
}

/**
 * The name to show and greet a person by, or undefined for none: their
 * display name, else their sign-in name. One that is still the sign-in name
 * gets a capital first letter ("riley" greets as "Riley"), as before display
 * names; one set apart shows as it was typed. The owner's default sign-in
 * name, owner, is no name.
 */
export function shownName(a: Pick<AccountRef, 'name' | 'displayName' | 'role'> | undefined): string | undefined {
  if (!a) return undefined;
  const d = a.displayName?.trim();
  if (d && d !== a.name) return d;
  const n = (d || a.name || '').trim();
  if (!n || (a.role === 'owner' && n.toLowerCase() === OWNER_DEFAULT_NAME)) return undefined;
  return n.charAt(0).toUpperCase() + n.slice(1);
}

/**
 * The name other people on the hub see: a display name set apart from the
 * sign-in name, else "Hub owner" or "Member". Never the sign-in name, in any
 * case, since sign-in matches it case-insensitively.
 */
export function contactName(a: Pick<AccountRef, 'name' | 'displayName' | 'role'>): string {
  const d = a.displayName?.trim();
  if (d && d.toLowerCase() !== a.name.trim().toLowerCase()) return d;
  return a.role === 'owner' ? 'Hub owner' : 'Member';
}

/** One provider as an account may use it. */
export interface ProviderAccessDto {
  provider: string;
  name: string;
  /** Whose key a call would use now: the hub's, the person's own, or none. */
  source: 'hub' | 'own' | 'none';
  /** The owner lets this person use the hub's key. */
  hubAllowed: boolean;
  /** The person saved a key of their own. */
  ownKey: boolean;
  /** cliproxy: how many plans the person signed in themselves (docs/design/ACCOUNTS.md 12). */
  ownPlans?: number;
  /** Monthly cap on the hub's key, in USD. Missing: no cap. */
  monthlyUsd?: number;
  /** Spent on the hub's key this month. */
  spentUsd: number;
  /** When the month's budget starts again. */
  resetsAt: number;
}

/** The most sessions side by side (/sessions/split). */
export const SPLIT_MAX = 4;

/** The most models pinned at the top of the model picker. */
export const PINS_MAX = 50;

/** The modes and features a person may hide (Settings, Modes). Chat, Assistant and Code are always on. */
export type OptionalMode = 'security' | 'canvas' | 'meetings';
/**
 * Saved on the account. meetings came later: missing on an account from
 * before it, where the hub decides from its data (meetingsDefault), and
 * GET /api/me always says which.
 */
export type ModesPreference = { security: boolean; canvas: boolean; meetings?: boolean };

/** A new account starts with all three off; one from before the setting has none saved and keeps Security and Canvas on. */
export const NEW_ACCOUNT_MODES: ModesPreference = { security: false, canvas: false, meetings: false };

/**
 * Meetings for an account with no choice saved: on only when it already has
 * a meeting, so an upgrade never takes the feature from someone who uses it.
 */
export const meetingsDefault = (saved: boolean | undefined, hasMeetings: () => boolean): boolean => saved ?? hasMeetings();

/**
 * A mode is shown unless the person turned it off. It hides the mode only:
 * its sessions still open and the hub still serves its APIs. The hub always
 * sends meetings, so missing means a hub from before it, which had them on.
 */
export const modeOn = (p: Pick<MePreferences, 'modes'> | undefined, mode: OptionalMode): boolean => p?.modes?.[mode] !== false;

export interface MePreferences {
  defaultModel?: string;
  smallModel?: string;
  defaultAgent?: string;
  /** A member's own (Settings > Defaults); the owner's are the hub's config. */
  defaultDevice?: string;
  reviewer?: string;
  hiddenModels?: string[];
  memory?: MemberMemory;
  /** Watch this person's devices for new chats to import. */
  importWatch?: boolean;
  /** Sessions side by side (/sessions/split): up to SPLIT_MAX session ids, left to right. */
  splitView?: string[];
  /** Models pinned at the top of the model picker, on every device: refs, at most PINS_MAX. */
  pinnedModels?: string[];
  /**
   * Security, Canvas and Meetings shown or hidden. No security or canvas: an
   * account from before the setting (both on, Home says they can be turned
   * off); the hub fills in meetings then.
   */
  modes?: Partial<ModesPreference>;
  /** The owner's Next look prefs (web), only on a hub with ui.next; missing for everyone else. */
  next?: NextPrefs;
}

/** Next look palettes in picker order (after Classic); Classic is look 'classic', not a palette. */
export const NEXT_PALETTES = ['magenta', 'black', 'dusk', 'orbit', 'bindery', 'cyanotype', 'persimmon', 'lichen'] as const;
export type NextPalette = (typeof NEXT_PALETTES)[number];
export type NextPet = 'on' | 'quiet' | 'off';
export const NEXT_PET_HIDDEN_MAX = 200;
/** What Home's "On your home" may hold, at most NEXT_HOME_PINS_MAX: a fixed tile or "routine:<id>". */
export const NEXT_HOME_PINS_MAX = 6;
const HOME_PIN = /^(focus|usage|today|routine:[\w-]{1,80})$/;

export interface NextPrefs {
  look: 'classic' | 'next';
  theme: NextPalette;
  /** The accent follows the mode (Chat, Assistant, Code, Security, Studio). */
  adaptive: boolean;
  adaptiveUi?: boolean;
  pet: NextPet;
  /** Chats the pet stays hidden in, at most NEXT_PET_HIDDEN_MAX ids. */
  petHidden: string[];
  /** Home's pinned tiles, top to bottom. */
  homePins: string[];
  /** The theme pack (built-in or custom, r8 DESIGN.md 4.1); missing: the built-in named by theme. A pack that has gone falls back at runtime. */
  pack?: string;
}

export const NEXT_DEFAULTS: NextPrefs = { look: 'classic', theme: 'magenta', adaptive: false, adaptiveUi: false, pet: 'on', petHidden: [], homePins: [] };

/** Merge a PATCH into saved prefs; throws a message on a bad field. */
export function mergeNextPrefs(saved: Partial<NextPrefs> | undefined, v: unknown): NextPrefs {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('next must be an object');
  const p = v as Record<string, unknown>;
  const out: NextPrefs = { ...NEXT_DEFAULTS, ...saved };
  for (const k of Object.keys(p)) if (!(k in NEXT_DEFAULTS) && k !== 'pack') throw new Error(`next.${k} is not a setting`);
  if (p.pack !== undefined) {
    if (p.pack === null) delete out.pack;
    else if (typeof p.pack !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(p.pack)) throw new Error('next.pack must be a pack id');
    else out.pack = p.pack;
  }
  if (p.look !== undefined) {
    if (p.look !== 'classic' && p.look !== 'next') throw new Error('next.look must be classic or next');
    out.look = p.look;
  }
  if (p.theme !== undefined) {
    if (!NEXT_PALETTES.includes(p.theme as NextPalette)) throw new Error(`next.theme must be one of ${NEXT_PALETTES.join(', ')}`);
    out.theme = p.theme as NextPalette;
  }
  if (p.adaptiveUi !== undefined) {
    if (typeof p.adaptiveUi !== 'boolean') throw new Error('next.adaptiveUi must be true or false');
    out.adaptiveUi = p.adaptiveUi;
  }
  if (p.adaptive !== undefined) {
    if (typeof p.adaptive !== 'boolean') throw new Error('next.adaptive must be true or false');
    out.adaptive = p.adaptive;
  }
  if (p.pet !== undefined) {
    if (p.pet !== 'on' && p.pet !== 'quiet' && p.pet !== 'off') throw new Error('next.pet must be on, quiet or off');
    out.pet = p.pet;
  }
  if (p.petHidden !== undefined) {
    const ids = p.petHidden;
    if (!Array.isArray(ids) || ids.length > NEXT_PET_HIDDEN_MAX || ids.some((x) => typeof x !== 'string' || !x || x.length > 100)) throw new Error(`next.petHidden must be at most ${NEXT_PET_HIDDEN_MAX} chat ids`);
    out.petHidden = [...new Set(ids as string[])];
  }
  if (p.homePins !== undefined) {
    const pins = p.homePins;
    if (!Array.isArray(pins) || pins.length > NEXT_HOME_PINS_MAX || pins.some((x) => typeof x !== 'string' || !HOME_PIN.test(x))) throw new Error(`next.homePins must be at most ${NEXT_HOME_PINS_MAX} of focus, usage, today or routine:<id>`);
    out.homePins = [...new Set(pins as string[])];
  }
  return out;
}

/** tokens is input plus output; input, output, cache reads and writes are beside it (hubs before them leave them and calls out). */
export interface AccountUsagePeriod {
  from: number;
  tokens: number;
  costUsd: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  calls?: number;
}

export interface AccountUsage {
  /** Calendar periods in the hub's timezone; weeks start Monday. */
  week: AccountUsagePeriod;
  month: AccountUsagePeriod;
}

/** GET /api/me */
export interface MeDto extends AccountRef {
  email?: string;
  /** More than one person on this hub. */
  people: boolean;
  /** The hub's own computer may run this person's tools (the owner only). */
  hubMachine: boolean;
  passwordSet: boolean;
  providers: ProviderAccessDto[];
  preferences: MePreferences;
  /** A member's own "always allow" rules (the owner's are permissions.allow in /api/config). */
  allow?: string[];
  /** A member's files on the hub: what they take and the owner's cap, in bytes. Missing for the owner. */
  disk?: { usedBytes: number; limitBytes: number };
  /** The Next look is open to this person (the owner, on a hub with ui.next). Missing otherwise. */
  next?: true;
  /** The people this person may share plans with (models.planSharing, set by hand). Missing for everyone else. */
  planSharing?: Array<{ id: string; name: string }>;
}

/** A member's own memory switches (Settings > Defaults, Memory); a key left out follows the hub's memory.*. */
export interface MemberMemory {
  enabled?: boolean;
  autoInject?: boolean;
  injectLimit?: number;
  recallEpisodes?: boolean;
  autoExtract?: boolean;
}

/** PATCH /api/me. null clears a default or the display name. */
export interface MePatch {
  /** The owner's Next look prefs, merged into the saved ones; only on a hub with ui.next. */
  next?: Partial<NextPrefs>;
  /** The sign-in name. */
  name?: string;
  /** 1 to 60 characters, spaces and common punctuation allowed. */
  displayName?: string | null;
  email?: string | null;
  defaultModel?: string | null;
  smallModel?: string | null;
  defaultAgent?: string | null;
  /** A member's own: one of their paired devices; null is the hub. */
  defaultDevice?: string | null;
  /** A member's own second opinion model; null clears it. The owner's is modes.reviewer. */
  reviewer?: string | null;
  /** A member's own hidden models, the whole list; null or [] clears it. The owner's is models.hidden. */
  hiddenModels?: string[] | null;
  /** A member's own memory switches, merged into the saved ones; null clears them all. The owner's are memory.*. */
  memory?: MemberMemory | null;
  importWatch?: boolean;
  /** Up to SPLIT_MAX session ids; null or [] clears the view. */
  splitView?: string[] | null;
  /** The whole pinned list, at most PINS_MAX refs; null or [] clears it. */
  pinnedModels?: string[] | null;
  /** Show or hide Security and Canvas; a key left out keeps its value. */
  modes?: Partial<ModesPreference>;
  /** A member's own usage fallback: models they can call, first tried first. null clears it. The owner's is models.limitFallback in /api/config. */
  usageFallback?: { enabled?: boolean; models?: string[] } | null;
  /** A member's own refusal fallback: models they can call, no accounts. null clears it. The owner's is models.refusalFallback. */
  refusalFallback?: { enabled?: boolean; stay?: boolean; entries?: Array<{ model: string }> } | null;
  /** A member's own "always allow" rules, the whole list (at most 200). The owner's are permissions.allow. */
  allow?: string[];
}

/** The owner's grant of a hub key: missing provider is no access; monthlyUsd null is no cap. */
export type ProviderGrantsDto = Record<string, { monthlyUsd?: number | null }>;

/** GET /api/people (owner) */
export interface PersonDto extends AccountRef {
  disabled?: boolean;
  usage?: AccountUsage;
  email?: string;
  passwordSet: boolean;
  /** An invite link waits until this time. */
  inviteExpiresAt?: number;
  createdAt: number;
  /** Paired devices and apps. */
  devices: number;
  apps: number;
  /** Which hub keys this person may use, with this month's spend. */
  providers: ProviderGrantsDto;
  spend: Array<{ provider: string; name: string; monthlyUsd?: number; spentUsd: number }>;
  /** Plans the person signed in themselves, on their own CLIProxyAPI. Only how many: never which or whose. */
  ownPlans?: number;
  /** A member's disk cap on the hub in GB, and what their files take now (bytes). */
  diskLimitGb?: number;
  diskUsedBytes?: number;
  /** A member with no web search key of their own may use the hub's web search. */
  webSearch?: boolean;
}

/** POST /api/people (owner) */
export interface PersonInput {
  /** The sign-in name. */
  name: string;
  /** What the apps show. Left out: the sign-in name. */
  displayName?: string;
  email?: string;
  /** Set a password now (12 characters or more), or leave it out and send an invite. */
  password?: string;
  /** Make an invite link (default when no password is given). */
  invite?: boolean;
  providers?: ProviderGrantsDto;
}

/** PATCH /api/people/:id (owner) */
export interface PersonPatch {
  name?: string;
  displayName?: string | null;
  email?: string | null;
  providers?: ProviderGrantsDto;
  /** A member's disk cap on the hub in GB (1 to 1000); null back to the default. */
  diskLimitGb?: number | null;
  /** Let a member use the hub's web search when they have no key of their own. */
  webSearch?: boolean;
}

/** An invite link: shown once, good once, for 7 days. */
export interface InviteDto {
  url: string;
  /** The secret in the link, for apps that build their own. */
  secret: string;
  expiresAt: number;
}

/** POST /api/people (owner) */
export interface PersonCreated {
  person: PersonDto;
  invite?: InviteDto;
}

/** GET /api/invite/:secret (no token): who the invite is for, before they set a password. */
export interface InviteInfo {
  /** The sign-in name. */
  name: string;
  /** What the apps will call them. Missing on an older hub. */
  displayName?: string;
  hub: string;
  expiresAt: number;
}

/** A device code for a person's workspace on the hub machine (a daemon under its own OS user or container). */
export interface WorkspaceCode {
  code: string;
  expiresAt: number;
  addresses: string[];
  /** The commands to run on the hub machine, filled in. */
  commands: { linux: string[]; docker: string[] };
}
