export type Adjust = Partial<Record<'brightness' | 'contrast' | 'saturate' | 'hue' | 'grayscale' | 'sepia' | 'invert' | 'blur' | 'opacity' | 'exposure' | 'highlights' | 'shadows' | 'temperature' | 'tint' | 'gamma' | 'levels', number>> & { curve?: { x: number; y: number }[] };

export function filter(a: Adjust) {
  const css: string[] = [];
  for (const key of ['brightness', 'contrast', 'saturate', 'grayscale', 'sepia', 'invert', 'opacity'] as const) {
    if (a[key] !== undefined) css.push(`${key}(${Math.max(0, a[key])}%)`);
  }
  if (a.hue !== undefined) css.push(`hue-rotate(${a.hue}deg)`);
  if (a.blur !== undefined) css.push(`blur(${Math.max(0, Math.min(64, a.blur))}px)`);
  return css.join(' ') || 'none';
}

/** EV is exponential. Tone and channel offsets are signed percentages. */
export function lookup(a: Adjust) {
  const { exposure = 0, gamma = 1, levels = 0, highlights = 0, shadows = 0, temperature = 0, tint = 0, curve = [] } = a;
  const scale = curve.at(-1)?.x ?? 1;
  return [temperature + tint / 2, -tint, -temperature + tint / 2].map(offset => Uint8ClampedArray.from({ length: 256 }, (_, i) => {
    const x = i / 255;
    const x0 = x * scale;
    const j = curve.findIndex(p => p.x >= x0);
    const lo = curve[j - 1], hi = curve[j];
    const y = hi && scale ? (lo ? lo.y + (hi.y - lo.y) * (x0 - lo.x) / (hi.x - lo.x) : hi.y) / scale : x;
    const tone = (y ** (1 / Math.max(0.01, gamma)) * 2 ** exposure - 0.5) * (1 + levels / 100) + 0.5;
    return 255 * (tone + (offset / 2 + highlights * x * x + shadows * (1 - x) ** 2) / 200);
  }));
}

export function processPixels(image: ImageData, adjust: Adjust) {
  const [r, g, b] = lookup(adjust);
  const d = image.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = r[d[i]];
    d[i + 1] = g[d[i + 1]];
    d[i + 2] = b[d[i + 2]];
  }
  return image;
}
