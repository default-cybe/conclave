/**
 * Layout slots on the web (r8 DESIGN.md 4.6). A surface asks useSlot for the
 * ordered ids of a slot, renders its own widgets from a local map and hands
 * any other id to <SlotActions>. Actions register from *.actions.ts files
 * (loaded by ./actions.ts), so no area edits a shared list. The placement
 * rules (defaults, moves, essentials) are core themes/slots.ts placeAll.
 */
import { useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { OVERFLOW_HOME, SLOT_SURFACE, overflowOf, placeAll, type SlotContext, type SlotName } from '@conclave/core/themes/slots';
import { Icon } from './Icon';
import { shownPack, useThemeStore } from './store';

export type { SlotName } from '@conclave/core/themes/slots';

export interface SlotCtx extends SlotContext {
  sessionId?: string;
  running?: boolean;
}

export interface ActionDef {
  id: string;
  label: string;
  /** An <Icon> id. */
  icon: string;
  run(ctx: SlotCtx): void;
  /** Applies here (e.g. touch only, code only); default yes. */
  when?(ctx: SlotCtx): boolean;
  /** Where it shows when no slot holds it; default the overflow of its surface. */
  home?: SlotName;
}

const actions = new Map<string, ActionDef>();
const listeners = new Set<() => void>();
let version = 0;
const bump = () => {
  version++;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Register (or replace) an action; returns the unregister. Call at module load. */
export function registerAction(def: ActionDef): () => void {
  actions.set(def.id, def);
  bump();
  return () => {
    if (actions.get(def.id) === def) actions.delete(def.id);
    bump();
  };
}

export const actionOf = (id: string): ActionDef | undefined => actions.get(id);
export const allActions = (): ActionDef[] => [...actions.values()];

const knownIn = (ctx: SlotCtx) => (id: string) => {
  const a = actions.get(id);
  if (a) return a.when ? a.when(ctx) : true;
  return id.startsWith('page:'); // page actions resolve in the side panel's own map
};

function usePlaced(ctx: SlotCtx) {
  const v = useSyncExternalStore(subscribe, () => version);
  const slots = useThemeStore((s) => shownPack(s)?.slots);
  const { surface, phone, running, sessionId } = ctx;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => placeAll(slots, ctx, knownIn(ctx)), [slots, v, surface, phone, running, sessionId]);
}

/** Ordered ids for this slot: the pack's list or the default, minus what does not apply here, essentials added. */
export function useSlot(slot: SlotName, ctx: SlotCtx): string[] {
  return usePlaced(ctx)[slot];
}

/** Actions whose home is this slot and that no slot holds: list them in that menu so nothing is unreachable. */
export function useOverflow(home: SlotName, ctx: SlotCtx): ActionDef[] {
  const placed = usePlaced(ctx);
  const cands = allActions()
    .filter((a) => !a.when || a.when(ctx))
    .map((a) => ({ id: a.id, home: a.home ?? OVERFLOW_HOME[SLOT_SURFACE[home]] }));
  return overflowOf(placed, cands, home).map((id) => actions.get(id)!);
}

/** The generic renderer for action ids in a slot: icon buttons in a bar, rows in a menu. Widget ids render nothing here. */
export function SlotActions({ slot, ctx, as, ids, itemClass }: { slot: SlotName; ctx: SlotCtx; as: 'bar' | 'menu'; ids?: string[]; itemClass?: string }): ReactNode {
  const all = useSlot(slot, ctx);
  const list = (ids ?? all).map((id) => actions.get(id)).filter((a): a is ActionDef => !!a);
  return list.map((a) =>
    as === 'bar' ? (
      <button key={a.id} type="button" className={itemClass ?? 'nx-slot-btn nx-press'} aria-label={a.label} title={a.label} onClick={() => a.run(ctx)}>
        <Icon name={a.icon} />
      </button>
    ) : (
      <button key={a.id} type="button" role="menuitem" className={itemClass ?? 'nx-slot-row'} onClick={() => a.run(ctx)}>
        <Icon name={a.icon} />
        <span>{a.label}</span>
      </button>
    ),
  );
}
