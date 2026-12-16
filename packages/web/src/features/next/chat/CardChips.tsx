/**
 * The Next composer card (r7 DESIGN.md §3, round 2's composer): the folder
 * and mode chips above it on a new conversation, the action row inside it
 * (+, the model chip, the permission, options, then aside, mic, ring and
 * Send), and the line under it (the usage summary and the place chips).
 * Behaviour comes from the composers; this file is only the layout and
 * the two start chips.
 */
import { useEffect, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { Folder, ShieldAlert, ShieldHalf } from 'lucide-react';
import type { PermissionMode } from '@conclave/core/types';
import { SelectMenu } from '@/components/ui/Select';
import { Rim, type RimState } from '@/components/motion';
import { cn } from '@/lib/text';
import { PERMISSION_MODES } from '@/features/chat/modes';
import { MODE_ICONS, MORE_MODES, openNew, useCurrentMode } from '@/features/home/ModeSwitch';
import { useShownModes } from '@/features/home/modes';
import { START_MODES, type StartMode } from '@/features/home/start';
import { useFolders, wireFolders } from '@/features/next/side/folders';

const MORE = '__more';
const NONE = '__none';

/** The chips over the card: where it is saved and what kind of conversation it starts. */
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
          <span data-nx-label="" className="truncate">
            {cur?.name ?? 'No folder'}
          </span>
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
          <Icon className="size-[17px] shrink-0" strokeWidth={1.75} aria-hidden />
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
      className={cn('relative rounded-[20px] border-[1.5px] bg-raise transition-[border-color] duration-[var(--dur-1)] has-[textarea:focus]:border-fg-2', drag ? 'border-signal' : 'border-rule')}
    >
      <Rim state={rim === 'waiting' ? 'idle' : rim} />
      {top}
      {field}
      <div data-nx-row="" className="flex min-w-0 items-center gap-0.5 px-2 pt-0.5 pb-2 phone:px-1.5 phone:pb-1.5">
        {row}
      </div>
    </div>
  );
}

/** The line under the card: the usage summary at the left, the rest at the right. */
export function NextUnder({ left, right }: { left?: ReactNode; right?: ReactNode }) {
  if (!left && !right) return null;
  return (
    <div data-nx-under="" className="mt-1.5 flex min-h-7 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-1 phone:min-h-9">
      <div className="flex min-w-0 flex-1 items-center">{left}</div>
      <div className="flex min-w-0 shrink-0 flex-wrap items-center justify-end gap-0.5">{right}</div>
    </div>
  );
}

/** The textarea's classes on a computer: round 2's roomier writing line. Phones keep PHONE_FIELD (16px, no zoom). */
export const NX_FIELD = 'block w-full resize-none bg-transparent px-[18px] pt-[14px] pb-1 text-[15px] leading-[1.5] text-fg outline-none placeholder:text-fg-3 focus-visible:outline-none';
