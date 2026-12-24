/**
 * Lending a signed in plan to someone on this hub (Settings > Accounts; the
 * rule is core/src/accounts/share.ts). Shown only to the people the hub's
 * models.planSharing names, so nobody else sees that it exists.
 */
import { useEffect, useState } from 'react';
import { SHARE_DEFAULTS, SHARE_WEEK_MAX } from '@conclave/core/accounts/share';
import type { AccountDto, AccountsStatus, PlanShare } from '@conclave/core/client';
import { api } from '@/lib/api';
import { useIsMobile } from '@/lib/hooks';
import { cn } from '@/lib/text';
import { toast } from '@/store/store';
import { Button } from '@/components/ui/Button';
import { Checkbox, Field, Input, OnOff, Segmented } from '@/components/ui/Field';
import { Dialog } from '@/components/ui/Overlay';
import { TextAction } from '@/components/ui/Section';
import { errText } from './parts';

type Person = { id: string; name: string };

const ruleWords = (s: PlanShare) =>
  s.mode === 'end' ? `Last ${s.days} days before the weekly reset, while under ${s.percent}%` : `All week, but not at ${s.percent}% or more with over ${s.days} days left`;

export function ShareRow({ a, onSaved }: { a: AccountDto; onSaved: (s: AccountsStatus) => void }) {
  const mobile = useIsMobile();
  const [people, setPeople] = useState<Person[]>([]);
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState(false);
  useEffect(() => {
    let live = true;
    api()
      .me()
      .then((me) => live && setPeople(me.planSharing ?? []))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  if (a.kind !== 'subscription' || a.gone || !people.length) return null;
  const s = a.share;
  const names = s?.with.map((id) => people.find((p) => p.id === id)?.name).filter(Boolean).join(', ');
  const stop = async () => {
    setBusy(true);
    try {
      onSaved(await api().updateAccount(a.id, { share: null }));
    } catch (e) {
      toast({ title: `Failed. ${errText(e)}`, level: 'error' });
    }
    setBusy(false);
  };
  return (
    <div className="mt-3 max-w-[560px] border-t border-rule pt-3">
      <div className="flex items-start gap-3">
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-medium text-fg phone:text-[15px]">Share what is left</span>
          <span className="block text-[12px] leading-[1.45] text-fg-3 phone:text-[13px]">
            {a.refusal ? 'Not for a plan used when a model refuses: its approval is for you alone.' : `Let ${people.map((p) => p.name).join(' or ')} use this plan when its weekly limit has room.`}
          </span>
          {s && (
            <>
              <span className={cn('mt-1 block text-[12.5px] leading-[1.45] phone:text-[13.5px]', s.open ? 'text-ok' : 'text-fg-2')}>
                {s.open ? 'Shared now' : 'Not shared now'}
                {names ? ` with ${names}` : ''}. {s.why}
              </span>
              <span className="mt-0.5 flex flex-wrap items-baseline gap-x-3 text-[12px] text-fg-3 phone:text-[13px]">
                <span>{ruleWords(s)}</span>
                <TextAction label="Change" onClick={() => setEdit(true)} />
              </span>
            </>
          )}
        </span>
        <OnOff label={`Share what is left of ${a.label}`} size={mobile ? 'touch' : 'sm'} checked={!!s} disabled={busy || (!!a.refusal && !s)} onChange={(v) => (v ? setEdit(true) : void stop())} />
      </div>
      {edit && <ShareDialog a={a} people={people} onClose={() => setEdit(false)} onSaved={onSaved} />}
    </div>
  );
}

function ShareDialog({ a, people, onClose, onSaved }: { a: AccountDto; people: Person[]; onClose: () => void; onSaved: (s: AccountsStatus) => void }) {
  const [who, setWho] = useState<string[]>(a.share?.with.filter((id) => people.some((p) => p.id === id)) ?? (people.length === 1 ? [people[0].id] : []));
  const [mode, setMode] = useState<PlanShare['mode']>(a.share?.mode ?? 'end');
  const [percent, setPercent] = useState(String(a.share?.percent ?? SHARE_DEFAULTS.end.percent));
  const [days, setDays] = useState(String(a.share?.days ?? SHARE_DEFAULTS.end.days));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const pickMode = (m: PlanShare['mode']) => {
    if (m === mode) return;
    setMode(m);
    setPercent(String(SHARE_DEFAULTS[m].percent));
    setDays(String(SHARE_DEFAULTS[m].days));
  };
  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      onSaved(await api().updateAccount(a.id, { share: { with: who, mode, percent: Number(percent), days: Number(days) } }));
      onClose();
    } catch (e) {
      setError(errText(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Share ${a.label}`}
      footer={
        <>
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="solid" busy={busy ? 'Saving' : false} disabled={!who.length} onClick={() => void save()}>
            Share
          </Button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (who.length) void save();
        }}
      >
        <p className="text-[13px] leading-[1.5] text-warn phone:text-[14px]">
          The terms of Claude and ChatGPT do not allow letting someone else use your plan. {a.vendorName} may limit or close this account.
        </p>
        <Field label="With">
          <div className="space-y-2">
            {people.map((p) => (
              <Checkbox key={p.id} checked={who.includes(p.id)} onChange={(v) => setWho((w) => (v ? [...w, p.id] : w.filter((x) => x !== p.id)))} label={p.name} />
            ))}
          </div>
        </Field>
        <Field label="When">
          <Segmented
            full
            label="When it is shared"
            value={mode}
            onChange={pickMode}
            options={[
              { value: 'end', label: 'Before the reset' },
              { value: 'open', label: 'All week' },
            ]}
          />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label={mode === 'end' ? 'Weekly use under, %' : 'Pause at weekly use, %'}>
            <Input type="number" inputMode="numeric" min={1} max={SHARE_WEEK_MAX} value={percent} onChange={(e) => setPercent(e.target.value)} />
          </Field>
          <Field label={mode === 'end' ? 'Days before the reset' : 'With more days left than'}>
            <Input type="number" inputMode="numeric" min={1} max={6} value={days} onChange={(e) => setDays(e.target.value)} />
          </Field>
        </div>
        <p className="text-[12.5px] leading-[1.5] text-fg-3 phone:text-[13.5px]">
          The last {100 - SHARE_WEEK_MAX}% of the week stays yours, and sharing pauses while your 5 hour limit is nearly full.
        </p>
        {error && (
          <p role="alert" className="m-0 text-[13px] text-fault">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
