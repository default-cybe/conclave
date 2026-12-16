/**
 * Hub events only the Next look reads (chatfolders.updated, ...). The store's
 * event switch hands every event it has no case for to dispatchNextEvent, so
 * Next code subscribes here without touching store.ts. No imports: store.ts
 * loads this file, and lib/next loads the store.
 */
type Handler = (e: { type: string } & Record<string, unknown>) => void;

const handlers = new Map<string, Set<Handler>>();

/** Listen for one event type; returns the unsubscribe. */
export function registerNextEvent(type: string, fn: Handler): () => void {
  let set = handlers.get(type);
  if (!set) handlers.set(type, (set = new Set()));
  set.add(fn);
  return () => void set.delete(fn);
}

export function dispatchNextEvent(e: { type: string }): void {
  const set = handlers.get(e.type);
  if (set) for (const fn of set) fn(e as { type: string } & Record<string, unknown>);
}
