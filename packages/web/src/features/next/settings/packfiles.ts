/**
 * Pure helpers of Settings > Themes (r8 DESIGN.md §4.10), kept apart from
 * React and the hub so tests reach them: a picked folder to a PUT body, a
 * copy of a pack, and what the editor would save (its unsaved guard).
 */

/** PUT /api/next/themes/:id and POST /validate body: theme.json parsed, every other file as base64. */
export interface PackBody {
  theme: Record<string, unknown>;
  files: Record<string, string>;
}

/** The editor's save: changed theme, changed or new files, null for a deleted file. */
export interface PackPatch {
  theme?: Record<string, unknown>;
  files?: Record<string, string | null>;
}

export const PACK_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** The hub's caps (§4.1), checked here first so a big folder fails before it is read. */
export const PACK_CAPS = { files: 200, file: 4 * 1024 * 1024, pack: 10 * 1024 * 1024 } as const;
/** Files the editor shows as text; the rest are uploads. */
export const TEXT_FILE = /\.(json|css|html|svg|txt)$/i;

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export const textBase64 = (text: string) => toBase64(new TextEncoder().encode(text));

/**
 * Files of a picked folder (webkitRelativePath, bytes) to a PUT body.
 * theme.json sits at the root or in one top folder, like the hub's zip import.
 * Dotfiles and __MACOSX are skipped. Throws a sentence the owner can act on.
 */
export function folderToBody(picked: Array<{ path: string; bytes: Uint8Array }>): PackBody {
  const files = picked.map((f) => ({ ...f, path: f.path.replace(/\\/g, '/').replace(/^\/+/, '') })).filter((f) => !f.path.split('/').some((p) => p.startsWith('.') || p === '__MACOSX'));
  const tops = new Set(files.map((f) => (f.path.includes('/') ? f.path.split('/')[0] : '')));
  // a folder picker always hands over its own name first; strip it when everything sits under it
  const strip = tops.size === 1 && !tops.has('') && !files.some((f) => f.path === 'theme.json');
  const rel = files.map((f) => ({ ...f, path: strip ? f.path.slice(f.path.indexOf('/') + 1) : f.path }));
  if (rel.length > PACK_CAPS.files) throw new Error(`A pack has at most ${PACK_CAPS.files} files; this folder has ${rel.length}.`);
  let total = 0;
  for (const f of rel) {
    if (f.path.split('/').includes('..')) throw new Error(`${f.path}: a path may not go up a folder.`);
    if (f.bytes.length > PACK_CAPS.file) throw new Error(`${f.path} is over 4 MB.`);
    total += f.bytes.length;
  }
  if (total > PACK_CAPS.pack) throw new Error('The folder is over 10 MB.');
  const main = rel.find((f) => f.path === 'theme.json');
  if (!main) throw new Error('No theme.json at the top of the folder.');
  let theme: unknown;
  try {
    theme = JSON.parse(new TextDecoder().decode(main.bytes));
  } catch (e) {
    throw new Error(`theme.json is not valid JSON: ${(e as Error).message}`);
  }
  if (!theme || typeof theme !== 'object' || Array.isArray(theme)) throw new Error('theme.json must be an object.');
  const out: Record<string, string> = {};
  for (const f of rel) if (f !== main) out[f.path] = toBase64(f.bytes);
  return { theme: theme as Record<string, unknown>, files: out };
}

/** A free id for a copy: <base>-copy, then -copy-2, -copy-3 … within the 40 characters ids allow. */
export function copyId(base: string, taken: Iterable<string>): string {
  const ids = new Set(taken);
  const root = base.slice(0, 33);
  for (let n = 1; ; n++) {
    const id = n === 1 ? `${root}-copy` : `${root}-copy-${n}`;
    if (!ids.has(id)) return id;
  }
}

/**
 * Duplicate of a pack. A built-in becomes a small pack that extends it (an
 * empty override, §4.10); a custom pack is copied whole, with its own extends,
 * so deleting the source later does not break the copy.
 */
export function duplicateTheme(src: { id: string; name: string; builtin: boolean; theme?: Record<string, unknown> }, taken: Iterable<string>): Record<string, unknown> {
  const id = copyId(src.id, taken);
  const name = `${src.name} copy`.slice(0, 60);
  if (src.builtin || !src.theme) return { schema: 1, id, name, version: '1.0.0', extends: src.id };
  return { ...src.theme, id, name };
}

/**
 * What Save would send: theme when theme.json changed, each changed or added
 * file, null for each deleted one. Empty means nothing to save, which is the
 * unsaved-changes guard.
 */
export function packPatch(saved: Record<string, string>, draft: Record<string, string>): PackPatch {
  const out: PackPatch = {};
  const files: Record<string, string | null> = {};
  for (const [path, v] of Object.entries(draft)) {
    if (saved[path] === v) continue;
    if (path === 'theme.json') out.theme = JSON.parse(v) as Record<string, unknown>;
    else files[path] = TEXT_FILE.test(path) && !v.startsWith('b64:') ? textBase64(v) : v.replace(/^b64:/, '');
  }
  for (const path of Object.keys(saved)) if (!(path in draft) && path !== 'theme.json') files[path] = null;
  if (Object.keys(files).length) out.files = files;
  return out;
}

export const isDirty = (saved: Record<string, string>, draft: Record<string, string>): boolean => {
  const a = Object.keys(saved);
  const b = Object.keys(draft);
  return a.length !== b.length || b.some((k) => saved[k] !== draft[k]);
};

/** Where a dropped or picked file goes in the pack, by its kind. Undefined: not a file a pack takes. */
export function placeFile(name: string): string | undefined {
  const base = name.split(/[\\/]/).pop() ?? '';
  if (!/^[A-Za-z0-9._\[\],-]{1,100}$/.test(base)) return undefined;
  if (/\.(woff2|woff|ttf|otf)$/i.test(base)) return `fonts/${base}`;
  if (/\.svg$/i.test(base)) return `icons/${base}`;
  if (/\.(png|jpe?g|webp)$/i.test(base)) return `images/${base}`;
  if (/\.html$/i.test(base)) return `panels/${base}`;
  if (/\.css$/i.test(base)) return base;
  return undefined;
}
