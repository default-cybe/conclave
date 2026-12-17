/**
 * Settings > Appearance > Themes (r8 DESIGN.md §4.10): every pack, built-in
 * and yours, as cards; Import (zip or folder), New from current, Reset.
 * Editing opens /settings/appearance/<id> (ThemeEditor).
 */
import { useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { navigate as browserNavigate } from 'wouter/use-browser-location';
import { toast } from '@/store/store';
import { saveFile } from '@/lib/saveFile';
import { ConfirmDialog, Menu, type MenuItem } from '@/components/ui';
import { Group } from '@/features/settings/parts';
import { PackCard } from './PackCard';
import { duplicateTheme, folderToBody, toBase64 } from './packfiles';
import { choosePack, deletePack, detailOf, exportZip, importZip, OFFLINE_LIST, packFile, putPack, useActivePack, usePackError, usePackList, type PackSummary } from './packs';
import './settings.css';

const fail = (title: string) => (e: unknown) => toast({ title, body: e instanceof Error ? e.message : undefined, level: 'error' });

/** Copy a pack under a new id: a built-in as a small override, a custom one with its files. */
async function duplicate(p: PackSummary, list: PackSummary[]): Promise<string> {
  const d = p.builtin ? undefined : await detailOf(p);
  const theme = duplicateTheme({ ...p, theme: d?.theme as Record<string, unknown> | undefined }, list.map((x) => x.id));
  const files: Record<string, string> = {};
  for (const f of d?.files ?? []) if (f.path !== 'theme.json') files[f.path] = toBase64(new Uint8Array(await (await packFile(p.id, f.path, d!.rev)).arrayBuffer()));
  await putPack(theme.id as string, { theme, files });
  return theme.id as string;
}

export const editPath = (id: string) => `/settings/appearance/${encodeURIComponent(id)}`;

export function ThemesGroup() {
  const { list, reload } = usePackList();
  // a hub without the theme routes: the palettes only, nothing to copy, edit or import
  const offline = list === OFFLINE_LIST;
  const active = useActivePack();
  const failed = usePackError();
  const [gone, setGone] = useState<PackSummary>();
  const [hideFail, setHideFail] = useState(false);
  const zip = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);

  const all = list ?? [];
  // a pack that failed to load: the card of the pack the runtime fell back to is the one on screen
  const shown = failed && failed.id === active ? failed.fallback : active;
  const current = all.find((p) => p.id === shown);
  const nameOf = (id: string) => all.find((p) => p.id === id)?.name ?? id;
  const copy = (p: PackSummary, open: boolean) =>
    duplicate(p, all).then((id) => {
      reload();
      if (open) browserNavigate(editPath(id));
      else toast({ title: `Made ${id}` });
    }, fail('Could not duplicate'));
  const itemsFor = (p: PackSummary): MenuItem[] => offline ? [] : [
    { label: 'Use', onSelect: () => void choosePack(p.id, all), disabled: p.id === active },
    { label: 'Duplicate', onSelect: () => void copy(p, false) },
    p.builtin ? { label: 'View theme.json', onSelect: () => browserNavigate(editPath(p.id)) } : { label: 'Edit', onSelect: () => browserNavigate(editPath(p.id)) },
    { label: 'Export (.zip)', onSelect: () => void exportZip(p.id).then((b) => saveFile(`${p.id}.zip`, b), fail('Could not export')) },
    ...(p.builtin ? [] : [{ separator: true, label: '' }, { label: 'Delete…', danger: true, onSelect: () => setGone(p) }]),
  ];

  const imported = (id?: string) => {
    reload();
    toast({ title: id ? `Imported ${id}` : 'Imported' });
  };
  const onZip = (f?: File) => f && importZip(f).then((d) => imported(d.id ?? (d.theme?.id as string | undefined)), fail('Could not import'));
  const onFolder = async (fl: FileList | null) => {
    if (!fl?.length) return;
    try {
      const body = folderToBody(await Promise.all([...fl].map(async (f) => ({ path: f.webkitRelativePath || f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))));
      const id = String(body.theme.id ?? '');
      if (all.some((p) => p.id === id && p.builtin)) throw new Error(`${id} is a built-in id. Change "id" in theme.json.`);
      await putPack(id, body);
      imported(id);
    } catch (e) {
      fail('Could not import')(e);
    }
  };

  return (
    <Group
      title="Themes"
      help="A theme is a folder with theme.json: colours, fonts, sizes, icons, motion and where each button sits. Duplicate one to make it yours."
      right={
        !offline && <div className="flex items-center gap-1">
          <Menu
            label="Import a theme"
            width={180}
            items={[
              { label: 'Zip file…', onSelect: () => zip.current?.click() },
              { label: 'Folder…', onSelect: () => folder.current?.click() },
            ]}
            trigger={({ ref, props }) => (
              <button ref={ref} type="button" {...props} className="nx-tool">
                Import
                <ChevronDown className="size-3" strokeWidth={2} aria-hidden />
              </button>
            )}
          />
          {current && (
            <button type="button" className="nx-tool" onClick={() => void copy(current, true)}>
              New from current
            </button>
          )}
          <button
            type="button"
            className="nx-tool"
            onClick={() => {
              // leaving a pack of your own asks first; it stays in the list either way
              if (current && !current.builtin && !confirm(`Switch from ${current.name} to ${all.find((p) => p.id === 'magenta')?.name ?? 'Purple Magenta'}? Your theme stays in the list.`)) return;
              void choosePack('magenta', all);
            }}
            disabled={active === 'magenta'}
          >
            Use default
          </button>
        </div>
      }
      rows={false}
    >
      <input ref={zip} type="file" accept=".zip,application/zip" hidden onChange={(e) => (void onZip(e.target.files?.[0]), (e.target.value = ''))} />
      {/* webkitdirectory: React has no typed prop for it */}
      <input ref={folder} type="file" hidden {...{ webkitdirectory: '' }} onChange={(e) => (void onFolder(e.target.files), (e.target.value = ''))} />
      {failed && !hideFail && (
        <p className="nx-pack-fail" role="status">
          <span>
            <b>{nameOf(failed.id)}</b> could not load: {failed.message}. Using {nameOf(failed.fallback)}.
          </span>
          <button type="button" className="link" onClick={() => setHideFail(true)}>
            Dismiss
          </button>
        </p>
      )}
      {list && (
        <div role="radiogroup" aria-label="Theme" className="nx-packs">
          {list.map((p) => (
            <PackCard key={p.id} pack={p} active={p.id === shown} items={itemsFor(p)} onUse={() => void choosePack(p.id, all)} />
          ))}
        </div>
      )}
      <ConfirmDialog
        open={!!gone}
        onClose={() => setGone(undefined)}
        title={`Delete ${gone?.name ?? ''}?`}
        body={gone?.id === active ? 'It is the theme in use; every device goes back to Purple Magenta.' : 'Its files are removed from the hub. Export it first to keep a copy.'}
        onConfirm={() =>
          gone &&
          deletePack(gone.id).then(() => {
            if (gone.id === active) void choosePack('magenta', all);
            setGone(undefined);
            reload();
          }, fail('Could not delete'))
        }
      />
    </Group>
  );
}
