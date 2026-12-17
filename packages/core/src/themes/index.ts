/** Theme packs of the Next look (r8 DESIGN.md 4). */
import { ACTIONS, OVERFLOW_HOME, PHONE_DEFAULTS, SLOT_DEFAULTS, SLOT_KIND, SLOT_NAMES, SLOT_SURFACE, WIDGETS, ESSENTIAL } from './slots';
import { BUILTIN_EASINGS, BUILTIN_FAMILIES, BUILTIN_KEYFRAMES } from './validate';
import { FONT_ROLES, MOTION_ELEMENTS, PALETTE_KEYS, TYPE_ROLES } from './types';

export * from './types';
export { BUILTIN_IDS, BUILTIN_PACKS, builtinPack } from './builtin/index';
export { validateTheme, validateResolved, THEME_SCHEMA } from './validate';
export { resolvePack, merge, qualify, unqualify, nearestBuiltin, ROOT_PACK } from './resolve';
export { toHex, nativeColors, contrast } from './color';
export { CAPS, checkCss, checkSvg, mimeOf, safePath } from './content';

/** Icon ids <Icon> draws without a pack (web lib/next/theme/Icon.tsx keeps the same list; a test checks). */
export const ICON_IDS = [
  'arrow-up', 'arrow-up-right', 'book-open', 'bot', 'briefcase', 'calendar-clock', 'calendar-days', 'chart-no-axes-column', 'check', 'chevron-down', 'chevron-right', 'clock', 'code',
  'corner-down-right', 'ellipsis', 'external-link', 'file-code-2', 'file-text', 'flask-conical', 'folder', 'folder-input', 'folder-minus', 'folder-plus', 'history', 'house', 'inbox',
  'laptop', 'message-circle-question', 'mic', 'monitor', 'moon', 'more-horizontal', 'palette', 'panel-right', 'pen-tool', 'plus', 'rotate-cw', 'sailboat', 'search', 'send', 'settings-2',
  'shield', 'shield-alert', 'shield-check', 'shield-half', 'sliders-horizontal', 'square-pen', 'star', 'sticky-note', 'sun', 'workflow', 'wrench', 'x',
];

/** GET /api/next/themes/reference: what a pack author can name. THEMES.md's tables come from this. */
export function themeReference() {
  return {
    schema: 1,
    slots: SLOT_NAMES.map((name) => ({ name, kind: SLOT_KIND[name], surface: SLOT_SURFACE[name], default: SLOT_DEFAULTS[name], phoneDefault: PHONE_DEFAULTS[name] })),
    actions: Object.entries(ACTIONS).map(([id, label]) => ({ id, label })),
    widgets: Object.entries(WIDGETS).map(([id, surfaces]) => ({ id, surfaces })),
    essentials: ESSENTIAL,
    overflow: OVERFLOW_HOME,
    icons: ICON_IDS,
    keyframes: BUILTIN_KEYFRAMES,
    easings: BUILTIN_EASINGS,
    families: BUILTIN_FAMILIES,
    colors: PALETTE_KEYS,
    fontRoles: FONT_ROLES,
    typeRoles: TYPE_ROLES,
    motion: MOTION_ELEMENTS,
  };
}
