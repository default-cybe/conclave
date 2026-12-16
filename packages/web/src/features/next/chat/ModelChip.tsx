/**
 * The Next composer's model chip (r5 DESIGN.md §6): the provider mark, the
 * model's name and its effort in fg-3 ("Sonnet 5.5 High"). No border, no
 * fill. It opens Classic's picker body unchanged (Effort, the subagent
 * switch, search, providers, Pinned, Recent, by maker). Phones shorten the
 * name first, never the effort.
 */
import { useRef, useState } from 'react';
import type { Session } from '@conclave/core/types';
import { ModelMark } from '@/components/logo';
import { Popover } from '@/components/ui/Overlay';
import { modelName } from '@/lib/models';
import { effortLabel, useModelEffort } from '@/lib/effort';
import { effortShown, ModelEffortBody, type PickerProps } from '@/features/conversation/ComposerParts';
import { SameModelDot } from '@/features/conversation/PhoneBox';

export function ModelChip({ session, ...p }: PickerProps & { session?: Session }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const e = useModelEffort(p.model);
  const shown = effortShown(p.value, e, p.follow);
  const effort = e && shown && shown !== 'off' && e.levels.length > 1 ? effortLabel(shown, e) : '';
  const name = modelName(p.model) || 'Choose a model';
  return (
    <>
      <button
        ref={ref}
        type="button"
        data-chip="model"
        data-nx-chip=""
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Model and effort, ${name}${effort ? ` ${effort}` : ''}${p.sameModel ? ', same model for all work' : ''}`}
        title={session ? `${name}${effort ? ` ${effort}` : ''}` : undefined}
        onClick={() => setOpen((o) => !o)}
        className="nx-press flex h-7 min-w-0 shrink items-center rounded-[8px] px-1.5 text-[13px] leading-[18px] hov:bg-hover phone:h-9"
      >
        {p.sameModel && <SameModelDot />}
        <ModelMark model={p.model} size={16} tone="brand" className="shrink-0" />
        <span className="ml-1.5 min-w-0 truncate font-medium text-fg">{name}</span>
        {effort && <span className="ml-1 shrink-0 text-[12px] text-fg-3">{effort}</span>}
      </button>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} placement="top-end" width={400} maxHeight={520} label="Model and effort" sheetTitle="Model and effort">
        <ModelEffortBody {...p} onDone={() => setOpen(false)} />
      </Popover>
    </>
  );
}
