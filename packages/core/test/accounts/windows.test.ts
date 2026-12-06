import { describe, expect, test } from 'bun:test';
import { tightestWindow, windowPace } from '../../src/accounts/windows';
import type { LimitWindow } from '../../src/types';

const H = 3_600_000;
const win = (used: number, elapsedFrac: number, extra: Partial<LimitWindow> = {}): [LimitWindow, number] => {
  const windowMs = 5 * H;
  const resetsAt = 10 * windowMs;
  return [{ name: '5h', usedPercent: used, windowMs, resetsAt, ...extra }, resetsAt - windowMs + elapsedFrac * windowMs];
};

describe('windowPace', () => {
  test('elapsed at start, middle and end, clamped outside', () => {
    for (const f of [0, 0.5, 1]) expect(windowPace(...win(10, f)).elapsed).toBeCloseTo(f, 6);
    expect(windowPace(...win(10, -1)).elapsed).toBe(0);
    expect(windowPace(...win(10, 2)).elapsed).toBe(1);
  });

  test('fullAt for 50% used at 25% elapsed', () => {
    const [w, now] = win(50, 0.25);
    const start = w.resetsAt! - w.windowMs!;
    expect(windowPace(w, now).fullAt).toBeCloseTo(start + 0.5 * w.windowMs!, 0);
  });

  test('no fullAt behind the guards', () => {
    expect(windowPace(...win(50, 0.05)).fullAt).toBeUndefined();
    expect(windowPace(...win(15, 0.12)).fullAt).toBeUndefined();
    expect(windowPace(...win(100, 0.5)).fullAt).toBeUndefined();
    expect(windowPace(...win(30, 0.5)).fullAt).toBeUndefined(); // fullAt after the reset
    for (const kind of ['rate', 'budget', 'extra'] as const) expect(windowPace(...win(50, 0.25, { kind })).fullAt).toBeUndefined();
  });

  test('{} without windowMs or resetsAt', () => {
    expect(windowPace({ name: '5h', usedPercent: 50, resetsAt: 1 }, 0)).toEqual({});
    expect(windowPace({ name: '5h', usedPercent: 50, windowMs: 1 }, 0)).toEqual({});
  });
});

describe('tightestWindow', () => {
  test('fullest window that applies to the model', () => {
    const ws: LimitWindow[] = [
      { name: '5h', usedPercent: 40 },
      { name: '7d opus', usedPercent: 90 },
      { name: '7d', usedPercent: 60 },
    ];
    expect(tightestWindow(ws, 'claude-sonnet-4-6')?.name).toBe('7d');
    expect(tightestWindow(ws, 'claude-opus-5-5')?.name).toBe('7d opus');
    expect(tightestWindow([], 'x')).toBeUndefined();
  });
});
