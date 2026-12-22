import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLAUDE_SECTION, claudeExtras, withExtras, writeCatalog, type Catalog } from '../src/cliproxy/catalog';

// Reload gate rejected by source review, not a runtime integration claim:
// router-for-me/CLIProxyAPI@v8.0.32:internal/registry/catalog_sources.go:33-67
// router-for-me/CLIProxyAPI@v8.0.64:internal/registry/catalog_sources.go:45-80
// Both internal/registry/model_updater.go:16-17 set the 3-hour interval.
// configure() returns on the same source; no file watcher reloads rewritten bytes.
test('rejected same-path reload keeps hash paths and PUT fallback without deleting the active catalog', () => {
  const dir = mkdtempSync(join(tmpdir(), 'catalog-gate-'));
  try {
    const old = writeCatalog(dir, { claude: [{ id: 'old' }] });
    const next = writeCatalog(dir, { claude: [{ id: 'new' }] });
    expect(next).not.toBe(old);
    expect(JSON.parse(readFileSync(old, 'utf8')).claude[0].id).toBe('old');
    const source = readFileSync(new URL('../src/cliproxy/index.ts', import.meta.url), 'utf8');
    expect(source).toContain('await mgmt.setCatalog(path)');
    expect(readFileSync(new URL('../src/cliproxy/management.ts', import.meta.url), 'utf8')).toContain("'PUT', '/v8/management/config/models/catalog'");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// CLIProxyAPI 8.0.57's claude section (internal/registry/models/models.json), the ids only
const CPA_CLAUDE = [
  'claude-haiku-4-5-20251001', 'claude-sonnet-4-5-20250929', 'claude-sonnet-4-6', 'claude-opus-4-6', 'claude-opus-4-7', 'claude-opus-4-8', 'claude-opus-5', 'claude-sonnet-5',
  'claude-fable-5', 'claude-fable-5-1', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-4-5-20251101', 'claude-opus-4-1-20250805', 'claude-opus-4-20250514',
  'claude-sonnet-4-20250514', 'claude-3-7-sonnet-20250219', 'claude-3-5-haiku-20241022',
];
// 8.0.64's claude section: 8.0.63 added claude-fable-5-2 after claude-fable-5-1; still no Mythos
const CPA_CLAUDE_064 = [...CPA_CLAUDE.slice(0, 10), 'claude-fable-5-2', ...CPA_CLAUDE.slice(10)];

const models56 = ['claude-opus-5-6', 'claude-sonnet-5-6'];

describe('claude section extras from Conclave catalog', () => {
  test('Opus and Sonnet 5.6 require adaptive thinking even when the catalog template allows Off', () => {
    const base = { claude: [{ id: 'claude-sonnet-5-5', type: 'claude', thinking: { zero_allowed: true, disable_type: 'between_tools' } }] };
    const { catalog } = withExtras(base, claudeExtras(new Set(CPA_CLAUDE_064)));
    for (const id of models56) {
      const rows = catalog.claude.filter((m) => m.id === id);
      expect(rows).toHaveLength(1);
      expect(rows[0].thinking).toEqual({ dynamic_allowed: true, zero_allowed: false, levels: ['low', 'medium', 'high', 'xhigh', 'max'] });
    }
  });

  test("against CLIProxyAPI's real list the 5.2 models and Mythos 5.1 are missing; a dated id counts as the model", () => {
    const extras = claudeExtras(new Set(CPA_CLAUDE));
    expect(extras.map((e) => e.id)).toEqual(['claude-fable-5-2', 'claude-mythos-5-2', 'claude-mythos-5-1', ...models56]);
    expect(extras[2]).toEqual({ section: CLAUDE_SECTION, id: 'claude-mythos-5-1', name: 'Claude Mythos 5.1', like: 'claude-fable-5', fields: { context_length: 1_000_000, max_completion_tokens: 128_000 } });
  });

  test("against 8.0.64's list (Fable 5.2 in its registry, no Mythos) Mythos and the 5.6 models are added; Mythos 5.2 copies Fable 5.2", () => {
    const extras = claudeExtras(new Set(CPA_CLAUDE_064));
    expect(extras.map((e) => e.id)).toEqual(['claude-mythos-5-2', 'claude-mythos-5-1', ...models56]);
    expect(extras[0].like).toBe('claude-fable-5-2');
  });

  test('a catalog that already has Fable 5.2 (8.0.64 and the official models.json) never gets it twice', () => {
    // what an older hub run added (catalog.added) counts as missing again, so Fable 5.2 can come back as an extra
    const base: Catalog = { claude: CPA_CLAUDE_064.map((id) => ({ id, type: 'claude', owned_by: 'anthropic' })) };
    const extras = claudeExtras(new Set(CPA_CLAUDE));
    const { catalog, added } = withExtras(base, extras);
    expect(added.map((e) => e.id)).toEqual(['claude-mythos-5-2', 'claude-mythos-5-1', ...models56]);
    expect(catalog.claude.filter((m) => m.id === 'claude-fable-5-2')).toHaveLength(1);
    expect(catalog.claude).toHaveLength(CPA_CLAUDE_064.length + added.length);
  });

  test('a list with Fable 5.2 but not Mythos 5.2 (the live hub, 2026-11-09): Mythos 5.2 is added and copies Fable 5.2', () => {
    const extras = claudeExtras(new Set([...CPA_CLAUDE, 'claude-fable-5-2']));
    expect(extras.map((e) => e.id)).toEqual(['claude-mythos-5-2', 'claude-mythos-5-1', ...models56]);
    expect(extras[0]).toEqual({ section: CLAUDE_SECTION, id: 'claude-mythos-5-2', name: 'Claude Mythos 5.2', like: 'claude-fable-5-2', fields: { context_length: 1_000_000, max_completion_tokens: 128_000 } });
  });

  test('the writer copies the like model, keeps the official entries and leaves other sections alone', () => {
    const base: Catalog = {
      claude: [
        { id: 'claude-opus-5-5', type: 'claude', owned_by: 'anthropic', thinking: { levels: ['low'] } },
        { id: 'claude-fable-5', type: 'claude', owned_by: 'anthropic', context_length: 200_000, thinking: { levels: ['low', 'max'] } },
      ],
      'codex-plus': [{ id: 'gpt-6-astra' }],
    };
    const listed = new Set([...CPA_CLAUDE, 'claude-fable-5-2', 'claude-mythos-5-2']);
    const { catalog, added } = withExtras(base, claudeExtras(listed));
    expect(added.map((e) => e.id)).toEqual(['claude-mythos-5-1', ...models56]);
    expect(catalog.claude.slice(0, 2)).toEqual(base.claude);
    expect(catalog.claude[2]).toEqual({
      id: 'claude-mythos-5-1',
      type: 'claude',
      owned_by: 'anthropic',
      context_length: 1_000_000,
      max_completion_tokens: 128_000,
      thinking: { levels: ['low', 'max'] },
      display_name: 'Claude Mythos 5.1',
      description: "Claude Mythos 5.1, from Conclave's catalog.",
    });
    expect(catalog['codex-plus']).toEqual(base['codex-plus']);
    // nothing to add once CLIProxyAPI has it
    expect(withExtras(catalog, claudeExtras(new Set([...listed, 'claude-mythos-5-1', ...models56]))).added).toEqual([]);
  });
});
