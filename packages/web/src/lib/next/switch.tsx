/**
 * The look switch (r7 DESIGN §6.4). Classic morphs into Next row by row: the
 * live DOM stays mounted (no remount of transcript or composer, drafts and
 * scroll stay); every side panel chat row both looks draw (matched by its
 * link) travels from its old box to its new one, rows with no match fade in,
 * and the reading surface grows its margin and corners. Off runs the same
 * the other way. Reduced motion, or no Web Animations: an instant swap.
 *
 * Only the private toggle in Settings > Appearance opens the dialog; nothing
 * calls it on load or on update.
 */
import { useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import type { NextPrefs } from '@conclave/core/client/people';
import { api } from '@/lib/api';
import { useUi } from '@/store/ui';
import { reducedNow } from '@/components/motion/useReducedMotion';
import { Dialog } from '@/components/ui/Overlay';
import { Button } from '@/components/ui/Button';
import { Mark } from '@/components/brand/Mark';
import { sceneUrl } from '@/features/next/art/scene';
import { setNext } from './prefs';
import { shownPack, useThemeStore } from './theme/store';

// the screen reader line after a switch; no toast
let said = '';
const sayers = new Set<() => void>();
const say = (s: string) => {
  said = s;
  sayers.forEach((f) => f());
};
/** The polite live region NextRoot mounts for the owner. */
export function NextAnnouncer() {
  const text = useSyncExternalStore(
    (f) => (sayers.add(f), () => void sayers.delete(f)),
    () => said,
  );
  return (
    <div className="sr-only" aria-live="polite">
      {text}
    </div>
  );
}

const EASE = 'cubic-bezier(0.2, 0, 0, 1)'; // --nx-emph
const EASES: Record<string, string> = { out: 'cubic-bezier(0.2, 0.7, 0.2, 1)', standard: 'cubic-bezier(0.4, 0, 0.2, 1)', emphasis: EASE, linear: 'linear' };

/** The theme pack's nextgen.switch motion: duration and easing, or null for an instant swap. */
export function switchMotion(): { duration: number; easing: string } | null {
  const p = shownPack(useThemeStore.getState());
  const u = p?.motion?.use?.['nextgen.switch'];
  if (u === 'none') return null;
  const easing = (u?.easing && (p?.motion?.easing?.[u.easing] ?? EASES[u.easing])) || EASE;
  return { duration: u?.duration ?? 360, easing };
}
const ROWS_MAX = 24;

/** Side panel chat rows by their link: both looks render the same /s/<id> hrefs. */
function rowBoxes(): Map<string, { el: HTMLElement; box: DOMRect }> {
  const out = new Map<string, { el: HTMLElement; box: DOMRect }>();
  for (const el of document.querySelectorAll<HTMLElement>('aside[aria-label="Sidebar"] a[href^="/s/"]')) {
    const href = el.getAttribute('href')!;
    const box = el.getBoundingClientRect();
    if (!out.has(href) && box.height > 0) out.set(href, { el, box });
  }
  return out;
}
const sheet = () => document.querySelector<HTMLElement>('aside[aria-label="Sidebar"] + div');
const frame = (c: CSSStyleDeclaration) => ({ marginTop: c.marginTop, marginRight: c.marginRight, marginBottom: c.marginBottom, marginLeft: c.marginLeft, borderRadius: c.borderTopLeftRadius });

/**
 * Run a look change. 'next-on'/'next-off' is the row morph (360 ms, 12 ms
 * stagger over at most 24 rows); 'palette' changes at once and next.css eases
 * the page, rail and sheet colours over 500 ms.
 */
export function morph(kind: 'next-on' | 'next-off' | 'palette', change: () => void): Promise<void> {
  const m = switchMotion();
  if (kind === 'palette' || !m || reducedNow() || typeof Element.prototype.animate !== 'function') {
    flushSync(change);
    return Promise.resolve();
  }
  const before = rowBoxes();
  const s0 = sheet();
  const sheetFrom = s0 && frame(getComputedStyle(s0));
  flushSync(change);
  const root = document.documentElement;
  root.dataset.nxMorph = '';
  const runs: Animation[] = [];
  let i = 0;
  for (const [href, { el, box }] of rowBoxes()) {
    if (i >= ROWS_MAX) break;
    const old = before.get(href);
    const delay = i++ * 12;
    if (old) {
      const dx = old.box.left - box.left;
      const dy = old.box.top - box.top;
      runs.push(el.animate([{ transform: `translate(${dx}px, ${dy}px)`, opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: m.duration, delay, easing: m.easing, fill: 'backwards' }));
    } else runs.push(el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: Math.round(m.duration * 0.55), delay, easing: m.easing, fill: 'backwards' }));
  }
  const s1 = sheet();
  if (s1 && sheetFrom) {
    runs.push(s1.animate([sheetFrom, frame(getComputedStyle(s1))], { duration: m.duration, easing: m.easing }));
  }
  return Promise.allSettled(runs.map((a) => a.finished)).then(() => {
    delete root.dataset.nxMorph;
  });
}

/** Switch the look: save first (a failed save leaves the look as it is and throws), then morph. */
export async function switchLook(look: NextPrefs['look']): Promise<void> {
  await api().request('PATCH', '/api/me', { next: { look } });
  await morph(look === 'next' ? 'next-on' : 'next-off', () => useUi.setState((s) => ({ next: { ...s.next, look } })));
  say(look === 'next' ? 'Next look on' : 'Next look off');
}

/** A palette or Adaptive change: shown at once (next.css eases the big fields), then saved. */
export function setPalette(p: Partial<Pick<NextPrefs, 'theme' | 'adaptive'>>): Promise<void> {
  void morph('palette', () => useUi.setState((s) => ({ next: { ...s.next, ...p } })));
  return setNext(p);
}

/**
 * "Go next gen": the one moment the switch is explained. Conclave's own mark,
 * then a split preview: Classic's three neutral lines (left) and Home's lake
 * (right), drawn, no screenshot.
 */
export function GoNextGenDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const go = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await api().request('PATCH', '/api/me', { next: { look: 'next' } });
    } catch {
      setBusy(false);
      setFailed(true);
      return;
    }
    onClose();
    setBusy(false);
    // the dialog leaves on its own 120 ms fade first, so the morph starts on a clean screen
    setTimeout(() => {
      void morph('next-on', () => useUi.setState((s) => ({ next: { ...s.next, look: 'next' } }))).then(() => say('Next look on'));
    }, reducedNow() ? 0 : 130);
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Next look"
      width={392}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Not now
          </Button>
          <Button variant="solid" busy={busy} onClick={go}>
            {failed ? 'Retry' : 'Go next gen'}
          </Button>
        </>
      }
    >
      <div className="nx-go-mark">
        <Mark size={48} />
      </div>
      <div className="nx-preview" aria-hidden>
        <div className="nx-preview-half" data-side="classic">
          <i />
          <i />
          <i />
        </div>
        <div className="nx-preview-half" data-side="next">
          <img src={sceneUrl('swatch', 'dusk', document.documentElement.dataset.theme === 'dark')} alt="" />
        </div>
      </div>
      <p className="mt-3 text-[13.5px] text-fg-2 [text-wrap:pretty]">
        A new side panel with folders for chats from any project, themes, and quicker motion. Your chats and drafts stay where they are.
      </p>
      {failed && <p className="mt-2 text-[13px] text-fault">Could not save the switch. Classic stays on.</p>}
    </Dialog>
  );
}
