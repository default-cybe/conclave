/**
 * The Next look's lake (r7 DESIGN §6.2): a port of the r6 mock's scene() and
 * water() (R56 §6 recipe). Pure: an SVG string out, no DOM, no gradients, no
 * blur, no scripts or links. Seeded, so the same call draws the same picture.
 * Use it as <img src={sceneUrl(...)} alt="">, cover, centred at the bottom.
 */
import type { NextPalette } from '@conclave/core/client/people';
import { shownPack, useThemeStore } from '@/lib/next/theme/store';

export type SceneKind = 'home' | 'wide' | 'tablet' | 'phone' | 'agents' | 'agents-phone' | 'swatch' | 'focus' | 'lane';
export type SceneLook = 'dusk' | 'night' | 'riso';

/** Picture colours of one look (r6 LOOKS[*].p). */
export interface Paint {
  sky: [string, string, string];
  cloud: [string, string, string];
  sun: string;
  far: string;
  farS: string;
  snow: string;
  mid: string;
  midS: string;
  wood: string;
  water: string;
  water2: string;
  glint: string;
  pine: string;
  isle: string;
  stars?: boolean;
}

const LOOKS: Record<SceneLook, Paint> = {
  dusk: { sky: ['#c9dfe2', '#f7cfb8', '#ffab8c'], cloud: ['#fff0e0', '#e8b3b4', '#c79fbb'], sun: '#ff7046', far: '#7f86b4', farS: '#5d6699', snow: '#ffe9de', mid: '#3f6391', midS: '#2c4b75', wood: '#1f4350', water: '#e6a9ad', water2: '#c58fae', glint: '#ffd3b5', pine: '#122f35', isle: '#16353a' },
  night: { sky: ['#151c3b', '#2b2f5e', '#54477c'], cloud: ['#3d3b70', '#453f74', '#2f3566'], sun: '#ffdf9c', far: '#4d4c86', farS: '#38386b', snow: '#b9b4df', mid: '#273665', midS: '#1c284f', wood: '#111b38', water: '#333a6d', water2: '#272e5b', glint: '#ffdf9c', pine: '#090f22', isle: '#0c1329', stars: true },
  // r6 Riso with its blue ink swapped for Purple Magenta's purple and magenta
  riso: { sky: ['#fdf0fa', '#f9cbe8', '#f4a3d3'], cloud: ['#ffffff', '#ec96cf', '#ffffff'], sun: '#ff4f9a', far: '#c193e6', farS: '#a06bd2', snow: '#ffffff', mid: '#7d3fb4', midS: '#622b98', wood: '#3e1a5e', water: '#dcaaf0', water2: '#c486e2', glint: '#ff4f9a', pine: '#2a1042', isle: '#3e1a5e' },
};

type Opts = { w: number; h: number; hor: number; sx: number; sr: number; fore?: boolean; birds?: boolean; env?: boolean; cl?: number };

/** The artboards (R56 §6 table); w and h are the defaults a caller may override. */
export const ARTBOARDS: Record<Exclude<SceneKind, 'focus' | 'lane'>, Opts> = {
  home: { w: 1200, h: 620, hor: 0.56, sx: 0.72, sr: 76, env: true, cl: 0.28 },
  wide: { w: 1550, h: 620, hor: 0.56, sx: 0.72, sr: 76, env: true, cl: 0.28 },
  tablet: { w: 930, h: 620, hor: 0.57, sx: 0.76, sr: 66, env: true, cl: 0.28, birds: false },
  phone: { w: 540, h: 620, hor: 0.585, sx: 0.7, sr: 48, birds: false, cl: 0.5 },
  agents: { w: 1200, h: 360, hor: 0.6, sx: 0.72, sr: 52 },
  'agents-phone': { w: 540, h: 420, hor: 0.58, sx: 0.7, sr: 44, birds: false },
  swatch: { w: 300, h: 200, hor: 0.6, sx: 0.65, sr: 26, birds: false, fore: false },
};
const WATER: Record<'focus' | 'lane', { w: number; h: number; seed: number }> = { focus: { w: 420, h: 92, seed: 9 }, lane: { w: 720, h: 84, seed: 3 } };

const f = (n: number) => n.toFixed(1);
const SVG = (w: number, h: number, aspect: string, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="${aspect}" aria-hidden="true">${body}</svg>`;

/** r6 scene(): sky bands, clouds, sun, two ranges, banks, lake, glints, island, birds, pines. */
export function drawScene(P: Paint, o: Opts, seed = 11): string {
  const { w, h, hor, sx, sr } = o;
  const fore = o.fore ?? true;
  const birds = o.birds ?? true;
  const env = o.env ?? false;
  const cl = o.cl ?? 0.2;
  let R0 = seed * 9301 + 49297;
  const r = () => (R0 = (R0 * 9301 + 49297) % 233280) / 233280;
  const H = h * hor;
  const out: string[] = [];
  const poly = (p: number[][], c: string) => `<path d="M${p.map((q) => f(q[0]) + ' ' + f(q[1])).join('L')}Z" fill="${c}"/>`;
  const sliv = (x: number, y: number, l: number, t: number, c: string) => `<path d="M${f(x)} ${f(y)}q${f(l * 0.35)} ${f(-t)} ${f(l * 0.62)} ${f(-t * 0.35)}t${f(l * 0.38)} ${f(t * 0.35)}q${f(-l * 0.4)} ${f(t * 0.7)} ${f(-l)} 0z" fill="${c}"/>`;

  out.push(`<rect width="${w}" height="${h}" fill="${P.sky[0]}"/>`);
  for (const [y, k] of [[0.42, 1], [0.74, 2]] as const) {
    let d = `M0 ${f(H * y)}`;
    const n = Math.ceil(w / 210);
    for (let i = 0; i < n; i++) d += `q52 ${f(-9 - r() * 12)} 105 ${f(r() * 5)}t105 ${f(-r() * 5)}`;
    out.push(`<path d="${d}V${h}H0z" fill="${P.sky[k]}"/>`);
  }
  // env: the greeting sits in the left sky, so stars start right of it
  const sx0 = env ? 0.46 : 0;
  if (P.stars) for (let i = 0; i < w / 16; i++) out.push(`<circle cx="${f((sx0 + r() * (1 - sx0)) * w)}" cy="${f(r() * H * 0.6)}" r="${f(0.6 + r() * 1.2)}" fill="#fff" opacity="${f(0.4 + r() * 0.6)}"/>`);
  for (let i = 0; i < w / 58; i++) {
    const y = H * (cl + r() * (0.8 - cl));
    out.push(sliv(r() * w * 1.05 - 60, y, 70 + r() * 210, 3 + r() * 9, P.cloud[y < H * 0.45 ? 0 : r() < 0.55 ? 1 : 2]));
  }
  const X = w * sx;
  const Y = H - sr * 1.28;
  out.push(`<g class="sunup"><circle cx="${f(X)}" cy="${f(Y)}" r="${sr}" fill="${P.sun}"/>`);
  if (!P.stars) for (let i = 0; i < 4; i++) out.push(sliv(X - sr * 1.15 + i * 5, Y + sr * (0.08 + i * 0.2), sr * (1.5 - i * 0.12), 2.5 + i * 1.1, P.sky[2]));
  out.push('</g>');

  const range = (amp: number, step: number, c: string, s: string, snow: string | 0, base: number) => {
    let x = -step * 0.5;
    const pk: number[][] = [];
    while (x < w + step) {
      // env keeps the left sky (the greeting) clear; the sun's gap stays open either way
      const shape = env ? 0.36 + 0.64 * Math.min(1, Math.max(0, (x / w - 0.22) / 0.36)) : 0.72 + 0.28 * Math.abs(Math.cos((x / w) * 3.1));
      const gap = 1 - 0.6 * Math.exp(-((((x + step * 0.2) / w - sx) / (w > 700 ? 0.075 : 0.15)) ** 2));
      pk.push([x + r() * step * 0.4, base - amp * (0.5 + r() * 0.5) * shape * gap]);
      x += step * (0.75 + r() * 0.5);
    }
    const ridge: number[][] = [[-20, base + 3]];
    const sh: string[] = [];
    const sn: string[] = [];
    pk.forEach((p, i) => {
      const q = pk[i + 1];
      const nx = q ? [(p[0] + q[0]) / 2 + (r() - 0.5) * step * 0.2, base - amp * (0.18 + r() * 0.2)] : [w + 30, base - amp * 0.2];
      const jag = (a: number[], b: number[], n: number, j: number) => {
        const z: number[][] = [];
        for (let k = 1; k < n; k++) {
          const t = k / n;
          z.push([a[0] + (b[0] - a[0]) * t + (r() - 0.5) * j, a[1] + (b[1] - a[1]) * t + (r() - 0.5) * j * 0.6]);
        }
        return z;
      };
      const dn = jag(p, nx, 4, step * 0.07);
      ridge.push(p, ...dn, nx);
      const z = [p];
      for (let k = 1; k <= 5; k++) z.push([p[0] + (k % 2 ? -1 : 1) * step * 0.05 + k * step * 0.018, p[1] + ((base - p[1]) * k) / 5]);
      sh.push(poly([...z, [nx[0], base], nx, ...dn.slice().reverse()], s));
      if (snow && base - p[1] > amp * 0.55) {
        const pv = i ? ridge[ridge.length - dn.length - 3] : [p[0] - step * 0.5, base];
        const a = [p[0] + (pv[0] - p[0]) * 0.3, p[1] + (pv[1] - p[1]) * 0.3];
        sn.push(poly([p, a, [a[0] + step * 0.05, a[1] - 4], [a[0] + step * 0.08, a[1] + amp * 0.1], [p[0] - step * 0.04, p[1] + amp * 0.12], [p[0] - step * 0.015, p[1] + amp * 0.24], [p[0] + 2, p[1] + amp * 0.1]], snow));
      }
    });
    ridge.push([w + 30, base + 3]);
    return poly(ridge, c) + sh.join('') + sn.join('');
  };
  out.push(range(H * 0.5, w > 700 ? 185 : 135, P.far, P.farS, P.snow, H + 2), range(H * 0.22, w > 700 ? 150 : 110, P.mid, P.midS, 0, H + 2));

  const pine = (x: number, y: number, t: number, c: string) => {
    const L: number[][] = [[x, y - t]];
    const Rr: number[][] = [];
    const n = 6;
    const wd = t * 0.2;
    for (let k = 1; k <= n; k++) {
      const yy = y - t + (t * 0.9 * k) / n;
      const ww = ((wd * k) / n) * (0.85 + r() * 0.3);
      L.push([x - ww, yy], [x - ww * 0.42, yy - t * 0.025]);
      Rr.push([x + ww * (0.85 + r() * 0.3), yy + r() * 3], [x + ww * 0.42, yy - t * 0.025]);
    }
    return poly([...L, [x - t * 0.018, y], [x + t * 0.018, y], ...Rr.reverse()], c);
  };
  const bank = (d: 1 | -1) => {
    const p: number[][] = [[d > 0 ? -10 : w + 10, H + 10]];
    const e = w * 0.36;
    for (let i = 0; i <= 36; i++) {
      const t = i / 36;
      const x = d > 0 ? t * e : w - t * e;
      const g = (1 - t) ** 1.5 * H * 0.2;
      p.push([x - 4, H - g - 3], [x, H - g - 8 - r() * 13 * (1.15 - t)], [x + 4, H - g - 3]);
    }
    p.push([d > 0 ? e : w - e, H + 4]);
    return poly(p, P.wood);
  };
  out.push(bank(1), bank(-1), `<rect y="${f(H)}" width="${w}" height="${f(h - H)}" fill="${P.water}"/>`);
  let d = `M0 ${f(H + (h - H) * 0.55)}`;
  for (let i = 0; i < w / 200 + 1; i++) d += 'q50 -7 100 0t100 0';
  out.push(`<path d="${d}V${h}H0z" fill="${P.water2}"/>`);
  for (const k of [0, 1]) {
    const e = w * 0.33;
    for (let i = 0; i < 7; i++) {
      const l = e * (1 - i / 7) * (0.7 + r() * 0.3);
      out.push(sliv(k ? w - l : 0, H + 3 + i * 4.5, l, -3.4, P.wood));
    }
  }
  for (let i = 0; i < w / 34; i++) {
    const y = H + 8 + r() * (h - H);
    out.push(sliv(r() * w - 40, y, 30 + r() * 130, 1.2 + ((y - H) / (h - H)) * 3, r() < 0.6 ? P.water2 : P.glint));
  }
  for (let i = 0; i < 15; i++) {
    const t = i / 15;
    const l = sr * (1.5 - t * 0.5) * (0.6 + r() * 0.7);
    out.push(sliv(X - l / 2 + (r() - 0.5) * sr * 0.5, H + 6 + t * (h - H) * 0.92, l, 1.8 + t * 3.4, i % 3 === 1 ? P.glint : P.sun));
  }
  if (fore && w > 700) {
    const ix = w * 0.44;
    const iy = H + (h - H) * 0.2;
    out.push(sliv(ix - 12, iy + 5, 112, -9, P.wood), poly([[ix, iy + 2], [ix + 10, iy - 9], [ix + 24, iy - 15], [ix + 42, iy - 19], [ix + 62, iy - 13], [ix + 80, iy - 6], [ix + 90, iy + 2]], P.isle));
    for (const q of [[22, 24], [34, 32], [46, 27], [57, 19], [68, 14]]) out.push(pine(ix + q[0], iy - 9, q[1], P.isle));
  }
  if (birds)
    for (const [a, b] of env ? [[0.8, 0.2], [0.835, 0.17], [0.775, 0.15]] : [[0.5, 0.3], [0.53, 0.265], [0.465, 0.25]]) {
      const x = w * a;
      const y = H * b;
      out.push(`<path d="M${f(x - 11)} ${f(y - 3)}q7-5 11 3q4-9 12-6q-7 2-12 9q-4-7-11-6z" fill="${P.pine}"/>`);
    }
  if (fore) {
    const n = w > 700 ? 11 : 5;
    for (const k of [0, 1])
      for (let i = 0; i < n; i++) {
        const t = i / n;
        const x = t * w * (w > 700 ? 0.17 : 0.16) + r() * 12;
        out.push(pine(k ? w - x : x, h + 14, h * 0.5 * (1 - t * 0.72) * (0.72 + r() * 0.42), i % 2 ? P.pine : P.wood));
      }
  }
  return SVG(w, h, 'xMidYMax slice', out.join(''));
}

/** r6 water(): a strip of lake for the Focus boat and activity lanes. */
export function drawWater(P: Paint, w: number, h: number, seed: number): string {
  let s = seed;
  const r = () => (s = (s * 9301 + 49297) % 233280) / 233280;
  let o = `<rect width="${w}" height="${h}" fill="${P.water}"/><rect y="${f(h * 0.62)}" width="${w}" height="${h}" fill="${P.water2}"/>`;
  for (let i = 0; i < 26; i++) {
    const x = r() * w;
    const y = 10 + r() * (h - 10);
    const l = 30 + r() * 90;
    o += `<path d="M${f(x)} ${f(y)}q${f(l * 0.35)}-3 ${f(l * 0.62)}-1t${f(l * 0.38)} 1q${f(-l * 0.4)} 2.5 ${f(-l)} 0z" fill="${r() < 0.5 ? P.glint : y > h * 0.62 ? P.water : P.water2}"/>`;
  }
  return SVG(w, h, 'none', o);
}

// ---- colour helpers (hex only; the looks are hex) ----
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hex = (c: number[]) => '#' + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
/** a toward b by t (0..1), in sRGB: enough for flat fills. */
export const mix = (a: string, b: string, t: number) => {
  const x = rgb(a);
  const y = rgb(b);
  return hex(x.map((v, i) => v + (y[i] - v) * t));
};
/** Take k (0..1) of the colour out, toward its own grey. */
export const desaturate = (a: string, k: number) => {
  const [r, g, b] = rgb(a);
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return hex([r, g, b].map((v) => v + (l - v) * k));
};
const mapPaint = (P: Paint, fn: (c: string) => string): Paint => {
  const out = { ...P } as Record<string, unknown>;
  for (const [k, v] of Object.entries(P)) out[k] = typeof v === 'string' ? fn(v) : Array.isArray(v) ? v.map(fn) : v;
  return out as unknown as Paint;
};

/** Dark --p-base of the palettes whose night sky takes their accent (next.css); used until the theme pack has loaded. */
const NIGHT_TINT: Partial<Record<NextPalette, string>> = { orbit: '#A6CAFF', bindery: '#97DBB4', cyanotype: '#80D7FC', persimmon: '#FFA486', lichen: '#C1DF80' };

/** The sky tints of the pack on screen (theme.json art): undefined while no pack is loaded, null when the pack has none. */
function packTint(dark: boolean): string | null | undefined {
  const p = shownPack(useThemeStore.getState());
  if (!p) return undefined;
  const t = dark ? p.art?.nightTint : p.art?.dayTint;
  return t && /^#[0-9a-fA-F]{6}$/.test(t) ? t : null; // mix() reads #rrggbb only
}

/** Which picture a palette paints (DESIGN §6.2 look map). */
export function paintFor(theme: NextPalette, dark: boolean): { look: SceneLook; paint: Paint } {
  // Classic Black: the night scene in graphite, nearly no hue left (Classic's black, not indigo)
  if (theme === 'black')
    return dark
      ? { look: 'night', paint: mapPaint(LOOKS.night, (c) => desaturate(mix(c, '#000000', 0.25), 0.9)) }
      : { look: 'dusk', paint: mapPaint(LOOKS.dusk, (c) => desaturate(c, 0.9)) };
  if (!dark) {
    const day = theme === 'magenta' ? { look: 'riso' as const, paint: LOOKS.riso } : { look: 'dusk' as const, paint: LOOKS.dusk };
    const t = packTint(false);
    return t ? { ...day, paint: { ...day.paint, sky: day.paint.sky.map((c) => mix(c, t, 0.12)) as Paint['sky'] } } : day;
  }
  const fromPack = packTint(true);
  const tint = fromPack === undefined ? NIGHT_TINT[theme] : fromPack;
  if (!tint) return { look: 'night', paint: LOOKS.night };
  const sky = LOOKS.night.sky.map((c) => mix(c, tint, 0.12)) as Paint['sky'];
  return { look: 'night', paint: { ...LOOKS.night, sky } };
}

const cache = new Map<string, string>();
/**
 * The SVG for one artboard in a palette. Width snaps to 50px steps (and is
 * cached per step), so a resize redraws at most every 50px.
 */
export function sceneSvg(kind: SceneKind, theme: NextPalette, dark: boolean, w?: number, h?: number): string {
  const base = kind === 'focus' || kind === 'lane' ? WATER[kind] : ARTBOARDS[kind];
  const W = Math.max(50, Math.round((w ?? base.w) / 50) * 50);
  const Hh = Math.round(h ?? base.h);
  const key = `${kind}|${theme}|${dark ? 1 : 0}|${W}|${Hh}|${packTint(dark) ?? ''}`;
  let svg = cache.get(key);
  if (!svg) {
    const { paint } = paintFor(theme, dark);
    svg = kind === 'focus' || kind === 'lane' ? drawWater(paint, W, Hh, WATER[kind].seed) : drawScene(paint, { ...ARTBOARDS[kind], w: W, h: Hh });
    if (cache.size > 64) cache.clear();
    cache.set(key, svg);
  }
  return svg;
}

/** sceneSvg as a data: URL for an <img>. */
export const sceneUrl = (...a: Parameters<typeof sceneSvg>) => 'data:image/svg+xml,' + encodeURIComponent(sceneSvg(...a));

/** The Home artboard for a sheet width (DESIGN §1.3). */
export const homeKind = (width: number): SceneKind => (width <= 560 ? 'phone' : width < 1120 ? 'tablet' : width > 1400 ? 'wide' : 'home');
