/**
 * One-off (r8 DESIGN.md 4.1): copy the palette blocks of web styles/next.css
 * into the built-in packs' colors. Since then the JSON is the source and
 * packs-to-css.ts writes the CSS. Run: bun packages/core/scripts/palettes-to-packs.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..', '..');
const css = readFileSync(join(root, 'web/src/styles/next.css'), 'utf8');
const dir = join(root, 'core/src/themes/builtin');
const VAR: Record<string, string> = { 'p-page': 'page', 'p-rail': 'rail', 'p-lift': 'lift', 'p-sel': 'sel', 'p-rule': 'rule', 'p-ink': 'ink', 'p-dim': 'dim', 'p-base': 'base', 'p-chat': 'chat', 'p-assistant': 'assistant', 'p-code': 'code', 'p-security': 'security', 'p-canvas': 'canvas', 'p-need': 'need', 'p-needbg': 'needbg', 'p-sun': 'sun', 'p-onsun': 'onsun', 'p-skyink': 'skyink' };

for (const m of css.matchAll(/:root\[data-look='next'\]\[data-next-theme='([a-z]+)'\](\[data-theme='dark'\])?[^{]*\{([^}]*)\}/g)) {
  const [, id, dark, body] = m;
  const file = join(dir, id, "theme.json");
  const pack = JSON.parse(readFileSync(file, 'utf8'));
  const pal: Record<string, string> = {};
  for (const d of body.matchAll(/--([a-z-]+):\s*([^;]+);/g)) if (VAR[d[1]]) pal[VAR[d[1]]] = d[2].trim();
  if (!Object.keys(pal).length) continue; // a rule that only uses the palette (the Dusk send)
  pack.colors = { ...pack.colors, [dark ? 'dark' : 'light']: pal };
  writeFileSync(file, JSON.stringify(pack, null, 2) + '\n');
}
