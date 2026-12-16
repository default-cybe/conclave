/**
 * Files from any online device in the @ menu (#573, r5 DESIGN.md §6): a row
 * of devices on top (the session's first, then every other online one;
 * offline ones greyed with "Offline"). A file from the session's own device
 * goes in as its path, as in Classic; one from another device is read through
 * GET /api/devices/:id/file and attached, named "<device>: <name>", so the
 * agent gets its contents wherever it runs.
 */
import type { Device } from '@conclave/core/types';
import { api } from '@/lib/api';
import { toast } from '@/store/store';
import { cn } from '@/lib/text';
import { uploadPicked, type UploadedPick } from '@/features/conversation/ComposerParts';

/** The session's device first, then the others by name. */
export function deviceOrder(devices: Record<string, Device>, current: string): Device[] {
  const all = Object.values(devices);
  const mine = all.find((d) => d.id === current);
  return [...(mine ? [mine] : []), ...all.filter((d) => d.id !== current).sort((a, b) => a.name.localeCompare(b.name))];
}

export function DeviceRow({ devices, current, value, onPick }: { devices: Record<string, Device>; current: string; value: string; onPick: (id: string) => void }) {
  const list = deviceOrder(devices, current);
  if (list.length < 2) return null;
  return (
    <div role="tablist" aria-label="Device" className="flex items-center gap-0.5 overflow-x-auto border-b border-rule px-1 pb-1">
      {list.map((d) => (
        <button
          key={d.id}
          type="button"
          role="tab"
          aria-selected={d.id === value}
          disabled={!d.online}
          title={d.online ? undefined : `${d.name} is offline`}
          onMouseDown={(e) => {
            e.preventDefault();
            if (d.online) onPick(d.id);
          }}
          className={cn('flex h-7 shrink-0 items-center gap-1.5 rounded-[6px] px-2 text-[12.5px] whitespace-nowrap disabled:cursor-default', d.id === value ? 'bg-hover font-medium text-fg' : 'text-fg-3 hov:text-fg', !d.online && 'opacity-50')}
        >
          <span aria-hidden className={cn('size-1.5 rounded-full', d.online ? 'bg-ok' : 'bg-fg-4')} />
          {d.id === current ? `${d.name} (here)` : d.name}
          {!d.online && <span className="text-[11px]">Offline</span>}
        </button>
      ))}
    </div>
  );
}

/** Read a text file from another device and attach it. Undefined when it could not be read (a toast says why). */
export async function attachFromDevice(device: Device, path: string): Promise<UploadedPick | undefined> {
  const name = path.slice(path.lastIndexOf('/') + 1);
  try {
    const r = await api().readDeviceFile(device.id, path);
    // shortcut: text files only (the route reads text, 200 KB at most); binary needs a bytes route on the hub
    const file = new File([r.content], `${device.name}: ${name}`, { type: 'text/plain' });
    const [up] = await uploadPicked([file]);
    if (up && r.truncated) toast({ title: `${name} was cut to its first 200 KB.`, level: 'info' });
    return up;
  } catch (err) {
    toast({ title: err instanceof Error ? err.message : `Could not read ${name} from ${device.name}.`, level: 'error' });
    return undefined;
  }
}
