/**
 * Packs and setup files in Discover: one list of entries to tick, each with
 * what it does when it runs. Extensions go through the same preview and
 * install as a single Add (features/onboarding/packs.ts installAll).
 */
import type { CatalogItemDto, ConclaveClient, LearnedSkillDto } from '@conclave/core/client';
import type { InstalledPlugin } from '@conclave/core/extensions/types';
import { pickSettings, sectionsIn, SETUP_FORMAT, SETUP_SECTIONS, SETUP_VERSION, setupPluginProblem, type SetupFile, type SetupPlugin, type SetupSection } from '@conclave/core/catalog/setup-file';
import { ApiError } from '@conclave/core/client';
import { installAll, type InstallDeps, type Row } from '@/features/onboarding/packs';

export type EntryGroup = 'Extensions' | 'Other plugins' | 'Skills your agents wrote' | 'Skills from their agents' | 'Settings';

export interface Entry {
  id: string;
  group: EntryGroup;
  name: string;
  detail?: string;
  /** Text to read before ticking it. */
  text?: string;
  /** This hub has it: shown, never run. */
  have?: boolean;
  /** Ticked when the list opens. */
  on: boolean;
}

export interface RunEntry extends Entry {
  run: (report: (row: Row) => void) => Promise<void>;
}

/** Every catalog entry with one of these ids, or every installed one, over all pages. */
export async function loadEntries(client: Pick<ConclaveClient, 'catalog'>, ids: string[] | 'installed'): Promise<Record<string, CatalogItemDto>> {
  const out: Record<string, CatalogItemDto> = {};
  let cursor: string | undefined;
  do {
    const page = await client.catalog({ limit: 200, ...(ids === 'installed' ? { installed: true } : {}), ...(cursor ? { cursor } : {}) });
    for (const it of page.items) if (ids === 'installed' || ids.includes(it.id)) out[it.id] ??= it;
    cursor = page.next;
  } while (cursor && (ids === 'installed' || Object.keys(out).length < ids.length));
  return out;
}

export function itemEntry(item: CatalogItemDto, saved: readonly string[], deps: InstallDeps): RunEntry {
  return {
    id: item.id,
    group: 'Extensions',
    name: item.name,
    detail: item.description,
    have: !!item.installed,
    on: !item.installed,
    run: (report) => installAll([item], {}, saved, deps, (_, row) => report(row)),
  };
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

/** Items another hub can find by id: the ones Conclave ships and can install. */
const shipped = (i: CatalogItemDto) => (i.source === 'recommended' || i.source === 'recipe') && i.install.type !== 'manual' && i.install.type !== 'routine';

export interface Shareable {
  entries: Entry[];
  plugins: Record<string, SetupPlugin>;
  /** Plugins with no marketplace and commit another hub could fetch them by. */
  leftOut: string[];
}

export function shareable(installed: CatalogItemDto[], plugins: InstalledPlugin[], skills: LearnedSkillDto[], config: unknown): Shareable {
  const items = installed.filter((i) => i.installed && shipped(i));
  const covered = new Set(items.flatMap((i) => (i.install.type === 'plugin' ? i.install.plugins : [])).map((s) => s.split('@')[0]));
  const out: Shareable = { entries: items.map((i) => ({ id: i.id, group: 'Extensions', name: i.name, detail: i.description, on: true })), plugins: {}, leftOut: [] };
  for (const p of plugins) {
    if (covered.has(p.name) || items.some((i) => i.installed!.kind === 'plugin' && i.installed!.ref === p.name)) continue;
    const ref = { source: p.source, marketplace: p.marketplaceRepo ?? '', sha: p.sha ?? '' };
    // the other hub refuses a plugin that calls itself something else than its marketplace does
    if (setupPluginProblem(ref) || p.source.split('@')[0] !== p.name) {
      out.leftOut.push(p.name);
      continue;
    }
    const id = `plugin ${p.source}`;
    out.plugins[id] = ref;
    // off: the file names the repo, which may be private
    out.entries.push({ id, group: 'Other plugins', name: p.name, detail: `From github.com/${ref.marketplace}. The file names this repo, and the other hub must be able to read it.`, on: false });
  }
  // off: they come from the owner's own work and can name machines, paths and projects
  for (const s of skills) if (s.enabled) out.entries.push({ id: `skill ${s.name}`, group: 'Skills your agents wrote', name: s.name, detail: s.description, on: false });
  for (const id of sectionsIn(config)) out.entries.push({ id: `settings ${id}`, group: 'Settings', name: SETUP_SECTIONS.find((s) => s.id === id)!.label, detail: 'Model names only, no keys or accounts.', on: false });
  return out;
}

const picks = (picked: ReadonlySet<string>, prefix: string) => [...picked].filter((id) => id.startsWith(prefix)).map((id) => id.slice(prefix.length));

export async function buildSetupFile(s: Shareable, picked: ReadonlySet<string>, config: unknown, client: Pick<ConclaveClient, 'learnedSkill'>, now: number): Promise<SetupFile> {
  const skills: SetupFile['skills'] = [];
  for (const name of picks(picked, 'skill ')) {
    const d = await client.learnedSkill(name);
    skills.push({ name: d.name, description: d.description, body: d.body ?? '' });
  }
  return {
    format: SETUP_FORMAT,
    version: SETUP_VERSION,
    createdAt: now,
    items: s.entries.filter((e) => e.group === 'Extensions' && picked.has(e.id)).map((e) => e.id),
    plugins: Object.entries(s.plugins).flatMap(([id, p]) => (picked.has(id) ? [p] : [])),
    skills,
    settings: pickSettings(config, picks(picked, 'settings ') as SetupSection[]),
  };
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

export interface ImportDeps extends InstallDeps {
  addSkill: (s: SetupFile['skills'][number]) => Promise<unknown>;
  updateConfig: (patch: Record<string, unknown>) => Promise<unknown>;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What a setup file would add here. Only what Conclave lists itself starts ticked: the rest is the sender's own choice. */
export function importEntries(file: SetupFile, items: Record<string, CatalogItemDto>, plugins: InstalledPlugin[], skills: LearnedSkillDto[], saved: readonly string[], deps: ImportDeps): RunEntry[] {
  // shipped: the hub's catalog also holds search results it cached from GitHub and the MCP registry
  const out: RunEntry[] = file.items.map((id) =>
    items[id] && shipped(items[id])
      ? itemEntry(items[id], saved, deps)
      : { id, group: 'Extensions', name: id.split(':')[1], detail: "Not on this Conclave's own list.", on: false, run: async (report) => report({ state: 'skipped', why: 'Update Conclave to add it' }) },
  );
  for (const p of file.plugins) {
    const name = p.source.split('@')[0];
    const have = plugins.some((x) => x.name === name);
    // installAll reads only these fields of an item
    const item = { id: p.source, name, ready: { ok: true, missing: [] } } as unknown as CatalogItemDto;
    out.push({
      id: `plugin ${p.source}`,
      group: 'Other plugins',
      name,
      detail: `github.com/${p.marketplace} at ${p.sha.slice(0, 7)}. Not on Conclave's list. A plugin can start programs on this hub; its hooks stay off.`,
      have,
      on: false,
      run: (report) => installAll([item], {}, saved, { ...deps, preview: () => deps.preview({ id: '', plugin: p }) }, (_, row) => report(row)),
    });
  }
  for (const s of file.skills)
    out.push({
      id: `skill ${s.name}`,
      group: 'Skills from their agents',
      name: s.name,
      detail: s.description,
      text: s.body,
      have: skills.some((x) => x.name === s.name),
      on: false,
      run: async (report) => {
        report({ state: 'installing' });
        try {
          await deps.addSkill(s);
          report({ state: 'done' });
        } catch (e) {
          report(e instanceof ApiError && e.status === 409 ? { state: 'skipped', why: 'Already here' } : { state: 'failed', why: message(e) });
        }
      },
    });
  for (const id of sectionsIn(file.settings)) {
    const patch = pickSettings(file.settings, [id]);
    out.push({
      id: `settings ${id}`,
      group: 'Settings',
      name: SETUP_SECTIONS.find((s) => s.id === id)!.label,
      detail: 'Replaces yours. A model this hub has no account for will not run.',
      text: JSON.stringify(patch, null, 2),
      on: false,
      run: async (report) => {
        report({ state: 'installing' });
        try {
          await deps.updateConfig(patch);
          report({ state: 'done' });
        } catch (e) {
          report({ state: 'failed', why: message(e) });
        }
      },
    });
  }
  return out;
}
