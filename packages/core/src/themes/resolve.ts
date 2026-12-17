/**
 * extends, defaults and qualification (r8 DESIGN.md 4.1). Deep merge from the
 * root up: objects merge, arrays and slot lists replace, null deletes an
 * inherited key. The magenta built-in sits under every chain. Asset paths of
 * each layer are qualified as "<packId>/<path>" before the merge, so a child
 * keeps pointing at its parent's files.
 */
import { mixHex } from './color';
import type { ResolvedPack, ThemeIssue, ThemePack } from './types';

/**
 * Surface colours a parent tunes to its own page and rail: a child that
 * repaints page/rail without naming these would show the parent's (a blue
 * selected row on a maroon pack), so they are mixed from the child's colours.
 */
const DERIVED: Array<{ key: string; from: string; t: number }> = [
  { key: 'sel', from: 'rail', t: 0.1 },
  { key: 'rule', from: 'page', t: 0.14 },
];

export const ROOT_PACK = 'magenta';
export const MAX_DEPTH = 4;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

export function merge(base: unknown, over: unknown): unknown {
  if (!isObj(base) || !isObj(over)) return over === undefined ? base : over;
  const out: Obj = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (v === null) delete out[k];
    else out[k] = merge(out[k], v);
  }
  return out;
}

/** Asset references of one layer, as "<id>/<path>". */
export function qualify(p: ThemePack, id = p.id): ThemePack {
  const q = structuredClone(p);
  const at = (path: string) => `${id}/${path}`;
  for (const f of q.fonts?.faces ?? []) f.src = f.src.map(at);
  if (q.icons?.map) for (const k of Object.keys(q.icons.map)) q.icons.map[k] = at(q.icons.map[k]);
  for (const panel of q.panels ?? []) panel.file = at(panel.file);
  if (q.css) q.css = at(q.css);
  return q;
}

/** Split a qualified reference back into its pack and path. */
export const unqualify = (ref: string): { pack: string; path: string } => {
  const i = ref.indexOf('/');
  return { pack: ref.slice(0, i), path: ref.slice(i + 1) };
};

/**
 * Resolve `id` with `load` (built-ins and custom packs alike; undefined when
 * there is no such pack). Errors: an unknown parent, a cycle, more than
 * MAX_DEPTH levels. The caller validates each layer on its own first.
 */
export function resolvePack(id: string, load: (id: string) => ThemePack | undefined): { pack: ResolvedPack | null; errors: ThemeIssue[] } {
  const chain: ThemePack[] = [];
  const seen: string[] = [];
  let cur: string | undefined = id;
  while (cur) {
    if (seen.includes(cur)) return fail(`extends makes a loop: ${[...seen, cur].join(' > ')}`);
    if (seen.length > MAX_DEPTH) return fail(`extends goes more than ${MAX_DEPTH} levels deep`);
    const p = load(cur);
    if (!p) return fail(seen.length ? `extends names ${cur}, which does not exist` : `no pack ${cur}`);
    seen.push(cur);
    chain.push(qualify(p, cur));
    cur = p.extends;
  }
  if (!seen.includes(ROOT_PACK)) {
    const root = load(ROOT_PACK);
    if (root) chain.push(qualify(root, ROOT_PACK));
  }
  let out: unknown = {};
  // per polarity and key: the index of the last layer that set it
  const setAt = new Map<string, number>();
  chain.reverse().forEach((layer, i) => {
    out = merge(out, layer);
    for (const [pol, pal] of Object.entries(layer.colors ?? {})) for (const k of Object.keys(pal ?? {})) setAt.set(`${pol}.${k}`, i);
  });
  const colors = (out as ThemePack).colors as Record<string, Record<string, string>> | undefined;
  for (const [pol, pal] of Object.entries(colors ?? {})) {
    if (!pal) continue;
    for (const d of DERIVED) {
      const from = setAt.get(`${pol}.${d.from}`) ?? -1;
      if (from <= (setAt.get(`${pol}.${d.key}`) ?? -1) || !pal[d.from] || !pal.ink) continue;
      const v = mixHex(pal[d.from]!, pal.ink, d.t);
      if (v) pal[d.key] = v;
    }
  }
  const top = chain[chain.length - 1];
  const pack = { ...(out as ThemePack), id: top.id, name: top.name, extends: top.extends, chain: seen } as ResolvedPack;
  if (!top.extends) delete pack.extends;
  return { pack, errors: [] };

  function fail(message: string) {
    return { pack: null, errors: [{ path: '/extends', message, severity: 'error' as const }] };
  }
}

/** The built-in at the root of a pack's chain below magenta, for prefs.theme (older apps show the nearest palette). */
export function nearestBuiltin(chain: string[], builtins: readonly string[]): string {
  return chain.find((c) => c !== ROOT_PACK && builtins.includes(c)) ?? ROOT_PACK;
}
