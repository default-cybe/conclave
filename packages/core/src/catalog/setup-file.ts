/**
 * A setup file: the extensions, skills and settings one owner picked to give
 * to another (Extensions > Discover > Share my setup). One JSON document.
 *
 * Extensions go by reference: a Discover id, or a plugin's marketplace and
 * commit, so the other hub fetches and previews them itself. Learned skills
 * go as text. Settings only from the sections below: never keys, sign-ins,
 * addresses, permissions, hooks or bypass.
 *
 * The file is someone else's data. parseSetupFile checks every field, and
 * pickSettings runs on both ends, so a hand-made file cannot set more than an
 * exported one. No node imports: the web app reads and writes it.
 */
export const SETUP_FORMAT = 'conclave-setup';
export const SETUP_VERSION = 1;
const MAX_CHARS = 5_000_000;
const MAX_ENTRIES = 1000;

/** A plugin that is not in Discover's own list, at the commit it was installed from. */
export interface SetupPlugin {
  /** "name@marketplace" */
  source: string;
  /** The marketplace's GitHub repo, "owner/repo". */
  marketplace: string;
  sha: string;
}

export interface SetupSkill {
  name: string;
  description: string;
  body: string;
}

export interface SetupFile {
  format: typeof SETUP_FORMAT;
  version: number;
  createdAt: number;
  /** Discover ids. */
  items: string[];
  plugins: SetupPlugin[];
  skills: SetupSkill[];
  /** A config patch, limited to SETUP_SECTIONS. */
  settings: Record<string, unknown>;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// each reads one value and gives back only what it knows, or undefined
const ref = (v: unknown) => (typeof v === 'string' && v.length <= 200 && /^[\w.-]+\/\S+$/.test(v) ? v : undefined);
const some = (o: Record<string, unknown>) => {
  const kept = Object.entries(o).filter(([, v]) => v !== undefined);
  return kept.length ? Object.fromEntries(kept) : undefined;
};
const tiers = (v: unknown) => (isObject(v) ? some({ fast: ref(v.fast), smart: ref(v.smart), deep: ref(v.deep) }) : undefined);
const role = (v: unknown) => {
  if (!isObject(v)) return undefined;
  const fallback = Array.isArray(v.fallback) ? v.fallback.map(ref).filter((m) => m !== undefined) : [];
  return some({ model: ref(v.model), fallback: fallback.length ? fallback : undefined });
};
const roles = (v: unknown) => (isObject(v) ? some(Object.fromEntries(Object.entries(v).flatMap(([k, r]) => (/^sec-[a-z-]+$/.test(k) ? [[k, role(r)]] : [])))) : undefined);

export const SETUP_SECTIONS = [
  { id: 'models', label: 'Default models', paths: { defaultModel: ref, smallModel: ref, 'models.tiers': tiers } },
  { id: 'roles', label: 'Security role models', paths: { 'security.roles': roles } },
] as const;
export type SetupSection = (typeof SETUP_SECTIONS)[number]['id'];

/** The parts of a config the named sections cover, as a config patch. */
export function pickSettings(config: unknown, sections: readonly SetupSection[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [path, read] of SETUP_SECTIONS.filter((s) => sections.includes(s.id)).flatMap((s) => Object.entries(s.paths))) {
    const keys = path.split('.');
    const value = read(keys.reduce<unknown>((v, k) => (isObject(v) && Object.hasOwn(v, k) ? v[k] : undefined), config));
    if (value === undefined) continue;
    let at = out;
    for (const k of keys.slice(0, -1)) at = (at[k] ??= {}) as Record<string, unknown>;
    at[keys[keys.length - 1]] = value;
  }
  return out;
}

/** The sections a settings patch has something for. */
export const sectionsIn = (settings: unknown): SetupSection[] => SETUP_SECTIONS.filter((s) => Object.keys(pickSettings(settings, [s.id])).length > 0).map((s) => s.id);

// each part starts with a letter, digit or _: never an option for git, never ..
const PLUGIN_SOURCE = /^\w[\w.-]{0,99}@\w[\w.-]{0,99}$/;
const REPO = /^\w[\w.-]{0,99}\/\w[\w.-]{0,99}$/;
const SHA = /^[0-9a-f]{40}$/;

/** What is wrong with a plugin reference, or undefined. The hub checks it again before it fetches (server routes-catalog.ts). */
export function setupPluginProblem(p: unknown): string | undefined {
  if (!isObject(p)) return 'a plugin must be an object';
  if (typeof p.source !== 'string' || !PLUGIN_SOURCE.test(p.source)) return 'a plugin source must be name@marketplace';
  if (typeof p.marketplace !== 'string' || !REPO.test(p.marketplace)) return 'a plugin marketplace must be a GitHub owner/repo';
  if (typeof p.sha !== 'string' || !SHA.test(p.sha)) return 'a plugin needs its full commit';
  return undefined;
}

/** Read a setup file. Throws with words for the owner when it is not one. */
export function parseSetupFile(text: string): SetupFile {
  if (text.length > MAX_CHARS) throw new Error('The file is too large for a setup file.');
  let d: unknown;
  try {
    d = JSON.parse(text);
  } catch {
    throw new Error('This is not a JSON file.');
  }
  if (!isObject(d) || d.format !== SETUP_FORMAT) throw new Error('This is not a Conclave setup file.');
  if (d.version !== SETUP_VERSION) throw new Error('This setup file is from a newer Conclave. Update this hub first.');
  const list = (v: unknown, what: string): unknown[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.length > MAX_ENTRIES) throw new Error(`The file is damaged: ${what} is not a list it can read.`);
    return v;
  };
  const items = list(d.items, 'items').map((x) => {
    if (typeof x !== 'string' || !/^[a-z]+:[\w./-]{1,200}$/.test(x)) throw new Error('The file is damaged: an extension has no usable id.');
    return x;
  });
  const plugins = list(d.plugins, 'plugins').map((p) => {
    const problem = setupPluginProblem(p);
    if (problem) throw new Error(`The file is damaged: ${problem}.`);
    const { source, marketplace, sha } = p as SetupPlugin;
    return { source, marketplace, sha };
  });
  const skills = list(d.skills, 'skills').map((s) => {
    if (!isObject(s) || typeof s.name !== 'string' || typeof s.description !== 'string' || typeof s.body !== 'string') throw new Error('The file is damaged: a skill has no name, description or text.');
    return { name: s.name, description: s.description, body: s.body };
  });
  return {
    format: SETUP_FORMAT,
    version: SETUP_VERSION,
    createdAt: typeof d.createdAt === 'number' ? d.createdAt : 0,
    items: [...new Set(items)],
    plugins,
    skills,
    settings: pickSettings(d.settings, SETUP_SECTIONS.map((s) => s.id)),
  };
}
