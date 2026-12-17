/**
 * The live overlay by keyboard (web-20), in jsdom: the focus hotkey (meeting://focus) holds an
 * auto-hidden dock open, so its panel is not inert, and puts focus on the first control;
 * Escape and blur give focus back and let the dock hide again.
 *
 *   bun test packages/web/test/meeting-overlay-keys.test.tsx
 */
import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import * as dock from '../src/overlay/dock';

const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Element', 'IS_REACT_ACT_ENVIRONMENT', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle'];
const saved: Record<string, unknown> = {};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let win: any;

// the real dock, with holdOpen recorded
const held: boolean[] = [];
const realHoldOpen = dock.holdOpen;
mock.module('../src/overlay/dock', () => ({
  ...dock,
  holdOpen: (on: boolean) => {
    held.push(on);
    realHoldOpen(on);
  },
}));

beforeAll(() => {
  win = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true }).window;
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) saved[k] = g[k];
  g.window = win;
  g.document = win.document;
  g.navigator = win.navigator;
  g.HTMLElement = win.HTMLElement;
  g.Node = win.Node;
  g.Element = win.Element;
  g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  g.requestAnimationFrame = (f: () => void) => setTimeout(f, 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.getComputedStyle = win.getComputedStyle.bind(win);
  g.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  const { setDesktop } = await import('../src/overlay/desktop');
  setDesktop(undefined);
  await Bun.sleep(50);
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete g[k];
    else g[k] = saved[k];
  }
});

describe('the focus hotkey', () => {
  test('holds the dock open, focuses the first control, and gives focus back on Escape and blur', async () => {
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const { Live } = await import('../src/overlay/Live');
    const { setDesktop } = await import('../src/overlay/desktop');
    const { meetingApi, HubError } = await import('../src/overlay/hub');
    const { emptyView, loadDetail } = await import('../src/overlay/model');
    const { levelSource } = await import('../src/overlay/frame');
    const listeners: Record<string, () => void> = {};
    const invoked: [string, unknown][] = [];
    setDesktop({
      invoke: async <T,>(cmd: string, args?: Record<string, unknown>) => (invoked.push([cmd, args]), undefined as T),
      listen: async (event, cb) => {
        listeners[event] = () => cb({ payload: undefined as never });
        return () => undefined;
      },
    });
    const v = emptyView();
    loadDetail(v, { id: 'mtg_1', accountId: 'owner', sessionId: 'ses_1', device: 'd', cwd: '/p', title: 'Sync', status: 'live', createdAt: 1, autoAnswer: 'questions', segments: [], answers: [] });
    const api = meetingApi(async () => {
      throw new HubError(404, 'Not found');
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => root.render(<Live api={api} view={v} levels={levelSource()} ws="open" />));
    await act(async () => void (await Bun.sleep(10)));
    held.length = 0;

    await act(async () => listeners['meeting://focus']!());
    await act(async () => void (await Bun.sleep(10)));
    expect(held.at(-1)).toBe(true);
    expect((document.activeElement as HTMLElement | null)?.textContent).toContain('Answer now');

    // Escape: focus goes back to the meeting app, the dock may hide again
    await act(async () => void window.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape' })));
    expect(held.at(-1)).toBe(false);
    expect(invoked).toContainEqual(['meeting_focusable', { on: false }]);

    // pressed again, then a click elsewhere (blur): the same
    invoked.length = 0;
    await act(async () => listeners['meeting://focus']!());
    await act(async () => void (await Bun.sleep(10)));
    expect(held.at(-1)).toBe(true);
    await act(async () => void window.dispatchEvent(new win.Event('blur')));
    expect(held.at(-1)).toBe(false);
    expect(invoked).toContainEqual(['meeting_focusable', { on: false }]);

    await act(async () => root.unmount());
    host.remove();
  });
});
