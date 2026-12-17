/**
 * The active theme pack of the Next look (r8 DESIGN.md 4.5). The resolved
 * pack comes from the hub (GET /api/next/themes/<pack>); runtime.ts writes it
 * onto <html>. Components read slots, icons and panels from here.
 */
import { create } from 'zustand';
import type { ResolvedPack, ThemeListItem } from '@conclave/core/themes/types';

export interface ThemeState {
  list: ThemeListItem[];
  /** The pack in use (prefs next.pack, else next.theme), resolved; null until loaded or when it failed. */
  active: ResolvedPack | null;
  /** A draft the editor previews over the active pack, unsaved. */
  draft: ResolvedPack | null;
  /** The pack the owner picked could not load: shown once in Settings > Themes. */
  error: { id: string; message: string; fallback: string } | null;
  /** The same as text lines (Settings > Themes reads the first). */
  errors: string[];
  /** Pack icon overrides: icon id to a data: URL. */
  icons: Record<string, string>;
  stroke: number;
}

export const useThemeStore = create<ThemeState>(() => ({ list: [], active: null, draft: null, error: null, errors: [], icons: {}, stroke: 1.75 }));

/** The name Settings > Themes looks for. */
export const usePackStore = useThemeStore;

/** What is on screen: the draft while previewing, else the active pack. */
export const shownPack = (s: ThemeState): ResolvedPack | null => s.draft ?? s.active;
