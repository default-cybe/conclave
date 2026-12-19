/**
 * The @ menu in a Chat (features/next/chat/DeviceFiles.tsx): a device whose
 * folder could not be listed says why (offline, refused, not found) instead
 * of "Nothing here matches". Mounted on linkedom.
 *
 *   cd packages/web && bun test test/device-files.test.tsx
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { ApiError } from '@conclave/core/client';
import { api, connectClient } from '../src/lib/api';
import { useHub } from '../src/store/store';
import { attachFromDevice, browseReason, deviceFileRefusal, TEXT_ONLY, useChatAt } from '../src/features/next/chat/DeviceFiles';

const saved: Record<string, unknown> = {};
const GLOBALS = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Event', 'IS_REACT_ACT_ENVIRONMENT'];

beforeAll(async () => {
  const req = createRequire(join(import.meta.dir, '../../core/package.json'));
  const { parseHTML } = req('linkedom');
  const dom = parseHTML('<!doctype html><html><body></body></html>');
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) saved[k] = g[k];
  g.window = dom.window;
  g.document = dom.document;
  g.navigator = dom.window.navigator;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  await connectClient({ baseUrl: 'http://hub.test', token: 't' });
  useHub.setState({
    devices: {
      local: { id: 'local', name: 'madx', online: true, info: { home: '/home/kai' } },
      win: { id: 'win', name: 'BINARY-101', online: true, info: { home: 'C:\\Users\\nihir', platform: 'win32' } },
    },
  } as never);
});

afterAll(() => {
  const g = globalThis as Record<string, unknown>;
  for (const k of GLOBALS) {
    if (saved[k] === undefined) delete g[k];
    else g[k] = saved[k];
  }
});

describe('browseReason', () => {
  test('offline, refused, not found, not connected, else the message', () => {
    expect(browseReason(new ApiError(409, 'device win is offline'))).toBe('Offline');
    expect(browseReason(new ApiError(404, "ENOENT: no such file or directory, scandir '~'"))).toBe('Folder not found');
    expect(browseReason(new ApiError(403, 'forbidden'))).toBe('Refused: forbidden');
    expect(browseReason(new ApiError(500, 'EACCES: that path is private to the hub'))).toMatch(/^Refused: /);
    expect(browseReason(new ApiError(404, 'unknown device x'))).toBe('Device not connected');
    expect(browseReason(new Error('socket closed'))).toBe('socket closed');
  });
});

describe('a file from another device', () => {
  test('text passes; an image, a PDF or undecodable bytes are refused with the reason, not sent mangled', async () => {
    expect(deviceFileRefusal('C:\\Users\\k\\notes.txt', 'hi')).toBeUndefined();
    expect(deviceFileRefusal('shot.PNG')).toBe(TEXT_ONLY);
    expect(deviceFileRefusal('report.pdf')).toBe(TEXT_ONLY);
    expect(deviceFileRefusal('blob', 'PK\u0003\u0004\0\0')).toBe(TEXT_ONLY);
    expect(deviceFileRefusal('data', 'ok \uFFFD\uFFFD')).toBe(TEXT_ONLY);
    const read: string[] = [];
    Object.assign(api(), { readDeviceFile: async (_d: string, p: string) => (read.push(p), { content: '\u0089PNG\r\n\u001a\n\0\0', truncated: false }) });
    const win = useHub.getState().devices.win!;
    expect(await attachFromDevice(win, 'C:\\Users\\nihir\\shot.png')).toBeUndefined();
    // refused by its name: never read
    expect(read).toEqual([]);
    expect(await attachFromDevice(win, 'C:\\Users\\nihir\\blob')).toBeUndefined();
    expect(read).toEqual(['C:\\Users\\nihir\\blob']);
  });
});

describe('the @ menu', () => {
  test('a folder that could not be listed shows the reason, a listed one its entries', async () => {
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    Object.assign(api(), {
      browse: async (device: string, path: string) => {
        if (device === 'local' && path === '~') throw new ApiError(404, "ENOENT: no such file or directory, scandir '~'");
        return [{ name: 'notes.md', path: '/home/kai/notes.md', type: 'file' }];
      },
    });
    function Box({ text }: { text: string }) {
      return <div>{useChatAt(true, text, () => {}, () => {}, () => true).box}</div>;
    }
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => root.render(<Box text="@" />));
    await act(async () => Bun.sleep(20));
    const menu = () => host.querySelector('[data-nx-menu="files"]')?.textContent ?? '';
    expect(menu()).toContain('Folder not found');
    expect(menu()).not.toContain('Nothing here matches');
    await act(async () => root.render(<Box text="@sub/" />));
    await act(async () => Bun.sleep(20));
    expect(menu()).toContain('notes.md');
    await act(async () => root.unmount());
    host.remove();
  });
});
