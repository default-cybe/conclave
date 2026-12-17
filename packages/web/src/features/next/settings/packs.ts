/**
 * Settings > Themes talks to the hub's theme routes (r8 DESIGN.md §4.4) and
 * to the engine's runtime (§4.5) through this one file, so a name that
 * differs at merge is fixed here only. Types follow the spec's route table.
 */
import { useCallback, useEffect, useState } from 'react';
import type { NextPrefs } from '@conclave/core/client/people';
import { api, loadConnection, MOCK } from '@/lib/api';
import { registerNextEvent, setNext } from '@/lib/next';
import { morph } from '@/lib/next/switch';
import { useUi } from '@/store/ui';
import { toast } from '@/store/store';
import type { PackBody, PackPatch } from './packfiles';

export interface Problem {
  path: string;
  message: string;
  severity: 'error' | 'warning';
}

export interface PackSummary {
  id: string;
  name: string;
  builtin: boolean;
  extends?: string;
  rev: string;
  updatedAt?: number | string;
  size?: number;
  files?: number;
  valid: boolean;
  error?: string;
}

type Palette = Partial<Record<'page' | 'rail' | 'lift' | 'ink' | 'dim' | 'base' | 'rule', string>>;
/** The bits of a resolved pack this group reads; the engine's type has more. */
export interface Resolved {
  id?: string;
  name?: string;
  colors?: { light?: Palette; dark?: Palette };
  fonts?: { roles?: { ui?: { family?: string; fallback?: string } } };
  [k: string]: unknown;
}

export interface PackDetail {
  theme: Record<string, unknown>;
  resolved: Resolved | null;
  files: Array<{ path: string; size: number; type?: string; sha256: string }>;
  rev: string;
  warnings?: Problem[];
  errors?: Problem[];
}

export interface Checked {
  errors: Problem[];
  warnings: Problem[];
  resolved: Resolved | null;
}

const BASE = '/api/next/themes';
const at = (id: string) => `${BASE}/${encodeURIComponent(id)}`;

export const listPacks = () => api().request<PackSummary[]>('GET', BASE);
export const getPack = (id: string) => api().request<PackDetail>('GET', at(id));
export const putPack = (id: string, body: PackBody) => api().request<PackDetail>('PUT', at(id), body);
export const patchPack = (id: string, body: PackPatch) => api().request<PackDetail>('PATCH', at(id), body);
export const deletePack = (id: string) => api().request<unknown>('DELETE', at(id));
export const reference = () => api().request<Record<string, unknown>>('GET', `${BASE}/reference`);
// base: the stored pack whose files a draft may name without resending them (fonts stay on the hub)
export const validatePack = (body: Partial<PackBody> & { base?: string }) => api().request<Checked>('POST', `${BASE}/validate`, body);

/**
 * A call whose body or answer is not JSON (zip in, zip or a file out). The
 * client's own request() runs first so a pinned hub is proven before the
 * token goes out (core client guard()); its answer is cached for a while.
 * shortcut: no public raw call on ConclaveClient yet; move these into core/client/themes.ts when the engine adds them.
 */
async function raw(method: string, path: string, body?: BodyInit, type?: string): Promise<Response> {
  await api().request('GET', BASE);
  const c = loadConnection();
  const f: typeof fetch = MOCK ? (await import('@/mock')).mockFetch : fetch;
  const headers: Record<string, string> = {};
  if (c?.token) headers.authorization = `Bearer ${c.token}`;
  if (type) headers['content-type'] = type;
  const res = await f(`${c?.baseUrl ?? ''}${path}`, { method, headers, body });
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const j = (await res.json()) as { error?: string; errors?: Problem[] };
      msg = j.errors?.[0] ? `${j.errors[0].path || 'theme.json'}: ${j.errors[0].message}` : (j.error ?? msg);
    } catch {
      /* not JSON */
    }
    throw new Error(msg);
  }
  return res;
}

export const importZip = async (zip: Blob): Promise<PackDetail & { id?: string }> => (await raw('POST', `${BASE}/import`, zip, 'application/zip')).json();
export const exportZip = async (id: string): Promise<Blob> => (await raw('GET', `${at(id)}/export`)).blob();
export const packFile = async (id: string, path: string, rev: string): Promise<Blob> => (await raw('GET', `${at(id)}/files/${path.split('/').map(encodeURIComponent).join('/')}?rev=${rev}`)).blob();

// ---- the engine's runtime (lib/next/theme) --------------------------------

interface Engine {
  previewPack?: (p: Resolved | null) => void;
  /** the contract's zustand store (lib/next/theme/store.ts): { list, active, draft, error, … } */
  useThemeStore?: (<T>(sel: (s: { error?: { message: string } | null }) => T) => T) & { setState: (s: { draft: unknown }) => void };
}
// glob: the engine lands in parallel (§6); with it missing the glob is empty and the fallback below runs
const found = import.meta.glob<Engine>(['/src/lib/next/theme/runtime.ts', '/src/lib/next/theme/store.ts'], { eager: true });
const engine: Engine = Object.assign({}, ...Object.values(found));

let previewStyle: HTMLStyleElement | null = null;
/**
 * Show a draft over the running app without saving; null reverts.
 * shortcut: without the engine only colours preview (as --p-* vars); fonts, motion and slots need its previewPack.
 */
export function previewPack(p: Resolved | null): void {
  if (engine.previewPack) return engine.previewPack(p);
  // the contract's store has draft; its runtime applies it once that lands
  engine.useThemeStore?.setState({ draft: p });
  if (!p?.colors) {
    previewStyle?.remove();
    previewStyle = null;
    return;
  }
  const vars = (c?: Palette) => Object.entries(c ?? {}).map(([k, v]) => `--p-${k}:${v};`).join('');
  previewStyle ??= document.head.appendChild(Object.assign(document.createElement('style'), { id: 'nx-pack-preview' }));
  previewStyle.textContent = `:root[data-look='next'][data-theme='light']{${vars(p.colors.light)}}:root[data-look='next'][data-theme='dark']{${vars(p.colors.dark)}}`;
}

const noError = () => undefined;
/** The engine's load error of the active pack, for the fallback line (§4.5). The store is there or not for the whole run. */
export function usePackError(): string | undefined {
  return (engine.useThemeStore ?? noError)((s) => s.error?.message);
}

// ---- the choice -----------------------------------------------------------

/** Built-ins in picker order (§4.1), named as the packs name them. */
export const BUILTINS: Record<string, string> = { magenta: 'Purple Magenta', black: 'Classic Black', dusk: 'Dusk', orbit: 'Orbit', bindery: 'Paper', cyanotype: 'Sea', persimmon: 'Ember', lichen: 'Lichen', adaptive: 'Adaptive' };
export const BUILTIN_IDS: readonly string[] = Object.keys(BUILTINS);
/** A hub without the theme routes still has the palettes: the list they would answer, minus Adaptive (that one is the toggle there). */
export const OFFLINE_LIST: PackSummary[] = BUILTIN_IDS.filter((id) => id !== 'adaptive').map((id) => ({ id, name: BUILTINS[id]!, builtin: true, rev: 'css', valid: true }));

/** The pack in use: next.pack, else next.theme (§4.1 Prefs). */
export function useActivePack(): string {
  return useUi((s) => (s.next as NextPrefs & { pack?: string }).pack ?? s.next.theme);
}

/**
 * Use a pack. theme follows the nearest built-in in its extends chain, so an
 * older app that only knows palettes shows the nearest one (§4.1).
 */
export function choosePack(id: string, list: PackSummary[]): Promise<void> {
  let theme = id;
  for (let n = 0, cur = list.find((p) => p.id === id); cur && !cur.builtin && n < 5; n++) {
    theme = cur.extends ?? 'magenta';
    cur = list.find((p) => p.id === theme);
  }
  if (!BUILTIN_IDS.includes(theme) || theme === 'adaptive') theme = theme === 'adaptive' ? 'dusk' : 'magenta';
  // pack is the engine's new pref (§4.1), cast until people.ts has it; a hub without the routes refuses it
  const p = (list === OFFLINE_LIST ? { theme } : { theme, pack: id }) as Partial<NextPrefs>;
  void morph('palette', () => useUi.setState((s) => ({ next: { ...s.next, ...p } })));
  return setNext(p).catch(() => void toast({ title: 'Could not save the theme on the hub. Try again.', level: 'error' }));
}

// ---- the list, kept fresh ---------------------------------------------------

const details = new Map<string, Promise<PackDetail>>();
/** A pack's detail, cached by id and rev (the swatches of every card read it). */
export function detailOf(p: Pick<PackSummary, 'id' | 'rev'>): Promise<PackDetail> {
  const key = `${p.id}@${p.rev}`;
  let d = details.get(key);
  if (!d) {
    d = getPack(p.id);
    d.catch(() => details.delete(key));
    details.set(key, d);
  }
  return d;
}

/** The pack list; refetched on themes.updated (§4.4 Sync). error: the routes are not there or failed. */
export function usePackList(): { list: PackSummary[] | undefined; error?: string; reload: () => void } {
  const [list, setList] = useState<PackSummary[]>();
  const [error, setError] = useState<string>();
  const reload = useCallback(() => {
    listPacks().then(
      (l) => {
        setList(l);
        setError(undefined);
      },
      (e: Error) => {
        setList((l) => l ?? OFFLINE_LIST);
        setError(e.message || 'Could not load themes.');
      },
    );
  }, []);
  useEffect(() => {
    reload();
    return registerNextEvent('themes.updated', reload);
  }, [reload]);
  return { list, error, reload };
}
