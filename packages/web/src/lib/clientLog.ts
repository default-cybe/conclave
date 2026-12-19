/**
 * What this app tells the hub's log files about itself (docs/DESIGN.md 33):
 * connects and reconnects, failed requests with their status, render errors,
 * script errors, and push and notification failures. The web app, the
 * desktop app and the iPhone app are the same code, so all three send it.
 *
 * Events wait in a queue and go in batches (POST /api/logs/client): every
 * 30 seconds, soon after 20 are waiting, and when the app goes to the
 * background. At most 200 wait and 60 are taken a minute; the same event
 * again within 10 seconds counts on the one before. Only event names,
 * statuses, paths with their ids folded and short error messages go, never
 * text from a chat.
 *
 * Slowness: tasks that held the main thread over 50 ms (PerformanceObserver
 * 'longtask', where the browser has it) go as one perf.longtasks summary a
 * minute at most, and the JS heap (performance.memory, Chromium only) as
 * perf.memory every 5 minutes. The observer is the browser's own: nothing
 * runs per frame. Where there is no longtask (WebKitGTK, the Linux app),
 * frames are timed only for 2 seconds after input, and gaps over 50 ms go as
 * one perf.frames summary a minute at most: an idle page draws no frames.
 */
import type { ClientLogBatch, ClientLogEvent, LogLevel } from '@conclave/core/client';
import { version as CLIENT_VERSION } from '../../package.json';

const MAX_QUEUE = 200;
const PER_MINUTE = 60;
const BATCH = 50;
const FLUSH_MS = 30_000;
const SOON_AT = 20;
const SAME_WITHIN_MS = 10_000;

type Sender = (batch: ClientLogBatch) => Promise<unknown>;

let queue: ClientLogEvent[] = [];
let send: Sender | undefined;
let started = false;
let sending = false;
let off = false;
let soon: ReturnType<typeof setTimeout> | undefined;
let minute = 0;
let inMinute = 0;
let dropped = 0;

/** web, desktop or iphone: which build of the app this is. */
export function appName(): string {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return 'web';
  const w = window as unknown as Record<string, unknown>;
  const tauri = '__TAURI_INTERNALS__' in w || '__TAURI__' in w;
  if (tauri) return /iPhone|iPad/.test(navigator.userAgent) ? 'iphone' : 'desktop';
  return 'web';
}

/** The operating system in one word. */
export function platformName(ua = typeof navigator === 'undefined' ? '' : navigator.userAgent): string {
  return /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X|Macintosh/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux|X11/.test(ua) ? 'Linux' : 'unknown';
}

/** /api/sessions/ses_0abc12/messages -> /api/sessions/:id/messages. Query strings never go. */
export function foldPath(path: string): string {
  return path
    .split('?')[0]
    .split('/')
    .map((seg) => (/^[a-z]{1,8}_[A-Za-z0-9]{6,}$/.test(seg) || /^[0-9a-f-]{16,}$/i.test(seg) || (seg.length > 24 && /\d/.test(seg)) ? ':id' : seg))
    .join('/')
    .slice(0, 160);
}

/** A short error message: one line, cut. */
function short(msg: unknown): string | undefined {
  if (msg === undefined || msg === null || msg === '') return undefined;
  const s = msg instanceof Error ? msg.message || msg.name : String(msg);
  return s.replace(/\s+/g, ' ').trim().slice(0, 240) || undefined;
}

/** Report one event. Safe to call anywhere, any time; it never throws. */
export function clientLog(level: LogLevel, event: string, fields?: ClientLogEvent['fields'], msg?: unknown): void {
  try {
    if (off) return;
    const now = Date.now();
    const text = short(msg);
    const last = queue[queue.length - 1];
    if (last && last.event === event && last.msg === text && now - (last.ts ?? 0) < SAME_WITHIN_MS) {
      const f = (last.fields ??= {});
      f.repeats = (typeof f.repeats === 'number' ? f.repeats : 1) + 1;
      return;
    }
    const m = Math.floor(now / 60_000);
    if (m !== minute) {
      minute = m;
      inMinute = 0;
    }
    if (inMinute >= PER_MINUTE || queue.length >= MAX_QUEUE) {
      dropped++;
      return;
    }
    inMinute++;
    queue.push({ ts: now, level, event, ...(text ? { msg: text } : {}), ...(fields && Object.keys(fields).length ? { fields: { ...fields } } : {}) });
    if (queue.length >= SOON_AT && !soon) soon = setTimeout(() => void flush(), 1000);
  } catch {
    /* logging never breaks the app */
  }
}

/** Send what waits. A refusal that will not change (an older hub) stops sending for this run. */
export async function flush(): Promise<void> {
  if (soon) clearTimeout(soon);
  soon = undefined;
  if (!send || sending || off) return;
  if (dropped) {
    queue.push({ ts: Date.now(), level: 'warn', event: 'log.dropped', fields: { dropped } });
    dropped = 0;
  }
  if (!queue.length) return;
  const batch = queue.slice(0, BATCH);
  sending = true;
  try {
    await send({ app: appName(), version: CLIENT_VERSION, platform: platformName(), events: batch });
    queue = queue.slice(batch.length);
  } catch (e) {
    const status = (e as { status?: unknown })?.status;
    if (status === 404) {
      // a hub from before logs: nothing to send to
      off = true;
      queue = [];
    } else if (typeof status === 'number' && status >= 400 && status < 500 && status !== 401 && status !== 429) queue = queue.slice(batch.length);
    // offline, 401, 429 or 5xx: keep them for the next try
  } finally {
    sending = false;
  }
}

/**
 * Why this page loaded: a reload, a new visit, back or forward, and whether the
 * browser had thrown the tab away to save memory (Chrome's Memory Saver), so
 * the logs tell a reload by the app from one by the browser or the owner.
 */
export function loadKind(perf: Pick<Performance, 'getEntriesByType'> | undefined, doc: { wasDiscarded?: boolean }): { load?: string; discarded?: true } {
  const nav = perf?.getEntriesByType?.('navigation')[0] as { type?: string } | undefined;
  return { ...(nav?.type ? { load: nav.type } : {}), ...(doc.wasDiscarded ? { discarded: true as const } : {}) };
}

/**
 * Start sending through `sender` (the paired client's sendClientLogs). Called
 * again when the client changes; the timers and listeners start once.
 */
export function startClientLog(sender: Sender): void {
  send = sender;
  // no window: a test or a worker, which only sends
  if (started || typeof window === 'undefined' || typeof document === 'undefined') return;
  started = true;
  clientLog('info', 'app.start', { standalone: !!window.matchMedia?.('(display-mode: standalone)').matches, width: window.innerWidth, height: window.innerHeight, ...loadKind(globalThis.performance, document as { wasDiscarded?: boolean }) });
  setInterval(() => void flush(), FLUSH_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void flush();
  });
  window.addEventListener('error', (e) => {
    const file = typeof e.filename === 'string' ? e.filename.split('/').pop()?.split('?')[0] : undefined;
    clientLog('error', 'js.error', { ...(file ? { file } : {}), ...(e.lineno ? { line: e.lineno } : {}) }, e.error ?? e.message);
  });
  window.addEventListener('unhandledrejection', (e) => clientLog('error', 'js.rejection', undefined, e.reason));
  watchSlowness();
}

const LONGTASK_EVERY_MS = 60_000;
const MEMORY_EVERY_MS = 5 * 60_000;

/** Long tasks seen since the last summary. */
export interface LongTasks {
  count: number;
  maxMs: number;
  totalMs: number;
}

let longTasks: LongTasks = { count: 0, maxMs: 0, totalMs: 0 };
let longTasksSentAt = 0;

/** Count one long task (its duration in ms). */
export function noteLongTask(ms: number): void {
  longTasks.count++;
  longTasks.totalMs += ms;
  if (ms > longTasks.maxMs) longTasks.maxMs = ms;
}

/**
 * The perf.longtasks summary, at most one a minute: the count, the longest
 * and the total in ms, and the page's path with its ids folded. Nothing when
 * no task was long or the last summary went under a minute ago.
 */
export function reportLongTasks(now = Date.now(), path = typeof location === 'undefined' ? '' : location.pathname): void {
  if (!longTasks.count || now - longTasksSentAt < LONGTASK_EVERY_MS) return;
  const { count, maxMs, totalMs } = longTasks;
  longTasks = { count: 0, maxMs: 0, totalMs: 0 };
  longTasksSentAt = now;
  clientLog(maxMs >= 1000 ? 'warn' : 'info', 'perf.longtasks', { count, maxMs: Math.round(maxMs), totalMs: Math.round(totalMs), path: foldPath(path) });
}

let frameGaps = { count: 0, maxMs: 0, totalMs: 0 };
let frameGapsSentAt = 0;

/** Count one gap between two animation frames (ms); a gap over 50 ms is a dropped-frame stall. */
export function noteFrameGap(ms: number): void {
  if (ms <= 50) return;
  frameGaps.count++;
  frameGaps.totalMs += ms;
  if (ms > frameGaps.maxMs) frameGaps.maxMs = ms;
}

/** The perf.frames summary, at most one a minute, like perf.longtasks. */
export function reportFrameGaps(now = Date.now(), path = typeof location === 'undefined' ? '' : location.pathname): void {
  if (!frameGaps.count || now - frameGapsSentAt < LONGTASK_EVERY_MS) return;
  const { count, maxMs, totalMs } = frameGaps;
  frameGaps = { count: 0, maxMs: 0, totalMs: 0 };
  frameGapsSentAt = now;
  clientLog(maxMs >= 1000 ? 'warn' : 'info', 'perf.frames', { count, maxMs: Math.round(maxMs), totalMs: Math.round(totalMs), path: foldPath(path) });
}

/**
 * Time frames for 2 s after each input, so lag while scrolling or typing shows without a frame loop when idle.
 * A hidden page draws no frames: sampling stops there, so the time away never counts as a stall.
 * Exported for tests; returns a stop.
 */
export function watchFrames(): () => void {
  let last = 0;
  let until = 0;
  let frame = 0;
  const tick = (t: number) => {
    if (last) noteFrameGap(t - last);
    last = t;
    // reports itself at most once a minute: continuous input still reports
    reportFrameGaps();
    frame = performance.now() < until ? requestAnimationFrame(tick) : 0;
    if (!frame) last = 0;
  };
  const poke = () => {
    if (document.visibilityState !== 'visible') return;
    until = performance.now() + 2000;
    if (!frame) frame = requestAnimationFrame(tick);
  };
  const hide = () => {
    if (document.visibilityState === 'visible') return;
    cancelAnimationFrame(frame);
    frame = 0;
    last = 0;
  };
  const events = ['pointermove', 'pointerdown', 'wheel', 'keydown'];
  for (const e of events) addEventListener(e, poke, { passive: true, capture: true });
  document.addEventListener('visibilitychange', hide);
  // a stall then quiet still gets its summary
  const every = setInterval(() => reportFrameGaps(), LONGTASK_EVERY_MS);
  return () => {
    for (const e of events) removeEventListener(e, poke, { capture: true });
    document.removeEventListener('visibilitychange', hide);
    cancelAnimationFrame(frame);
    clearInterval(every);
  };
}

/** The JS heap in MB, where the browser tells it (Chromium: the Windows desktop app and Chrome). */
function reportMemory(): void {
  const m = (performance as unknown as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
  if (!m) return;
  const mb = (n: number) => Math.round(n / 1048576);
  clientLog('info', 'perf.memory', { usedMb: mb(m.usedJSHeapSize), totalMb: mb(m.totalJSHeapSize), limitMb: mb(m.jsHeapSizeLimit) });
}

function watchSlowness(): void {
  try {
    if (typeof PerformanceObserver !== 'undefined' && PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) noteLongTask(e.duration);
        reportLongTasks();
      }).observe({ type: 'longtask', buffered: true });
      // a burst then quiet still gets its summary
      setInterval(() => reportLongTasks(), LONGTASK_EVERY_MS);
    } else if (typeof requestAnimationFrame === 'function' && typeof addEventListener === 'function' && typeof document !== 'undefined') watchFrames();
    if (typeof performance !== 'undefined' && 'memory' in performance) setInterval(reportMemory, MEMORY_EVERY_MS);
  } catch {
    /* logging never breaks the app */
  }
}

/** For tests: the queue and a fresh start. */
export function _clientLogState(): { queue: ClientLogEvent[]; dropped: number; off: boolean } {
  return { queue, dropped, off };
}

export function _resetClientLog(): void {
  queue = [];
  send = undefined;
  sending = false;
  off = false;
  dropped = 0;
  inMinute = 0;
  minute = 0;
  if (soon) clearTimeout(soon);
  soon = undefined;
  longTasks = { count: 0, maxMs: 0, totalMs: 0 };
  longTasksSentAt = 0;
  frameGaps = { count: 0, maxMs: 0, totalMs: 0 };
  frameGapsSentAt = 0;
}

/** For the request wrapper: a failed call, with its status (0: no answer). */
export function logRequestFailure(method: string, path: string, err: unknown): void {
  if (path.startsWith('/api/logs/client')) return;
  const status = typeof (err as { status?: unknown })?.status === 'number' ? ((err as { status: number }).status as number) : 0;
  // a 404 is often a hub that does not have a feature yet; it still counts, quietly
  const level: LogLevel = status === 0 || status >= 500 || status === 401 || status === 403 ? 'warn' : 'info';
  clientLog(level, 'request.failed', { method, path: foldPath(path), status }, err);
}
