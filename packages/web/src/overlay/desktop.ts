/**
 * The overlay's side of the desktop IPC (docs/design/MEETING-MODE.md 2.1.1,
 * 3.3). Every command returns at once on the Rust side; transcript and
 * answers come over the WebSocket, never through here. Outside the desktop
 * app (a browser, the mock) there is no desktop and calls return undefined.
 */
import type { DesktopMeetingStatus } from './wire';
import type { Display, Placed, Rect } from './place';

type Invoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
type Listen = <T>(event: string, cb: (e: { payload: T }) => void) => Promise<() => void>;

export interface Desktop {
  invoke: Invoke;
  listen: Listen;
}

let override: Desktop | undefined;

/** The mock installs its fake desktop here (mock/meetings.ts). */
export function setDesktop(d: Desktop | undefined) {
  override = d;
}

export function desktop(): Desktop | undefined {
  if (override) return override;
  if (typeof window === 'undefined') return undefined;
  const w = window as unknown as { __TAURI__?: { core?: { invoke?: Invoke }; event?: { listen?: Listen } }; __TAURI_INTERNALS__?: { invoke?: Invoke } };
  const invoke = w.__TAURI__?.core?.invoke ?? w.__TAURI_INTERNALS__?.invoke;
  if (!invoke) return undefined;
  const listen: Listen = w.__TAURI__?.event?.listen ?? (async () => () => undefined);
  return { invoke, listen };
}

export const ipc = {
  open: (meetingId: string) => desktop()?.invoke<void>('meeting_open', { meetingId }),
  status: () => desktop()?.invoke<DesktopMeetingStatus>('meeting_status'),
  start: (meetingId: string) => desktop()?.invoke<void>('meeting_start', { meetingId }),
  pause: (paused: boolean) => desktop()?.invoke<void>('meeting_pause', { paused }),
  /** Stops listening; resolves once the last words reached the hub, or after 20 s with how many did not. */
  stop: () => desktop()?.invoke<number | undefined>('meeting_stop'),
  clickThrough: (on: boolean) => desktop()?.invoke<void>('meeting_click_through', { on }),
  hide: () => desktop()?.invoke<void>('meeting_hide'),
  focusable: (on: boolean) => desktop()?.invoke<void>('meeting_focusable', { on }),
  /** The displays for placement (meeting/place.rs, overlay/place.ts). */
  displays: () => desktop()?.invoke<{ displays: Display[]; window?: Rect; mac: boolean }>('meeting_displays'),
  /** Top left in desktop units, size in CSS px; notch puts it over the menu bar, blur is the native blur behind it. */
  place: (r: Placed, notch: boolean, blur: boolean) => desktop()?.invoke<void>('meeting_place', { x: r.x, y: r.y, width: r.w, height: r.h, notch, blur }),
  /** Cloud speech to text failed: try again now. */
  sttRetry: () => desktop()?.invoke<void>('meeting_stt_retry'),
  /** Meetings on or off for this account (Settings, Appearance, Modes): the tray's meeting items and the overlay hotkey come and go with it. Main window only. */
  enabled: (on: boolean) => desktop()?.invoke<void>('meeting_enabled', { on }),
};
