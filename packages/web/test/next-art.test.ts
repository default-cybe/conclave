/**
 * The Next look's lake and boats (features/next/art): seeded, safe to put in
 * an <img>, the artboard's own viewBox, and small enough for Home.
 *
 *   cd packages/web && bun test test/next-art.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { ARTBOARDS, desaturate, drawScene, homeKind, mix, paintFor, sceneSvg, type SceneKind } from '../src/features/next/art/scene';
import { boatSvg, sailFor } from '../src/features/next/art/boats';
import { NEXT_PALETTES } from '@conclave/core/client/people';

const KINDS: SceneKind[] = ['home', 'wide', 'tablet', 'phone', 'agents', 'agents-phone', 'swatch', 'focus', 'lane'];

describe('scene', () => {
  test('the same call draws the same picture', () => {
    expect(drawScene(paintFor('dusk', false).paint, ARTBOARDS.home)).toBe(drawScene(paintFor('dusk', false).paint, ARTBOARDS.home));
  });

  test('matches the r6 reference drawing for Dusk Home (the R56 handoff asset)', () => {
    let want: string;
    try {
      want = readFileSync('/var/lib/conclave/outputs/nextgen-ui/r7/r56/assets/home-dusk.svg', 'utf8');
    } catch {
      return; // only on the hub that holds the handoff
    }
    const paths = (s: string) => (s.match(/ d="[^"]+"/g) ?? []).join('\n');
    expect(paths(sceneSvg('home', 'dusk', false))).toBe(paths(want));
  });

  test('every artboard, palette and polarity: no script, foreignObject or link, its own viewBox, under 60 KB', () => {
    for (const kind of KINDS)
      for (const theme of NEXT_PALETTES)
        for (const dark of [false, true]) {
          const s = sceneSvg(kind, theme, dark);
          expect(s).not.toMatch(/<script|foreignObject|href=|url\(/i);
          const b = kind === 'focus' ? { w: 420, h: 92 } : kind === 'lane' ? { w: 720, h: 84 } : ARTBOARDS[kind];
          expect(s).toContain(`viewBox="0 0 ${Math.round(b.w / 50) * 50} ${b.h}"`);
          expect(s.length).toBeLessThan(60_000);
        }
  });

  test('looks: magenta paints riso by day, black is a grey night, dark palettes take their accent', () => {
    expect(paintFor('magenta', false).look).toBe('riso');
    expect(paintFor('magenta', true).look).toBe('night');
    expect(paintFor('black', true).look).toBe('night');
    expect(paintFor('black', true).paint.sky[0]).toBe(desaturate(mix('#151c3b', '#000000', 0.25), 0.9));
    // light Classic Black: a grey day, so the dark greeting ink stays readable
    expect(paintFor('black', false).look).toBe('dusk');
    expect(paintFor('black', false).paint.sky[0]).toBe(desaturate('#c9dfe2', 0.9));
    expect(paintFor('orbit', true).paint.sky[0]).not.toBe(paintFor('dusk', true).paint.sky[0]);
    expect(paintFor('orbit', false).look).toBe('dusk');
  });

  test('Home artboard by sheet width', () => {
    expect([390, 560, 561, 1119, 1120, 1400, 1401].map(homeKind)).toEqual(['phone', 'phone', 'tablet', 'tablet', 'home', 'home', 'wide']);
  });
});

describe('boats', () => {
  test('flag only when the device needs you; no links', () => {
    expect(boatSvg('cream', true)).toContain('#ffcf4a');
    expect(boatSvg('cream')).not.toContain('#ffcf4a');
    expect(boatSvg('blue', true)).not.toMatch(/href=|<script/);
  });

  test('sail by platform', () => {
    expect(['darwin', 'linux', 'win32', 'ios', 'iPadOS', 'android', undefined].map(sailFor)).toEqual(['cream', 'cream', 'cream', 'blue', 'blue', 'peach', 'web']);
  });
});
