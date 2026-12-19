/**
 * An idle or parked pet stops its endless loops (breath, blink, sleep) unless
 * hovered, so an idle page draws no frames (WebKitGTK sat at 85% CPU). The
 * pause must win the cascade: a later `animation` shorthand of the same
 * specificity (the blink, the sleep) resets animation-play-state to running.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from 'bun:test';

const css = readFileSync(new URL('../src/styles/pet.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1]!.trim(), body: m[2]!, at: m.index! }));

test('the idle and parked pause wins over every later animation shorthand', () => {
  const pause = rules.find((r) => /data-state='idle'/.test(r.sel) && /data-state='parked'/.test(r.sel) && /:not\(:hover\)/.test(r.sel) && /animation-play-state:\s*paused/.test(r.body));
  expect(pause).toBeDefined();
  const later = rules.filter((r) => r.at > pause!.at && r.sel.includes('.cv-pet') && /(^|[;\s])animation:/.test(r.body));
  // the blink and sleep loops come later with the same specificity
  expect(later.map((r) => r.sel)).toContain(".cv-pet[data-state='parked'] .p-body");
  expect(pause!.body).toMatch(/animation-play-state:\s*paused\s*!important/);
});
