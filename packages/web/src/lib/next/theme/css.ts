/**
 * A resolved theme pack as CSS (r8 DESIGN.md 4.5): custom properties per
 * polarity, type roles, shape, space, motion. Pure, so a test can check it
 * and public/theme.js can paint the cached text before React. next.css and
 * next-type.css read every variable with a fallback equal to the default
 * pack, so a missing value never breaks a rule.
 */
import type { MotionElement, Palette, ResolvedPack } from '@conclave/core/themes/types';
import { MOTION_ELEMENTS, TYPE_ROLES } from '@conclave/core/themes/types';

/** Built-in family names to the families the web bundles (fontsource names them "… Variable"). */
const BUILTIN_FAMILY: Record<string, string> = {
  'Source Sans 3': "'Source Sans 3 Variable', 'Source Sans 3'",
  'Source Serif 4': "'Source Serif 4 Variable', 'Source Serif 4'",
  'JetBrains Mono': "'JetBrains Mono Variable', 'JetBrains Mono'",
  'Mona Sans': "'Mona Sans Variable', 'Mona Sans'",
  'system-ui': 'system-ui',
};
/** Pack faces are registered under a prefixed name, so a pack can never shadow an app font in Classic. */
export const packFamily = (pack: string, family: string) => `nxp-${pack}-${family}`.replace(/[^A-Za-z0-9 _-]/g, '-');

/** Palette keys that map onto Classic's names instead of --p-*. */
const SPECIAL: Partial<Record<keyof Palette, string>> = { ok: '--ok', warn: '--warn', fault: '--fault', onAccent: '--nx-on-accent' };
/** Built-in keyframes (next.css nx-*) and easings (next.css --nx-out, --nx-std, --nx-emph). */
const BUILTIN_EASE: Record<string, string> = { out: 'var(--nx-out)', standard: 'var(--nx-std)', emphasis: 'var(--nx-emph)', linear: 'linear' };
export const varOf = (el: MotionElement) => `--nx-a-${el.replace('.', '-')}`;
/** Elements that are transitions (duration and easing only), not keyframe animations. */
const TRANSITIONS: ReadonlySet<MotionElement> = new Set(['progress.advance', 'fold', 'press', 'theme.switch', 'nextgen.switch']);
const KEYFRAME_PROPS: ReadonlySet<string> = new Set(['opacity', 'transform', 'filter', 'clip-path', 'scale', 'translate', 'rotate']);

const decl = (vars: Record<string, string | number | undefined>) =>
  Object.entries(vars)
    // the schema already limits every value; this keeps a draft that skipped the hub from closing the rule
    .filter(([k, v]) => /^-{0,2}[a-zA-Z][a-zA-Z0-9-]*$/.test(k) && v !== undefined && v !== '' && !/[;{}<>\\]|url\(/i.test(String(v)))
    .map(([k, v]) => `${k}:${v};`)
    .join('');

/** A family stack for a role: the pack face (prefixed), a built-in, or system-ui, then the fallback. */
export function familyCss(pack: ResolvedPack, family: string | undefined, fallback: string | undefined): string | undefined {
  if (!family) return undefined;
  const face = pack.fonts?.faces?.find((f) => f.family === family);
  const first = BUILTIN_FAMILY[family] ?? (face ? `'${packFamily(face.src[0]?.split('/')[0] ?? pack.id, family)}'` : `'${family}'`);
  return fallback ? `${first}, ${fallback}` : first;
}

/** One motion use as an animation shorthand ("none" for off). */
function animation(pack: ResolvedPack, el: MotionElement): string | undefined {
  const u = pack.motion?.use?.[el];
  if (!u) return undefined;
  if (u === 'none') return TRANSITIONS.has(el) ? '0ms' : 'none';
  const ease = u.easing ? (pack.motion?.easing?.[u.easing] !== undefined ? `var(--nx-ease-${u.easing})` : BUILTIN_EASE[u.easing]) : undefined;
  const time = `${u.duration ?? 180}ms ${ease ?? 'var(--nx-out)'}${u.delay ? ` ${u.delay}ms` : ''}`;
  if (TRANSITIONS.has(el)) return time;
  if (!u.keyframes) return undefined;
  const name = pack.motion?.keyframes?.[u.keyframes] ? `nxp-${u.keyframes}` : `nx-${u.keyframes}`;
  return `${name} ${time} both`;
}

export interface PackCssOptions {
  /** reduced motion is on (the system setting with reduce: respect, or reduce: always) */
  reduce?: boolean;
}

/** The whole pack as one stylesheet text. Everything hangs off html[data-look=next]: Classic never matches. */
export function packCss(pack: ResolvedPack, opts: PackCssOptions = {}): string {
  // above next.css's palette blocks (up to four attributes) whatever the order: theme.js may write this before the app CSS loads
  const R = ":root:root:root[data-look='next']";
  const out: string[] = [];
  const polarity = pack.behavior?.polarity ?? 'both';
  for (const pol of ['light', 'dark'] as const) {
    // a pack pinned to one polarity paints it in both
    const src = polarity === 'both' ? pol : polarity;
    const pal = pack.colors?.[src] ?? {};
    const vars: Record<string, string> = {};
    for (const [k, v] of Object.entries(pal)) if (typeof v === 'string') vars[SPECIAL[k as keyof Palette] ?? `--p-${k}`] = v;
    const tint = src === 'dark' ? pack.art?.nightTint : pack.art?.dayTint;
    if (tint) vars['--nx-art-tint'] = tint;
    if (Object.keys(vars).length) out.push(`${R}[data-theme='${pol}']{${decl(vars)}}`);
  }

  const root: Record<string, string | number | undefined> = {};
  const phone: Record<string, string | number | undefined> = {};
  for (const [role, r] of Object.entries(pack.fonts?.roles ?? {})) {
    if (!r) continue;
    root[`--nx-font-${role}`] = familyCss(pack, r.family, r.fallback);
    if (r.features) root[`--nx-ff-${role}`] = r.features;
    if (r.tracking !== undefined) root[`--nx-track-${role}`] = `${r.tracking}em`;
  }
  for (const role of TYPE_ROLES) {
    const t = pack.type?.[role];
    if (!t) continue;
    const px = (n?: number) => (n === undefined ? undefined : `${n / 16}rem`);
    root[`--nx-t-${role}-size`] = px(t.size);
    root[`--nx-t-${role}-line`] = px(t.line);
    root[`--nx-t-${role}-weight`] = t.weight;
    root[`--nx-t-${role}-strong`] = t.strong;
    phone[`--nx-t-${role}-size`] = px(t.phoneSize);
    phone[`--nx-t-${role}-line`] = px(t.phoneLine);
  }
  for (const [k, v] of Object.entries(pack.shape?.radius ?? {})) root[`--nx-r-${k}`] = `${v}px`;
  const b = pack.shape?.border;
  if (b?.width !== undefined) root['--nx-bw'] = `${b.width}px`;
  if (b?.composer !== undefined) root['--nx-bw-composer'] = `${b.composer}px`;
  if (b?.sheetRing !== undefined) root['--nx-sheet-ring'] = b.sheetRing ? '1px' : '0px';
  for (const [k, v] of Object.entries(pack.shape?.shadow ?? {})) root[`--nx-shadow-${k}`] = v;
  const s = pack.space ?? {};
  for (const k of ['row', 'rowTouch', 'rail', 'column', 'gutter'] as const) if (s[k] !== undefined) root[`--nx-${k === 'rowTouch' ? 'row-touch' : k}`] = `${s[k]}px`;

  for (const [k, v] of Object.entries(pack.motion?.easing ?? {})) root[`--nx-ease-${k}`] = v;
  // the built-in names drive next.css's own timings too
  if (pack.motion?.easing?.out) root['--nx-out'] = 'var(--nx-ease-out)';
  if (pack.motion?.easing?.standard) root['--nx-std'] = 'var(--nx-ease-standard)';
  if (pack.motion?.easing?.emphasis) root['--nx-emph'] = 'var(--nx-ease-emphasis)';
  const reduce = opts.reduce || pack.motion?.reduce === 'always';
  for (const el of MOTION_ELEMENTS) root[varOf(el)] = reduce ? (TRANSITIONS.has(el) ? '0ms' : 'none') : animation(pack, el);

  // the --nx-out/--nx-std/--nx-emph indirection sits on :root, where next.css defines them
  out.push(`${R}{${decl(root)}}`);
  const ph = decl(phone);
  if (ph) out.push(`@media (max-width: 759px){${R}{${ph}}}`);

  for (const [name, stops] of Object.entries(pack.motion?.keyframes ?? {})) {
    if (!/^[a-z][a-z0-9-]{0,23}$/.test(name)) continue;
    const body = Object.entries(stops)
      .filter(([at, props]) => /^(from|to|\d{1,3}%)$/.test(at) && Object.keys(props).every((k) => KEYFRAME_PROPS.has(k)))
      .map(([at, props]) => `${at}{${decl(Object.fromEntries(Object.entries(props).map(([k, v]) => [k, String(v)])))}}`)
      .join('');
    out.push(`@keyframes nxp-${name}{${body}}`);
  }
  return out.join('\n');
}

/** The polarity a pack shows for the app's polarity. */
export const polarityOf = (pack: ResolvedPack | null, app: 'light' | 'dark'): 'light' | 'dark' => {
  const p = pack?.behavior?.polarity;
  return p === 'light' || p === 'dark' ? p : app;
};

/**
 * Pack icons over every lucide glyph of the Next look: lucide puts
 * class="lucide lucide-<id>" on each <svg>, so one rule per mapped id draws
 * the pack SVG as a mask in the text colour and hides the lucide strokes.
 * Components need no change, and Classic never matches the Next root.
 */
export const iconCss = (icons: Record<string, string>): string =>
  Object.entries(icons)
    .filter(([id]) => /^[a-z0-9-]+$/.test(id))
    .map(([id, url]) => {
      const sel = `html[data-look='next'] svg.lucide-${id}`;
      const m = `url("${url.replace(/"/g, '%22')}") center / contain no-repeat`;
      return `${sel}{background:currentColor;-webkit-mask:${m};mask:${m}}${sel}>*{display:none}`;
    })
    .join('\n');
