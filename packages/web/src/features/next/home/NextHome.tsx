/**
 * Home in the Next look (r7 DESIGN.md §1): the lake hero with the composer on
 * the water, then a two-column low part: what needs you and where to pick up
 * on the left, the owner's pinned tiles on the right. A phone stacks it all in
 * reading order and docks the composer at the bottom (PhoneHome passes it as
 * `dock`). Registered as the home.page slot, so Classic never loads it.
 */
import type { ReactNode } from 'react';
import type { StartMode } from '@/features/home/start';
import { ModesNote } from '@/features/home/modes';
import { LearningsBadge } from '@/features/settings/reflectLearnings';
import { SetupLaterSection } from '@/features/onboarding/SetupLater';
import { Hero } from './Hero';
import { HomeApprovals } from './Approvals';
import { PickUp } from './PickUp';
import { Widgets } from './Widgets';
import './home.css';

export function NextHome({ mode, composer, dock, phone }: { mode: Exclude<StartMode, 'canvas'>; composer?: ReactNode; dock?: ReactNode; phone?: boolean }) {
  return (
    <div className="nxh-page" data-phone={phone ? '' : undefined}>
      <div className="nxh-scroll">
        <Hero phone={phone} composer={phone ? undefined : composer} />
        <div className="nxh-low">
          <div className="nxh-col">
            <HomeApprovals />
            <PickUp mode={mode} />
            <LearningsBadge />
            <SetupLaterSection />
            {/* a settings tip, after the content: never between the hero and what needs you */}
            <ModesNote />
          </div>
          <div className="nxh-col">
            <Widgets />
          </div>
        </div>
      </div>
      {phone && dock}
    </div>
  );
}
