/**
 * Colour strings of theme.json to #rrggbbaa for the native apps, which only
 * read hex. Accepts #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(a)(), hsl(a)() and
 * oklch() (CSS Color 4 maths, gamut clipped). Returns null for anything else.
 */

const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const hex2 = (x: number) => Math.round(clamp(x) * 255).toString(16).padStart(2, '0');

/** Parse a number with an optional % (100% = scale) or "deg"/"turn" hue unit. */
function num(s: string, scale = 1): number {
  const t = s.trim();
  if (t.endsWith('%')) return (parseFloat(t) / 100) * scale;
  if (t.endsWith('turn')) return parseFloat(t) * 360;
  if (t.endsWith('deg')) return parseFloat(t);
  const n = parseFloat(t);
  if (!Number.isFinite(n)) throw new Error('not a number');
  return n;
}

function args(body: string): { parts: string[]; alpha: number } {
  const [main, slash] = body.split('/');
  const parts = main.includes(',') ? main.split(',').map((x) => x.trim()) : main.trim().split(/\s+/);
  let alpha = slash !== undefined ? num(slash, 1) : 1;
  if (parts.length === 4) alpha = num(parts.pop()!, 1);
  return { parts, alpha };
}

const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

function oklchToRgb(L: number, C: number, H: number): [number, number, number] {
  const h = (H * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    toGamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    toGamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    toGamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [f(0), f(8), f(4)];
}

export function toHex(color: string): string | null {
  const c = color.trim().toLowerCase();
  try {
    if (c.startsWith('#')) {
      const h = c.slice(1);
      if (!/^[0-9a-f]+$/.test(h) || ![3, 4, 6, 8].includes(h.length)) return null;
      const full = h.length <= 4 ? [...h].map((x) => x + x).join('') : h;
      return '#' + (full.length === 6 ? full + 'ff' : full);
    }
    const m = /^(rgba?|hsla?|oklch)\((.*)\)$/.exec(c);
    if (!m) return null;
    const { parts, alpha } = args(m[2]);
    if (parts.length !== 3) return null;
    let rgb: [number, number, number];
    if (m[1].startsWith('rgb')) rgb = parts.map((p) => (p.endsWith('%') ? num(p, 1) : num(p) / 255)) as [number, number, number];
    else if (m[1].startsWith('hsl')) rgb = hslToRgb(((num(parts[0]) % 360) + 360) % 360, num(parts[1], 1), num(parts[2], 1));
    else rgb = oklchToRgb(num(parts[0], 1), num(parts[1], 0.4), num(parts[2]));
    if (rgb.some((x) => !Number.isFinite(x))) return null;
    return '#' + rgb.map(hex2).join('') + hex2(alpha);
  } catch {
    return null;
  }
}

/** a mixed with b by t (0..1) in sRGB, as #rrggbbaa; null when either does not parse. */
export function mixHex(a: string, b: string, t: number): string | null {
  const x = toHex(a);
  const y = toHex(b);
  if (!x || !y) return null;
  const ch = (h: string, i: number) => parseInt(h.slice(1 + 2 * i, 3 + 2 * i), 16);
  return '#' + [0, 1, 2, 3].map((i) => Math.round(ch(x, i) * (1 - t) + ch(y, i) * t).toString(16).padStart(2, '0')).join('');
}

/** WCAG 2 contrast ratio of fg on bg (fg alpha blended over bg), or null when either colour does not parse. */
export function contrast(fg: string, bg: string): number | null {
  const f = toHex(fg);
  const b = toHex(bg);
  if (!f || !b) return null;
  const ch = (h: string, i: number) => parseInt(h.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
  const a = ch(f, 3);
  const lum = (rgb: number[]) => {
    const [r, g, bl] = rgb.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const back = [0, 1, 2].map((i) => ch(b, i));
  const L1 = lum([0, 1, 2].map((i) => ch(f, i) * a + back[i] * (1 - a)));
  const L2 = lum(back);
  return (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
}

/** A copy of the pack with every colour (colors.*, art.*) as #rrggbbaa. */
export function nativeColors<T extends { colors?: Record<string, Record<string, string> | undefined>; art?: Record<string, string | undefined> }>(p: T): T {
  const out = structuredClone(p);
  for (const pol of Object.values(out.colors ?? {})) if (pol) for (const k of Object.keys(pol)) pol[k] = toHex(pol[k]) ?? pol[k];
  if (out.art) for (const k of Object.keys(out.art)) if (out.art[k]) out.art[k] = toHex(out.art[k]!) ?? out.art[k];
  return out;
}
