/**
 * The Home lake as an SVG string, drawn by the shared generator
 * features/next/art/scene.ts (R56 §6 recipe). Home picks a look; this maps it
 * to the palette and scheme that generator paints it from.
 */
import type { NextPalette } from '@conclave/core/client/people';
import { sceneSvg, type SceneLook } from '../art/scene';

export type { SceneLook };
export type SceneKind = 'home' | 'wide' | 'tablet' | 'phone' | 'focus';

/** dusk is any light palette but Purple Magenta, riso is Purple Magenta's light, night is dark. */
const PAINTED_BY: Record<SceneLook, [NextPalette, boolean]> = { dusk: ['dusk', false], riso: ['magenta', false], night: ['dusk', true] };

/** The scene for an artboard and look; art/scene.ts caches it. */
export function homeScene(kind: SceneKind, look: SceneLook): string {
  const [theme, dark] = PAINTED_BY[look];
  return sceneSvg(kind, theme, dark);
}

/** The scene as an <img> source. */
export const sceneSrc = (kind: SceneKind, look: SceneLook) => `data:image/svg+xml,${encodeURIComponent(homeScene(kind, look))}`;
