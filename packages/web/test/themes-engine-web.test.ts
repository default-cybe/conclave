/**
 * Theme packs on the web (lib/next/theme): the pack as CSS, the palettes in
 * next.css matching the built-in packs, the panel message filter on both
 * sides of public/sandbox.html, and the icon list core publishes.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { BUILTIN_PACKS, builtinPack, ICON_IDS, resolvePack, type ResolvedPack } from '@conclave/core/themes/index';
import { iconCss, packCss, polarityOf, varOf } from '../src/lib/next/theme/css';
import { dataMessage, panelMessage, themeTokens } from '../src/lib/next/theme/panel';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const resolved = (id: string) => resolvePack(id, builtinPack).pack!;

describe('packCss', () => {
  test('every built-in turns into variables under the Next root only', () => {
    for (const p of BUILTIN_PACKS) {
      const css = packCss(resolved(p.id));
      for (const rule of css.split('\n')) expect(rule).toMatch(/^(:root:root:root\[data-look='next'\]|@media \(max-width: 759px\)\{:root:root:root\[data-look='next'\]|@keyframes nxp-)/);
      expect(css).toContain(`--p-page:${resolved(p.id).colors!.dark!.page}`);
      expect(css).toContain("--nx-font-ui:'Source Sans 3 Variable', 'Source Sans 3', ui-sans-serif");
      expect(css).toContain('--nx-r-composer:14px');
    }
  });
  test('motion: a use becomes an animation; none and reduced motion turn it off; pack keyframes are prefixed', () => {
    const p: ResolvedPack = { ...resolved('magenta'), motion: { easing: { soft: 'cubic-bezier(0.3, 0, 0, 1)' }, keyframes: { drift: { from: { opacity: 0, transform: 'translateX(-6px)' } } }, use: { 'message.arrive': { keyframes: 'drift', duration: 260, easing: 'soft' }, 'menu.open': 'none', fold: { duration: 120 } } } };
    const css = packCss(p);
    expect(css).toContain(`${varOf('message.arrive')}:nxp-drift 260ms var(--nx-ease-soft) both;`);
    expect(css).toContain('--nx-a-menu-open:none;');
    expect(css).toContain('--nx-a-fold:120ms var(--nx-out);');
    expect(css).toContain('@keyframes nxp-drift{from{opacity:0;transform:translateX(-6px);}}');
    const reduced = packCss(p, { reduce: true });
    expect(reduced).toContain('--nx-a-message-arrive:none;');
    expect(reduced).toContain('--nx-a-fold:0ms;');
  });
  test('values that could close the rule are dropped; keyframes only animate safe properties', () => {
    const p = { ...resolved('magenta'), colors: { dark: { page: 'red;} body{display:none' } }, motion: { keyframes: { bad: { from: { background: 'url(x)' } }, ok: { to: { opacity: 1 } } } } } as unknown as ResolvedPack;
    const css = packCss(p);
    expect(css).not.toContain('display:none');
    expect(css).toContain('@keyframes nxp-bad{}');
    expect(css).toContain('@keyframes nxp-ok{to{opacity:1;}}');
  });
  test('a pack pinned to one polarity paints it in both; phone sizes go in a media query', () => {
    const p = { ...resolved('magenta'), behavior: { polarity: 'dark' as const } };
    const css = packCss(p);
    expect(css).toContain(`[data-theme='light']{--p-page:${p.colors!.dark!.page}`);
    expect(polarityOf(p, 'light')).toBe('dark');
    expect(css).toMatch(/@media \(max-width: 759px\)\{[^}]*--nx-t-ui-size:0\.9375rem/);
  });
  test('pack faces get a prefixed family; the night tint goes to --nx-art-tint', () => {
    const p = { ...resolved('magenta'), fonts: { faces: [{ family: 'Inter', src: ['kai/fonts/Inter.woff2'] }], roles: { ui: { family: 'Inter', fallback: 'sans-serif' } } } } as ResolvedPack;
    expect(packCss(p)).toContain("--nx-font-ui:'nxp-kai-Inter', sans-serif");
    expect(packCss(resolved('orbit'))).toContain('--nx-art-tint:#A6CAFF');
    expect(packCss(resolved('black'))).not.toContain('--nx-art-tint');
  });
});

test('next.css palette blocks are the built-in packs (the JSON is the source)', () => {
  const css = read('src/styles/next.css');
  for (const p of BUILTIN_PACKS) {
    if (!p.colors) continue;
    for (const pol of ['light', 'dark'] as const) {
      const sel = `:root[data-look='next'][data-next-theme='${p.id}']${pol === 'dark' ? "[data-theme='dark']" : ''}`;
      const at = css.indexOf(`${sel},`);
      expect(at).toBeGreaterThan(-1);
      const body = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at));
      for (const [k, v] of Object.entries(p.colors[pol] ?? {})) expect(body).toContain(`--p-${k}: ${v};`);
    }
  }
});

describe('custom panels', () => {
  test('the parent accepts only ready and size (clamped) from a panel', () => {
    expect(panelMessage({ conclave: 'panel', v: 1, type: 'ready' })).toEqual({ type: 'ready' });
    expect(panelMessage({ conclave: 'panel', v: 1, type: 'size', height: 9999 })).toEqual({ type: 'size', height: 480 });
    expect(panelMessage({ conclave: 'panel', v: 1, type: 'size', height: 3 })).toEqual({ type: 'size', height: 80 });
    for (const bad of [null, 'ready', { conclave: 'panel', v: 2, type: 'ready' }, { conclave: 'panel', v: 1, type: 'fetch', url: '/api/me' }, { conclave: 'panel', v: 1, type: 'size', height: 'big' }, { conclave: 'panel', v: 1, type: 'size', height: Infinity }])
      expect(panelMessage(bad)).toBeNull();
  });
  test('the data message carries tokens as hex and nothing else of the page', () => {
    const tokens = themeTokens((n) => ({ '--p-page': '#FDF9FD', '--p-base': 'oklch(0.52 0.17 300)' })[n] ?? '');
    expect(tokens.page).toBe('#fdf9fdff');
    expect(tokens.base).toMatch(/^#[0-9a-f]{8}$/);
    expect(tokens.ink).toBe('#000000ff');
    const m = dataMessage({ panel: { id: 'x', pack: 'kai', place: 'home' }, chat: null, usage: [], theme: { polarity: 'dark', tokens, font: { ui: 'x', size: 14 } }, locale: 'en', now: '2026-12-17T10:00' });
    expect(Object.keys(m.conclavePanel)).toEqual(['conclave', 'v', 'type', 'data']);
  });
  test('public/sandbox.html relays the same shapes and drops the rest', () => {
    const html = read('public/sandbox.html');
    const fn = /function fromPanel\(d\) \{[\s\S]*?\n  \}/.exec(html)![0];
    const fromPanel = new Function(`${fn}; return fromPanel;`)() as (d: unknown) => unknown;
    expect(fromPanel({ conclave: 'panel', v: 1, type: 'ready', extra: 'x' })).toEqual({ conclave: 'panel', v: 1, type: 'ready' });
    expect(fromPanel({ conclave: 'panel', v: 1, type: 'size', height: 200, also: 1 })).toEqual({ conclave: 'panel', v: 1, type: 'size', height: 200 });
    expect(fromPanel({ conclave: 'panel', v: 1, type: 'navigate', to: 'https://x' })).toBeNull();
    expect(fromPanel({ conclaveSandbox: 'ready' })).toBeNull();
    // data goes in only as type data, rebuilt, never as a document
    expect(html).toContain("p.type === 'data') f.contentWindow.postMessage({ conclave: 'panel', v: 1, type: 'data', data: p.data }, '*')");
  });
});

test('Icon.tsx draws every icon id core publishes', () => {
  const icon = read('src/lib/next/theme/Icon.tsx');
  const map = /const LUCIDE[^{]*\{([\s\S]*?)\n\};/.exec(icon)![1];
  const ids = [...map.matchAll(/'?([a-z0-9-]+)'?:\s*[A-Z]/g)].map((m) => m[1]).sort();
  expect(ids).toEqual([...ICON_IDS].sort());
});

describe('iconCss', () => {
  test("a pack mapping 'search' redraws every lucide search glyph under the Next root only", () => {
    const css = iconCss({ search: 'data:image/svg+xml;utf8,%3Csvg%3E"', 'bad id': 'x', 'x"]{}': 'y' });
    expect(css).toContain("html[data-look='next'] svg.lucide-search{background:currentColor;");
    expect(css).toContain("html[data-look='next'] svg.lucide-search>*{display:none}");
    expect(css).not.toContain('bad id');
    expect(css).not.toContain('"]{}');
    expect(css).not.toMatch(/%3E"\)/);
    for (const rule of css.split('\n')) expect(rule.startsWith("html[data-look='next'] ")).toBe(true);
    expect(iconCss({})).toBe('');
  });
});
