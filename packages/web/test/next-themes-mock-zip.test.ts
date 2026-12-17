/** The mock's theme zip (mock/next-themes.ts): export reads back on import, and the hub's real reader opens it. */
import { expect, test } from 'bun:test';
import { readPackZip } from '@conclave/core/themes/zip';
import { mockUnzip, mockZip } from '../src/mock/next-themes';

const enc = (s: string) => new TextEncoder().encode(s);

test('mock zip round-trips and the hub reader accepts it', async () => {
  const files = new Map([
    ['theme.json', enc('{"schema":1,"id":"k","name":"K"}')],
    ['icons/a.svg', enc('<svg/>')],
  ]);
  const zip = mockZip('k', files);
  const back = await mockUnzip(zip);
  expect([...back.keys()].sort()).toEqual(['icons/a.svg', 'theme.json']);
  expect(new TextDecoder().decode(back.get('icons/a.svg'))).toBe('<svg/>');
  const hub = readPackZip(zip);
  expect(new TextDecoder().decode(hub.get('theme.json'))).toContain('"id":"k"');
  await expect(mockUnzip(new Uint8Array([1, 2, 3]))).rejects.toThrow('not a zip');
});
