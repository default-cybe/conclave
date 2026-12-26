/**
 * When a plan is lent to someone else on this hub (people/access.ts): the
 * rule its owner set, read against its limit windows. Off unless set.
 *
 *   end   only in the last `days` before the weekly reset, while the week is under `percent`
 *   open  all week, but not while the week is at `percent` or more with over `days` left
 *
 * Whatever the rule says, the last part of the week and of the 5 hour window
 * stays the lender's. No reading of the week means closed.
 */
import type { PlanShare } from '../client/accounts';
import { cyberChoices, retiredAlias } from '../providers/access-programs';
import type { LimitWindow } from '../types';
import { annotateWindow, windowScope } from './windows';

const DAY = 86_400_000;
/** Never lent past this much of the week. */
export const SHARE_WEEK_MAX = 90;
/** Not lent while the 5 hour window is this full: the lender is working. */
export const SHARE_SESSION_MAX = 80;

export const SHARE_DEFAULTS: Record<PlanShare['mode'], { percent: number; days: number }> = {
  end: { percent: 75, days: 2 },
  open: { percent: 60, days: 3 },
};

const daysWord = (n: number) => (n === 1 ? '1 day' : `${n} days`);

/** Whether the plan is lent now, and why, in words for its owner. `ready`: on, signed in and not at a limit. */
export function shareState(share: PlanShare, plan: { ready: boolean; windows: LimitWindow[] }, now: number): { open: boolean; why: string } {
  const no = (why: string) => ({ open: false, why });
  if (!plan.ready) return no('The plan cannot take calls now.');
  const live = plan.windows.map((w) => (w.kind ? w : annotateWindow(w))).filter((w) => w.usedPercent !== undefined && !windowScope(w.name));
  const week = live.find((w) => w.kind === 'weekly' && w.resetsAt !== undefined && w.resetsAt > now);
  if (!week) return no('Waiting for a reading of the weekly limit.');
  const used = Math.round(week.usedPercent!);
  const left = (week.resetsAt! - now) / DAY;
  if (used >= SHARE_WEEK_MAX) return no(`The week is at ${used}%. The last ${100 - SHARE_WEEK_MAX}% stays yours.`);
  if (share.mode === 'end' && left > share.days) return no(`Opens ${daysWord(share.days)} before the weekly reset, if the week is under ${share.percent}%.`);
  if (used >= share.percent && (share.mode === 'end' || left > share.days)) {
    return no(share.mode === 'end' ? `The week is at ${used}%, not under ${share.percent}%.` : `The week is at ${used}%. Opens again ${daysWord(share.days)} before the reset.`);
  }
  const session = live.find((w) => w.kind === 'session' && !(w.resetsAt !== undefined && w.resetsAt <= now));
  if (session && session.usedPercent! >= SHARE_SESSION_MAX) return no(`The 5 hour limit is at ${Math.round(session.usedPercent!)}%. Opens again when it is under ${SHARE_SESSION_MAX}%.`);
  return { open: true, why: `The week is at ${used}%.` };
}

/** Whether a lent plan offers this model: one that only runs on a cyber approval (Daybreak) stays the lender's, whose approval it is. */
export const lendable = (model: string): boolean => !retiredAlias(model) && (!cyberChoices(model).length || cyberChoices(model).includes('standard'));

/** A share as sent, checked; a string says what is wrong. Who it names is checked by the route (server routes-accounts.ts). */
export function checkShare(v: unknown): PlanShare | string {
  const s = v as Partial<PlanShare> | null;
  if (typeof s !== 'object' || s === null || Array.isArray(s)) return 'share must be an object or null';
  if (s.mode !== 'end' && s.mode !== 'open') return 'share.mode must be end or open';
  if (!Array.isArray(s.with) || !s.with.length || s.with.length > 20 || s.with.some((x) => typeof x !== 'string' || !x)) return 'Pick who gets the plan.';
  if (!Number.isInteger(s.percent) || s.percent! < 1 || s.percent! > SHARE_WEEK_MAX) return `The percentage must be a whole number from 1 to ${SHARE_WEEK_MAX}.`;
  if (!Number.isInteger(s.days) || s.days! < 1 || s.days! > 6) return 'The days must be a whole number from 1 to 6.';
  return { with: [...new Set(s.with)], mode: s.mode, percent: s.percent!, days: s.days! };
}
