/**
 * Home in the Next look (r8 DESIGN.md §1.1): one quiet column, max 720px.
 * Order: header (greeting, devices, Home ⋯), the composer, what needs you,
 * the first pinned item, and a closed "Set up later" disclosure. The lake is
 * an opt-in strip (Home ⋯ > Show the lake). Pick up lives behind Home ⋯; a
 * phone, with no rail, gets one "Resume" row. A phone docks the composer at
 * the bottom (PhoneHome passes it as `dock`). Registered as the home.page
 * slot, so Classic never loads it.
 */
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { ChevronRight } from 'lucide-react';
import { useHub } from '@/store/store';
import { hrefOf } from '@/lib/recents';
import type { StartMode } from '@/features/home/start';
import { ModesNote } from '@/features/home/modes';
import { LearningsBadge } from '@/features/settings/reflectLearnings';
import { SetupLaterSection } from '@/features/onboarding/SetupLater';
import { inMode } from '@/features/next/agents/HomeLines';
import { useSceneLook } from './Hero';
import { HomeHeader } from './Header';
import { useLake } from './lake';
import { HOME_EVENT } from './home.actions';
import { PickUp } from './PickUp';
import { useSlot } from '@/lib/next/theme';
import { HomeApprovals } from './Approvals';
import { Widgets } from './Widgets';
import { sceneSrc } from './scene';
import './home.css';

/** The v2 lake, calm: a 120px strip, no labels, no live line. */
function LakeStrip({ phone }: { phone?: boolean }) {
  const look = useSceneLook();
  return (
    <div className="nxh-lake" aria-hidden>
      <img src={sceneSrc(phone ? 'phone' : 'wide', look)} alt="" draggable={false} />
    </div>
  );
}

/** A phone has no rail with recent chats: one row back into the newest one. */
function Resume({ mode }: { mode: StartMode }) {
  const sessions = useHub((s) => s.sessions);
  const last = useMemo(() => Object.values(sessions).filter((s) => inMode(s, mode)).sort((a, b) => b.updatedAt - a.updatedAt)[0], [sessions, mode]);
  if (!last) return null;
  return (
    <Link href={hrefOf(last)} className="nxh-resume">
      <span className="nxh-resume-k">Resume</span>
      <span className="nxh-resume-t">{last.title || 'Untitled'}</span>
      <ChevronRight className="size-4 shrink-0" strokeWidth={1.75} aria-hidden />
    </Link>
  );
}

export function NextHome({ mode, composer, dock, phone }: { mode: Exclude<StartMode, 'canvas'>; composer?: ReactNode; dock?: ReactNode; phone?: boolean }) {
  const lakeOn = useLake();
  const [pinsOpen, setPinsOpen] = useState(false);
  useEffect(() => {
    const on = (e: Event) => (e as CustomEvent<{ id: string }>).detail.id === 'home.customize' && setPinsOpen(true);
    window.addEventListener(HOME_EVENT, on);
    return () => window.removeEventListener(HOME_EVENT, on);
  }, []);
  // r8 4.6: Home's order is the theme pack's home.sections; the lake toggle adds the strip under the header
  const ids = useSlot('home.sections', { surface: 'home', phone: !!phone });
  const order = lakeOn && !ids.includes('lake') ? ids.flatMap((id) => (id === 'header' ? [id, 'lake'] : [id])) : ids;
  const section = (id: string): ReactNode => {
    switch (id) {
      case 'header':
        return <HomeHeader key={id} mode={mode} phone={phone} />;
      case 'lake':
        return <LakeStrip key={id} phone={phone} />;
      case 'composer':
        return (
          !phone &&
          composer && (
            <div key={id} className="nxh-dock" data-nx-place="home">
              {composer}
            </div>
          )
        );
      case 'requests':
        return (
          <Fragment key={id}>
            <HomeApprovals phone={phone} />
            {/* a phone has no rail with recent chats: one Resume row, unless the pack places it */}
            {phone && !ids.includes('resume') && <Resume mode={mode} />}
          </Fragment>
        );
      case 'resume':
        return <Resume key={id} mode={mode} />;
      case 'pickup':
        return <PickUp key={id} mode={mode} />;
      case 'pins':
        return <Widgets key={id} open={pinsOpen} onOpen={setPinsOpen} />;
      case 'setup':
        return (
          <details key={id} className="nxh-setup">
            <summary>Set up later</summary>
            <div className="nxh-setup-body">
              <LearningsBadge />
              <SetupLaterSection />
              <ModesNote />
            </div>
          </details>
        );
    }
    return null;
  };
  return (
    <div className="nxh-page" data-nx-home="" data-phone={phone ? '' : undefined}>
      <div className="nxh-scroll">
        <div className="nxh-col">{order.map(section)}</div>
      </div>
      {phone && dock}
    </div>
  );
}
