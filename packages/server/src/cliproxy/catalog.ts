/**
 * The models a ChatGPT plan offers that CLIProxyAPI does not know yet
 * (docs/DESIGN.md 48). CLIProxyAPI lists and routes a ChatGPT plan's models
 * from its own catalog only (models.json, by plan: codex-free, codex-plus,
 * codex-pro, codex-team), which it takes from router-for-me/models every 3
 * hours. A request for any other model ends with "unknown provider for
 * model gpt-6.2-nova" (400, model_not_found), before ChatGPT is asked. An alias
 * cannot help: it only renames a model the catalog has.
 *
 * Its config takes a catalog of our own (models.catalog, an absolute path),
 * and then never reads its own sources. So the hub CLIProxyAPI runs
 * (builtin) gets the same official catalog, read by the hub from the same
 * addresses, with each such model added to the plan's section. The hub
 * writes it as <home>/cliproxy/catalog-<hash>.json and points CLIProxyAPI at
 * it through the management API; with nothing to add it points CLIProxyAPI
 * back at its own sources. An external CLIProxyAPI is the owner's and serves
 * other tools: the hub leaves its catalog alone.
 *
 * A Claude plan has no model list of its own to read, so its section
 * ("claude") gets the Claude models of Conclave's own catalog that
 * CLIProxyAPI's lacks (claudeExtras), once a Claude account is signed in.
 */
import { createHash } from 'node:crypto';
import { closeSync, fsyncSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { SubscriptionModelExtra, SubscriptionModelExtras } from '@conclave/core/client/subscriptions.ts';
import { HttpError } from '../http';
import { join } from 'node:path';
import { CATALOG as CONCLAVE_CATALOG } from '@conclave/core/providers/catalog.ts';
import { claudeEffort } from '@conclave/core/providers/effort.ts';

/** Where CLIProxyAPI reads its catalog (internal/registry/model_updater.go), first that answers. */
export const CATALOG_URLS = ['https://raw.githubusercontent.com/router-for-me/models/refs/heads/main/models.json', 'https://models.router-for.me/models.json'];
/** CLIProxyAPI reads its catalog again this often; the hub does the same. */
export const CATALOG_MS = 3 * 3_600_000;
const MAX_BYTES = 8 * 1024 * 1024;

/** The catalog section of a ChatGPT plan, from the plan in its id token (CLIProxyAPI's own mapping; unknown is Pro). */
export function codexSection(planType: string | undefined): string {
  const p = (planType ?? '').toLowerCase();
  if (p === 'plus') return 'codex-plus';
  if (p === 'free') return 'codex-free';
  if (p === 'team' || p === 'business' || p === 'go') return 'codex-team';
  return 'codex-pro';
}

export type Catalog = Record<string, Array<Record<string, unknown>>>;

/** Throws unless it reads as CLIProxyAPI's models.json: an object of model lists, with the ChatGPT sections. */
export function checkCatalog(v: unknown): Catalog {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('the model catalog is not an object');
  const c = v as Record<string, unknown>;
  for (const k of ['codex-free', 'codex-team', 'codex-plus', 'codex-pro']) if (!Array.isArray(c[k])) throw new Error(`the model catalog has no ${k} list`);
  for (const [k, list] of Object.entries(c)) {
    if (!Array.isArray(list)) continue;
    for (const m of list) if (!m || typeof m !== 'object' || typeof (m as { id?: unknown }).id !== 'string') throw new Error(`the model catalog has a model without an id in ${k}`);
  }
  return c as Catalog;
}

/** The official catalog, from the first address that gives a valid one. Throws with the last reason. */
export async function fetchCatalog(f: typeof fetch = fetch, urls: string[] = CATALOG_URLS, timeoutMs = 20_000): Promise<Catalog> {
  let why = 'no address';
  for (const url of urls) {
    try {
      const res = await f(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (text.length > MAX_BYTES) throw new Error('too big');
      return checkCatalog(JSON.parse(text));
    } catch (err) {
      why = `${new URL(url).host}: ${(err as Error).message}`;
    }
  }
  throw new Error(`could not read CLIProxyAPI's model catalog (${why})`);
}

export interface CatalogExtra {
  /** codex-plus, codex-pro, claude... */
  section: string;
  id: string;
  name?: string;
  /** The section's model to copy capabilities from; unset: its first. */
  like?: string;
  /** Fields that win over the copied ones (context_length...). */
  fields?: Record<string, unknown>;
}

/** CLIProxyAPI's catalog section of a Claude plan. */
export const CLAUDE_SECTION = 'claude';

/**
 * The Claude models of Conclave's catalog that CLIProxyAPI does not list
 * (`listed`: what the Claude accounts' own lists hold). A dated id there
 * (claude-opus-4-5-20251101) counts as the model. Each copies the nearest
 * newer model of Conclave's catalog CLIProxyAPI has (Mythos 5.1 copies Fable 5).
 */
export function claudeExtras(listed: Set<string>, catalog = CONCLAVE_CATALOG): CatalogExtra[] {
  const has = (id: string) => listed.has(id) || [...listed].some((l) => l.startsWith(`${id}-`) && /^\d{8}$/.test(l.slice(id.length + 1)));
  const claude = catalog.filter((e) => e.family === 'anthropic');
  const out: CatalogExtra[] = [];
  for (const [i, e] of claude.entries()) {
    if (has(e.id)) continue;
    const like = claude.slice(0, i).reverse().find((x) => listed.has(x.id))?.id;
    const fields: Record<string, unknown> = { context_length: e.contextWindow, max_completion_tokens: e.maxOutput };
    // Older templates allow disabling thinking, which both 5.6 models reject.
    if (/^claude-(opus|sonnet)-5-6$/.test(e.id)) {
      fields.thinking = { dynamic_allowed: true, zero_allowed: false, levels: claudeEffort(e.id)?.levels };
    }
    out.push({ section: CLAUDE_SECTION, id: e.id, name: e.name, ...(like ? { like } : {}), fields });
  }
  return out;
}

/**
 * The catalog with each extra model added to its section, unless the section
 * has it. An added model copies the capabilities of the section's first
 * model (its newest), since the plan's own list gives only a name. Returns
 * the catalog and what was added.
 */
export function withExtras(base: Catalog, extras: CatalogExtra[]): { catalog: Catalog; added: CatalogExtra[] } {
  const catalog: Catalog = structuredClone(base);
  const added: CatalogExtra[] = [];
  for (const e of extras) {
    const list = catalog[e.section];
    if (!Array.isArray(list) || list.some((m) => m.id === e.id)) continue;
    const like = (e.like && list.find((m) => m.id === e.like)) || list[0] || { object: 'model', owned_by: 'openai', type: 'openai' };
    // nothing time based in it: the same models give the same file, so CLIProxyAPI is pointed at it once
    const from = e.section === CLAUDE_SECTION ? "Conclave's catalog" : "the plan's own model list";
    list.push({ ...like, ...e.fields, id: e.id, display_name: e.name ?? e.id, description: `${e.name ?? e.id}, from ${from}.` });
    added.push(e);
  }
  return { catalog, added };
}

const MODEL_ID = /^(?=.{1,128}$)[a-zA-Z0-9][a-zA-Z0-9._:-]*(?:\/[a-zA-Z0-9][a-zA-Z0-9._:-]*)*$/;
const SECTION = /^[a-z0-9][a-z0-9-]{0,47}$/;

/** The context a catalog entry caps: context_length, else inputTokenLimit (Gemini entries in models.json). */
function contextOf(m: Record<string, unknown>): number | undefined {
  const v = [m.context_length, m.inputTokenLimit].find((x) => Number.isSafeInteger(x) && Number(x) > 0);
  return v === undefined ? undefined : Number(v);
}

/** Only explicit capabilities count. CPA has no tools capability field, so tools is never offered. */
export function modelTemplate(vendor: string, m: Record<string, unknown>): SubscriptionModelExtras['templates'][number] {
  return {
    id: String(m.id), vendor,
    ...(typeof m.display_name === 'string' ? { name: m.display_name } : {}),
    ...(contextOf(m) !== undefined ? { contextWindow: contextOf(m) } : {}),
    vision: Array.isArray(m.supportedInputModalities) && m.supportedInputModalities.includes('image'),
    reasoning: !!m.thinking && typeof m.thinking === 'object',
    tools: false,
  };
}

/** Trust boundary shared by probes, saves and persisted data reads. */
export function validateModelExtra(value: unknown, base?: Catalog): SubscriptionModelExtra {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'A model extra must be an object.');
  const e = value as Record<string, unknown>;
  for (const k of ['id', 'vendor', 'like']) {
    if (typeof e[k] !== 'string' || !(k === 'vendor' ? SECTION : MODEL_ID).test(e[k] as string)) throw new HttpError(400, `Invalid model ${k}.`);
  }
  const out: SubscriptionModelExtra = { id: e.id as string, vendor: e.vendor as string, like: e.like as string };
  if (e.name !== undefined) {
    if (typeof e.name !== 'string' || !e.name.trim() || e.name.length > 128 || /[\x00-\x1f\x7f]/.test(e.name)) throw new HttpError(400, 'Invalid model name.');
    out.name = e.name.trim();
  }
  if (e.contextWindow !== undefined) {
    if (!Number.isSafeInteger(e.contextWindow) || Number(e.contextWindow) <= 0) throw new HttpError(400, 'Invalid context window.');
    out.contextWindow = e.contextWindow as number;
  }
  for (const k of ['vision', 'reasoning', 'tools'] as const) {
    if (e[k] !== undefined) {
      if (typeof e[k] !== 'boolean') throw new HttpError(400, `Invalid ${k} flag.`);
      out[k] = e[k];
    }
  }
  if (base) {
    const list = Object.hasOwn(base, out.vendor) && base[out.vendor];
    if (!Array.isArray(list)) throw new HttpError(400, 'Choose an existing model route.');
    const like = list.find((m) => m.id === out.like);
    if (!like) throw new HttpError(400, 'Choose a template in the same model route.');
    const template = modelTemplate(out.vendor, like);
    if (out.contextWindow !== undefined && (!template.contextWindow || out.contextWindow > template.contextWindow)) throw new HttpError(400, 'Context window cannot exceed the template.');
    for (const k of ['vision', 'reasoning', 'tools'] as const) if (out[k] === true && template[k] !== true) throw new HttpError(400, `${k} cannot expand the template capabilities.`);
  }
  return out;
}

export function ownerCatalogExtra(e: SubscriptionModelExtra, base: Catalog): CatalogExtra {
  validateModelExtra(e, base);
  const like = base[e.vendor].find((m) => m.id === e.like)!;
  const fields: Record<string, unknown> = {};
  // Restrict the fields the template really carries; add none, so a copy never gains a capability.
  if (e.contextWindow !== undefined) {
    if (Number.isSafeInteger(like.context_length)) fields.context_length = e.contextWindow;
    const input = Number(like.inputTokenLimit);
    if (Number.isSafeInteger(like.inputTokenLimit) && input > 0) fields.inputTokenLimit = Math.min(e.contextWindow, input);
  }
  if (e.reasoning === false) fields.thinking = undefined;
  if (e.vision === false && Array.isArray(like.supportedInputModalities)) fields.supportedInputModalities = like.supportedInputModalities.filter((v) => v !== 'image');
  return { section: e.vendor, id: e.id, like: e.like, ...(e.name ? { name: e.name } : {}), fields };
}

/** Write durable bytes before publication; a crash leaves the previous target intact. */
export function atomicCatalogFile(path: string, text: string): void {
  const temp = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    const fd = openSync(temp, 'wx', 0o600);
    try { writeFileSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(temp, path);
    // Windows cannot open directories for fsync; the file itself is still flushed.
    if (process.platform !== 'win32') {
      const dir = openSync(join(path, '..'), 'r');
      try { fsyncSync(dir); } finally { closeSync(dir); }
    }
  } finally {
    rmSync(temp, { force: true });
  }
}

export function readModelExtras(dir: string): SubscriptionModelExtra[] {
  let text: string;
  try { text = readFileSync(join(dir, 'models.extra.json'), 'utf8'); }
  catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []; throw err; }
  const value = JSON.parse(text);
  if (!Array.isArray(value) || value.length > 256) throw new Error('Invalid models.extra.json; repair it before saving models.');
  const extras = value.map((e) => validateModelExtra(e));
  return extras.filter((e, i) => extras.findIndex((x) => x.vendor === e.vendor && x.id === e.id) === i);
}

export function writeModelExtras(dir: string, extras: SubscriptionModelExtra[]): void {
  if (extras.length > 256) throw new HttpError(400, 'At most 256 extra models are allowed.');
  atomicCatalogFile(join(dir, 'models.extra.json'), JSON.stringify(extras));
}

/** Write under a content hash. Keep previous files until a successful PUT, including across crashes.
 * router-for-me/CLIProxyAPI@v8.0.32:internal/registry/catalog_sources.go:33-67
 * router-for-me/CLIProxyAPI@v8.0.64:internal/registry/catalog_sources.go:45-80
 * model_updater.go:16-17 in both: same-source configure returns; only the 3-hour timer rereads it.
 */
export function writeCatalog(dir: string, catalog: Catalog): string {
  const text = JSON.stringify(catalog);
  const name = `catalog-${createHash('sha256').update(text).digest('hex').slice(0, 12)}.json`;
  const path = join(dir, name);
  atomicCatalogFile(path, text);
  return path;
}

/** Remove the catalog files in dir, except `keep`. */
export function dropCatalogs(dir: string, keep?: string): void {
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const n of names) if (/^catalog-[0-9a-f]{12}\.json$/.test(n) && n !== keep) rmSync(join(dir, n), { force: true });
}
