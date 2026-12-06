/**
 * A run's limits in the run view (#419, spec 7.2): the strip of calls waiting
 * on a route ("6 waiting on Claude plans, backing off 40 s") and the run's own
 * controls, kept in its meta and live at once: other families when busy,
 * priority on the routes, and live agents at once. Unset follows the hub.
 */
import { useState } from 'react';
import type { WorkflowRun } from '@conclave/core/client';
import { api } from '@/lib/api';
import { attempt, useHub } from '@/store/store';
import { useIsMobile } from '@/lib/hooks';
import { Button } from '@/components/ui/Button';
import { Input, OnOff, Segmented } from '@/components/ui/Field';
import { waitStrip } from './words';

export function WaitStrip({ run }: { run: WorkflowRun }) {
  const lines = waitStrip(run.waits);
  if (!lines.length) return null;
  return (
    <div role="status" className="mt-2 ml-11 text-[13px] text-warn phone:text-[14px]">
      {lines.join('. ')}.
    </div>
  );
}

const PRIORITY = [
  { value: 'low', label: 'Low' },
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'High' },
] as const;

export function RunControls({ run, live }: { run: WorkflowRun; live: boolean }) {
  const mobile = useIsMobile();
  const size = mobile ? 'md' : 'sm';
  const c = run.controls ?? {};
  // the hub's setting is where the run starts from (models.overflow.mode)
  const hubOverflow = useHub((s) => (s.config?.models as { overflow?: { mode?: string } } | undefined)?.overflow?.mode !== 'off');
  const [text, setText] = useState(c.concurrency ? String(c.concurrency) : '');
  const set = (patch: Parameters<ReturnType<typeof api>['setWorkflowControls']>[1]) => void attempt(() => api().setWorkflowControls(run.id, patch));
  const n = text.trim() ? Number(text.trim()) : null;
  const valid = n === null || (Number.isInteger(n) && n >= 1 && n <= 1000);
  const dirty = (n ?? undefined) !== c.concurrency;
  if (!live) return null;
  return (
    <section aria-label="Run limits" className="flex flex-wrap items-center gap-x-6 gap-y-3 text-[13px] phone:text-[14px]">
      <label className="flex items-center gap-2">
        <span className="text-fg-3">Other families when busy</span>
        <OnOff checked={c.overflow ?? hubOverflow} onChange={(v) => set({ overflow: v === hubOverflow ? null : v })} label="Other families when busy" size={size} />
      </label>
      <label className="flex items-center gap-2">
        <span className="text-fg-3">Priority</span>
        <Segmented label="Priority" size={size} value={c.priority ?? 'normal'} onChange={(v) => set({ priority: v === 'normal' ? null : v })} options={[...PRIORITY]} />
      </label>
      <label className="flex items-center gap-2">
        <span className="text-fg-3">At once</span>
        <Input mono inputMode="numeric" size="sm" value={text} placeholder="No cap" onChange={(e) => setText(e.target.value)} aria-label="Agents at once in this run" className="w-[72px]!" invalid={!valid} />
        {dirty && (
          <Button variant="solid" size={mobile ? 'touch' : 'sm'} disabled={!valid} onClick={() => set({ concurrency: n })}>
            Save
          </Button>
        )}
      </label>
    </section>
  );
}
