/**
 * The pet's spot in the side panel footer (placeholder from the foundation;
 * area 2 replaces it with Purl, r5 DESIGN.md §12). Renders nothing unless Next is on.
 */
import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { useHub } from '@/store/store';
import { cn } from '@/lib/text';
import { Pet } from '@/components/motion/Pet';
import { useNext, useNextPrefs } from '@/lib/next';
import type { PetState } from '@/components/motion/agentGlyphs';

/**
 * The pet's spot in the side panel footer. Calm rules: it shows one state
 * for the whole hub (waiting beats failed beats working), changes at most
 * once every 4 s, sleeps after 2 min of nothing, never moves while the
 * person types (any key in the last 3 s holds the pose), makes no sound,
 * and stills under reduced motion (Pet draws the key pose). Quiet: still
 * poses only. A click gives a hop.
 */
export function NextPet() {
  // Classic mounts nothing: no timers or listeners for anyone without Next
  return useNext() ? <PetSpot /> : null;
}

function PetSpot() {
  const { pet: pref, petHidden: hidden } = useNextPrefs();
  const [loc] = useLocation();
  const wanted = useHub((s): PetState => {
    const list = Object.values(s.sessions);
    if (list.some((x) => x.status === 'waiting_approval' || x.status === 'waiting_input')) return 'waiting';
    if (list.some((x) => x.status === 'error' && Date.now() - x.updatedAt < 10 * 60_000)) return 'failed';
    if (list.some((x) => x.status === 'running')) return Object.keys(s.streaming).length ? 'building' : 'thinking';
    return 'idle';
  });
  const [shown, setShown] = useState<PetState>(wanted);
  const [hop, setHop] = useState(false);
  const [lastKey, setLastKey] = useState(0);
  const [lastChange, setLastChange] = useState(0);
  useEffect(() => {
    const k = () => setLastKey(Date.now());
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  useEffect(() => {
    const t = setInterval(() => {
      const now = Date.now();
      if (now - lastKey < 3000 || now - lastChange < 4000) return;
      const night = new Date().getHours() >= 23 || new Date().getHours() < 6;
      const goal = wanted === 'idle' && (night || now - lastChange > 120_000) ? 'parked' : wanted;
      if (goal !== shown) {
        setShown(goal);
        setLastChange(now);
      }
    }, 1000);
    return () => clearInterval(t);
  }, [wanted, shown, lastKey, lastChange]);
  const sid = loc.startsWith('/s/') ? loc.slice(3).split('/')[0] : '';
  if (pref === 'off' || (sid && hidden.includes(sid))) return null;
  return (
    <button
      type="button"
      aria-label={`Pet, ${shown}`}
      className={cn('nx-pet grid size-9 shrink-0 place-items-center text-fg-2 absolute right-11 bottom-[max(14px,var(--safe-b,0px))]', hop && 'nx-hop')}
      onClick={() => {
        setHop(true);
        setTimeout(() => setHop(false), 420);
      }}
    >
      <Pet state={hop ? 'done' : shown} size={28} still={pref === 'quiet'} />
    </button>
  );
}

