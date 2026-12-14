/**
 * Find new models (SPEC §6): the button and the last run's results. The hub
 * runs it itself every 3 hours and after each CLIProxyAPI update; the button
 * also researches every model CLIProxyAPI cannot route yet. Each gap offers
 * Update CLIProxyAPI, Add by hand (the PR 2 form) or Wait. Defaults never change.
 */
import { useEffect, useState } from 'react';
import type { ModelDiscovery, ModelFinding, ModelUpdateConfirm, SubscriptionModelExtras, SubscriptionsMode } from '@conclave/core/client';
import { ConfirmDialog } from '@/components/ui/Overlay';
import { api } from '@/lib/api';
import { useIsMobile, useNow } from '@/lib/hooks';
import { useIsOwner } from '@/lib/people';
import { agoText } from '@/lib/friends';
import { toast } from '@/store/store';
import { Button } from '@/components/ui/Button';
import { errText } from './parts';
import { ManualModelForm } from './manual-models';

const WORDS: Record<ModelFinding['probe'], string> = {
  ok: 'Works. It is in the model picker.',
  not_on_plan: 'Not on your plan.',
  catalog_gap: 'CLIProxyAPI cannot route it yet: its catalog lacks it.',
  needs_newer_cpa: 'CLIProxyAPI cannot route it yet: it needs a newer CLIProxyAPI.',
  error: 'Unknown.',
};
const TONE: Record<ModelFinding['probe'], string> = { ok: 'text-ok', not_on_plan: 'text-fg-3', catalog_gap: 'text-warn', needs_newer_cpa: 'text-warn', error: 'text-fg-3' };

export function FindModels({ mode, onChange }: { mode: SubscriptionsMode; onChange: () => void }) {
  const owner = useIsOwner();
  return owner && mode !== 'off' ? <FindModelsPanel onChange={onChange} /> : null;
}

function FindModelsPanel({ onChange }: { onChange: () => void }) {
  const [d, setD] = useState<ModelDiscovery>();
  const [busy, setBusy] = useState<string>();
  const [hand, setHand] = useState<{ f: ModelFinding; state: SubscriptionModelExtras }>();
  // the release fails the automatic updater's gates: the owner sees why before it installs
  const [ask, setAsk] = useState<{ id: string } & ModelUpdateConfirm>();
  const updated = (tag: string) => {
    onChange();
    toast({ title: `CLIProxyAPI ${tag} is installed. The hub checks the model again.` });
  };
  const now = useNow();
  const size = useIsMobile() ? 'touch' : 'sm';
  useEffect(() => {
    api().modelDiscovery().then(setD).catch(() => undefined);
  }, []);
  const run = async (key: string, call: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await call();
    } catch (e) {
      toast({ title: `Failed. ${errText(e)}`, level: 'error' });
    }
    setBusy(undefined);
  };
  const find = () => run('find', async () => {
    const r = await api().discoverModels();
    setD(r);
    onChange();
    const n = r.findings.filter((f) => f.probe === 'ok').length;
    toast({ title: r.findings.length ? `Checked ${r.findings.length} new ${r.findings.length === 1 ? 'model' : 'models'}. ${n} ready.` : 'No new models.' });
  });
  const open = d?.findings ?? [];
  return (
    <div className="space-y-3 border-t border-rule py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-fg">Find new models</p>
          <p className="mt-1 max-w-[620px] text-[12px] text-fg-3 phone:text-[13px]">
            Asks each account for its list, tests each new model with a 1-token call, and checks CLIProxyAPI on GitHub for the ones it cannot route yet. Runs by itself every 3 hours. Defaults stay unchanged.
            {d?.at ? ` Last run ${agoText(d.at, now)}, ${d.probes} test ${d.probes === 1 ? 'call' : 'calls'}.` : ''}
          </p>
        </div>
        <Button variant="outline" size={size} disabled={!!busy || d?.running} busy={busy === 'find' || d?.running ? 'Finding' : false} onClick={() => void find()}>Find new models</Button>
      </div>
      {open.map((f) => (
        <div key={f.id} className="border-t border-rule pt-3">
          <p className="break-all font-mono text-[13px] text-fg">{f.id}</p>
          <p className={`mt-1 text-[12px] phone:text-[13px] ${TONE[f.probe]}`}>{WORDS[f.probe]}{f.note ? ` ${f.note}` : ''}</p>
          <p className="mt-0.5 break-words text-[12px] text-fg-3">{[f.account, f.vendor].filter(Boolean).join(' · ')}</p>
          {f.research && (
            <p className="mt-1 break-words text-[12px] text-fg-2 phone:text-[13px]">
              {f.research.summary}
              {f.research.evidence.map((u) => (
                <a key={u} href={u} target="_blank" rel="noreferrer noopener" className="ml-1.5 underline decoration-rule-2 underline-offset-[3px] hover:text-fg">{u.replace('https://github.com/router-for-me/', '')}</a>
              ))}
            </p>
          )}
          {(f.probe === 'catalog_gap' || f.probe === 'needs_newer_cpa') && (
            <div className="mt-2 flex flex-wrap gap-2">
              {f.research?.verdict === 'update-cpa' && f.research.tag && (
                <Button variant="solid" size={size} disabled={!!busy} busy={busy === `u:${f.id}` ? 'Updating' : false} onClick={() => void run(`u:${f.id}`, async () => {
                  const r = await api().updateCpaForModel(f.id);
                  if ('confirm' in r) setAsk({ id: f.id, ...r });
                  else updated(f.research!.tag!);
                })}>Update CLIProxyAPI to {f.research.tag}</Button>
              )}
              <Button variant="outline" size={size} disabled={!!busy} onClick={() => void run(`h:${f.id}`, async () => setHand({ f, state: await api().subscriptionModelExtras() }))}>Add by hand</Button>
              <Button variant="quiet" size={size} disabled={!!busy || f.waiting} onClick={() => void run(`w:${f.id}`, async () => setD(await api().waitForModel(f.id)))}>{f.waiting ? 'Waiting' : 'Wait'}</Button>
            </div>
          )}
        </div>
      ))}
      {!!d?.gone.length && <p className="text-[12px] text-fg-3">No plan lists these any more: {d.gone.join(', ')}</p>}
      <ConfirmDialog open={!!ask} onClose={() => setAsk(undefined)} title={`Install CLIProxyAPI ${ask?.confirm.tag ?? ''}?`} body={ask ? `The automatic updater would not install it: ${ask.confirm.why.join('; ')}.${ask.confirm.publishedAt ? ` It came out ${agoText(ask.confirm.publishedAt, now)}.` : ''}${ask.confirm.major ? ' A new major version can change how accounts and models work.' : ''} Text on GitHub named this release. The hub still checks it and goes back if a check fails.` : ''} confirm="Install anyway" busy="Installing" onConfirm={async () => {
        if (!ask) return;
        try {
          const r = await api().updateCpaForModel(ask.id, true);
          if (!('confirm' in r)) updated(ask.confirm.tag);
        } catch (e) {
          toast({ title: `Failed. ${errText(e)}`, level: 'error' });
        }
      }} />
      {hand && <ManualModelForm state={hand.state} initial={{ id: hand.f.id, vendor: hand.f.vendor }} onClose={() => setHand(undefined)} onSaved={() => { setHand(undefined); onChange(); }} />}
    </div>
  );
}
