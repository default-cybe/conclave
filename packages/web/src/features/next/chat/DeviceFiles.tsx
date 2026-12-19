/**
 * Files from any online device in the @ menu (#573, r5 DESIGN.md §6): a row
 * of devices on top (the session's first, then every other online one;
 * offline ones greyed with "Offline"). A file from the session's own device
 * goes in as its path, as in Classic; one from another device is read through
 * GET /api/devices/:id/file and attached, named "<device>: <name>", so the
 * agent gets its contents wherever it runs.
 */
import { useEffect, useState } from 'react';
import { ApiError } from '@conclave/core/client';
import type { Device } from '@conclave/core/types';
import { toast, useHub } from '@/store/store';
import { api } from '@/lib/api';
import { cn, fuzzyFilter } from '@/lib/text';
import { uploadPicked, type UploadedPick } from '@/features/conversation/ComposerParts';

/** The session's device first, then the others by name. */
export function deviceOrder(devices: Record<string, Device>, current: string): Device[] {
  const all = Object.values(devices);
  const mine = all.find((d) => d.id === current);
  return [...(mine ? [mine] : []), ...all.filter((d) => d.id !== current).sort((a, b) => a.name.localeCompare(b.name))];
}

/** Why a device's folder did not list, in a few words for the @ menu and the folder pickers. */
export function browseReason(err: unknown): string {
  const status = err instanceof ApiError ? err.status : 0;
  const msg = err instanceof Error ? err.message : String(err);
  if (status === 409) return 'Offline';
  if (status === 403 || /EACCES|EPERM|refused|not allowed|private/i.test(msg)) return `Refused: ${msg}`;
  if (/ENOENT|no such file|cannot find/i.test(msg)) return 'Folder not found';
  if (status === 404) return 'Device not connected';
  return msg || 'Could not list this folder';
}

/** `pickOffline` lets an offline device be picked (a folder can wait for it); the @ menu needs it online. */
export function DeviceRow({ devices, current, value, onPick, pickOffline }: { devices: Record<string, Device>; current: string; value: string; onPick: (id: string) => void; pickOffline?: boolean }) {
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
          disabled={!d.online && !pickOffline}
          title={d.online ? undefined : `${d.name} is offline`}
          onMouseDown={(e) => {
            e.preventDefault();
            if (d.online || pickOffline) onPick(d.id);
          }}
          // the keyboard (Enter, Space) clicks with detail 0; a mouse already picked on mousedown
          onClick={(e) => e.detail === 0 && (d.online || pickOffline) && onPick(d.id)}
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

const BINARY = /\.(png|jpe?g|gif|webp|bmp|ico|heic|tiff?|pdf|zip|gz|tgz|xz|bz2|7z|rar|tar|jar|exe|dll|so|dylib|bin|iso|dmg|mp[34]|mov|mkv|webm|wav|ogg|flac|woff2?|ttf|otf|class|o|a|sqlite|db|docx|xlsx|pptx)$/i;
export const TEXT_ONLY = 'Only text files can be attached from another device for now.';

/** Why a file from another device is not attached: GET /api/devices/:id/file reads text, so a binary would arrive mangled. `content` once read: a NUL or an undecodable byte. */
export function deviceFileRefusal(path: string, content?: string): string | undefined {
  // shortcut: text only until the hub has a bytes route; then attach images as images and the rest as files
  return BINARY.test(path) || (content !== undefined && /[\0\uFFFD]/.test(content)) ? TEXT_ONLY : undefined;
}

/** Read a text file from another device and attach it. Undefined when it could not be read (a toast says why). */
export async function attachFromDevice(device: Device, path: string): Promise<UploadedPick | undefined> {
  const name = path.split(/[\\/]/).pop() || path;
  try {
    if (deviceFileRefusal(name)) throw new Error(TEXT_ONLY);
    const r = await api().readDeviceFile(device.id, path);
    if (deviceFileRefusal(name, r.content)) throw new Error(TEXT_ONLY);
    const file = new File([r.content], `${device.name}: ${name}`, { type: 'text/plain' });
    const [up] = await uploadPicked([file]);
    if (up && r.truncated) toast({ title: `${name} was cut to its first 200 KB.`, level: 'info' });
    return up;
  } catch (err) {
    toast({ title: err instanceof Error ? err.message : `Could not read ${name} from ${device.name}.`, level: 'error' });
    return undefined;
  }
}

type Entry = { name: string; path: string; type: 'dir' | 'file' };

/**
 * The @ menu in a Chat (Next only): a chat has no folder, so it starts in the
 * hub's home ("local", ~) with the device row on top. A folder opens in
 * place; a file is read and attached, from any device. Off returns nothing.
 */
export function useChatAt(on: boolean, text: string, setText: (t: string) => void, onAttach: (up: UploadedPick) => void, shown: () => boolean) {
  const devices = useHub((s) => s.devices);
  const [device, setDevice] = useState('local');
  const [sel, setSel] = useState(0);
  // a list, or the reason it could not be read (browseReason)
  const [cache, setCache] = useState<Record<string, Entry[] | string>>({});
  const m = on ? /(^|\s)@([^\s@]*)$/.exec(text) : null;
  const query = m?.[2];
  const slash = query?.lastIndexOf('/') ?? -1;
  const dir = query === undefined ? undefined : slash >= 0 ? `~/${query.slice(0, slash)}` : '~';
  const key = `${device}:${dir}`;
  useEffect(() => {
    if (dir === undefined || cache[key]) return;
    let live = true;
    api()
      .browse(device, dir)
      .then((list) => live && setCache((c) => ({ ...c, [key]: list as Entry[] })))
      .catch((err) => live && setCache((c) => ({ ...c, [key]: browseReason(err) })));
    return () => {
      live = false;
    };
  }, [dir, key, device, cache]);
  const needle = query === undefined ? '' : query.slice(slash + 1);
  const got = cache[key];
  const error = typeof got === 'string' ? got : undefined;
  const all = [...(Array.isArray(got) ? got : [])].sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
  const items = (needle ? fuzzyFilter(all, needle, (f) => f.name) : all).slice(0, 10);
  const open = query !== undefined;
  useEffect(() => setSel(0), [query, device]);
  const pick = (f: Entry | undefined) => {
    if (!f || query === undefined) return;
    const before = text.slice(0, text.length - query.length);
    if (f.type === 'dir') return setText(`${before}${slash >= 0 ? query.slice(0, slash + 1) : ''}${f.name}/`);
    setText(before.replace(/@$/, ''));
    const d = devices[device];
    if (d) void attachFromDevice(d, f.path).then((up) => up && shown() && onAttach(up));
  };
  const onKey = (e: { key: string; shiftKey: boolean; preventDefault: () => void }): boolean => {
    if (!open) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (items.length) setSel((s) => (s + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length);
      return true;
    }
    if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey && items.length) {
      e.preventDefault();
      pick(items[sel]);
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setText(text.replace(/@[^\s@]*$/, ''));
      return true;
    }
    return false;
  };
  const box = open && (
    <div data-nx-menu="files" role="listbox" aria-label="Files" className="nx-menu absolute inset-x-0 bottom-[calc(100%+6px)] z-30 max-h-[min(360px,52vh)] overflow-y-auto rounded-[10px] border border-rule-2 bg-raise p-1 phone:max-h-[48dvh]">
      <DeviceRow devices={devices} current="local" value={device} onPick={setDevice} />
      {!items.length && <p className="m-0 px-2 py-2 text-[12.5px] text-fg-3">{devices[device]?.online === false ? 'Offline' : (error ?? (got ? 'Nothing here matches' : 'Reading…'))}</p>}
      {items.map((f, i) => (
        <div
          key={f.path}
          role="option"
          aria-selected={i === sel}
          onMouseMove={() => setSel(i)}
          onMouseDown={(e) => {
            e.preventDefault();
            pick(f);
          }}
          className={cn('flex min-h-[30px] cursor-default items-center gap-2 rounded-[var(--r-1)] px-2 text-[13px] phone:min-h-11 phone:text-[15px]', i === sel && 'bg-hover')}
        >
          <span className="mono min-w-0 truncate text-fg">{f.name}{f.type === 'dir' ? '/' : ''}</span>
        </div>
      ))}
    </div>
  );
  return { open, box, onKey };
}
