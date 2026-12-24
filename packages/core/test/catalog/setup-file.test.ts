/**
 * Setup files (catalog/setup-file.ts): what goes in, and that a hand-made one
 * cannot bring more than an exported one.
 *
 *   bun test packages/core/test/catalog/setup-file.test.ts
 */
import { afterAll, describe, expect, test } from 'bun:test';
import { CatalogService } from '../../src/catalog/service';
import { cleanupAll, fakeHost, tempHome } from './helpers';
import { parseSetupFile, pickSettings, sectionsIn, SETUP_SECTIONS } from '../../src/catalog/setup-file';

const SHA = '90606c8315ee09cafc303515c5f33024db6b9882';
const all = SETUP_SECTIONS.map((s) => s.id);
const file = (more: Record<string, unknown> = {}) => JSON.stringify({ format: 'conclave-setup', version: 1, createdAt: 5, items: [], plugins: [], skills: [], settings: {}, ...more });

const config = {
  defaultModel: 'a/b',
  smallModel: 'a/c',
  models: { tiers: { fast: 'a/c' }, accounts: [{ id: 'me@example.com' }], cliproxy: { key: 'k' } },
  security: { roles: { 'sec-recon': { model: 'zai/glm-5.4' } } },
  providers: { zai: { apiKey: 'sk-1' } },
  permissions: { bypass: ['files'], allow: ['Bash'] },
  hooks: { Stop: [] },
  server: { token: 't' },
};

afterAll(cleanupAll);

test('the hub checks a plugin reference itself before it fetches anything', async () => {
  const home = tempHome();
  const git: unknown[] = [];
  const svc = new CatalogService({ db: home.db, paths: home.paths, host: fakeHost(home), kv: { get: <T>(_k: string, f: T) => f, set: () => {} }, checkBin: async () => true, git: async (...a: unknown[]) => (git.push(a), { code: 1, stdout: '', stderr: '' }) } as never);
  for (const plugin of [{ source: 'a@b', marketplace: 'https://evil.example/x', sha: SHA }, { source: 'a@b', marketplace: 'x/y', sha: 'main' }, {}]) {
    await expect(svc.preview({ id: '', plugin: plugin as never })).rejects.toMatchObject({ status: 400 });
  }
  expect(git).toEqual([]);
});

describe('setup file', () => {
  test('settings hold the picked sections and nothing else', () => {
    expect(pickSettings(config, ['roles'])).toEqual({ security: { roles: config.security.roles } });
    expect(pickSettings(config, all)).toEqual({ defaultModel: 'a/b', smallModel: 'a/c', models: { tiers: { fast: 'a/c' } }, security: { roles: config.security.roles } });
    expect(pickSettings({}, all)).toEqual({});
    expect(sectionsIn({ smallModel: 'a/c' })).toEqual(['models']);
  });

  test('reading one drops every setting outside the sections, also when typed in by hand', () => {
    const f = parseSetupFile(file({ settings: config, extra: 1, items: ['skill:design-slop', 'skill:design-slop'], plugins: [{ source: 'ecc@ecc', marketplace: 'affaan-m/ECC', sha: SHA, hooks: true }] }));
    expect(f.settings).toEqual(pickSettings(config, all));
    expect(f.items).toEqual(['skill:design-slop']);
    expect(f.plugins).toEqual([{ source: 'ecc@ecc', marketplace: 'affaan-m/ECC', sha: SHA }]);
    expect(JSON.stringify(f)).not.toMatch(/sk-1|bypass|token|hooks|example\.com/);
  });

  test('a value of the wrong kind is dropped, not passed on', () => {
    const bad = { defaultModel: 42, smallModel: { x: 1 }, models: { tiers: 'zzz' }, security: { roles: { 'sec-recon': { model: 7, fallback: 'x' }, coder: { model: 'a/b' }, __proto__: { model: 'a/b' } } } };
    expect(pickSettings(bad, all)).toEqual({});
    expect(pickSettings({ models: { tiers: { fast: 'a/c', deep: null, extra: 'a/b' } }, security: { roles: { 'sec-recon': { model: null, fallback: ['a/b', 3], apiKey: 'sk-1' }, 'sec-hunter': null } } }, all)).toEqual({
      models: { tiers: { fast: 'a/c' } },
      security: { roles: { 'sec-recon': { fallback: ['a/b'] } } },
    });
  });

  test('a file that is not one, or is damaged, says so', () => {
    const plugin = (p: Record<string, unknown>) => file({ plugins: [{ source: 'ecc@ecc', marketplace: 'affaan-m/ECC', sha: SHA, ...p }] });
    for (const [text, why] of [
      ['{', 'not a JSON file'],
      ['[]', 'not a Conclave setup file'],
      [JSON.stringify({ format: 'conclave-backup' }), 'not a Conclave setup file'],
      [file({ version: 2 }), 'newer Conclave'],
      [file({ items: 'x' }), 'not a list'],
      [file({ items: ['../x'] }), 'no usable id'],
      [file({ skills: [{ name: 'x' }] }), 'no name, description or text'],
      [plugin({ sha: 'main' }), 'full commit'],
      [plugin({ source: '../../x' }), 'name@marketplace'],
      [plugin({ marketplace: 'https://evil.example/x.git' }), 'owner/repo'],
      [plugin({ marketplace: '--upload-pack/x' }), 'owner/repo'],
    ] as const) expect(() => parseSetupFile(text)).toThrow(why);
  });
});
