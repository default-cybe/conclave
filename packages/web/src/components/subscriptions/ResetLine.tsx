/**
 * A plan's saved limit resets (core accounts/resets.ts), on its Usage card
 * and its Settings > Accounts row. ChatGPT: the count, the first expiry and
 * Use, which asks first (the approval card warns that a full reset moves the
 * weekly reset date). Claude, or ChatGPT after a failed use: a button that
 * opens the vendor's usage page. Antigravity: a note.
 */
import { useState } from 'react';
import type { AccountDto } from '@conclave/core/client';
import { api } from '@/lib/api';
import { resetWords } from '@/lib/accounts';
import { cn } from '@/lib/text';
import { useIsMobile } from '@/lib/hooks';
import { toast, useHub } from '@/store/store';
import { Button, ButtonLink } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/Overlay';
import { Checkbox } from '@/components/ui/Field';

const CODE_WORDS: Record<string, string> = { reset: 'used', nothing_to_reset: 'nothing to reset', no_credit: 'none left', already_redeemed: 'already used', failed: 'use failed' };

export function ResetLine({ a, now, className }: { a: AccountDto; now: number; className?: string }) {
  const [asking, setAsking] = useState(false);
  // phones get 44px targets
  const size = useIsMobile() ? 'touch' : 'sm';
  const r = a.resets;
  if (!r) return null;
  const site = a.vendor === 'anthropic' ? 'Claude' : 'ChatGPT';
  const credits = (r.credits ?? []).filter((c) => !c.expiresAt || c.expiresAt > now);
  const first = credits[0];
  const count = r.available ?? credits.length;
  // the error already says the use failed
  const last = !r.error && r.last && now - r.last.at < 86_400_000 ? `last ${CODE_WORDS[r.last.code] ?? r.last.code} ${resetWords(r.last.at, now)}${r.last.auto ? ' by itself' : ''}` : undefined;
  let text: string | undefined;
  if (r.how === 'api') text = r.available === undefined ? undefined : count ? `${count === 1 ? '1 saved reset' : `${count} saved resets`}${first?.expiresAt ? `, first expires ${resetWords(first.expiresAt, now)}` : ''}` : 'No saved resets';
  if (r.how !== 'api' || r.error) text = r.error ?? r.note;
  if (!text && !last) return null;
  const use = async () => {
    try {
      const s = await api().useAccountReset(a.id, first?.id);
      useHub.setState({ accounts: s });
      const after = s.accounts.find((x) => x.id === a.id)?.resets;
      if (after?.error) toast({ title: after.error, level: 'error' });
      else toast({ title: `${a.label}: saved reset ${CODE_WORDS[after?.last?.code ?? 'reset'] ?? 'used'}.`, level: 'success' });
    } catch (e) {
      toast({ title: `Failed. ${e instanceof Error ? e.message : String(e)}`, level: 'error' });
    }
  };
  const setAuto = async (v: boolean) => {
    try {
      await api().updateConfig({ models: { cliproxy: { autoResets: v } } });
    } catch (e) {
      toast({ title: `Failed. ${e instanceof Error ? e.message : String(e)}`, level: 'error' });
    }
  };
  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-fg-3 phone:text-[13px]', className)}>
      <span className={cn('min-w-0', r.error && 'text-warn')}>
        {[text, last].filter(Boolean).join(' · ')}
      </span>
      {r.how === 'api' && (count > 0 || r.pending) && (
        <Button variant="outline" size={size} busy={r.busy ? 'Using' : false} onClick={() => setAsking(true)}>
          {r.pending ? 'Checking the last reset' : 'Use…'}
        </Button>
      )}
      {(r.how === 'link' || r.error) && r.link && (
        <ButtonLink href={r.link} external variant="outline" size={size}>
          Open {site} usage
        </ButtonLink>
      )}
      <ConfirmDialog
        open={asking}
        onClose={() => setAsking(false)}
        onConfirm={use}
        tone="neutral"
        title={`Use a saved reset on ${a.label}?`}
        confirm="Use reset"
        busy="Using"
      >
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
          <dt className="text-fg-3">Plan</dt>
          <dd className="m-0 text-fg">{[a.vendorName, a.plan].filter(Boolean).join(' ')}</dd>
          <dt className="text-fg-3">Saved resets</dt>
          <dd className="m-0 text-fg">{count} left</dd>
          {first?.expiresAt && (
            <>
              <dt className="text-fg-3">This one expires</dt>
              <dd className="m-0 text-fg">{resetWords(first.expiresAt, now)}</dd>
            </>
          )}
        </dl>
        {r.pending && <p className="mt-3 mb-0 text-[13px] text-fg-2">The last try got no clear answer. This sends the same request again, so ChatGPT spends at most one saved reset.</p>}
        {r.warning && <p className="mt-3 mb-0 text-[13px] text-warn">{r.warning}</p>}
      </ConfirmDialog>
      {r.how === 'api' && r.auto !== undefined && (
        <Checkbox className="basis-full" checked={r.auto} onChange={(v) => void setAuto(v)} label="Use saved ChatGPT resets automatically" description="Only when every ChatGPT plan is blocked 2 hours or more. You get a notice each time." />
      )}
    </div>
  );
}
