/**
 * Purl's state machine and calm rules (src/features/next/pet/machine.ts, r5 pet/PET.md).
 *
 *   cd packages/web && bun test test/next-pet.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { Limiter, NO_FACTS, Purl, type Facts, type View } from '../src/features/next/pet/machine';

function rig(hour = 12) {
  let now = 1_000_000;
  let timer: { fn: () => void; at: number } | undefined;
  const views: View[] = [];
  const p = new Purl(
    {
      now: () => now,
      hour: () => hour,
      set: (fn, ms) => (timer = { fn, at: now + ms }),
      clear: () => (timer = undefined),
    },
    (v) => views.push(v),
  );
  // run the one timer as time passes, like the browser would
  const advance = (ms: number) => {
    const end = now + ms;
    while (timer && timer.at <= end) {
      const t = timer;
      timer = undefined;
      now = t.at;
      t.fn();
    }
    now = end;
  };
  const facts = (f: Partial<Facts>) => p.setFacts({ ...NO_FACTS, chat: 'c1', turn: 't1', ...f });
  return { p, views, advance, facts, pose: () => p.current.pose, play: () => p.current.play };
}

describe('Limiter', () => {
  test('one per 12 s, three per minute', () => {
    const l = new Limiter();
    expect(l.take(0)).toBe(true);
    expect(l.take(5_000)).toBe(false);
    expect(l.wait(5_000)).toBe(7_000);
    expect(l.take(12_000)).toBe(true);
    expect(l.take(24_000)).toBe(true);
    // three in the last minute: the fourth waits for the first to age out
    expect(l.take(36_000)).toBe(false);
    expect(l.wait(36_000)).toBe(24_000);
    expect(l.take(60_000)).toBe(true);
  });
});

describe('Purl', () => {
  test('first facts are a still snapshot', () => {
    const r = rig();
    r.facts({ status: 'running', tool: true });
    expect(r.pose()).toBe('tool');
    expect(r.play()).toBe(0);
  });

  test('a pose must hold 350 ms, then moves once', () => {
    const r = rig();
    r.facts({ status: 'idle' });
    r.facts({ status: 'running' });
    expect(r.pose()).toBe('idle');
    r.advance(349);
    expect(r.pose()).toBe('idle');
    r.advance(1);
    expect(r.pose()).toBe('thinking');
    expect(r.play()).toBe(1);
  });

  test('a flicker shorter than 350 ms never shows', () => {
    const r = rig();
    r.facts({ status: 'running' });
    r.facts({ status: 'running', tool: true });
    r.advance(100);
    r.facts({ status: 'running', tool: false });
    r.advance(1_000);
    expect(r.views.map((v) => v.pose)).toEqual(['thinking']);
  });

  test('rate limit holds the next change, then samples the latest state still once', () => {
    const r = rig();
    r.facts({ status: 'idle' });
    r.facts({ status: 'running' });
    r.advance(400); // thinking, slot 1
    r.facts({ status: 'running', tool: true });
    r.advance(400);
    expect(r.pose()).toBe('thinking');
    r.facts({ status: 'running', streaming: true });
    r.advance(12_000);
    expect(r.pose()).toBe('streaming');
  });

  test('once per turn per state: a second tool phase changes the pose without motion', () => {
    const r = rig();
    r.facts({ status: 'running' });
    r.facts({ status: 'running', tool: true });
    r.advance(400);
    expect(r.play()).toBe(1);
    r.facts({ status: 'running', tool: false });
    r.advance(13_000);
    r.facts({ status: 'running', tool: true });
    r.advance(13_000);
    expect(r.pose()).toBe('tool');
    expect(r.play()).toBe(2); // thinking moved once; tool did not move again
  });

  test('done on a real finish, held 1.6 s, then back to rest without motion', () => {
    const r = rig();
    r.facts({ status: 'running' });
    r.facts({ status: 'idle', endedOk: true });
    r.advance(400);
    expect(r.pose()).toBe('done');
    const moved = r.play();
    r.advance(1_300);
    expect(r.pose()).toBe('idle');
    expect(r.play()).toBe(moved);
  });

  test('no done after a stop or a failure to finish', () => {
    const r = rig();
    r.facts({ status: 'running' });
    r.facts({ status: 'idle', endedOk: false });
    r.advance(2_000);
    expect(r.views.some((v) => v.pose === 'done')).toBe(false);
  });

  test('a transient that cannot get a slot is dropped, not deferred', () => {
    const r = rig();
    r.facts({ status: 'idle' });
    r.facts({ status: 'running' });
    r.advance(400); // slot taken by thinking
    r.facts({ status: 'idle', endedOk: true });
    r.advance(20_000);
    expect(r.views.some((v) => v.pose === 'done')).toBe(false);
    expect(r.pose()).toBe('idle');
  });

  test('locked: frozen, events dropped, unlock snaps still', () => {
    const r = rig();
    r.facts({ status: 'running' });
    r.p.setLocked(true);
    r.facts({ status: 'idle', endedOk: true });
    r.advance(5_000);
    expect(r.pose()).toBe('thinking');
    r.p.setLocked(false);
    expect(r.pose()).toBe('idle');
    expect(r.play()).toBe(0);
  });

  test('a tap smiles 820 ms, has a 4 s cooldown, and never passes a lock', () => {
    const r = rig();
    r.facts({ status: 'idle' });
    expect(r.p.tap()).toBe(true);
    expect(r.pose()).toBe('clicked');
    expect(r.play()).toBe(1);
    r.advance(820);
    expect(r.pose()).toBe('idle');
    expect(r.p.tap()).toBe(false);
    r.advance(3_200);
    r.p.setLocked(true);
    expect(r.p.tap()).toBe(false);
    r.p.setLocked(false);
    expect(r.p.tap()).toBe(true);
  });

  test('quiet: still poses, the tap smile has no motion', () => {
    const r = rig();
    r.p.setMotion(false);
    r.facts({ status: 'idle' });
    r.p.tap();
    expect(r.pose()).toBe('clicked');
    expect(r.play()).toBe(0);
  });

  test('a tap does not cover a question', () => {
    const r = rig();
    r.facts({ status: 'waiting_input', question: true, askId: 'q1' });
    expect(r.p.tap()).toBe(false);
    expect(r.pose()).toBe('question');
  });

  test('rest: one blink at 30 s, sleep at 90 s', () => {
    const r = rig();
    r.facts({ status: 'idle' });
    r.advance(30_000);
    expect(r.pose()).toBe('idle');
    expect(r.play()).toBe(1);
    r.advance(60_400);
    expect(r.pose()).toBe('sleep');
  });

  test('night: moon pose for rest, no blink', () => {
    const r = rig(23);
    r.facts({ status: 'idle' });
    expect(r.pose()).toBe('night');
    r.advance(120_000);
    expect(r.play()).toBe(0);
  });

  test('long run after 120 s of active work', () => {
    const r = rig();
    r.facts({ status: 'running' });
    r.advance(119_000);
    expect(r.pose()).toBe('thinking');
    r.advance(1_400);
    expect(r.pose()).toBe('long');
  });

  test('two parallel workers fan once; the usage crossing shows once per window', () => {
    const r = rig();
    r.facts({ status: 'running' });
    r.facts({ status: 'running', parallel: 2 });
    r.advance(400);
    expect(r.pose()).toBe('fan');
    r.advance(4_000);
    expect(r.pose()).toBe('thinking');
    r.advance(20_000);
    r.facts({ status: 'running', limitKey: 'a:5h:1' });
    r.advance(400);
    expect(r.pose()).toBe('limit');
    r.advance(30_000);
    r.facts({ status: 'running', limitKey: undefined });
    r.facts({ status: 'running', limitKey: 'a:5h:1' });
    r.advance(400);
    expect(r.pose()).toBe('thinking');
  });

  test('a chat switch is a still snapshot and no chat is rest', () => {
    const r = rig();
    r.facts({ status: 'running' });
    r.p.setFacts({ ...NO_FACTS, chat: 'c2', status: 'error' });
    expect(r.pose()).toBe('error');
    r.p.setFacts({ ...NO_FACTS });
    expect(r.pose()).toBe('idle');
    expect(r.play()).toBe(0);
  });
});
