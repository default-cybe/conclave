/**
 * The look switch (r5 DESIGN.md §11.1). Classic morphs into Next with one
 * view transition: the live DOM stays mounted (no remount of transcript or
 * composer, drafts and scroll stay), a 2px accent seam walks from the old
 * rail edge to the new one while the new rail is uncovered behind it, and
 * the reading surface settles into its 12px corner. Off runs it backwards.
 * Reduced motion, or no View Transitions API: an instant swap.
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
import { setNext } from './prefs';

type VTDoc = Document & { startViewTransition?: (cb: () => void | Promise<void>) => { finished: Promise<void> } };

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

const railEdge = () => document.querySelector('aside[aria-label="Sidebar"]')?.getBoundingClientRect().right ?? 0;

/**
 * Run a DOM change inside a named view transition. kind 'next-on'/'next-off'
 * is the switch storyboard, 'palette' the 180 ms crossfade (next.css).
 */
export function morph(kind: 'next-on' | 'next-off' | 'palette', change: () => void): Promise<void> {
  const doc = document as VTDoc;
  if (!doc.startViewTransition || reducedNow()) {
    flushSync(change);
    return Promise.resolve();
  }
  const root = document.documentElement;
  root.dataset.vt = kind;
  let seam: HTMLDivElement | undefined;
  const from = railEdge();
  const vt = doc.startViewTransition(() => {
    flushSync(change);
    if (kind === 'palette') return;
    // with Settings open the seam would cut through the window: the rail wipe alone carries the change
    if (document.querySelector('[role="dialog"][aria-label="Settings"]')) return;
    // the seam exists only in the new state, so it is its own transition layer above both rails
    const to = railEdge();
    seam = document.createElement('div');
    seam.className = 'nx-seam';
    seam.setAttribute('aria-hidden', 'true');
    // phone or folded rail: travel 12px in from the leading edge
    const phoneish = to === 0 || Math.abs(from - to) < 1;
    seam.style.left = `${phoneish ? (kind === 'next-on' ? 12 : 0) : to}px`;
    root.style.setProperty('--nx-seam-dx', `${phoneish ? (kind === 'next-on' ? -12 : 12) : from - to}px`);
    document.body.append(seam);
  });
  return vt.finished.finally(() => {
    seam?.remove();
    delete root.dataset.vt;
    root.style.removeProperty('--nx-seam-dx');
  });
}

/** Switch the look: save first (a failed save leaves the look as it is and throws), then morph. */
export async function switchLook(look: NextPrefs['look']): Promise<void> {
  await api().request('PATCH', '/api/me', { next: { look } });
  await morph(look === 'next' ? 'next-on' : 'next-off', () => useUi.setState((s) => ({ next: { ...s.next, look } })));
  say(look === 'next' ? 'Next look on' : 'Next look off');
}

/** A palette or Adaptive change: the 180 ms crossfade, then saved. */
export function setPalette(p: Partial<Pick<NextPrefs, 'theme' | 'adaptive'>>): Promise<void> {
  void morph('palette', () => useUi.setState((s) => ({ next: { ...s.next, ...p } })));
  return setNext(p);
}

/**
 * "Go next gen": the one moment the switch is explained. A split preview of
 * three neutral lines drawn as Classic (left) and Next (right), no screenshot.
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
      <div className="nx-preview" aria-hidden>
        <div className="nx-preview-half" data-side="classic">
          <i />
          <i />
          <i />
        </div>
        <div className="nx-preview-half" data-side="next">
          <i />
          <i />
          <i />
        </div>
      </div>
      <p className="mt-3 text-[13.5px] text-fg-2 [text-wrap:pretty]">
        A new side panel with folders for chats from any project, themes, and quicker motion. Your chats and drafts stay where they are.
      </p>
      {failed && <p className="mt-2 text-[13px] text-fault">Could not save the switch. Classic stays on.</p>}
    </Dialog>
  );
}
