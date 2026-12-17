/** The built-in packs (r8 DESIGN.md 4.1), read-only, in picker order. Ids are the palette ids, so saved prefs keep working. */
import type { ThemePack } from '../types';
import magenta from './magenta/theme.json';
import black from './black/theme.json';
import dusk from './dusk/theme.json';
import orbit from './orbit/theme.json';
import bindery from './bindery/theme.json';
import cyanotype from './cyanotype/theme.json';
import persimmon from './persimmon/theme.json';
import lichen from './lichen/theme.json';
import adaptive from './adaptive/theme.json';

export const BUILTIN_PACKS: readonly ThemePack[] = [magenta, black, dusk, orbit, bindery, cyanotype, persimmon, lichen, adaptive] as unknown as ThemePack[];
export const BUILTIN_IDS: readonly string[] = BUILTIN_PACKS.map((p) => p.id);
export const builtinPack = (id: string): ThemePack | undefined => BUILTIN_PACKS.find((p) => p.id === id);
