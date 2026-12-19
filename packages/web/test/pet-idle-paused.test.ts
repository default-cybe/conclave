/**
 * An idle or parked pet stops its endless loops (breath, blink, sleep) unless
 * hovered, so an idle page draws no frames (WebKitGTK sat at 85% CPU).
 */
import { readFileSync } from 'node:fs';
import { expect, test } from 'bun:test';

const css = readFileSync(new URL('../src/styles/pet.css', import.meta.url), 'utf8');

test('idle and parked pets pause every animation unless hovered', () => {
  const rule = /\.cv-pet:is\(\[data-state='idle'\], \[data-state='parked'\]\):not\(:hover\) \* \{\s*animation-play-state: paused;\s*\}/;
  expect(css).toMatch(rule);
});
