/**
 * Pack icons reach glyphs drawn straight from lucide (not through <Icon>):
 * iconCss targets svg.lucide-<kebab>, so every lucide icon the Next look and
 * the shared composer import must render with that class. A lucide upgrade
 * that drops the class fails here.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ComponentType } from 'react';
import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import * as Lucide from 'lucide-react';

const SRC = new URL('../src/', import.meta.url).pathname;
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : /\.tsx?$/.test(f) ? [join(dir, f)] : []));

test('every lucide glyph in the Next look and the composer carries svg.lucide-<name>', () => {
  const where = [...files(join(SRC, 'features/next')), join(SRC, 'features/conversation/ComposerParts.tsx'), join(SRC, 'lib/next/theme/Icon.tsx')];
  const names = new Set<string>();
  for (const f of where)
    for (const m of readFileSync(f, 'utf8').matchAll(/import \{([^}]*)\} from 'lucide-react'/g))
      for (const n of m[1].split(',').map((x) => x.trim()).filter((x) => x && !x.startsWith('type ')))
        names.add(n.split(' as ')[0].trim());
  expect(names.size).toBeGreaterThan(20);
  const lib = Lucide as unknown as Record<string, ComponentType | undefined>;
  const missing: string[] = [];
  for (const n of names) {
    const C = lib[n];
    if (!C) continue;
    const html = renderToStaticMarkup(<C />);
    const cls = /class="([^"]*)"/.exec(html)?.[1].split(' ') ?? [];
    // the class is the icon's canonical name; an alias import (Home for House) still gets one lucide-<id> class
    if (!cls.includes('lucide') || !cls.some((c) => c.startsWith('lucide-'))) missing.push(n);
  }
  expect(missing).toEqual([]);
  expect(renderToStaticMarkup(<Lucide.Plus />)).toContain('lucide-plus');
  expect(renderToStaticMarkup(<Lucide.SquarePen />)).toContain('lucide-square-pen');
});
