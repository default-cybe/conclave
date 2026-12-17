/**
 * The Next composer card (r8 DESIGN.md §3): inside the card only +, the
 * model chip, Steer while a turn runs, the mic and Send. The slim row under
 * it holds the permission (Edits), the usage line and the context ring at
 * the left, the rest and Options last at the right. Above the card, one
 * plain context line shows only when the mode is not the default.
 * Behaviour comes from the composers; this file is only the layout and
 * the start chips.
 */
import { Fragment, useEffect, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { Folder, ShieldAlert, ShieldHalf, X } from 'lucide-react';
import type { PermissionMode } from '@conclave/core/types';
import { SelectMenu } from '@/components/ui/Select';
import { Rim, type RimState } from '@/components/motion';
import { cn } from '@/lib/text';
import { PERMISSION_MODES } from '@/features/chat/modes';
import { MODE_ICONS, MORE_MODES, openNew, useCurrentMode } from '@/features/home/ModeSwitch';
import { useShownModes } from '@/features/home/modes';
import { START_MODES, type StartMode } from '@/features/home/start';
import { useFolders, wireFolders } from '@/features/next/side/folders';
import type { MenuItem } from '@/components/ui/Overlay';
import { actionOf, SlotActions, useOverflow, useSlot, type SlotCtx, type SlotName } from '@/lib/next/theme';

/**
 * One composer slot rendered from the theme pack (r8 DESIGN.md 4.6): a widget id
 * draws from the composer's own map `w` (a falsy entry draws nothing), any other
 * id is its registered action. The bottom right also lists composer actions the
 * pack placed nowhere, before Options, so nothing becomes unreachable.
 */
export function Fill({ slot, ctx, w }: { slot: SlotName; ctx: SlotCtx; w: Record<string, ReactNode> }) {
  const ids = useSlot(slot, ctx);
  // only actions that name the composer as home: one without a home would land in every surface's overflow
  const spare = useOverflow('composer.bottom.right', ctx)
    .filter((a) => a.home === 'composer.bottom.right')
    .map((a) => a.id);
  const at = ids.includes('options') ? ids.indexOf('options') : ids.length;
  const all = slot !== 'composer.bottom.right' || !spare.length ? ids : [...ids.slice(0, at), ...spare, ...ids.slice(at)];
  return all.map((id) => (id in w ? <Fragment key={id}>{w[id]}</Fragment> : <SlotActions key={id} slot={slot} ctx={ctx} as="bar" ids={[id]} />));
}

/** composer.plus as menu rows: each registered action the pack lists (attach files stays first, built in). */
export function usePlusItems(ctx: SlotCtx): MenuItem[] {
  const ids = useSlot('composer.plus', ctx);
  const spare = useOverflow('composer.plus', ctx).filter((a) => a.home === 'composer.plus');
  return [...ids, ...spare.map((a) => a.id)].flatMap((id) => {
    const a = actionOf(id);
    return a ? [{ label: a.label, onSelect: () => a.run(ctx) }] : [];
  });
}

const MORE = '__more';
const NONE = '__none';

/** One plain line over the card when a new conversation does not start as a chat: "Starts a Code session" with × back to Chat. */
export function NextScope() {
  const [, navigate] = useLocation();
  const mode = useCurrentMode();
  const words = scopeWords(mode);
  if (!words) return null;
  const Icon = MODE_ICONS[mode];
  return (
    <div data-nx-scope="" className="mb-1 flex h-7 min-w-0 items-center gap-1.5 px-1 text-[13px] text-fg-3">
      <Icon className="size-[15px] shrink-0" strokeWidth={1.75} aria-hidden />
      <span className="min-w-0 truncate">{words}</span>
      <button type="button" aria-label="Start a chat instead" title="Start a chat instead" onClick={() => openNew('chat', navigate)} className="nx-press relative grid size-6 shrink-0 place-items-center rounded-[6px] text-fg-4 after:absolute after:-inset-2 hov:bg-hover hov:text-fg">
        <X className="size-[14px]" strokeWidth={1.75} aria-hidden />
      </button>
    </div>
  );
}

/** The scope line's words; null for Chat, the default, so the line stays away. */
export function scopeWords(mode: StartMode): string | null {
  if (mode === 'chat') return null;
  const label = START_MODES.find((m) => m.value === mode)?.label ?? mode;
  return mode === 'assistant' ? 'Asks your Assistant' : `Starts a ${label} session`;
}

/** The chips over the card: where it is saved and what kind of conversation it starts. (v2; a pack may bring them back.) */
export function NextUpper({ children }: { children: ReactNode }) {
  return (
    <div data-nx-upper="" className="mb-2 flex min-w-0 flex-wrap items-center gap-1.5">
      {children}
    </div>
  );
}

/** Chat, Assistant, Code, Security, Canvas: the same list and the same open as the sidebar's switch. */
export function NextModeChip() {
  const [, navigate] = useLocation();
  const mode = useCurrentMode();
  const modes = useShownModes();
  const Icon = MODE_ICONS[mode];
  const label = START_MODES.find((m) => m.value === mode)?.label ?? 'Chat';
  return (
    <SelectMenu
      look="text"
      label={`What to start, ${label}`}
      value={mode as string}
      width={300}
      face={
        <span className="flex items-center gap-2">
          <Icon className="size-[17px] shrink-0" strokeWidth={1.75} aria-hidden />
          <span data-nx-label="">{label}</span>
        </span>
      }
      options={[
        ...modes.map((m) => ({ value: m.value as string, label: m.label, detail: m.detail })),
        ...(modes.length < START_MODES.length ? [{ value: MORE, label: 'More modes', detail: 'Turn on Security, Canvas or Meetings.' }] : []),
      ]}
      onChange={(v) => (v === MORE ? navigate(MORE_MODES) : openNew(v as StartMode, navigate))}
    />
  );
}

/** The chat folder a new chat is filed in once it exists. No folders yet: no chip. */
export function NextChatFolderChip({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const list = useFolders((s) => s.list);
  // a phone has no side panel mounted to load the folders: the chip loads them itself
  useEffect(() => {
    if (!useFolders.getState().loaded) wireFolders();
  }, []);
  if (!list.length) return null;
  const cur = list.find((f) => f.id === value);
  return (
    <SelectMenu
      look="text"
      label={`Folder, ${cur?.name ?? 'none'}`}
      value={cur ? cur.id : NONE}
      width={260}
      face={
        <span className="flex min-w-0 items-center gap-2">
          <Folder className="size-[17px] shrink-0" strokeWidth={1.75} aria-hidden />
          {/* r8: no "No folder" words under the card; the icon alone until a folder is picked */}
          {cur && (
            <span data-nx-label="" className="truncate">
              {cur.name}
            </span>
          )}
        </span>
      }
      options={[{ value: NONE, label: 'No folder', detail: 'It stays under Recent' }, ...list.map((f) => ({ value: f.id, label: f.name }))]}
      onChange={(v) => onChange(v === NONE ? null : v)}
    />
  );
}

/** "Ask", "Edits", "Plan", "Bypass": the permission mode in one short word; the menu keeps the full names. */
export const PERMISSION_SHORT: Record<PermissionMode, string> = { default: 'Ask', acceptEdits: 'Edits', plan: 'Plan', bypass: 'Bypass' };

export function NextPermission({ value, onChange }: { value: PermissionMode; onChange: (m: PermissionMode) => void }) {
  const bypass = value === 'bypass';
  const Icon = bypass ? ShieldAlert : ShieldHalf;
  return (
    <SelectMenu
      look="text"
      label={`Permissions, ${PERMISSION_MODES.find((p) => p.value === value)?.label ?? value}`}
      value={value}
      width={280}
      // Bypass stays red wherever it shows, so it is never missed (design review #6)
      className={cn(bypass && 'bg-[color-mix(in_oklab,var(--fault)_14%,transparent)] text-fault hov:text-fault aria-expanded:text-fault')}
      face={
        <span className="flex items-center gap-1.5">
          <Icon className="size-[15px] shrink-0" strokeWidth={1.75} aria-hidden />
          <span data-nx-label="">{PERMISSION_SHORT[value]}</span>
        </span>
      }
      options={PERMISSION_MODES.map((p) => ({ value: p.value, label: p.value === 'bypass' ? <span className="text-fault">{p.label}</span> : p.label, detail: p.description }))}
      onChange={onChange}
    />
  );
}

/** The card: an optional strip on top, the field, and the action row. */
export function NextCard({ rim, drag, top, field, row }: { rim: RimState; drag?: boolean; top?: ReactNode; field: ReactNode; row: ReactNode }) {
  return (
    <div
      data-nx-composer=""
      className={cn('relative rounded-[14px] border bg-raise transition-[border-color] duration-[var(--dur-1)] has-[textarea:focus]:border-fg-3', drag ? 'border-signal' : 'border-rule-2')}
    >
      <Rim state={rim === 'waiting' ? 'idle' : rim} />
      {top}
      {field}
      <div data-nx-row="" className="flex min-w-0 items-center gap-0.5 px-1 pt-0.5 pb-1">
        {row}
      </div>
    </div>
  );
}

/** The line under the card: Edits, usage and the ring at the left; the rest with Options last at the right. */
export function NextUnder({ left, right }: { left?: ReactNode; right?: ReactNode }) {
  if (!left && !right) return null;
  return (
    <div data-nx-under="" className="mt-1 flex min-h-7 min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 px-0.5 phone:min-h-9">
      <div className="flex min-w-0 flex-1 items-center gap-0.5">{left}</div>
      <div className="flex min-w-0 shrink-0 flex-wrap items-center justify-end gap-0.5">{right}</div>
    </div>
  );
}

/** The textarea's classes on a computer: round 2's roomier writing line. Phones keep PHONE_FIELD (16px, no zoom). */
export const NX_FIELD = 'block w-full resize-none bg-transparent px-[18px] pt-[14px] pb-1 text-[15px] leading-[1.5] text-fg outline-none placeholder:text-fg-3 focus-visible:outline-none';
