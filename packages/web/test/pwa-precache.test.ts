/**
 * The service worker (build/pwa.ts, build/sw.js): install fetches only what
 * the app needs to start, not every lazy page and dev gallery, and an update
 * keeps the previous version's cache so a tab still open on it can load its pages.
 * The lazy pages are fetched after the shell, so they open offline too.
 *
 *   bun test packages/web/test/pwa-precache.test.ts
 */
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Rollup } from 'vite';
import { entryFiles, warmFiles } from '../build/pwa';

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
  // the lazy pages come after, the dev gallery never
  (bundle['Gallery-c3.js'] as Rollup.OutputChunk).facadeModuleId = '/src/components/dev/Gallery.tsx';
  expect(warmFiles(bundle, new Set(entryFiles(bundle))).sort()).toEqual(['/TasksPage-d4.js', '/overlay-e5.js']);
});

/** One version of the worker over a shared fake CacheStorage: `fail` names the URLs the network refuses. */
function worker(version: string, store: Map<string, Set<string>>, fail: Set<string>, warm: string[] = []) {
  const src = readFileSync(join(import.meta.dir, '../build/sw.js'), 'utf8').replace('__VERSION__', version).replace('__PRECACHE__', '["/index.html"]').replace('__WARM__', JSON.stringify(warm));
  const on: Record<string, (e: unknown) => void> = {};
  const open = async (k: string) => {
    if (!store.has(k)) store.set(k, new Set());
    const c = store.get(k)!;
    const add = async (u: string) => {
      if (fail.has(u)) throw new Error(`fetch ${u}`);
      c.add(u);
    };
    return { add, addAll: async (us: string[]) => (us.some((u) => fail.has(u)) ? Promise.reject(new Error('addAll')) : us.forEach((u) => c.add(u))) };
  };
  const caches = { open, keys: async () => [...store.keys()], delete: async (k: string) => store.delete(k) };
  const self = { addEventListener: (type: string, f: (e: unknown) => void) => (on[type] = f), skipWaiting: async () => {}, clients: { claim: async () => {} } };
  new Function('self', 'caches', src)(self, caches);
  const run = async (type: string) => {
    let done: Promise<unknown> = Promise.resolve();
    on[type]({ waitUntil: (p: Promise<unknown>) => (done = p) });
    return done.then(() => true, () => false);
  };
  return { install: () => run('install'), activate: () => run('activate') };
}

test('an update deletes caches older than the previous version, not the previous one', async () => {
  const store = new Map([['conclave-v1', new Set<string>()], ['other', new Set<string>()], ['conclave-v2', new Set<string>()]]);
  const v3 = worker('v3', store, new Set());
  expect(await v3.install()).toBe(true);
  await v3.activate();
  expect([...store.keys()]).toEqual(['other', 'conclave-v2', 'conclave-v3']);
});

test('a failed install leaves no cache, so the next update keeps the last version that worked', async () => {
  const store = new Map<string, Set<string>>();
  const v1 = worker('v1', store, new Set());
  await v1.install();
  await v1.activate();
  expect(await worker('v2', store, new Set(['/index.html'])).install()).toBe(false);
  const v3 = worker('v3', store, new Set());
  await v3.install();
  await v3.activate();
  expect([...store.keys()]).toEqual(['conclave-v1', 'conclave-v3']);
});

test('the lazy pages are fetched after the shell, a page that fails is tried again, and it never fails the install', async () => {
  const store = new Map<string, Set<string>>();
  let tries = 0;
  const fail = new Set(['/assets/Map.js']);
  const v1 = worker('v1', store, { has: (u: string) => (u === '/assets/Tasks.js' && ++tries === 1) || fail.has(u) } as Set<string>, ['/assets/Tasks.js', '/assets/Map.js']);
  expect(await v1.install()).toBe(true);
  expect([...store.get('conclave-v1')!].sort()).toEqual(['/assets/Tasks.js', '/index.html']);
  expect(tries).toBe(2);
});
