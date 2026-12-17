/**
 * Who gets the Next look, and its prefs. The hub decides: /api/me says
 * next: true only to the owner of a hub with ui.next (server scope.ts
 * nextOn). Everyone else gets nothing new, not even a flash before paint.
 *
 * Prefs live in useUi().next, mirrored to localStorage conclave.next with
 * the sign in they belong to (the grant, read by public/theme.js before
 * paint) and to the hub (PATCH /api/me next) so every device follows.
 */
import { NEXT_DEFAULTS, type NextPrefs } from '@conclave/core/client/people';
import { api, loadConnection, tokenTag, type Connection } from '@/lib/api';
import { useHub } from '@/store/store';
import { NEXT_KEY, useUi } from '@/store/ui';

/** The sign in a grant belongs to: the hub and a tag of the token. public/theme.js computes the same. */
export const grantOf = (c: Pick<Connection, 'baseUrl' | 'token'> | null): string => (c ? `${c.baseUrl}|${tokenTag(c.token)}` : '');

/** The hub opened the Next look to this person. Never useIsOwner: that is true while me is still loading. */
export const useNextAllowed = (): boolean => useHub((s) => s.me?.next === true);

/** The Next look is on: allowed, and switched on. Every Next component returns null without it. */
export function useNext(): boolean {
  const allowed = useNextAllowed();
  const look = useUi((s) => s.next.look);
  return allowed && look === 'next';
}

/** useNext outside React. */
export const nextOnNow = (): boolean => useHub.getState().me?.next === true && useUi.getState().next.look === 'next';

let timer: ReturnType<typeof setTimeout> | undefined;
let pending: Partial<NextPrefs> = {};

/** Change Next prefs here at once, and on the hub 400 ms later (one PATCH for a burst). */
export function setNext(p: Partial<NextPrefs>): Promise<void> {
  useUi.setState((s) => ({ next: { ...s.next, ...p } }));
  pending = { ...pending, ...p };
  clearTimeout(timer);
  return new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      const body = pending;
      pending = {};
      api().request('PATCH', '/api/me', { next: body }).then(() => resolve(), reject);
    }, 400);
  });
}

/** The prefs and their setter, as one hook. */
export function useNextPrefs(): NextPrefs & { set: (p: Partial<NextPrefs>) => Promise<void> } {
  return { ...useUi((s) => s.next), set: setNext };
}

/** The hub's answer last applied: undefined without the grant, null with the grant but no prefs. */
let seen: NextPrefs | null | undefined | 'none' = 'none';

/** /api/me came back: keep the grant and the hub's prefs, or drop both. */
export function hydrateNext(me: { next?: true; preferences?: { next?: NextPrefs } } | undefined): void {
  if (!me) return;
  const hub = me.next === true ? (me.preferences?.next ?? null) : undefined;
  // a local copy of me (a pin, split view, modes) keeps the boot's preferences.next: never put that stale look back
  if (hub === seen) return;
  seen = hub;
  if (hub === undefined) return dropNextGrant();
  const prefs = { ...NEXT_DEFAULTS, ...hub, ...pending };
  try {
    localStorage.setItem(NEXT_KEY, JSON.stringify({ grant: grantOf(loadConnection()), ...prefs }));
  } catch {
    /* private mode */
  }
  useUi.setState({ next: prefs });
}

/** Forget the Next look on this browser: another sign in, sign out, or the hub took it back. */
export function dropNextGrant(): void {
  try {
    localStorage.removeItem(NEXT_KEY);
  } catch {
    /* private mode */
  }
  useUi.setState({ next: { ...NEXT_DEFAULTS } });
}
