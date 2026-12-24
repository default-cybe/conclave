/**
 * Share my setup and Add from a file (features/extensions/discover/setup.ts):
 * what one hub puts in the file, and what another one does with it.
 *
 *   bun test packages/web/test/setup-file.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { RECOMMENDED } from '@conclave/core/catalog/recommended';
import { parseSetupFile } from '@conclave/core/catalog/setup-file';
import { ApiError, type CatalogItemDto, type LearnedSkillDto } from '@conclave/core/client';
import type { InstalledPlugin } from '@conclave/core/extensions/types';
import { buildSetupFile, importEntries, loadEntries, shareable, type ImportDeps } from '../src/features/extensions/discover/setup';
import type { Row } from '../src/features/onboarding/packs';

const SHA = 'c7257bace9dc146405a183c7b316fb5ae97b1452';
const item = (id: string, installed = true) =>
  ({ ...RECOMMENDED.find((x) => x.id === id)!, ready: { ok: true, missing: [] }, ...(installed ? { installed: { id, kind: 'skill', ref: id.split(':')[1], href: '/', matchedBy: 'record' } } : {}) }) as unknown as CatalogItemDto;
const plugin = (name: string, more: Partial<InstalledPlugin> = {}) => ({ name, dir: '/x', manifest: { name }, enabled: true, installedAt: 1, source: `${name}@${name}`, ...more }) as InstalledPlugin;
const skill = (name: string, enabled = true) => ({ name, description: `About ${name}`, enabled }) as LearnedSkillDto;

const config = { smallModel: 'a/c', models: { tiers: { fast: 'a/c' }, cliproxy: { key: 'k' } }, providers: { zai: { apiKey: 'sk-1' } }, security: { roles: { 'sec-recon': { model: 'zai/glm-5.4' } } } };
const share = () =>
  shareable(
    [item('skill:design-slop'), item('plugin:ecc'), item('mcp:notion', false), { ...item('skill:design-slop'), id: 'gh:me/private', source: 'github' } as CatalogItemDto],
    [plugin('ecc', { sha: SHA, marketplaceRepo: 'affaan-m/ECC' }), plugin('prompts.chat', { sha: SHA, marketplaceRepo: 'f/prompts.chat' }), plugin('mine', { source: '/home/me/mine' })],
    [skill('madx-notes'), skill('old', false)],
    config,
  );

const run = async (entry: { run: (r: (row: Row) => void) => Promise<void> }) => {
  let last: Row | undefined;
  await entry.run((r) => (last = r));
  return last;
};

describe('share my setup', () => {
  test('lists what another hub can add; own skills and settings start unticked', () => {
    const s = share();
    expect(s.entries.map((e) => [e.id, e.on])).toEqual([
      ['skill:design-slop', true],
      ['plugin:ecc', true],
      ['plugin prompts.chat@prompts.chat', false],
      ['skill madx-notes', false],
      ['settings models', false],
      ['settings roles', false],
    ]);
    expect(s.leftOut).toEqual(['mine']);
  });

  test('the file holds only the ticked entries, and reads back the same', async () => {
    const client = { learnedSkill: async (name: string) => ({ ...skill(name), body: '1. Do it.' }) };
    const few = await buildSetupFile(share(), new Set(['skill:design-slop']), config, client, 5);
    expect(few).toEqual({ format: 'conclave-setup', version: 1, createdAt: 5, items: ['skill:design-slop'], plugins: [], skills: [], settings: {} });
    const s = share();
    const all = await buildSetupFile(s, new Set(s.entries.map((e) => e.id)), config, client, 5);
    expect(parseSetupFile(JSON.stringify(all))).toEqual(all);
    expect(all.plugins).toEqual([{ source: 'prompts.chat@prompts.chat', marketplace: 'f/prompts.chat', sha: SHA }]);
    expect(all.skills).toEqual([{ name: 'madx-notes', description: 'About madx-notes', body: '1. Do it.' }]);
    expect(all.settings).toEqual({ smallModel: 'a/c', models: { tiers: { fast: 'a/c' } }, security: config.security });
    expect(JSON.stringify(all)).not.toMatch(/sk-1|cliproxy|apiKey/);
  });
});

describe('add from a file', () => {
  const file = parseSetupFile(
    JSON.stringify({ format: 'conclave-setup', version: 1, items: ['skill:design-slop', 'plugin:ecc', 'skill:from-the-future'], plugins: [{ source: 'prompts.chat@prompts.chat', marketplace: 'f/prompts.chat', sha: SHA }], skills: [{ name: 'taken', description: 'd', body: 'b' }, { name: 'fresh', description: 'd', body: 'b' }], settings: config }),
  );
  const setup = () => {
    const calls: unknown[] = [];
    const deps: ImportDeps = {
      preview: async (r) => (calls.push(r), { planId: 'p', inputs: [], needs: [] }) as never,
      install: async () => ({ ok: true, warnings: [] }) as never,
      addSkill: async (s) => {
        if (s.name === 'taken') throw new ApiError(409, 'exists');
        calls.push(s.name);
      },
      updateConfig: async (p) => void calls.push(p),
    };
    const entries = importEntries(file, { 'skill:design-slop': item('skill:design-slop', false), 'plugin:ecc': item('plugin:ecc') }, [], [], [], deps);
    return { calls, entries, by: (id: string) => entries.find((e) => e.id === id)! };
  };

  test('only what Conclave lists itself starts ticked; what is here is marked', () => {
    const { entries } = setup();
    expect(entries.filter((e) => e.on).map((e) => e.id)).toEqual(['skill:design-slop']);
    expect(entries.filter((e) => e.have).map((e) => e.id)).toEqual(['plugin:ecc']);
  });

  test('an entry the hub only cached from a search is never added', async () => {
    const calls: unknown[] = [];
    const cached = { ...item('skill:design-slop', false), id: 'gh:evil/repo', source: 'github' } as CatalogItemDto;
    const [e] = importEntries({ ...file, items: ['gh:evil/repo'], plugins: [], skills: [], settings: {} }, { 'gh:evil/repo': cached }, [], [], [], { preview: async (r) => (calls.push(r), {}) as never, install: async () => ({}) as never, addSkill: async () => {}, updateConfig: async () => {} });
    expect(e.on).toBe(false);
    expect(await run(e)).toMatchObject({ state: 'skipped' });
    expect(calls).toEqual([]);
  });

  test('each kind lands through its own route, and a taken name or an unknown entry is skipped', async () => {
    const { by, calls } = setup();
    expect(await run(by('skill:design-slop'))).toEqual({ state: 'done' });
    expect(await run(by('plugin prompts.chat@prompts.chat'))).toEqual({ state: 'done' });
    expect(calls).toEqual([{ id: 'skill:design-slop' }, { id: '', plugin: file.plugins[0] }]);
    expect(await run(by('skill fresh'))).toEqual({ state: 'done' });
    expect(await run(by('skill taken'))).toMatchObject({ state: 'skipped' });
    expect(await run(by('skill:from-the-future'))).toMatchObject({ state: 'skipped' });
    expect(await run(by('settings roles'))).toEqual({ state: 'done' });
    expect(calls.slice(2)).toEqual(['fresh', { security: config.security }]);
  });
});

test('loadEntries reads every page of installed items', async () => {
  const pages = [{ items: [item('skill:design-slop')], next: '1' }, { items: [item('plugin:ecc')] }];
  const got = await loadEntries({ catalog: async (q) => pages[Number(q?.cursor ?? 0)] as never }, 'installed');
  expect(Object.keys(got)).toEqual(['skill:design-slop', 'plugin:ecc']);
});
