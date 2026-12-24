/**
 * Reviewed pins for superpowers and mattpocock-skills, and the opt-in MengTo
 * UI design skills (checked against the upstream trees on 2026-12-22).
 *
 *   bun test packages/core/test/catalog/design-pins.test.ts
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { PINS, RECOMMENDED, type FilesInstall } from '../../src/catalog/recommended';
import { EXTENSION_PACKS } from '../../src/catalog/packs';
import { CatalogService } from '../../src/catalog/service';
import { cleanupAll, fakeHost, tempHome } from './helpers';

afterEach(cleanupAll);

const item = (id: string) => RECOMMENDED.find((i) => i.id === id)!;

describe('reviewed method pack pins', () => {
  test('superpowers 7.1.0 keeps one SessionStart hook and stays opt-out-able', () => {
    expect(PINS.superpowers).toBe('522986dabe61efd8bee711a6ffe30df679cf6195');
    const sp = item('plugin:superpowers');
    expect(sp.install).toEqual({ type: 'plugin', plugins: ['superpowers@claude-plugins-official'], sha: PINS.superpowers, hooks: 'on' });
    expect(sp.hooks?.map((h) => [h.event, h.matcher])).toEqual([['SessionStart', 'startup|clear|compact']]);
    expect(sp.touches).toEqual(['hub-code']);
    expect(sp.license).toBe('MIT');
  });

  test('mattpocock-skills 1.3.2 has no hooks and no touches', () => {
    expect(PINS.mattpocock).toBe('6634aff3416b6cd9cc6ac825ab68349096ff35eb');
    const mp = item('plugin:mattpocock-skills');
    expect(mp.install).toEqual({ type: 'plugin', plugins: ['mattpocock-skills@claude-plugins-official'], sha: PINS.mattpocock });
    expect(mp.hooks).toBeUndefined();
    expect(mp.touches).toEqual([]);
    expect(mp.recommended).toBe(false);
  });
});

describe('MengTo UI design skills', () => {
  const ds = item('skill:design-slop');
  const spec = ds.install as FilesInstall;

  test('pinned, MIT, opt-in and with no hooks or reach', () => {
    expect(spec.type).toBe('files');
    expect(spec.repo).toBe('MengTo/Skills');
    expect(spec.sha).toBe('e822e1e038c94172ed35ecf986c81249795bb7a8');
    expect(ds.license).toBe('MIT');
    expect(ds.recommended).toBe(false);
    expect(ds.must).toBeUndefined();
    expect(ds.touches).toEqual([]);
    expect(ds.hooks).toBeUndefined();
    expect(ds.needs).toBeUndefined();
    expect(spec.write).toBeUndefined();
  });

  test('copies only the audited Markdown files plus LICENSE into each skill', () => {
    const skills = ['no-ai-design-slop', 'audit-ai-design-slop', 'design-first-ui-prompting'];
    for (const f of spec.files) {
      expect(f.from === 'LICENSE' || /^agent-skills\/ui\/[a-z-]+\/[A-Z]+\.md$/.test(f.from)).toBe(true);
      expect(f.to.endsWith('/')).toBe(false);
    }
    for (const d of skills) {
      expect(spec.files).toContainEqual({ from: `agent-skills/ui/${d}/SKILL.md`, to: `skills/${d}/SKILL.md` });
      expect(spec.files).toContainEqual({ from: 'LICENSE', to: `skills/${d}/LICENSE` });
    }
    // audit-ai-design-slop links to ../no-ai-design-slop/ARTICLE.md
    expect(spec.files).toContainEqual({ from: 'agent-skills/ui/no-ai-design-slop/ARTICLE.md', to: 'skills/no-ai-design-slop/ARTICLE.md' });
    expect(spec.files.some((f) => /demo|\.(html|js|jpg|yaml)$/.test(f.from))).toBe(false);
    expect(spec.files.length).toBe(11);
  });

  test('the ui pack offers it with ui-ux-pro-max, on by default', () => {
    const ui = EXTENSION_PACKS.find((p) => p.id === 'ui')!;
    expect(ui.defaultOn).toBe(true);
    expect(ui.items).toEqual(['skill:design-slop', 'skill:ui-ux-pro-max', 'skill:ecc-web']);
  });

  test('ecc: both entries at one commit, the plugin with its hooks off', () => {
    const web = item('skill:ecc-web').install as FilesInstall;
    expect(item('plugin:ecc').install).toEqual({ type: 'plugin', marketplace: 'affaan-m/ECC', plugins: ['ecc@ecc'], sha: web.sha, hooks: 'off' });
    expect(web.files).toHaveLength(32);
    expect(web.files.every((f) => /^skills\/[a-z0-9-]+\/$/.test(f.from) && f.to === f.from)).toBe(true);
  });

  test('ui-ux-pro-max is pinned and copies the main skill only, without its tests', () => {
    const it = item('skill:ui-ux-pro-max');
    const files = (it.install as FilesInstall).files;
    expect((it.install as FilesInstall).sha).toBe('96cb393334889490f551333ebbc0257852df712e');
    expect(it.hooks).toBeUndefined();
    expect(files.every((f) => f.to.startsWith('skills/ui-ux-pro-max/') && (f.from === 'LICENSE' || f.from.startsWith('.claude/skills/ui-ux-pro-max/')))).toBe(true);
    expect(files.some((f) => f.from.endsWith('/scripts/') || f.from.includes('tests'))).toBe(false);
  });

  test('offline search and the full list find it', async () => {
    const home = tempHome();
    const svc = new CatalogService({
      db: home.db,
      paths: home.paths,
      host: fakeHost(home),
      fetch: (async () => {
        throw new TypeError('network down');
      }) as unknown as typeof fetch,
      kv: { get: <T>(_k: string, f: T) => f, set: () => {} },
      checkBin: async () => true,
      now: () => Date.parse('2026-12-22T12:00:00Z'),
    });
    const r = await svc.search({ q: 'design slop' });
    expect(r.items.some((i) => i.id === 'skill:design-slop')).toBe(true);
    const page = await svc.list({ limit: 300 });
    expect(page.items.some((i) => i.id === 'skill:design-slop')).toBe(true);
  });
});
