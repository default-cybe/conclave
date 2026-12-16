/**
 * Account limits in the Next chat header (r5 DESIGN.md §7.5): the chat's own
 * plan, its mark, a 48x3 meter and "18% left · resets 16:30". 20% or less
 * left is warn; none left reads "Limit reached" in fault. Phones: the mark
 * and "18%". A click opens the same plans popover as Classic's limit chips.
 * A plan with no window read says "Limits unavailable", never 0%. Context
 * use stays in the context panel.
 */
import { useRef, useState } from 'react';
import type { Session } from '@conclave/core/types';
import { CompanyMark } from '@/components/logo';
import { Popover } from '@/components/ui/Overlay';
import { useIsMobile, useNow } from '@/lib/hooks';
import { resetWords, usedOf } from '@/lib/accounts';
import { cn } from '@/lib/text';
import { ChatLimits, useChatFamilies, vendorMark } from '@/features/conversation/PlanChips';

export interface HeaderLimit {
  vendor: string;
  /** Percent left, 0..100; undefined when no window was read. */
  left?: number;
  resetsAt?: number;
  tone: 'neutral' | 'warn' | 'fault' | 'dim';
}

/** The chat's family and its tightest window, as the header says it. */
export function headerLimit(fams: ReturnType<typeof useChatFamilies>): HeaderLimit | undefined {
  const f = fams.find((x) => x.uses.some((u) => u.role === 'chat')) ?? fams[0];
  if (!f) return undefined;
  const out = f.uses.find((u) => u.role === 'chat' && !u.ready);
  if (out) return { vendor: f.vendor, left: 0, resetsAt: out.a.until ?? out.window?.resetsAt, tone: 'fault' };
  const w = f.tight?.window;
  const used = w ? usedOf(w) : undefined;
  if (used === undefined) return { vendor: f.vendor, tone: 'dim' };
  const left = Math.max(0, 100 - used);
  return { vendor: f.vendor, left, resetsAt: w?.resetsAt, tone: left === 0 ? 'fault' : left <= 20 ? 'warn' : 'neutral' };
}

const TONE = { neutral: 'text-fg-3', dim: 'text-fg-3', warn: 'text-warn', fault: 'text-fault' } as const;
const FILL = { neutral: 'bg-signal', dim: 'bg-fg-4', warn: 'bg-warn', fault: 'bg-fault' } as const;

export function HeaderLimits({ session }: { session: Session }) {
  const fams = useChatFamilies(session, session.model);
  const now = useNow(30_000);
  const mobile = useIsMobile();
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const h = headerLimit(fams);
  if (!h) return null;
  const reset = h.resetsAt && h.resetsAt > now ? resetWords(h.resetsAt, now) : undefined;
  const words = h.left === undefined ? 'Limits unavailable' : h.left === 0 ? `Limit reached${reset ? ` · resets ${reset}` : ''}` : mobile ? `${h.left}%` : `${h.left}% left${reset ? ` · resets ${reset}` : ''}`;
  return (
    <>
      <button
        ref={ref}
        type="button"
        data-nx-limits=""
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Limits: ${words}`}
        onClick={() => setOpen((o) => !o)}
        className={cn('nx-press flex h-7 min-w-0 shrink-0 items-center gap-1.5 rounded-[8px] px-1.5 text-[12px] leading-[18px] hov:bg-hover', TONE[h.tone])}
      >
        <CompanyMark provider={vendorMark(h.vendor)} size={14} tone="brand" className="shrink-0" />
        {h.left !== undefined && h.left > 0 && !mobile && (
          <span aria-hidden className="relative h-[3px] w-12 shrink-0 overflow-hidden rounded-full bg-rule">
            <span className={cn('nx-advance absolute inset-0 rounded-full', FILL[h.tone])} style={{ ['--nx-p' as string]: h.left / 100 }} />
          </span>
        )}
        <span className="nx-num truncate whitespace-nowrap">{words}</span>
      </button>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} placement="bottom-end" width={360} maxHeight={560} label="Limits" sheetTitle="Limits">
        <ChatLimits fams={fams} session={session} model={session.model} onClose={() => setOpen(false)} />
      </Popover>
    </>
  );
}
