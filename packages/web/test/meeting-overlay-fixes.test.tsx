/**
 * Overlay fixes from the meeting-mode review: the recording dot follows the
 * capture, not a stale hub status (a hotkey resume), and level ticks that do
 * not move keep the same object so the live view does not render.
 */
import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Live, Menu, endMeeting, onEscape } from '../src/overlay/Live';
import { showsReady } from '../src/overlay/Overlay';
import { levelSource, levelsOrSame } from '../src/overlay/frame';
import { meetingApi, HubError, type Req } from '../src/overlay/hub';
import { emptyView, loadDetail } from '../src/overlay/model';
import type { DesktopMeetingStatus, MeetingDetail } from '../src/overlay/wire';

const req: Req = async () => {
  throw new HubError(404, 'Not found');
};
const detail = (p: Partial<MeetingDetail> = {}): MeetingDetail => ({ id: 'mtg_1', accountId: 'owner', sessionId: 'ses_1', device: 'd', cwd: '/p', title: 'Sync', status: 'live', createdAt: 1, autoAnswer: 'questions', segments: [], answers: [], ...p });
const desk = (p: Partial<DesktopMeetingStatus>): DesktopMeetingStatus => ({
  meetingId: 'mtg_1',
  live: true,
  paused: false,
  clickThrough: false,
  hiddenForShare: false,
  exclusion: 'full',
  mic: { ok: true },
  system: { ok: true },
  stt: { state: 'ready' },
  queue: { stt: 0, upload: 0, dropped: 0 },
  ...p,
});

function render(status: MeetingDetail['status'], d?: DesktopMeetingStatus): string {
  const v = emptyView();
  loadDetail(v, detail({ status }));
  return renderToStaticMarkup(<Live api={meetingApi(req)} view={v} desktop={d} levels={levelSource()} ws="open" />);
}

describe('the recording dot', () => {
  test('hub paused but the capture resumed (hotkey): it says Listening', () => {
    const html = render('paused', desk({ paused: false }));
    expect(html).toContain('Listening');
    expect(html).not.toContain('ov-dot-paused');
  });

  test('capture paused: Paused, whatever the hub says', () => {
    expect(render('live', desk({ paused: true }))).toContain('ov-dot-paused');
  });

  test('no capture on this computer: the hub status decides', () => {
    expect(render('paused')).toContain('ov-dot-paused');
    expect(render('live')).not.toContain('ov-dot-paused');
  });
});

describe('End (web-6)', () => {
  const calls: string[] = [];
  const end = async () => void calls.push('end');
  const stopping = (left: number | undefined) => () => {
    calls.push('stop');
    return new Promise<number | undefined>((r) => setTimeout(() => (calls.push('drained'), r(left)), 5));
  };

  test('the hub ends only after the capture drained its last words, once', async () => {
    calls.length = 0;
    expect(await endMeeting(stopping(0), end)).toBe(0);
    expect(calls).toEqual(['stop', 'drained', 'end']);
  });

  test('words still unsent: the hub is not ended, the count comes back', async () => {
    calls.length = 0;
    expect(await endMeeting(stopping(3), end)).toBe(3);
    expect(calls).toEqual(['stop', 'drained']);
  });

  test('End anyway ends on the hub without waiting again', async () => {
    calls.length = 0;
    expect(await endMeeting(stopping(3), end, true)).toBe(0);
    expect(calls).toEqual(['end']);
  });

  test('no desktop or an older desktop (no count): the hub still ends', async () => {
    calls.length = 0;
    await endMeeting(() => undefined, end);
    await endMeeting(() => Promise.resolve(undefined), end);
    expect(calls).toEqual(['end', 'end']);
  });

  test('a failed stop is an error, not leave to wrap up without the last words', async () => {
    calls.length = 0;
    await expect(endMeeting(() => Promise.reject(new Error('ipc')), end)).rejects.toThrow('ipc');
    expect(calls).toEqual([]);
  });

  test('a second End while the first still sends waits on it: one stop, one hub End', async () => {
    calls.length = 0;
    const [a, b] = await Promise.all([endMeeting(stopping(0), end), endMeeting(stopping(0), end)]);
    expect([a, b]).toEqual([0, 0]);
    expect(calls).toEqual(['stop', 'drained', 'end']);
    // done: the next End runs again
    await endMeeting(stopping(0), end);
    expect(calls.filter((c) => c === 'stop')).toHaveLength(2);
  });

  test('the live screen stays while End sends or offers Retry, even before the hub has a word', () => {
    expect(showsReady('ready', false, undefined)).toBe(true);
    expect(showsReady('ready', false, 'sending')).toBe(false);
    expect(showsReady('ready', false, 2)).toBe(false);
    expect(showsReady('ready', false, new Error('ipc'))).toBe(false);
    expect(showsReady('ready', true, undefined)).toBe(false);
    expect(showsReady('live', false, undefined)).toBe(false);
  });
});

describe('keyboard (web-20)', () => {
  test('Escape closes the menu first, then gives focus back', () => {
    expect(onEscape(true, true)).toBe('menu');
    expect(onEscape(false, true)).toBe('leave');
    expect(onEscape(false, false)).toBeUndefined();
  });

  test('the menu is a group of plain buttons, not an ARIA menu it cannot drive', () => {
    const html = renderToStaticMarkup(<Menu autoAnswer onAutoAnswer={() => {}} onClickThrough={() => {}} onEnd={() => {}} />);
    expect(html).toContain('role="group" aria-label="More"');
    expect(html).not.toContain('role="menu"');
    expect(render('live', desk({}))).not.toContain('aria-haspopup="menu"');
  });
});

describe('levels', () => {
  test('a tick that moves less than 0.02 keeps the old object; a real change replaces it', () => {
    const a = { me: 0, them: 0 };
    expect(levelsOrSame(a, { me: 0.01, them: 0 })).toBe(a);
    const b = { me: 0.3, them: 0 };
    expect(levelsOrSame(a, b)).toBe(b);
  });
});
