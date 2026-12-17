/**
 * Keeps <html> in step with the Next look, mounted once in Shell:
 * data-look="next", data-next-theme=<palette>, data-next-adaptive and
 * data-mode=<mode> (Adaptive accent). Polarity stays Classic's data-theme.
 * Without the hub's grant every attribute is removed, so Classic's DOM and
 * CSS are exactly as before. Layout effect: the switch's view transition
 * (switch.tsx) needs the attributes in the same commit.
 */
import { useEffect, useLayoutEffect } from 'react';
import { useHub } from '@/store/store';
import { useUi } from '@/store/ui';
import { useCurrentMode } from '@/features/home/ModeSwitch';
import { hydrateNext, useNext, useNextAllowed } from './prefs';
import { NextAnnouncer } from './switch';
import { registerNextEvent } from './events';
import { applyPack, forgetPack, loadList, selectPack } from './theme/runtime';
import { shownPack, useThemeStore } from './theme/store';

export function NextRoot() {
  const me = useHub((s) => s.me);
  useEffect(() => hydrateNext(me), [me]);
  const allowed = useNextAllowed();
  const next = useNext();
  const { theme, adaptive, pack } = useUi((s) => s.next);
  const mode = useCurrentMode();
  const packAdaptive = useThemeStore((s) => shownPack(s)?.behavior?.adaptiveAccent === true);
  // the theme pack (theme/runtime.ts): loaded while Next is on, every trace removed when it is off
  useEffect(() => {
    if (!next) return applyPack(null);
    void selectPack(pack, theme);
    void loadList();
    return registerNextEvent('themes.updated', (e) => {
      void loadList();
      const ids = (e.ids as string[] | undefined) ?? [];
      const chain = useThemeStore.getState().active?.chain ?? [pack || theme];
      if (ids.some((id) => chain.includes(id) || id === (pack || theme))) {
        ids.forEach(forgetPack);
        void selectPack(pack, theme);
      }
    });
  }, [next, pack, theme]);
  useLayoutEffect(() => {
    const d = document.documentElement.dataset;
    if (next) {
      d.look = 'next';
      d.nextTheme = theme;
      d.mode = mode;
      if (adaptive || packAdaptive) d.nextAdaptive = '';
      else delete d.nextAdaptive;
    } else {
      delete d.look;
      delete d.nextTheme;
      delete d.nextAdaptive;
      delete d.mode;
    }
  }, [next, theme, adaptive, packAdaptive, mode]);
  return allowed ? <NextAnnouncer /> : null;
}
