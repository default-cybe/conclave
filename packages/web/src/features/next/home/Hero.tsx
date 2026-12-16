/**
 * The Home hero (r7 DESIGN.md §1.3-1.5): the lake scene for the sheet's
 * width and the theme, the greeting and the live line on the sky, the
 * devices as boats, and the composer floating on the water. A long draft
 * drops the composer under the scene (data-grown) so it never hides a boat;
 * it is the same element either way, so the box never remounts.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { useHub } from '@/store/store';
import { useUi } from '@/store/ui';
import { useNow } from '@/lib/hooks';
import { useOwnerName } from '@/features/conversation/Greeting';
import { Boats } from './Boats';
import { deviceStates, heroGreeting, liveLine } from './liveLine';
import { sceneSrc, type SceneKind, type SceneLook } from './scene';

/** The artboard for a width (§1.3): wide >1400, home 1120-1400, tablet 561-1119, phone ≤560. */
export const artboardFor = (w: number): SceneKind => (w > 1400 ? 'wide' : w >= 1120 ? 'home' : w > 560 ? 'tablet' : 'phone');

/** The scene's look: night in dark, the magenta riso in Purple Magenta's light, dusk otherwise. */
export function useSceneLook(): SceneLook {
  const dark = useUi((s) => s.resolved === 'dark');
  const theme = useUi((s) => s.next.theme as string);
  return dark ? 'night' : theme === 'magenta' ? 'riso' : 'dusk';
}

/** The devices with their states, from the store; the boats and the line read this one list. */
export function useDeviceStates() {
  const devices = useHub((s) => s.devices);
  const sessions = useHub((s) => s.sessions);
  const approvals = useHub((s) => s.approvals);
  const questions = useHub((s) => s.questions);
  const queues = useHub((s) => s.queues);
  return useMemo(() => {
    const asks = [...Object.values(approvals), ...Object.values(questions)];
    const states = deviceStates(Object.values(devices), sessions, asks, queues);
    const placed = states.reduce((n, d) => n + d.needs, 0);
    return { states, unplaced: asks.length - placed };
  }, [devices, sessions, approvals, questions, queues]);
}

export function Hero({ phone, composer }: { phone?: boolean; composer?: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(phone ? 390 : 1200);
  const [grown, setGrown] = useState(false);
  const base = useRef(0);
  const look = useSceneLook();
  const name = useOwnerName();
  const now = useNow(60_000);
  const { states, unplaced } = useDeviceStates();
  const line = liveLine(states, { phone, unplaced });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setWidth(el.clientWidth);
      const card = dock.current?.firstElementChild as HTMLElement | null;
      if (!card || !dock.current) return;
      const h = card.offsetHeight;
      // grown: the draft added about three lines over the empty box; slack so it does not flap
      base.current ||= h;
      setGrown((g) => (g ? h > base.current + 40 : h > base.current + 64));
      // the whole dock (chip row, box, usage line): the boats sail above all of it
      el.style.setProperty('--nx-dock-h', `${Math.round(Math.min(dock.current.offsetHeight, 330))}px`);
    });
    ro.observe(el);
    const card = dock.current?.firstElementChild;
    if (card) ro.observe(card);
    if (dock.current) ro.observe(dock.current);
    return () => ro.disconnect();
  }, []);

  return (
    <section ref={ref} className="nxh-hero" data-phone={phone ? '' : undefined} data-grown={grown ? '' : undefined} aria-label="Home">
      <div className="nxh-stage">
        <img className="nxh-scene" src={sceneSrc(artboardFor(width), look)} alt="" draggable={false} />
        <div className="nxh-sky">
          <h1 className="nxh-hello">{heroGreeting(new Date(now).getHours(), name)}</h1>
          <p className="nxh-live">
            {line.text}
            {line.link && (
              <>
                {' '}
                <Link href={line.link.href} className="nxh-live-link">
                  {line.link.label}
                </Link>
              </>
            )}
          </p>
        </div>
        {states.length > 0 && <Boats states={states} />}
      </div>
      {composer && (
        <div ref={dock} className="nxh-dock" data-nx-place="hero">
          {composer}
        </div>
      )}
    </section>
  );
}
