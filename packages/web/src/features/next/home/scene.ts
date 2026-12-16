/**
 * The Home lake as an SVG string. The shared generator is area F's
 * features/next/art/scene.ts (sceneSvg(kind, look, w, h)); when that module is
 * in the build it draws, else the small port of the r6 recipe below does
 * (R56 §6: seed 11, the LCG, flat bands, no gradients). Pure, string out.
 */
export type SceneKind = 'home' | 'wide' | 'tablet' | 'phone' | 'focus';
export type SceneLook = 'dusk' | 'night' | 'riso';

type Gen = (kind: string, look: string, w?: number, h?: number) => string;
// shortcut: picks up art/scene.ts when area F's branch is merged; drop the fallback then
const shared = Object.values(import.meta.glob<{ sceneSvg?: Gen }>('../art/scene.ts', { eager: true }))[0]?.sceneSvg;

interface Paint { sky: [string, string, string]; cloud: [string, string, string]; sun: string; far: string; farS: string; snow: string; mid: string; midS: string; wood: string; water: string; water2: string; glint: string; pine: string; isle: string; stars?: boolean }
const PAINT: Record<SceneLook, Paint> = {
  dusk: { sky: ['#c9dfe2', '#f7cfb8', '#ffab8c'], cloud: ['#fff0e0', '#e8b3b4', '#c79fbb'], sun: '#ff7046', far: '#7f86b4', farS: '#5d6699', snow: '#ffe9de', mid: '#3f6391', midS: '#2c4b75', wood: '#1f4350', water: '#e6a9ad', water2: '#c58fae', glint: '#ffd3b5', pine: '#122f35', isle: '#16353a' },
  night: { sky: ['#151c3b', '#2b2f5e', '#54477c'], cloud: ['#3d3b70', '#453f74', '#2f3566'], sun: '#ffdf9c', far: '#4d4c86', farS: '#38386b', snow: '#b9b4df', mid: '#273665', midS: '#1c284f', wood: '#111b38', water: '#333a6d', water2: '#272e5b', glint: '#ffdf9c', pine: '#090f22', isle: '#0c1329', stars: true },
  // Purple Magenta's day: riso inks swapped to magenta
  riso: { sky: ['#fbe9f6', '#f6c6e6', '#ee9fd2'], cloud: ['#ffffff', '#f3b4de', '#e7a1d3'], sun: '#c02a7a', far: '#a68fdb', farS: '#7f63c4', snow: '#fff', mid: '#6b3fb8', midS: '#52309a', wood: '#2a1730', water: '#d9a6e0', water2: '#bf86d0', glint: '#ffd1ec', pine: '#1e0f27', isle: '#2a1730' },
};

const ARTBOARD: Record<SceneKind, { w: number; h: number; hor: number; sx: number; sr: number; env?: boolean; cl: number; birds: boolean; fore: boolean }> = {
  home: { w: 1200, h: 620, hor: 0.56, sx: 0.72, sr: 76, env: true, cl: 0.28, birds: true, fore: true },
  wide: { w: 1550, h: 620, hor: 0.56, sx: 0.72, sr: 76, env: true, cl: 0.28, birds: true, fore: true },
  tablet: { w: 930, h: 620, hor: 0.57, sx: 0.76, sr: 66, env: true, cl: 0.28, birds: false, fore: true },
  phone: { w: 540, h: 620, hor: 0.585, sx: 0.7, sr: 48, cl: 0.5, birds: false, fore: true },
  focus: { w: 420, h: 92, hor: 0, sx: 0, sr: 0, cl: 0, birds: false, fore: false },
};

const cache = new Map<string, string>();

/** The scene for an artboard and look; cached, so a re-render costs nothing. */
export function homeScene(kind: SceneKind, look: SceneLook): string {
  const key = `${kind}:${look}`;
  let svg = cache.get(key);
  if (!svg) {
    const a = ARTBOARD[kind];
    try {
      svg = shared?.(kind, look, a.w, a.h);
    } catch {
      svg = undefined;
    }
    svg ??= kind === 'focus' ? water(PAINT[look], a.w, a.h) : scene(PAINT[look], a);
    cache.set(key, svg);
  }
  return svg;
}

/** The scene as an <img> source. */
export const sceneSrc = (kind: SceneKind, look: SceneLook) => `data:image/svg+xml,${encodeURIComponent(homeScene(kind, look))}`;

const f = (n: number) => n.toFixed(1);
const NS = 'xmlns="http://www.w3.org/2000/svg"';

function scene(P: Paint, o: (typeof ARTBOARD)[SceneKind]): string {
  const { w, h, hor, sx, sr, env, cl, birds, fore } = o;
  let R0 = 11 * 9301 + 49297;
  const r = () => (R0 = (R0 * 9301 + 49297) % 233280) / 233280;
  const H = h * hor;
  const out: string[] = [];
  const poly = (p: number[][], c: string) => `<path d="M${p.map((q) => f(q[0]) + ' ' + f(q[1])).join('L')}Z" fill="${c}"/>`;
  const sliv = (x: number, y: number, l: number, t: number, c: string) => `<path d="M${f(x)} ${f(y)}q${f(l * 0.35)} ${f(-t)} ${f(l * 0.62)} ${f(-t * 0.35)}t${f(l * 0.38)} ${f(t * 0.35)}q${f(-l * 0.4)} ${f(t * 0.7)} ${f(-l)} 0z" fill="${c}"/>`;
  out.push(`<rect width="${w}" height="${h}" fill="${P.sky[0]}"/>`);
  for (const [y, k] of [[0.42, 1], [0.74, 2]] as const) {
    let d = `M0 ${f(H * y)}`;
    for (let i = 0; i < Math.ceil(w / 210); i++) d += `q52 ${f(-9 - r() * 12)} 105 ${f(r() * 5)}t105 ${f(-r() * 5)}`;
    out.push(`<path d="${d}V${h}H0z" fill="${P.sky[k]}"/>`);
  }
  if (P.stars) for (let i = 0; i < w / 16; i++) out.push(`<circle cx="${f(r() * w)}" cy="${f(r() * H * 0.6)}" r="${f(0.6 + r() * 1.2)}" fill="#fff" opacity="${f(0.4 + r() * 0.6)}"/>`);
  for (let i = 0; i < w / 58; i++) {
    const y = H * (cl + r() * (0.8 - cl));
    out.push(sliv(r() * w * 1.05 - 60, y, 70 + r() * 210, 3 + r() * 9, P.cloud[y < H * 0.45 ? 0 : r() < 0.55 ? 1 : 2]));
  }
  const X = w * sx;
  const Y = H - sr * 1.28;
  out.push(`<g><circle cx="${f(X)}" cy="${f(Y)}" r="${sr}" fill="${P.sun}"/>`);
  if (!P.stars) for (let i = 0; i < 4; i++) out.push(sliv(X - sr * 1.15 + i * 5, Y + sr * (0.08 + i * 0.2), sr * (1.5 - i * 0.12), 2.5 + i * 1.1, P.sky[2]));
  out.push('</g>');
  const range = (amp: number, step: number, c: string, s: string, snow: string | 0, base: number) => {
    let x = -step * 0.5;
    const pk: number[][] = [];
    while (x < w + step) {
      const shape = env ? 0.36 + 0.64 * Math.min(1, Math.max(0, (x / w - 0.22) / 0.36)) : 0.72 + 0.28 * Math.abs(Math.cos((x / w) * 3.1));
      pk.push([x + r() * step * 0.4, base - amp * (0.5 + r() * 0.5) * shape * (1 - 0.6 * Math.exp(-((((x + step * 0.2) / w - sx) / (w > 700 ? 0.075 : 0.15)) ** 2)))]);
      x += step * (0.75 + r() * 0.5);
    }
    const line: number[][] = [[-20, base + 3]];
    const sh: string[] = [];
    const sn: string[] = [];
    pk.forEach((p, i) => {
      const q = pk[i + 1];
      const nx = q ? [(p[0] + q[0]) / 2 + (r() - 0.5) * step * 0.2, base - amp * (0.18 + r() * 0.2)] : [w + 30, base - amp * 0.2];
      const dn: number[][] = [];
      for (let k = 1; k < 4; k++) dn.push([p[0] + (nx[0] - p[0]) * (k / 4) + (r() - 0.5) * step * 0.07, p[1] + (nx[1] - p[1]) * (k / 4) + (r() - 0.5) * step * 0.042]);
      line.push(p, ...dn, nx);
      const z = [p];
      for (let k = 1; k <= 5; k++) z.push([p[0] + (k % 2 ? -1 : 1) * step * 0.05 + k * step * 0.018, p[1] + ((base - p[1]) * k) / 5]);
      sh.push(poly([...z, [nx[0], base], nx, ...dn.slice().reverse()], s));
      if (snow && base - p[1] > amp * 0.55) {
        const pv = i ? line[line.length - dn.length - 3] : [p[0] - step * 0.5, base];
        const a = [p[0] + (pv[0] - p[0]) * 0.3, p[1] + (pv[1] - p[1]) * 0.3];
        sn.push(poly([p, a, [a[0] + step * 0.05, a[1] - 4], [a[0] + step * 0.08, a[1] + amp * 0.1], [p[0] - step * 0.04, p[1] + amp * 0.12], [p[0] - step * 0.015, p[1] + amp * 0.24], [p[0] + 2, p[1] + amp * 0.1]], snow));
      }
    });
    line.push([w + 30, base + 3]);
    return poly(line, c) + sh.join('') + sn.join('');
  };
  out.push(range(H * 0.5, w > 700 ? 185 : 135, P.far, P.farS, P.snow, H + 2), range(H * 0.22, w > 700 ? 150 : 110, P.mid, P.midS, 0, H + 2));
  const pine = (x: number, y: number, t: number, c: string) => {
    const L = [[x, y - t]];
    const Rr: number[][] = [];
    for (let k = 1; k <= 6; k++) {
      const yy = y - t + (t * 0.9 * k) / 6;
      const ww = ((t * 0.2 * k) / 6) * (0.85 + r() * 0.3);
      L.push([x - ww, yy], [x - ww * 0.42, yy - t * 0.025]);
      Rr.push([x + ww * (0.85 + r() * 0.3), yy + r() * 3], [x + ww * 0.42, yy - t * 0.025]);
    }
    return poly([...L, [x - t * 0.018, y], [x + t * 0.018, y], ...Rr.reverse()], c);
  };
  const bank = (dir: number) => {
    const p = [[dir > 0 ? -10 : w + 10, H + 10]];
    const e = w * 0.36;
    for (let i = 0; i <= 36; i++) {
      const t = i / 36;
      const x = dir > 0 ? t * e : w - t * e;
      const g = (1 - t) ** 1.5 * H * 0.2;
      p.push([x - 4, H - g - 3], [x, H - g - 8 - r() * 13 * (1.15 - t)], [x + 4, H - g - 3]);
    }
    p.push([dir > 0 ? e : w - e, H + 4]);
    return poly(p, P.wood);
  };
  out.push(bank(1), bank(-1), `<rect y="${f(H)}" width="${w}" height="${f(h - H)}" fill="${P.water}"/>`);
  let d = `M0 ${f(H + (h - H) * 0.55)}`;
  for (let i = 0; i < w / 200 + 1; i++) d += 'q50 -7 100 0t100 0';
  out.push(`<path d="${d}V${h}H0z" fill="${P.water2}"/>`);
  for (const k of [0, 1])
    for (let i = 0; i < 7; i++) {
      const l = w * 0.33 * (1 - i / 7) * (0.7 + r() * 0.3);
      out.push(sliv(k ? w - l : 0, H + 3 + i * 4.5, l, -3.4, P.wood));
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
    for (const [a, b] of [[0.8, 0.2], [0.835, 0.17], [0.775, 0.15]]) {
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
  return `<svg ${NS} viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="xMidYMax slice">${out.join('')}</svg>`;
}

function water(P: Paint, w: number, h: number): string {
  let s = 9;
  const r = () => (s = (s * 9301 + 49297) % 233280) / 233280;
  let o = `<rect width="${w}" height="${h}" fill="${P.water}"/><rect y="${f(h * 0.62)}" width="${w}" height="${h}" fill="${P.water2}"/>`;
  for (let i = 0; i < 26; i++) {
    const x = r() * w;
    const y = 10 + r() * (h - 10);
    const l = 30 + r() * 90;
    o += `<path d="M${f(x)} ${f(y)}q${f(l * 0.35)}-3 ${f(l * 0.62)}-1t${f(l * 0.38)} 1q${f(-l * 0.4)} 2.5 ${f(-l)} 0z" fill="${r() < 0.5 ? P.glint : y > h * 0.62 ? P.water : P.water2}"/>`;
  }
  return `<svg ${NS} viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="none">${o}</svg>`;
}
