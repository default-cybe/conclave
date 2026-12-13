import { useEffect, useState } from 'react';
import type { SubscriptionModelExtra, SubscriptionsMode } from '@conclave/core/client';
import { api } from '@/lib/api';
import { useIsMobile } from '@/lib/hooks';
import { useIsOwner } from '@/lib/people';
import { Button } from '@/components/ui/Button';
import { Checkbox, Field, Input } from '@/components/ui/Field';
import { SelectMenu } from '@/components/ui/Select';
import { ConfirmDialog, Dialog } from '@/components/ui/Overlay';
import { errText } from './parts';

type Template = Omit<SubscriptionModelExtra, 'like'>;
type ModelState = { extras: SubscriptionModelExtra[]; templates: Template[] };
const FLAGS = ['vision', 'reasoning'] as const;

export function manualModelErrors(input: SubscriptionModelExtra, templates: Template[], extras: SubscriptionModelExtra[]) {
  const errors: Record<string, string> = {};
  if (!/^(?=.{1,128}$)[a-zA-Z0-9][a-zA-Z0-9._:-]*(?:\/[a-zA-Z0-9][a-zA-Z0-9._:-]*)*$/.test(input.id)) errors.id = 'Use 1–128 letters, digits, dots, colons, underscores, dashes or slashes. Each slash-separated segment must start with a letter or digit.';
  if (input.name !== undefined && (!input.name.trim() || input.name.length > 128 || /[\x00-\x1f\x7f]/.test(input.name))) errors.name = 'Use a name with 1–128 characters and no control characters.';
  if (!templates.some((t) => t.vendor === input.vendor)) errors.vendor = 'Choose a provider from the catalog.';
  const template = templates.find((t) => t.vendor === input.vendor && t.id === input.like);
  if (!template) errors.like = 'Choose a model from this provider to copy capabilities from.';
  if ([...templates, ...extras].some((t) => t.vendor === input.vendor && t.id === input.id)) errors.id = 'This provider already has that model. Choose another id.';
  if (input.contextWindow !== undefined && (!Number.isSafeInteger(input.contextWindow) || input.contextWindow <= 0 || !template?.contextWindow || input.contextWindow > template.contextWindow)) errors.contextWindow = template?.contextWindow ? `Use a whole number from 1 to ${template.contextWindow.toLocaleString('en-US')}.` : 'This template has no known context size. Leave it empty.';
  if (template && FLAGS.some((flag) => input[flag] && !template[flag])) errors.flags = 'Capabilities cannot exceed the copied model.';
  return errors;
}

export function ManualModels({ mode, onChange }: { mode: SubscriptionsMode; onChange: () => void }) {
  const owner = useIsOwner();
  return owner && mode === 'builtin' ? <ManualModelList onChange={onChange} /> : null;
}

function ManualModelList({ onChange }: { onChange: () => void }) {
  const [state, setState] = useState<ModelState>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [open, setOpen] = useState(false);
  const [remove, setRemove] = useState<SubscriptionModelExtra>();
  const size = useIsMobile() ? 'touch' : 'sm';
  useEffect(() => {
    let alive = true;
    setError('');
    api().subscriptionModelExtras().then((s) => { if (alive) setState(s); }).catch((e) => { if (alive) setError(errText(e)); });
    return () => { alive = false; };
  }, [retry]);
  return (
    <div className="space-y-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-fg">Models added by hand</p>
          <p className="mt-1 text-[12px] text-fg-3 phone:text-[13px]">For catalog gaps. Copy capabilities, probe the route, then save. Defaults stay unchanged.</p>
        </div>
        <Button variant="outline" size={size} disabled={!state?.templates.length} onClick={() => setOpen(true)}>Add model by hand</Button>
      </div>
      {!state && !error && <p role="status" className="text-[12px] text-fg-3">Loading catalog templates</p>}
      {state && !state.templates.length && <p className="text-[12px] text-fg-3">No catalog templates available. Refresh models, then reopen this page.</p>}
      {state?.extras.map((m) => (
        <div key={`${m.vendor}/${m.id}`} className="flex items-start justify-between gap-3 border-t border-rule pt-3">
          <div className="min-w-0">
            <p className="break-words text-[13px] text-fg">{m.name ?? m.id}</p>
            <p className="mt-1 break-all font-mono text-[12px] text-fg-3">{m.vendor} / {m.id}</p>
            <p className="mt-1 break-words text-[12px] text-fg-3">Copied from {m.like}</p>
          </div>
          <Button variant="quiet" size={size} aria-label={`Remove ${m.id}`} onClick={() => { setError(''); setRemove(m); }}>Remove</Button>
        </div>
      ))}
      {error && <div role="alert" className="text-[13px] text-fault">{error} {!state && <Button variant="quiet" size={size} onClick={() => setRetry((n) => n + 1)}>Try again</Button>}</div>}
      {open && state && <ManualModelForm state={state} onClose={() => setOpen(false)} onSaved={(s) => { setState(s); setOpen(false); onChange(); }} />}
      <ConfirmDialog open={!!remove} onClose={() => setRemove(undefined)} title={`Remove ${remove?.name ?? remove?.id ?? 'model'}?`} body="Only the hand-added entry is removed. Upstream catalog models and your defaults are not changed." confirm="Remove" busy="Removing" onConfirm={async () => {
        if (!remove) return;
        try { setState(await api().removeSubscriptionModel(remove.vendor, remove.id)); onChange(); }
        catch (e) { setError(errText(e)); }
      }} />
    </div>
  );
}

export function ManualModelForm({ state, onClose, onSaved }: { state: ModelState; onClose: () => void; onSaved: (s: ModelState) => void }) {
  const [input, setInput] = useState<SubscriptionModelExtra>({ id: '', vendor: '', like: '' });
  const [context, setContext] = useState('');
  const [probed, setProbed] = useState(false);
  const [busy, setBusy] = useState<'probe' | 'save'>();
  const [error, setError] = useState('');
  const size = useIsMobile() ? 'touch' : 'md';
  const template = state.templates.find((t) => t.vendor === input.vendor && t.id === input.like);
  const value = { ...input, ...(context.trim() ? { contextWindow: /^\d+$/.test(context.trim()) ? Number(context) : NaN } : {}) };
  const errors = manualModelErrors(value, state.templates, state.extras);
  const valid = !Object.keys(errors).length;
  const change = (patch: Partial<SubscriptionModelExtra>) => { setInput((i) => ({ ...i, ...patch })); setProbed(false); setError(''); };
  const run = async (action: 'probe' | 'save') => {
    if (busy || !valid || (action === 'save' && !probed)) return;
    setBusy(action);
    setError('');
    try {
      if (action === 'probe') { await api().probeSubscriptionModel(value); setProbed(true); }
      else onSaved(await api().addSubscriptionModel(value));
    } catch (e) { setProbed(false); setError(errText(e)); }
    finally { setBusy(undefined); }
  };
  return (
    <Dialog open onClose={() => { if (!busy) onClose(); }} title="Add model by hand" description="Fill a catalog gap without changing your defaults. Capabilities can only match or restrict the copied model." width={560} footerRule footer={<>
      <Button variant="quiet" size={size} disabled={!!busy} onClick={onClose}>Cancel</Button>
      <Button variant="outline" size={size} disabled={!valid || !!busy} busy={busy === 'probe' ? 'Probing' : false} onClick={() => void run('probe')}>Probe</Button>
      <Button variant="solid" size={size} disabled={!valid || !probed || !!busy} busy={busy === 'save' ? 'Saving' : false} onClick={() => void run('save')}>Save</Button>
    </>}>
      <fieldset disabled={!!busy} className="min-w-0 space-y-4 pt-3">
        <Field label="Model id" help="Use the exact upstream id, not a model-picker prefix." error={input.id ? errors.id : undefined}>
          <Input mono value={input.id} placeholder="gpt-6.3-astra" onChange={(e) => change({ id: e.target.value })} />
        </Field>
        <Field label="Provider / route" help="The catalog section that routes this model.">
          <SelectMenu label="Provider / route" value={input.vendor || undefined} placeholder="Choose a catalog section" options={[...new Set(state.templates.map((t) => t.vendor))].map((vendor) => ({ value: vendor, label: vendor }))} onChange={(vendor) => { change({ vendor, like: '', vision: undefined, reasoning: undefined }); setContext(''); }} />
        </Field>
        <Field label="Copy capabilities from" help="Required. Only models in the selected catalog section appear.">
          <SelectMenu label="Copy capabilities from" value={input.like || undefined} placeholder="Choose a model" disabled={!input.vendor} options={state.templates.filter((t) => t.vendor === input.vendor).map((t) => ({ value: t.id, label: t.name ?? t.id, detail: t.id }))} onChange={(like) => {
            const t = state.templates.find((m) => m.vendor === input.vendor && m.id === like)!;
            change({ like, vision: !!t.vision, reasoning: !!t.reasoning }); setContext('');
          }} />
        </Field>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Display name" optional error={errors.name}><Input value={input.name ?? ''} placeholder="Upstream model name" onChange={(e) => change({ name: e.target.value || undefined })} /></Field>
          <Field label="Context size" optional error={errors.contextWindow} help={template?.contextWindow ? `Default ${template.contextWindow.toLocaleString('en-US')} tokens. You can lower it.` : 'Uses the copied model’s context size.'}>
            <Input mono inputMode="numeric" value={context} disabled={!template?.contextWindow} placeholder={template?.contextWindow?.toString() ?? 'From template'} onChange={(e) => { setContext(e.target.value); setProbed(false); setError(''); }} />
          </Field>
        </div>
        <div>
          <p className="mb-1 text-[12px] font-medium text-fg-2">Capabilities</p>
          {FLAGS.map((flag) => <Checkbox key={flag} label={flag === 'vision' ? 'Vision' : 'Reasoning'} checked={!!input[flag]} disabled={!template?.[flag]} onChange={(checked) => change({ [flag]: checked })} />)}
          <p className="mt-1 text-[12px] text-fg-3">Unavailable capabilities cannot be enabled. Tool support follows the template.</p>
        </div>
      </fieldset>
      <p role={error ? 'alert' : 'status'} className={`mt-4 text-[13px] ${error ? 'text-fault' : probed ? 'text-ok' : 'text-fg-3'}`}>{error || (probed ? 'Probe passed. This exact entry is ready to save.' : 'Probe the model before saving. Any change needs a new probe.')}</p>
    </Dialog>
  );
}
