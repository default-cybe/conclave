/**
 * Checks a theme.json against schema.json (version 1) and the rules a schema
 * cannot say (r8 DESIGN.md 4.3). The schema is interpreted directly (the
 * subset it uses: $ref, type, properties, additionalProperties, required,
 * enum, const, pattern, lengths, bounds, items, uniqueItems, propertyNames,
 * maxProperties, oneOf), so the validator can never drift from the file the
 * hub serves. Issues carry a JSON Pointer the editor maps to a line.
 */
import SCHEMA from './schema.json';
import { checkCss, checkSvg } from './content';
import { contrast } from './color';
import { ACTIONS, SLOT_SURFACE, WIDGETS, fitsSlot, isSlotName, type SlotName } from './slots';
import type { ResolvedPack, ThemeIssue, ThemePack } from './types';

type S = Record<string, any>;
const defs = (SCHEMA as S).$defs as Record<string, S>;
export const THEME_SCHEMA = SCHEMA as S;

const ptr = (path: string, key: string | number) => `${path}/${String(key).replace(/~/g, '~0').replace(/\//g, '~1')}`;
const typeOf = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const typeOk = (t: string, v: unknown) => {
  const a = typeOf(v);
  return t === a || (t === 'number' && a === 'integer');
};

function check(s: S, v: unknown, path: string, out: ThemeIssue[]): void {
  const err = (message: string, at = path): void => void out.push({ path: at, message, severity: 'error' });
  if (s.$ref) {
    const d = defs[(s.$ref as string).replace('#/$defs/', '')];
    const before = out.length;
    check(d, v, path, out);
    // one friendly line for a value-shaped def instead of the raw pattern
    if (d['x-error'] && out.length > before && typeof v !== 'object') out.splice(before, out.length - before, { path, message: d['x-error'], severity: 'error' });
    return;
  }
  if (s.oneOf) {
    const tries = (s.oneOf as S[]).map((b) => {
      const o: ThemeIssue[] = [];
      check(b, v, path, o);
      return o;
    });
    if (tries.some((o) => o.length === 0)) return;
    // the branch of the same JSON type explains best
    const i = Math.max(0, (s.oneOf as S[]).findIndex((b) => (b.type ? typeOk(b.type, v) : typeOf(b.const) === typeOf(v))));
    out.push(...tries[i]);
    return;
  }
  if ('const' in s && v !== s.const) return err(s['x-error'] ?? `must be ${JSON.stringify(s.const)}`);
  if (s.enum && !(s.enum as unknown[]).includes(v)) return err(s['x-error'] ?? `must be one of ${(s.enum as unknown[]).join(', ')}`);
  if (s.type && !typeOk(s.type, v)) return err(`must be ${s.type === 'integer' ? 'a whole number' : s.type === 'object' ? 'an object' : s.type === 'array' ? 'a list' : `a ${s.type}`}`);
  if (typeof v === 'string') {
    if (s.minLength !== undefined && v.length < s.minLength) return err(s.minLength === 1 ? 'must not be empty' : `must be at least ${s.minLength} characters`);
    if (s.maxLength !== undefined && v.length > s.maxLength) return err(`must be at most ${s.maxLength} characters`);
    if (s.pattern && !new RegExp(s.pattern).test(v)) return err(s['x-error'] ?? `does not match ${s.pattern}`);
  }
  if (typeof v === 'number') {
    if (s.minimum !== undefined && v < s.minimum) return err(`must be at least ${s.minimum}`);
    if (s.maximum !== undefined && v > s.maximum) return err(`must be at most ${s.maximum}`);
  }
  if (Array.isArray(v)) {
    if (s.minItems !== undefined && v.length < s.minItems) return err(`must have at least ${s.minItems} item${s.minItems > 1 ? 's' : ''}`);
    if (s.maxItems !== undefined && v.length > s.maxItems) return err(`must have at most ${s.maxItems} items`);
    if (s.uniqueItems && new Set(v.map((x) => JSON.stringify(x))).size !== v.length) err('must not list the same item twice');
    if (s.items) v.forEach((x, i) => check(s.items, x, ptr(path, i), out));
  }
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o);
    if (s.maxProperties !== undefined && keys.length > s.maxProperties) err(`must have at most ${s.maxProperties} entries`);
    for (const r of (s.required as string[]) ?? []) if (!(r in o)) err(`${r} is required`);
    for (const k of keys) {
      const at = ptr(path, k);
      if (s.propertyNames) {
        const o2: ThemeIssue[] = [];
        check(s.propertyNames, k, at, o2);
        if (o2.length) {
          err(`"${k}" ${o2[0].message.startsWith('is ') ? o2[0].message : `is not allowed here (${o2[0].message})`}`, at);
          continue;
        }
      }
      // null deletes a key inherited through extends (resolve.ts merge); only theme.json's own fields must be there
      if (o[k] === null && !(s.required as string[] | undefined)?.includes(k)) continue;
      const ps = s.properties?.[k];
      if (ps) check(ps, o[k], at, out);
      else if (s.additionalProperties === false) {
        // the top level stays open for newer packs: a warning there (below), an error inside a known block
        if (path) err(`"${k}" is not a field here`, at);
      } else if (s.additionalProperties && typeof s.additionalProperties === 'object') check(s.additionalProperties, o[k], at, out);
    }
  }
}

export const BUILTIN_FAMILIES = ['Source Sans 3', 'Source Serif 4', 'JetBrains Mono', 'Mona Sans', 'system-ui'];
export const BUILTIN_KEYFRAMES = ['arrive', 'fade', 'receipt', 'branch', 'menu', 'menu-out', 'answer', 'file', 'rise', 'crossfade'];
export const BUILTIN_EASINGS = ['out', 'standard', 'emphasis', 'linear'];

/**
 * One theme.json on its own. `files`: the pack's file paths with their text
 * for CSS and SVG (null for binary); leave it out to skip the file checks.
 */
export function validateTheme(theme: unknown, files?: ReadonlyMap<string, string | null>): ThemeIssue[] {
  const out: ThemeIssue[] = [];
  if (!theme || typeof theme !== 'object' || Array.isArray(theme)) return [{ path: '', message: 'theme.json must be an object', severity: 'error' }];
  const t = theme as Record<string, unknown>;
  if (typeof t.schema === 'number' && t.schema > 1) return [{ path: '/schema', message: `this pack is format ${t.schema}; it needs a newer Conclave`, severity: 'error' }];
  check(THEME_SCHEMA, t, '', out);
  for (const k of Object.keys(t)) if (!(k in THEME_SCHEMA.properties)) out.push({ path: ptr('', k), message: `"${k}" is not known to this Conclave and is ignored`, severity: 'warning' });
  const p = t as unknown as ThemePack;

  // slots: unknown ids, wrong surface, an id in two slots
  const where = new Map<string, string>();
  for (const [slot, ids] of Object.entries(p.slots ?? {})) {
    if (!isSlotName(slot) || !Array.isArray(ids)) continue;
    ids.forEach((id, i) => {
      if (typeof id !== 'string') return;
      const at = ptr(ptr('/slots', slot), i);
      if (WIDGETS[id] && !fitsSlot(id, slot as SlotName)) out.push({ path: at, message: `${id} belongs to the ${WIDGETS[id].join(' or ')} and is ignored in ${slot} (${SLOT_SURFACE[slot as SlotName]})`, severity: 'warning' });
      else if (id.startsWith('panel:') && !fitsSlot(id, slot as SlotName)) out.push({ path: at, message: `${id} can only go in rightpanel.tabs or home.sections`, severity: 'warning' });
      else if (!WIDGETS[id] && !ACTIONS[id] && !id.startsWith('page:') && !id.startsWith('panel:')) out.push({ path: at, message: `${id} is not an action this Conclave knows; it is skipped`, severity: 'warning' });
      if (where.has(id)) out.push({ path: at, message: `${id} is also in ${where.get(id)}; one place wins`, severity: 'warning' });
      else where.set(id, slot);
    });
  }
  for (const [i, panel] of (p.panels ?? []).entries()) {
    if ((p.panels ?? []).findIndex((x) => x?.id === panel?.id) !== i) out.push({ path: `/panels/${i}/id`, message: `panel id ${panel.id} is used twice`, severity: 'error' });
  }

  if (files) {
    const need = (path: string, at: string) => {
      if (!files.has(path)) out.push({ path: at, message: `${path} is not in the pack`, severity: 'error' });
    };
    (p.fonts?.faces ?? []).forEach((f, i) => (Array.isArray(f?.src) ? f.src : []).forEach((s, j) => typeof s === 'string' && need(s, `/fonts/faces/${i}/src/${j}`)));
    for (const [id, f] of Object.entries(p.icons?.map ?? {})) if (typeof f === 'string') need(f, ptr('/icons/map', id));
    (p.panels ?? []).forEach((x, i) => typeof x?.file === 'string' && need(x.file, `/panels/${i}/file`));
    if (typeof p.css === 'string') need(p.css, '/css');
    const paths = new Set(files.keys());
    for (const [path, text] of files) {
      if (text === null) continue;
      const why = path.endsWith('.svg') ? checkSvg(text) : path.endsWith('.css') ? checkCss(text, paths) : null;
      if (why) out.push({ path: `file:${path}`, message: `${path} ${why}`, severity: 'error' });
    }
    const faces = p.fonts?.faces ?? [];
    if (faces.some((f) => Array.isArray(f?.src) && f.src.length) && ![...files.keys()].some((f) => /^fonts\/(OFL|LICENSE)/i.test(f))) out.push({ path: '/fonts/faces', message: 'add the font licence next to the files (fonts/OFL.txt)', severity: 'warning' });
  }
  return out;
}

/** Checks that need the whole chain: families, keyframes and easings named exist. */
export function validateResolved(p: ResolvedPack): ThemeIssue[] {
  const out: ThemeIssue[] = [];
  const families = new Set([...BUILTIN_FAMILIES, ...(p.fonts?.faces ?? []).map((f) => f.family)]);
  for (const [role, r] of Object.entries(p.fonts?.roles ?? {})) if (r?.family && !families.has(r.family)) out.push({ path: `/fonts/roles/${role}/family`, message: `${r.family} is neither a face in fonts.faces nor a built-in family (${BUILTIN_FAMILIES.join(', ')})`, severity: 'error' });
  const kf = new Set([...BUILTIN_KEYFRAMES, ...Object.keys(p.motion?.keyframes ?? {})]);
  const ez = new Set([...BUILTIN_EASINGS, ...Object.keys(p.motion?.easing ?? {})]);
  for (const [el, u] of Object.entries(p.motion?.use ?? {})) {
    if (!u || u === 'none') continue;
    if (u.keyframes && !kf.has(u.keyframes)) out.push({ path: ptr('/motion/use', el) + '/keyframes', message: `no keyframes named ${u.keyframes}`, severity: 'error' });
    if (u.easing && !ez.has(u.easing)) out.push({ path: ptr('/motion/use', el) + '/easing', message: `no easing named ${u.easing}`, severity: 'error' });
  }
  // readability: WCAG 2 AA, 4.5:1 for text, 3:1 for secondary text and accents (a warning: the owner may want it)
  const PAIRS: [fg: string, bg: string, min: number][] = [['ink', 'page', 4.5], ['ink', 'lift', 4.5], ['ink', 'rail', 4.5], ['dim', 'page', 3], ['base', 'page', 3], ['onsun', 'sun', 4.5], ['onAccent', 'base', 4.5]];
  for (const pol of ['light', 'dark'] as const) {
    const c = p.colors?.[pol] as Record<string, string | undefined> | undefined;
    if (!c) continue;
    for (const [fg, bg, min] of PAIRS) {
      if (!c[fg] || !c[bg]) continue;
      const r = contrast(c[fg]!, c[bg]!);
      if (r !== null && r < min) out.push({ path: `/colors/${pol}/${fg}`, message: `${fg} on ${bg} (${pol}) has contrast ${r.toFixed(2)}:1; aim for ${min}:1 or more so it stays readable`, severity: 'warning' });
    }
  }
  return out;
}
