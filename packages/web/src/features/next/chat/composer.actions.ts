/**
 * Composer actions of the Next look (r8 DESIGN.md 4.6, calm area). They sit in
 * composer.live by default (Preview, Open in Canvas over the card while a Code
 * session has them); a pack may move them, e.g. into the + menu (THEMES.md).
 * Design direction is in + for Code sessions; it opens the composer's own
 * panel through a window event, so the action has no composer state.
 */
import { navigate } from 'wouter/use-browser-location';
import { api } from '@/lib/api';
import { useHub } from '@/store/store';
import { registerAction, type SlotCtx } from '@/lib/next/theme';
import { modeOn } from '@conclave/core/client';
import { modeOf } from '@/features/home/start';
import { togglePreview } from '@/features/preview/PreviewPane';
import { sessionCanvasHref } from '@/features/canvas/model';

/** The composer listens for this to open a panel of its own (Design direction). */
export const COMPOSER_EVENT = 'conclave:composer-action';

const inCode = (c: SlotCtx) => c.surface === 'code' && !!c.sessionId;

registerAction({ id: 'preview', label: 'Preview', icon: 'monitor', home: 'composer.live', when: inCode, run: (c) => c.sessionId && togglePreview(c.sessionId) });

registerAction({
  id: 'canvas.open',
  label: 'Open in Canvas',
  icon: 'workflow',
  home: 'composer.live',
  when: (c) => inCode(c) && modeOn(useHub.getState().me?.preferences, 'canvas'),
  run: (c) => {
    const s = c.sessionId && useHub.getState().sessions[c.sessionId];
    if (!s) return;
    void api()
      .flows(s.id)
      .catch(() => [])
      .then((l) => navigate(sessionCanvasHref(s, l)));
  },
});

registerAction({
  id: 'design.direction',
  label: 'Design direction…',
  icon: 'pen-tool',
  home: 'composer.plus',
  // Code only, not Security (as the + menu was before slots)
  when: (c) => {
    const s = c.sessionId && useHub.getState().sessions[c.sessionId];
    return !!s && s.kind !== 'chat' && modeOf(s) === 'code';
  },
  run: (c) => window.dispatchEvent(new CustomEvent(COMPOSER_EVENT, { detail: { id: 'design.direction', sessionId: c.sessionId } })),
});
