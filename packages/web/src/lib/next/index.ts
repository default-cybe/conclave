/**
 * The Next look: the owner's own UI behind a private switch (r5 DESIGN.md,
 * FOUNDATION.md). Import Next code from here; NextRoot comes from ./root
 * (Shell only) so ModeSwitch can import this file without a cycle.
 */
import type { ReactNode } from 'react';
import { api } from '@/lib/api';
import { attempt } from '@/store/store';
import { useNext } from './prefs';

export { grantOf, hydrateNext, dropNextGrant, nextOnNow, setNext, useNext, useNextAllowed, useNextPrefs } from './prefs';
export { registerSlot, Slot } from './slots';
export { registerNextEvent } from './events';
export { GoNextGenDialog, morph, setPalette, switchLook } from './switch';
export { NEXT_PALETTES, type NextPalette, type NextPet, type NextPrefs } from '@conclave/core/client/people';

/** Children only while the Next look is on; otherwise fallback (a Next-only route passes Classic's not-found). */
export function NextOnly({ children, fallback = null }: { children: ReactNode; fallback?: ReactNode }) {
  return useNext() ? children : fallback;
}

let homeId: string | undefined;
/** Assistant is one chat under Next: open the home thread, at once once its id is known, and refresh it behind. */
export async function openAssistantChat(navigate: (to: string) => void) {
  if (homeId) navigate(`/s/${homeId}`);
  const home = await attempt(() => api().assistantHome());
  if (home && home.id !== homeId) {
    homeId = home.id;
    navigate(`/s/${home.id}`);
  }
}
