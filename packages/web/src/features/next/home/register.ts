/** Next Home's slot (r7 DESIGN.md §1.2): EmptyConversation and PhoneHome render <Slot name="home.page" /> when useNextHome() is on. */
import { registerSlot } from '@/lib/next/slots';
import { useNext } from '@/lib/next/prefs';
import { shownPack, useThemeStore } from '@/lib/next/theme/store';
import { NextHome } from './NextHome';

registerSlot('home.page', NextHome);

/** The one switch: the Next look keeps Classic's Home unless the theme pack lays out its own Home (slots."home.sections"). */
export function useNextHome(): boolean {
  const next = useNext();
  const packHome = useThemeStore((s) => Array.isArray(shownPack(s)?.slots?.['home.sections']));
  return next && packHome;
}
