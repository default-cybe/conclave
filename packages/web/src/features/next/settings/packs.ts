/**
 * Settings > Themes talks to the hub's theme routes (r8 DESIGN.md §4.4) and
 * to the engine's runtime (§4.5) through this one file. Types are core's
 * (packages/core/src/themes/types.ts), the hub's own wire shapes.
 */
import { useCallback, useEffect, useState } from 'react';
import type { NextPalette, NextPrefs } from '@conclave/core/client/people';
import type { ResolvedPack, ThemeDetail, ThemeIssue, ThemeListItem } from '@conclave/core/themes/types';
import { api, loadConnection, MOCK } from '@/lib/api';
import { registerNextEvent, setNext } from '@/lib/next';
import { morph } from '@/lib/next/switch';
import { useThemeStore } from '@/lib/next/theme/store';
import { useUi } from '@/store/ui';
import { toast } from '@/store/store';
import type { PackBody, PackPatch } from './packfiles';

export type Problem = ThemeIssue;
export type PackSummary = ThemeListItem;
export type Resolved = ResolvedPack;
export type PackDetail = ThemeDetail;
/** POST /api/next/themes/validate */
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
 * shortcut: ConclaveClient has no zip call yet; move import/export there when one is added.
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
export const packFile = (id: string, path: string, rev: string): Promise<Blob> => api().themeFile(id, path, rev);

// ---- the engine's runtime (lib/next/theme) --------------------------------

/** Show a draft over the running app without saving (colours, fonts, motion, slots); null reverts. */
export { previewPack } from '@/lib/next/theme/runtime';

/** The engine's load error of the active pack, for the fallback line (§4.5). */
export function usePackError(): { id: string; message: string; fallback: string } | null {
  return useThemeStore((s) => s.error);
}

// ---- the choice -----------------------------------------------------------

/** Built-ins in picker order (§4.1), named as the packs name them. */
export const BUILTINS: Record<string, string> = { magenta: 'Purple Magenta', black: 'Classic Black', dusk: 'Dusk', orbit: 'Orbit', bindery: 'Paper', cyanotype: 'Sea', persimmon: 'Ember', lichen: 'Lichen', adaptive: 'Adaptive' };
export const BUILTIN_IDS: readonly string[] = Object.keys(BUILTINS);
/** A hub without the theme routes still has the palettes: the list they would answer, minus Adaptive (that one is the toggle there). */
export const OFFLINE_LIST: PackSummary[] = BUILTIN_IDS.filter((id) => id !== 'adaptive').map((id) => ({ id, name: BUILTINS[id]!, builtin: true, rev: 'css', size: 0, files: 1, valid: true }));

/** The pack in use: next.pack, else next.theme (§4.1 Prefs). */
export function useActivePack(): string {
  return useUi((s) => s.next.pack ?? s.next.theme);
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
  // a hub without the routes refuses pack
  const palette = theme as NextPalette; // checked against BUILTIN_IDS above
  const p: Partial<NextPrefs> = list === OFFLINE_LIST ? { theme: palette } : { theme: palette, pack: id };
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
