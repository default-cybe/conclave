/**
 * Model id normalization, kept free of node imports so the web app can use
 * it (providers/effort.ts). catalog.ts re-exports it.
 */

/**
 * Canonical lowercase form of a model id: drops vendor prefixes
 * ("anthropic/", "models/", Bedrock "us.anthropic."), snapshot dates,
 * "-latest" (Ollama's ":latest"), OpenRouter variants (":free") and "[1m]" style suffixes.
 */
export function normalizeModelId(id: string): string {
  let s = id.trim().toLowerCase();
  s = s.replace(/^models\//, '');
  if (s.includes('/')) s = s.slice(s.lastIndexOf('/') + 1);
  s = s.replace(/^(?:[a-z]{2,6}\.)?anthropic\./, '');
  // no '[' inside the brackets, so a run of '[' is not rescanned from each one (polynomial regex)
  s = s.replace(/\[[^[\]]*\]$/, '');
  s = s.replace(/:(free|beta|thinking|extended|nitro|floor|online|exacto)$/, '');
  s = s.replace(/-v\d+(?::\d+)?$/, '');
  s = s.replace(/@\d{8}$/, '');
  s = s.replace(/-\d{8}$/, '');
  s = s.replace(/-\d{4}-\d{2}-\d{2}$/, '');
  s = s.replace(/[-:]latest$/, '');
  // OpenRouter writes Claude versions with dots: claude-sonnet-4.5
  if (s.startsWith('claude-')) s = s.replace(/\./g, '-');
  return s;
}

/** An effort or thinking variant of one model ("claude-opus-5-5-high", "claude-opus-4-6-thinking"). */
export const MODEL_VARIANT = /-(minimal|low|medium|high|xhigh|thinking)$/i;

/** The model a variant is of: "claude-opus-5-5-high" -> "claude-opus-5-5". Other ids stay. */
export function variantBase(id: string): string {
  return id.replace(MODEL_VARIANT, '');
}

/** "claude-opus-5-6" is family "claude-opus", version [5, 6]; "gpt-6.3-astra" is "gpt-astra", [6, 3]. */
function familyOf(id: string): { family: string; version: number[] } {
  const words: string[] = [];
  const version: number[] = [];
  for (const part of normalizeModelId(id).split('-')) {
    if (/^v?\d+(\.\d+)*$/.test(part)) version.push(...part.replace('v', '').split('.').map(Number));
    else words.push(part);
  }
  return { family: words.join('-'), version };
}

/**
 * The models a "newest" ref stands for, newest first: of a provider's ids,
 * "cliproxy/claude-opus-latest" is every Claude Opus version, and
 * "zai/glm-latest" every plain GLM (glm-5.3-flash is a family of its own).
 * Effort variants are left out. Undefined for a ref that names a model,
 * also one whose own id ends in -latest.
 */
export function newestOf(ref: string, ids: readonly string[]): string[] | undefined {
  const m = /^([^/]+)\/((?:.*\/)?)([^/]+)-latest$/.exec(ref);
  if (!m || ids.includes(ref.slice(m[1].length + 1))) return undefined;
  const [, provider, prefix, family] = m;
  return ids
    .filter((id) => id.startsWith(prefix) && !id.slice(prefix.length).includes('/') && !MODEL_VARIANT.test(id))
    .map((id) => ({ id, ...familyOf(id) }))
    .filter((x) => x.family === family && x.version.length > 0)
    .sort((a, b) => {
      for (let i = 0; i < Math.max(a.version.length, b.version.length); i++) {
        const d = (b.version[i] ?? 0) - (a.version[i] ?? 0);
        if (d) return d;
      }
      // Copilot's claude-opus-4.8 is claude-opus-4-8: one version, under the vendor's own id
      return Number(normalizeModelId(b.id) === b.id) - Number(normalizeModelId(a.id) === a.id);
    })
    .filter((x, i, all) => i === 0 || x.version.join('.') !== all[i - 1].version.join('.'))
    .map((x) => `${provider}/${x.id}`);
}

/** The hub's model a plan's own id stands for: variant dropped, and Kiro's dotted Claude version dashed ("claude-opus-5.5" -> "claude-opus-5-5"). */
export function modelBase(id: string): string {
  const base = variantBase(id);
  return /^claude-/i.test(base) ? base.replace(/\./g, '-') : base;
}
