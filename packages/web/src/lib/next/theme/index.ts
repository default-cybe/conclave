/** Theme packs of the Next look (r8 DESIGN.md 4). Import from here. */
export { Icon, registerIcon, builtinIconIds } from './Icon';
export { registerAction, actionOf, allActions, useSlot, useOverflow, SlotActions, type ActionDef, type SlotCtx, type SlotName } from './slots';
export { useThemeStore, shownPack, type ThemeState } from './store';

// last: the *.actions.ts files import this module back, so the registry and the icon map must exist first
import './actions';
