/**
 * CLIProxyAPI updater (Settings > Models > Subscriptions). The hub tracks the
 * upstream stable releases, checks each one, swaps it in between 02:00 and
 * 06:00 local time and goes back when errors rise. Releases are not signed,
 * so automatic updates need a one-time trust. Only type declarations live
 * here (see client/index.ts).
 */

/** stable: track upstream releases at least 24 h old. off: no automatic update; the Update button still works. */
export type CpaUpdateChannel = 'stable' | 'off';

export type CpaUpdatePhase = 'idle' | 'verifying' | 'staged' | 'swapping' | 'watching' | 'rolledback' | 'failed';

export interface CpaUpdateState {
  channel: CpaUpdateChannel;
  /** The owner trusted the unsigned releases, once. Automatic updates need it. */
  trusted: boolean;
  /** The version that runs, such as v8.1.23. */
  running: string;
  /** The newest release that passed the age check and is not in badTags. */
  candidate?: { tag: string; publishedAt: number; notes: string };
  phase: CpaUpdatePhase;
  /** Tags that were rolled back or failed their checks. Never installed again. */
  badTags: string[];
  lastError?: string;
  /** When the hub last read the release list. */
  lastCheck?: number;
  /** The previous program is kept, so Roll back can restore it. */
  canRollback: boolean;
}

/** PUT /api/cliproxy/update/channel. trust: true is the one-time OK for unsigned releases; left out, it keeps its value. */
export interface CpaUpdateChannelInput {
  channel: CpaUpdateChannel;
  trust?: boolean;
}
