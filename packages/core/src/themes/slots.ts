/**
 * Layout slots of the Next look (r8 DESIGN.md 4.6): every bar and menu is a
 * named slot holding an ordered list of ids. A theme pack may reorder, hide
 * or move ids; what it does not list keeps these defaults. Shared by the web
 * (lib/next/theme/slots.tsx), the hub (/api/next/themes/reference) and tests.
 *
 * Two kinds of id: a widget is a control owned by one surface (the model
 * chip, the usage line) and may only move between the slots of that surface;
 * an action is a registered command and may go anywhere. Nothing becomes
 * unreachable: essentials come back to their slot, and an action placed
 * nowhere shows in its overflow home (resolved on the web, where actions
 * are registered).
 */

export const SLOT_NAMES = [
  'composer.upper',
  'composer.card.left',
  'composer.card.right',
  'composer.bottom.left',
  'composer.bottom.right',
  'composer.plus',
  'composer.live',
  'topbar',
  'topbar.menu',
  'sidepanel.sections',
  'sidepanel.nav',
  'sidepanel.more',
  'sidepanel.collections',
  'sidepanel.footer',
  'rightpanel.tabs',
  'message.actions',
  'message.more',
  'turn.actions',
  'home.sections',
  'home.header',
  'home.more',
] as const;
export type SlotName = (typeof SLOT_NAMES)[number];

export type Surface = 'composer' | 'topbar' | 'side' | 'panel' | 'message' | 'home';
export type SlotKind = 'bar' | 'menu' | 'list' | 'tabs';

export const SLOT_SURFACE: Record<SlotName, Surface> = Object.fromEntries(
  SLOT_NAMES.map((s) => [s, s.startsWith('composer.') ? 'composer' : s.startsWith('topbar') ? 'topbar' : s.startsWith('sidepanel.') ? 'side' : s === 'rightpanel.tabs' ? 'panel' : s.startsWith('home.') ? 'home' : 'message']),
) as Record<SlotName, Surface>;

export const SLOT_KIND: Record<SlotName, SlotKind> = {
  'composer.upper': 'bar',
  'composer.card.left': 'bar',
  'composer.card.right': 'bar',
  'composer.bottom.left': 'bar',
  'composer.bottom.right': 'bar',
  'composer.plus': 'menu',
  'composer.live': 'bar',
  topbar: 'bar',
  'topbar.menu': 'menu',
  'sidepanel.sections': 'list',
  'sidepanel.nav': 'list',
  'sidepanel.more': 'menu',
  'sidepanel.collections': 'list',
  'sidepanel.footer': 'bar',
  'rightpanel.tabs': 'tabs',
  'message.actions': 'bar',
  'message.more': 'menu',
  'turn.actions': 'bar',
  'home.sections': 'list',
  'home.header': 'bar',
  'home.more': 'menu',
};

/** Default lists (desktop). PHONE_DEFAULTS overrides a few on a phone. */
export const SLOT_DEFAULTS: Record<SlotName, readonly string[]> = {
  'composer.upper': ['scope'],
  'composer.card.left': ['plus', 'model'],
  'composer.card.right': ['steer', 'mic', 'send'],
  'composer.bottom.left': ['edits', 'usage', 'context'],
  'composer.bottom.right': ['aside', 'talk', 'lane', 'jurors', 'debaters', 'loop', 'grant', 'folder', 'options'],
  'composer.plus': ['attach.files', 'attach.photos', 'attach.camera', 'attach.device', 'design.direction'],
  'composer.live': ['preview', 'canvas.open'],
  topbar: ['title', 'status', 'menu', 'panel.toggle'],
  'topbar.menu': ['folder.move', 'pet.toggle'],
  'sidepanel.sections': ['brand', 'modes', 'nav', 'collections', 'chats', 'footer'],
  'sidepanel.nav': ['new', 'search', 'home', 'agents', 'inbox', 'mode.pages', 'more'],
  'sidepanel.more': ['page:/meetings', 'page:/extensions', 'more.pages'],
  'sidepanel.collections': ['madeby', 'folders'],
  'sidepanel.footer': ['account', 'theme', 'devices', 'pet'],
  'rightpanel.tabs': ['artifact', 'details', 'files', 'findings'],
  'message.actions': ['msg.copy', 'msg.retry', 'msg.branch', 'msg.ask', 'msg.more'],
  'message.more': ['msg.retry.with', 'msg.continue', 'msg.send.friend'],
  'turn.actions': ['turn.copy', 'turn.ask', 'turn.fork', 'turn.rewind'],
  'home.sections': ['header', 'composer', 'requests', 'pins', 'setup'],
  'home.header': ['greeting', 'devices'],
  'home.more': ['pickup.open', 'home.customize', 'lake.toggle'],
};
export const PHONE_DEFAULTS: Partial<Record<SlotName, readonly string[]>> = {
  'message.actions': ['msg.copy', 'msg.retry', 'msg.more'],
};

/** Widgets: id to the surfaces it may sit in. Everything else is an action (or page:/..., panel:...). */
export const WIDGETS: Record<string, readonly Surface[]> = Object.fromEntries([
  ...['scope', 'folder.chip', 'mode.chip', 'plus', 'model', 'steer', 'mic', 'send', 'edits', 'usage', 'context', 'aside', 'talk', 'lane', 'jurors', 'debaters', 'loop', 'grant', 'folder', 'options'].map((w) => [w, ['composer']]),
  ...['title', 'status', 'menu', 'panel.toggle'].map((w) => [w, ['topbar']]),
  ...['brand', 'modes', 'nav', 'collections', 'chats', 'footer', 'account', 'theme', 'pet', 'madeby', 'folders', 'mode.pages', 'more', 'more.pages'].map((w) => [w, ['side']]),
  ['devices', ['side', 'home']],
  ...['artifact', 'details', 'files', 'findings'].map((w) => [w, ['panel']]),
  ...['header', 'composer', 'requests', 'pins', 'setup', 'lake', 'resume', 'pickup', 'greeting', 'privacy'].map((w) => [w, ['home']]),
  ['msg.more', ['message']],
]);

/** Actions the build registers (web *.actions.ts), with their labels: for /reference and the validator's "unknown id" warning. */
export const ACTIONS: Record<string, string> = {
  'attach.files': 'Add files', 'attach.photos': 'Photos', 'attach.camera': 'Camera', 'attach.device': 'From a device…', 'design.direction': 'Design direction',
  preview: 'Preview', 'canvas.open': 'Open in Canvas', new: 'New chat', search: 'Search', home: 'Home', agents: 'Agents', inbox: 'Inbox', assistant: 'Assistant',
  'folder.move': 'Move to folder', 'pet.toggle': 'Pet', 'themes.open': 'Themes…', 'theme.toggle': 'Light or dark', 'pickup.open': 'Pick up where you left off',
  'home.customize': 'Customize Home', 'lake.toggle': 'Show the lake',
  'msg.copy': 'Copy', 'msg.retry': 'Retry', 'msg.branch': 'Branch', 'msg.ask': 'Ask about this', 'msg.retry.with': 'Retry with…', 'msg.continue': 'Continue', 'msg.send.friend': 'Send to a friend',
  'turn.copy': 'Copy turn', 'turn.ask': 'Ask about this turn', 'turn.fork': 'Fork from here', 'turn.rewind': 'Rewind to here',
};

/** Ids that must stay visible: a pack that drops them gets them back here (with a warning from the validator). */
export const ESSENTIAL: ReadonlyArray<{ id: string; slot: SlotName; at: 'start' | 'end'; codeOnly?: boolean }> = [
  { id: 'send', slot: 'composer.card.right', at: 'end' },
  { id: 'edits', slot: 'composer.bottom.left', at: 'start', codeOnly: true },
  { id: 'more', slot: 'sidepanel.nav', at: 'end' },
  { id: 'chats', slot: 'sidepanel.sections', at: 'end' },
  { id: 'menu', slot: 'topbar', at: 'end' },
  { id: 'msg.more', slot: 'message.actions', at: 'end' },
  { id: 'details', slot: 'rightpanel.tabs', at: 'start' },
];

/** Where an action placed nowhere shows up, per surface (the "home" of ActionDef). */
export const OVERFLOW_HOME: Record<Surface, SlotName> = {
  composer: 'composer.bottom.right', // rendered as Options > More actions
  topbar: 'topbar.menu',
  side: 'sidepanel.more',
  panel: 'rightpanel.tabs',
  message: 'message.more',
  home: 'home.more',
};

export const isSlotName = (s: string): s is SlotName => (SLOT_NAMES as readonly string[]).includes(s);

export const ACTION_ID = /^([a-z][a-z0-9.-]{0,47}|page:\/[a-z0-9/_-]{0,63}|panel:[a-z][a-z0-9-]{0,31})$/;

export interface SlotContext {
  /** chat, code, home, side, panel or message: code turns the edits essential on. */
  surface: 'chat' | 'code' | 'home' | 'side' | 'panel' | 'message';
  phone: boolean;
}

/** May this id sit in this slot at all? Widgets only on their surface; panel:<id> only in the right panel or Home. */
export function fitsSlot(id: string, slot: SlotName): boolean {
  const w = WIDGETS[id];
  if (w) return w.includes(SLOT_SURFACE[slot]);
  if (id.startsWith('panel:')) return slot === 'rightpanel.tabs' || slot === 'home.sections';
  return ACTION_ID.test(id);
}

export const defaultsFor = (slot: SlotName, phone: boolean): readonly string[] => (phone && PHONE_DEFAULTS[slot]) || SLOT_DEFAULTS[slot];

/**
 * Every slot's ids for one context: the pack's list where it gave one, else
 * the default; ids that do not fit their slot dropped; an id listed in two
 * slots kept once (a slot the pack listed beats a default one, then slot
 * order); essentials put back where nothing else holds them.
 * `known(id)` says whether an action exists and applies here (its when());
 * widgets are always known. Pure, so web, native and tests agree.
 */
export function placeAll(packSlots: Partial<Record<string, readonly string[]>> | undefined, ctx: SlotContext, known: (id: string) => boolean = () => true): Record<SlotName, string[]> {
  const listed = (s: SlotName) => !!packSlots && Array.isArray(packSlots[s]);
  const order = [...SLOT_NAMES].sort((a, b) => Number(listed(b)) - Number(listed(a)));
  const seen = new Set<string>();
  const out = {} as Record<SlotName, string[]>;
  for (const s of order) {
    const src = listed(s) ? packSlots![s]! : defaultsFor(s, ctx.phone);
    out[s] = [];
    for (const id of src) {
      if (typeof id !== 'string' || seen.has(id) || !fitsSlot(id, s)) continue;
      seen.add(id);
      if (WIDGETS[id] || id.startsWith('panel:') || known(id)) out[s].push(id);
    }
  }
  for (const e of ESSENTIAL) {
    if (seen.has(e.id) || (e.codeOnly && ctx.surface !== 'code')) continue;
    if (e.at === 'start') out[e.slot].unshift(e.id);
    else out[e.slot].push(e.id);
  }
  // the code-only essential leaves chat composers
  if (ctx.surface !== 'code') for (const s of SLOT_NAMES) if (SLOT_SURFACE[s] === 'composer') out[s] = out[s].filter((id) => id !== 'edits');
  return out;
}

/** Actions with this overflow home that no slot holds (so a menu can list them). */
export function overflowOf(placed: Record<SlotName, string[]>, candidates: ReadonlyArray<{ id: string; home: SlotName }>, home: SlotName): string[] {
  const all = new Set(Object.values(placed).flat());
  return candidates.filter((a) => a.home === home && !all.has(a.id)).map((a) => a.id);
}
