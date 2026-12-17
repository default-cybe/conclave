/**
 * The Next composer's model chip, inside the card's action row (round 2,
 * r7 DESIGN.md §3.1): the provider mark, the model's name and its effort in
 * fg-3 ("Astra High"), 40 high. No border, no fill. It opens Classic's
 * sectioned picker body unchanged (Effort, the subagent switch, search,
 * providers, Pinned, Recent, by maker). Narrow rows shorten the name first,
 * never the effort.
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
        className="nx-press flex h-10 min-w-0 shrink items-center rounded-[12px] px-2.5 text-[14.5px] leading-[20px] hov:bg-hover aria-expanded:bg-hover phone:h-11 phone:px-2"
      >
        {p.sameModel && <SameModelDot />}
        <ModelMark model={p.model} size={18} tone="brand" className="shrink-0" />
        <span data-nx-model-name="" className="ml-2 min-w-0 truncate font-semibold text-fg">{name}</span>
        {effort && <span className="ml-1.5 shrink-0 font-medium text-fg-3">{effort}</span>}
      </button>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} placement="top-start" width={400} maxHeight={560} label="Model and effort" sheetTitle="Model and effort">
        <ModelEffortBody {...p} onDone={() => setOpen(false)} />
      </Popover>
    </>
  );
}
