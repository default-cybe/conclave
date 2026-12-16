/**
 * The Home lake as an SVG string, drawn by the shared generator
 * features/next/art/scene.ts (R56 §6 recipe), in the palette and scheme in use
 * (paintFor maps them: Classic Black is graphite, a dark palette tints its night).
 */
import type { NextPalette } from '@conclave/core/client/people';
import { sceneUrl } from '../art/scene';

export type SceneKind = 'home' | 'wide' | 'tablet' | 'phone' | 'focus';
/** The palette and whether the scheme is dark. */
export type SceneLook = { theme: NextPalette; dark: boolean };

/** The scene as an <img> source; art/scene.ts caches it. */
export const sceneSrc = (kind: SceneKind, look: SceneLook) => sceneUrl(kind, look.theme, look.dark);
