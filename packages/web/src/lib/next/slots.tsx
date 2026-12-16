/**
 * Mount points across Next areas, so no file is edited by two areas: an area
 * renders <Slot name="chat.header.history" .../> in its own file, and another
 * registers the component from its own file. A slot renders nothing unless
 * the Next look is on. Names: chat.menu.items, chat.header.history
 * (r5 DESIGN.md §13). Limits sit under the composer, not in a header slot.
 */
import { useSyncExternalStore, type ComponentType } from 'react';
import { useNext } from './prefs';

type Props = Record<string, unknown>;
const slots = new Map<string, ComponentType<Props>[]>();
const listeners = new Set<() => void>();
let version = 0;

/** Add a component to a slot; returns the unregister. Call at module load of the area's file. */
export function registerSlot<P extends Props>(name: string, C: ComponentType<P>): () => void {
  slots.set(name, [...(slots.get(name) ?? []), C as ComponentType<Props>]);
  version++;
  listeners.forEach((l) => l());
  return () => {
    slots.set(name, (slots.get(name) ?? []).filter((x) => x !== C));
    version++;
    listeners.forEach((l) => l());
  };
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** Every component registered under name, with the props given here. Nothing when Next is off. */
export function Slot({ name, ...props }: { name: string } & Props) {
  useSyncExternalStore(subscribe, () => version);
  const next = useNext();
  if (!next) return null;
  return (
    <>
      {(slots.get(name) ?? []).map((C, i) => (
        <C key={i} {...props} />
      ))}
    </>
  );
}
