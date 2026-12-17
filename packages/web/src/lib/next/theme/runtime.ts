/**
 * Puts a theme pack on screen (r8 DESIGN.md 4.5). applyPack is idempotent:
 * one <style id="nx-pack-vars"> with the pack's variables and keyframes
 * (css.ts), its font faces as FontFace buffers (the asset routes need the
 * token, so no url() can load them), its icons as data: URLs for <Icon>, and
 * its custom CSS nested under html[data-look=next]. Every node is removed
 * when the Next look is off, so Classic never sees a pack.
 *
 * Fallback: a pack that fails to load, resolve or validate is replaced by
 * the built-in named by next.theme (else magenta); prefs stay as they are,
 * so fixing the pack brings it back. One broken icon or font only drops that
 * asset; a broken custom CSS file is dropped whole.
 */
import type { ResolvedPack, ThemeDetail, ThemeListItem } from '@conclave/core/themes/types';
import { checkCss, checkSvg } from '@conclave/core/themes/content';
import { unqualify } from '@conclave/core/themes/resolve';
import { validateResolved } from '@conclave/core/themes/validate';
import { api } from '@/lib/api';
import { reducedNow } from '@/components/motion/useReducedMotion';
import { iconCss, packCss, packFamily } from './css';
import { shownPack, useThemeStore } from './store';

export const CACHE_PREFIX = 'conclave.next.pack.';
const CACHE_MAX = 64 * 1024;
const ROOT = 'magenta';

const node = (id: string): HTMLStyleElement => {
  let el = document.getElementById(id) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = id;
    document.head.appendChild(el);
  }
  return el;
};
const drop = (id: string) => document.getElementById(id)?.remove();

let faces: FontFace[] = [];
let blobs: string[] = [];
/** Bumped on every apply, so a slow font or icon fetch of an older pack is thrown away. */
let gen = 0;

const file = (ref: string, rev?: string) => {
  const { pack, path } = unqualify(ref);
  return api().themeFile(pack, path, rev);
};

async function loadFonts(p: ResolvedPack, g: number): Promise<void> {
  const next: FontFace[] = [];
  for (const f of p.fonts?.faces ?? []) {
    const src = f.src.find((s) => /\.(woff2|woff)$/i.test(s)) ?? f.src.find((s) => /\.(ttf|otf)$/i.test(s));
    if (!src) continue;
    try {
      const buf = await (await file(src)).arrayBuffer();
      if (g !== gen) return;
      const face = new FontFace(packFamily(unqualify(src).pack, f.family), buf, { weight: f.weight ?? '400', style: f.style ?? 'normal', ...(f.stretch ? { stretch: f.stretch } : {}), ...(f.unicodeRange ? { unicodeRange: f.unicodeRange } : {}) });
      await face.load();
      next.push(face);
    } catch (e) {
      console.warn(`theme pack ${p.id}: font ${src} did not load`, e);
    }
  }
  if (g !== gen) return;
  for (const f of faces) document.fonts.delete(f);
  for (const f of next) document.fonts.add(f);
  faces = next;
}

async function loadIcons(p: ResolvedPack, g: number): Promise<void> {
  const icons: Record<string, string> = {};
  await Promise.all(
    Object.entries(p.icons?.map ?? {}).map(async ([id, ref]) => {
      try {
        const text = await (await file(ref)).text();
        const why = checkSvg(text);
        if (why) throw new Error(why);
        icons[id] = `data:image/svg+xml;utf8,${encodeURIComponent(text)}`;
      } catch (e) {
        console.warn(`theme pack ${p.id}: icon ${id} dropped`, e);
      }
    }),
  );
  if (g !== gen) return;
  useThemeStore.setState({ icons, stroke: p.icons?.stroke ?? 1.75 });
  // lucide glyphs drawn directly by components (rail, composer, Preview, Canvas...) follow the pack too
  if (Object.keys(icons).length) node('nx-pack-icons').textContent = iconCss(icons);
  else drop('nx-pack-icons');
}

async function loadCss(p: ResolvedPack, g: number): Promise<void> {
  if (!p.css) return drop('nx-pack-css');
  try {
    const { pack } = unqualify(p.css);
    let text = await (await file(p.css)).text();
    const why = checkCss(text);
    if (why) throw new Error(why);
    // relative url()s point at pack images and fonts: blob URLs the app CSP allows (img-src blob:)
    const urls = new Map<string, string>();
    for (const m of text.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi)) {
      if (urls.has(m[2])) continue;
      const blob = await file(`${pack}/${m[2]}`);
      urls.set(m[2], URL.createObjectURL(blob));
    }
    if (g !== gen) return urls.forEach((u) => URL.revokeObjectURL(u));
    text = text.replace(/url\(\s*(["']?)(.*?)\1\s*\)/gi, (_, _q, u: string) => `url("${urls.get(u)}")`);
    blobs.forEach((u) => URL.revokeObjectURL(u));
    blobs = [...urls.values()];
    // nested under the Next root, so a pack rule can never reach Classic
    node('nx-pack-css').textContent = `html[data-look='next']{\n${text}\n}`;
  } catch (e) {
    console.warn(`theme pack ${p.id}: custom CSS dropped`, e);
    drop('nx-pack-css');
  }
}

/** The variables and keyframes of a pack as CSS, the reduced-motion choice included. */
export const cssFor = (p: ResolvedPack) => packCss(p, { reduce: reducedNow() });

/** Write a pack onto the page (null removes every trace). Fonts, icons and custom CSS follow asynchronously. */
export function applyPack(p: ResolvedPack | null): void {
  const g = ++gen;
  if (!p) {
    for (const id of ['nx-pack-vars', 'nx-pack-css', 'nx-pack-icons']) drop(id);
    for (const f of faces) document.fonts.delete(f);
    faces = [];
    blobs.forEach((u) => URL.revokeObjectURL(u));
    blobs = [];
    delete document.documentElement.dataset.nxDensity;
    delete document.documentElement.dataset.nxPack;
    useThemeStore.setState({ icons: {}, stroke: 1.75 });
    return;
  }
  node('nx-pack-vars').textContent = cssFor(p);
  const d = document.documentElement.dataset;
  d.nxDensity = p.space?.density ?? 'compact';
  d.nxPack = p.id;
  void loadFonts(p, g);
  void loadIcons(p, g);
  void loadCss(p, g);
}

/** Show a draft over the running app without saving (the editor's live preview); null goes back to the active pack. */
export function previewPack(p: ResolvedPack | null): void {
  useThemeStore.setState({ draft: p });
  applyPack(shownPack(useThemeStore.getState()));
}

function cache(p: ResolvedPack, rev: string): void {
  try {
    const css = packCss(p);
    if (css.length < CACHE_MAX) localStorage.setItem(CACHE_PREFIX + p.id, JSON.stringify({ rev, css }));
  } catch {
    /* private mode or full */
  }
}

function cachedCss(id: string): string | undefined {
  try {
    return (JSON.parse(localStorage.getItem(CACHE_PREFIX + id) ?? 'null') as { css?: string } | null)?.css;
  } catch {
    return undefined;
  }
}

/** A pack's resolved form from the hub, checked here again; throws with the first problem. */
export async function fetchPack(id: string): Promise<{ pack: ResolvedPack; rev: string }> {
  const d = await api().request<ThemeDetail>('GET', `/api/next/themes/${encodeURIComponent(id)}`);
  if (!d.resolved) throw new Error(d.errors[0] ? `${d.errors[0].path || 'theme.json'}: ${d.errors[0].message}` : 'the pack did not resolve');
  const bad = validateResolved(d.resolved).find((i) => i.severity === 'error');
  if (bad) throw new Error(`${bad.path}: ${bad.message}`);
  return { pack: d.resolved, rev: d.rev };
}

let wanted = '';
/**
 * Load and apply the pack the prefs name (pack, else theme). On failure:
 * the built-in theme, else magenta, and the error kept for Settings.
 */
export async function selectPack(pack: string | undefined, theme: string): Promise<void> {
  const id = pack || theme;
  wanted = id;
  // the cached colours at once (as public/theme.js does on load), so a switch does not wait for the hub
  const cached = cachedCss(id);
  if (cached && !useThemeStore.getState().draft) node('nx-pack-vars').textContent = cached;
  try {
    const { pack: p, rev } = await fetchPack(id);
    if (wanted !== id) return;
    useThemeStore.setState({ active: p, error: null, errors: [] });
    cache(p, rev);
  } catch (e) {
    if (wanted !== id) return;
    const message = e instanceof Error ? e.message : String(e);
    const fallback = id !== theme ? theme : ROOT;
    console.warn(`theme pack ${id} could not load; using ${fallback}`, message);
    let fb: ResolvedPack | null = null;
    if (fallback !== id)
      try {
        fb = (await fetchPack(fallback)).pack;
      } catch {
        /* the routes are not there: next.css's palette blocks carry on */
      }
    if (wanted !== id) return;
    useThemeStore.setState({ active: fb, error: { id, message, fallback }, errors: [message] });
  }
  applyPack(shownPack(useThemeStore.getState()));
}

/** The pack list, refreshed on themes.updated. */
export async function loadList(): Promise<void> {
  try {
    useThemeStore.setState({ list: await api().request<ThemeListItem[]>('GET', '/api/next/themes') });
  } catch {
    /* the routes are not there */
  }
}

/** Forget the cached pre-paint CSS of a pack (deleted on the hub). */
export function forgetPack(id: string): void {
  try {
    localStorage.removeItem(CACHE_PREFIX + id);
  } catch {
    /* private mode */
  }
}
