/**
 * Purl's brain (r5 pet/PET.md): which pose to hold, and when a pose may move.
 * Pure, no React or DOM: the clock and the one timer are passed in, so the
 * calm rules are tested (test/next-pet.test.ts).
 *
 * Calm rules kept here:
 * - a candidate must hold 350 ms before it shows (a tap is exempt);
 * - every automatic pose change, moving or still, takes a slot from the
 *   limiter: one per 12 s, three per rolling minute;
 * - a pose moves at most once per turn (once per ask id, once per usage window);
 * - a transient (done, fan, usage crossing) is never deferred: no slot, no show;
 * - locked (reading, typing, hidden): the pose freezes and events are dropped;
 *   unlock snaps to the current still pose, no catch-up;
 * - rest: one blink at 30 s, sleep at 90 s, the moon at night; one-shot timers only;
 * - a tap: 820 ms smile, 4 s cooldown, never through a lock or over a higher pose.
 */
import type { SessionStatus } from '@conclave/core/types';

export type Pose = 'error' | 'question' | 'waiting' | 'clicked' | 'limit' | 'done' | 'fan' | 'long' | 'tool' | 'streaming' | 'thinking' | 'night' | 'sleep' | 'idle';

/** How long each pose's one movement runs (PET.md table). */
export const PLAY_MS: Record<Pose, number> = { error: 260, question: 280, waiting: 200, clicked: 360, limit: 240, done: 340, fan: 320, long: 360, tool: 260, streaming: 240, thinking: 240, night: 400, sleep: 400, idle: 180 };

/** What the app knows about the selected chat; read from the stores, never from message text. */
export interface Facts {
  /** The selected chat; none means rest. */
  chat?: string;
  status?: SessionStatus;
  /** An open question here or below. */
  question: boolean;
  /** An open approval here or below (or waiting_* without a question). */
  waiting: boolean;
  /** The first open ask's id: a pose plays once per request. */
  askId?: string;
  /** Visible answer text is streaming. */
  streaming: boolean;
  /** A tool of the current turn runs without its result. */
  tool: boolean;
  /** Live child workers (subagents, workflows). */
  parallel: number;
  /** The current turn (the last sent message's id). */
  turn?: string;
  /** The last reply ended with end_turn: a real, successful finish. */
  endedOk: boolean;
  /** A plan in use is at 10% or less left: its window key (once per window). */
  limitKey?: string;
}

export const NO_FACTS: Facts = { question: false, waiting: false, streaming: false, tool: false, parallel: 0, endedOk: false };

export interface Clock {
  now(): number;
  /** Local hour, 0..23. */
  hour(): number;
  /** One one-shot timer at a time; set replaces the last. */
  set(fn: () => void, ms: number): void;
  clear(): void;
}

export interface View {
  pose: Pose;
  /** Bumps on each admitted movement; the same number means hold still. */
  play: number;
}

export const STABLE_MS = 350;
export const BLINK_MS = 30_000;
export const SLEEP_MS = 90_000;
export const LONG_MS = 120_000;
export const TAP_MS = 820;
export const TAP_COOLDOWN_MS = 4_000;
const HOLD: Partial<Record<Pose, number>> = { done: 1_600, fan: 4_000, limit: 4_000, clicked: TAP_MS };

/** At most one reaction per gap, and perMinute in any rolling minute. */
export class Limiter {
  private log: number[] = [];
  constructor(
    private gap = 12_000,
    private perMinute = 3,
  ) {}
  /** 0 when a slot is free now, else the ms until one is. */
  wait(now: number): number {
    this.log = this.log.filter((t) => now - t < 60_000);
    const last = this.log[this.log.length - 1];
    const byGap = last === undefined ? 0 : last + this.gap - now;
    const byMinute = this.log.length < this.perMinute ? 0 : this.log[0] + 60_000 - now;
    return Math.max(0, byGap, byMinute);
  }
  /** Takes a slot when one is free. */
  take(now: number): boolean {
    if (this.wait(now) > 0) return false;
    this.log.push(now);
    return true;
  }
}

const RUNNING = new Set<SessionStatus | undefined>(['running']);
const ACTIVE = new Set<SessionStatus | undefined>(['running', 'waiting_approval', 'waiting_input', 'waiting_reset']);
const REST = new Set<Pose>(['idle', 'sleep', 'night']);
const isNight = (h: number) => h >= 22 || h < 7;

export class Purl {
  private f: Facts = NO_FACTS;
  private view: View = { pose: 'idle', play: 0 };
  private motion = true;
  private locked = false;
  private limiter = new Limiter();
  private transients: { pose: Pose; until: number }[] = [];
  private played = new Set<string>();
  private pending?: { pose: Pose; at: number };
  private restSince: number;
  private blinked = false;
  private activeMs = 0;
  private runningSince?: number;
  private lastTap = -Infinity;
  private fresh = true;

  constructor(
    private clock: Clock,
    private emit: (v: View) => void,
  ) {
    this.restSince = clock.now();
  }

  get current(): View {
    return this.view;
  }

  /** On: poses move. Quiet or reduced motion: still poses only, no blink. */
  setMotion(on: boolean): void {
    this.motion = on;
  }

  /** New facts from the stores. The first call, and a chat switch, are still snapshots. */
  setFacts(next: Facts): void {
    const now = this.clock.now();
    const prev = this.f;
    this.f = next;
    if (this.fresh || prev.chat !== next.chat) {
      this.fresh = false;
      this.transients = [];
      this.played.clear();
      this.pending = undefined;
      this.activeMs = 0;
      this.runningSince = RUNNING.has(next.status) ? now : undefined;
      this.restSince = now;
      this.blinked = false;
      return this.snap();
    }
    // active time for the long pose: running only, pauses for input or a reset do not count
    if (RUNNING.has(next.status) && this.runningSince === undefined) this.runningSince = now;
    if (!RUNNING.has(next.status) && this.runningSince !== undefined) {
      this.activeMs += now - this.runningSince;
      this.runningSince = undefined;
    }
    const wasActive = ACTIVE.has(prev.status);
    const isActive = ACTIVE.has(next.status);
    if (!isActive) this.activeMs = 0;
    if (wasActive !== isActive || prev.turn !== next.turn) {
      this.restSince = now;
      this.blinked = false;
    }
    // edges: dropped while locked, never replayed
    if (!this.locked) {
      if (wasActive && next.status === 'idle' && next.endedOk) this.addTransient('done', now);
      if (prev.parallel < 2 && next.parallel >= 2) this.addTransient('fan', now);
    }
    if (next.limitKey && next.limitKey !== prev.limitKey && !this.played.has(`limit:${next.limitKey}`)) {
      this.played.add(`limit:${next.limitKey}`);
      if (!this.locked) this.addTransient('limit', now);
    }
    this.tick();
  }

  /** Reading, typing, hidden or unfocused: freeze. Unlock snaps to the current still pose. */
  setLocked(on: boolean): void {
    if (on === this.locked) return;
    this.locked = on;
    this.pending = undefined;
    if (on) return this.clock.clear();
    this.transients = [];
    this.snap();
  }

  /** A deliberate wave. False when it is not allowed now. */
  tap(): boolean {
    const now = this.clock.now();
    if (this.locked || now - this.lastTap < TAP_COOLDOWN_MS) return false;
    const base = this.resolve(now);
    // the tap is an overlay below error, question and waiting
    if (base === 'error' || base === 'question' || base === 'waiting') return false;
    this.lastTap = now;
    if (REST.has(base)) {
      this.restSince = now;
      this.blinked = true;
    }
    this.transients = this.transients.filter((t) => t.pose !== 'clicked');
    this.transients.push({ pose: 'clicked', until: now + TAP_MS });
    this.pending = undefined;
    this.show('clicked', true);
    this.tick();
    return true;
  }

  /** Re-check after the timer fires. */
  tick(): void {
    const now = this.clock.now();
    this.transients = this.transients.filter((t) => t.until > now && (t.pose !== 'fan' || this.f.parallel >= 2));
    if (this.locked) return;
    const want = this.resolve(now);
    const was = this.view.pose;
    if (want === was) {
      this.pending = undefined;
      this.maybeBlink(now);
      return this.schedule(now);
    }
    // a transient ended, or the tap smile: back to the held pose without motion or a slot
    if (HOLD[was] !== undefined && !this.transients.some((t) => t.pose === was) && !HOLD[want]) {
      this.pending = undefined;
      this.show(want, false);
      return this.schedule(now);
    }
    if (this.pending?.pose !== want) this.pending = { pose: want, at: now };
    if (now - this.pending.at < STABLE_MS) return this.schedule(now);
    if (!this.limiter.take(now)) {
      // never defer a transient: drop it, and sample the held pose when a slot frees
      if (HOLD[want] !== undefined) {
        this.transients = this.transients.filter((t) => t.pose !== want);
        this.pending = undefined;
      }
      return this.schedule(now);
    }
    this.pending = undefined;
    const key = this.playKey(want);
    const move = !this.played.has(key);
    this.played.add(key);
    this.show(want, move);
    this.schedule(now);
  }

  /** The pose the facts ask for now, before the calm rules (PET.md priority). */
  resolve(now: number): Pose {
    const f = this.f;
    const has = (p: Pose) => this.transients.some((t) => t.pose === p && t.until > now);
    if (f.chat) {
      if (f.status === 'error') return 'error';
      if (f.question) return 'question';
      if (f.waiting || f.status === 'waiting_approval' || f.status === 'waiting_input') return 'waiting';
    }
    if (has('clicked')) return 'clicked';
    if (f.chat) {
      if (f.status === 'waiting_reset' || has('limit')) return 'limit';
      if (has('done')) return 'done';
      if (has('fan') && f.parallel >= 2) return 'fan';
      if (RUNNING.has(f.status)) {
        if (this.activeFor(now) >= LONG_MS) return 'long';
        if (f.tool) return 'tool';
        if (f.streaming) return 'streaming';
        return 'thinking';
      }
    }
    if (isNight(this.clock.hour())) return 'night';
    return now - this.restSince >= SLEEP_MS ? 'sleep' : 'idle';
  }

  private activeFor(now: number): number {
    return this.activeMs + (this.runningSince === undefined ? 0 : now - this.runningSince);
  }

  private playKey(p: Pose): string {
    if ((p === 'question' || p === 'waiting') && this.f.askId) return `ask:${this.f.askId}`;
    if (REST.has(p)) return `rest:${p}:${this.restSince}`;
    return `${this.f.turn ?? '-'}:${p}`;
  }

  private addTransient(pose: Pose, now: number): void {
    this.transients = this.transients.filter((t) => t.pose !== pose);
    this.transients.push({ pose, until: now + HOLD[pose]! });
  }

  private maybeBlink(now: number): void {
    if (this.view.pose !== 'idle' || this.blinked || !this.motion || now - this.restSince < BLINK_MS) return;
    this.blinked = true;
    if (this.limiter.take(now)) this.show('idle', true);
  }

  private snap(): void {
    this.show(this.resolve(this.clock.now()), false);
    this.schedule(this.clock.now());
  }

  private show(pose: Pose, move: boolean): void {
    const play = move && this.motion ? this.view.play + 1 : this.view.play;
    if (pose === this.view.pose && play === this.view.play) return;
    this.view = { pose, play };
    this.emit(this.view);
  }

  /** One timer for the next thing that can change: stability, a transient's end, a free slot, blink, sleep, long. */
  private schedule(now: number): void {
    if (this.locked) return this.clock.clear();
    const at: number[] = [];
    if (this.pending) at.push(Math.max(this.pending.at + STABLE_MS, now + this.limiter.wait(now)));
    for (const t of this.transients) at.push(t.until);
    const rest = REST.has(this.view.pose) && !this.f.question && !this.f.waiting;
    if (rest && !isNight(this.clock.hour())) {
      if (!this.blinked && this.motion) at.push(this.restSince + BLINK_MS);
      if (this.view.pose === 'idle') at.push(this.restSince + SLEEP_MS);
    }
    if (RUNNING.has(this.f.status) && this.activeFor(now) < LONG_MS) at.push(now + LONG_MS - this.activeFor(now));
    // a deadline at now was handled by this tick: only later ones, or the timer spins
    const next = at.filter((t) => t > now);
    if (!next.length) return this.clock.clear();
    this.clock.set(() => this.tick(), Math.max(0, Math.min(...next) - now));
  }
}
