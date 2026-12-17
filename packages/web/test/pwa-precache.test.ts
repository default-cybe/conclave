/**
 * The service worker (build/pwa.ts, build/sw.js): install fetches only what
 * the app needs to start, not every lazy page and dev gallery, and an update
 * keeps the previous version's cache so a tab still open on it can load its pages.
 *
 *   bun test packages/web/test/pwa-precache.test.ts
 */
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Rollup } from 'vite';
import { entryFiles } from '../build/pwa';

const chunk = (fileName: string, extra: Record<string, unknown> = {}) => ({ type: 'chunk', fileName, name: fileName.split('-')[0], isEntry: false, imports: [], dynamicImports: [], viteMetadata: { importedCss: new Set<string>() }, ...extra });
const asset = (fileName: string) => ({ type: 'asset', fileName });

test('the precache is the main entry, what it imports up front, its CSS and the latin fonts', () => {
  const bundle = Object.fromEntries(
    [
      chunk('main-a1.js', { isEntry: true, imports: ['vendor-b2.js'], dynamicImports: ['Gallery-c3.js', 'TasksPage-d4.js'], viteMetadata: { importedCss: new Set(['main-a1.css']) } }),
      chunk('vendor-b2.js', { imports: ['main-a1.js'] }),
      chunk('Gallery-c3.js', { viteMetadata: { importedCss: new Set(['Gallery-c3.css']) } }),
      chunk('TasksPage-d4.js'),
      chunk('overlay-e5.js', { isEntry: true }),
      asset('main-a1.css'),
      asset('Gallery-c3.css'),
      asset('source-sans-3-latin-wght-normal.woff2'),
      asset('source-sans-3-cyrillic-wght-normal.woff2'),
    ].map((c) => [c.fileName, c]),
  ) as unknown as Rollup.OutputBundle;
  expect(entryFiles(bundle).sort()).toEqual(['/main-a1.css', '/main-a1.js', '/source-sans-3-latin-wght-normal.woff2', '/vendor-b2.js']);
});

test('an update deletes caches older than the previous version, not the previous one', async () => {
  const src = readFileSync(join(import.meta.dir, '../build/sw.js'), 'utf8').replace('__VERSION__', 'v3').replace('__PRECACHE__', '[]');
  const on: Record<string, (e: unknown) => void> = {};
  const deleted: string[] = [];
  const self = { addEventListener: (type: string, f: (e: unknown) => void) => (on[type] = f), clients: { claim: async () => {} } };
  const caches = { keys: async () => ['conclave-v1', 'other', 'conclave-v2', 'conclave-v3'], delete: async (k: string) => (deleted.push(k), true) };
  new Function('self', 'caches', src)(self, caches);
  let done: Promise<unknown> = Promise.resolve();
  on.activate({ waitUntil: (p: Promise<unknown>) => (done = p) });
  await done;
  expect(deleted).toEqual(['conclave-v1']);
});
