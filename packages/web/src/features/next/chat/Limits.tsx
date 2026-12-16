/**
 * Account limits under the Next composer (r7 DESIGN.md §3.4): one line under
 * the card with the tightest limit across every plan the conversation uses
 * now (its model, the agents and subagents it started that are still at
 * work), "Anthropic 18% left · resets 16:30", and "+2" for the other plans.
 * 20% or less left is warn; a plan that is out reads "limit reached" in
 * fault with Switch model. A plan with no window read says "usage unknown",
 * never 0%. A click opens Classic's plans popover with every plan and the
 * agents on it. Never in the header: that keeps only the running state.
 */
import { useRef, useState } from 'react';
import type { Session } from '@conclave/core/types';
import { CompanyMark } from '@/components/logo';
import { Popover } from '@/components/ui/Overlay';
import { useNow } from '@/lib/hooks';
import { resetWords, usedOf, type ChatFamily } from '@/lib/accounts';
import { cn } from '@/lib/text';
import { ChatLimits, openModelPicker, useChatFamilies, vendorMark } from '@/features/conversation/PlanChips';

export interface UsageUse {
  /** The plan or key's id: a plan two agents share counts once. */
  id: string;
  vendor: string;
  vendorName: string;
  /** Percent left, 0..100; undefined when no window was read (unknown is not 0). */
  left?: number;
  resetsAt?: number;
  /** It cannot take a call now. */
  blocked: boolean;
  /** The plan's own name ("API key", "personal"), said when plans ahead of it are out. */
  label?: string;
  /** Plans ahead of it in the order that are out: the summary names the first. */
  full?: string[];
}

/** Every plan in use now (not the ones next in line), once each, at its fullest. */
export function usageUses(fams: readonly ChatFamily[]): UsageUse[] {
  const out = new Map<string, UsageUse>();
  for (const f of fams)
    for (const u of f.uses) {
      if (u.role === 'next') continue;
      const w = u.window;
      const used = w ? usedOf(w) : undefined;
      const blocked = !u.ready;
      const use: UsageUse = {
        id: u.a.id,
        vendor: f.vendor,
        vendorName: f.vendorName,
        blocked,
        left: blocked ? 0 : used === undefined ? undefined : Math.max(0, 100 - used),
        resetsAt: blocked ? (u.a.until ?? w?.resetsAt) : w?.resetsAt,
        ...(u.full?.length ? { full: u.full.map((a) => a.label), label: u.a.label } : {}),
      };
      const had = out.get(use.id);
      if (!had || tightest([use, had]) === use) out.set(use.id, use);
    }
  return [...out.values()];
}

/** Out first, then a plan standing in for one that is out, then the least known room left; a tie goes to the earlier reset. Unknown ranks after any known value. */
export function tightest(uses: readonly UsageUse[]): UsageUse | undefined {
  const rank = (u: UsageUse) => (u.blocked ? -2 : u.full ? -1 : (u.left ?? 1000));
  const reset = (u: UsageUse) => u.resetsAt ?? Number.MAX_SAFE_INTEGER;
  return [...uses].sort((a, b) => rank(a) - rank(b) || reset(a) - reset(b))[0];
}

/** What the line says about one plan. */
export function usageWords(u: UsageUse, now: number): { text: string; tone: 'neutral' | 'warn' | 'fault' | 'dim' } {
  const reset = u.resetsAt && u.resetsAt > now ? ` · resets ${resetWords(u.resetsAt, now)}` : '';
  if (u.blocked || u.left === 0) return { text: `${u.vendorName} limit reached${reset}`, tone: 'fault' };
  // the owner's first plan is out and calls go to another: say both, never the stand-in's room alone
  const who = u.full ? `${u.vendorName} ${u.full[0]} full${u.full.length > 1 ? ` +${u.full.length - 1}` : ''} · ${u.label ?? 'next plan'}` : u.vendorName;
  if (u.left === undefined) return { text: `${who} usage unknown`, tone: 'dim' };
  return { text: `${who} ${u.left}% left${reset}`, tone: u.full || u.left <= 20 ? 'warn' : 'neutral' };
}

const TONE = { neutral: 'text-fg-3', dim: 'text-fg-3', warn: 'text-[var(--p-need,var(--warn))]', fault: 'text-fault' } as const;

/** The models a session's mode runs besides its own: debaters and judge, jurors and judge. Agent names ("@coder") are skipped. */
export function modeModels(s: Pick<Session, 'modeConfig'> | undefined): string[] {
  const d = s?.modeConfig?.debate;
  const j = s?.modeConfig?.jury;
  const all = [d?.a, d?.b, d?.judge, ...(j?.jurors ?? []), j?.judge];
  return [...new Set(all.filter((m): m is string => !!m && !m.startsWith('@')))];
}

export function NextUsageLine({ session, model }: { session?: Session; model?: string }) {
  const fams = useChatFamilies(session, model, modeModels(session));
  const now = useNow(30_000);
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const uses = usageUses(fams);
  const top = tightest(uses);
  if (!top) return null;
  const w = usageWords(top, now);
  // a phone drops the reset words (the popover has them), so the line never truncates
  const bare = usageWords({ ...top, resetsAt: undefined }, now).text;
  const more = uses.length - 1;
  return (
    <span className="flex min-w-0 items-center gap-1">
      <button
        ref={ref}
        type="button"
        data-nx-usage=""
        data-chip="plan"
        data-tone={w.tone}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Limits: ${w.text}${more > 0 ? `, and ${more} more` : ''}`}
        onClick={() => setOpen((o) => !o)}
        className={cn('nx-press relative flex h-7 min-w-0 items-center gap-1.5 rounded-[8px] px-1.5 text-[12.5px] font-medium hov:bg-hover phone:h-11 phone:text-[13px]', TONE[w.tone])}
      >
        <CompanyMark provider={vendorMark(top.vendor)} size={13} tone="brand" className="shrink-0" />
        <span className="nx-num min-w-0 truncate">
          {bare}
          {w.text !== bare && <span className="phone:hidden">{w.text.slice(bare.length)}</span>}
        </span>
        {more > 0 && <span className="nx-num shrink-0 text-fg-3">+{more}</span>}
      </button>
      {w.tone === 'fault' && (
        <button type="button" onClick={openModelPicker} className="link shrink-0 text-[12.5px] phone:min-h-9 phone:text-[13px]">
          Switch model
        </button>
      )}
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} placement="top-start" width={360} maxHeight={560} label="Limits" sheetTitle="Limits">
        <ChatLimits fams={fams} session={session} model={session?.model ?? model} onClose={() => setOpen(false)} />
      </Popover>
    </span>
  );
}
