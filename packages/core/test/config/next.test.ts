import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accountNextOn, hubNextOn } from '../../src/config/next';

const cfg = (ui: unknown, home?: string) => ({ get: () => ({ ui }), paths: { home } });

test('the Next look: ui.next or a ui-next file, and only for the owner', () => {
  const home = mkdtempSync(join(tmpdir(), 'next-'));
  expect(hubNextOn(cfg({}, home))).toBe(false);
  expect(hubNextOn(cfg({ next: true }))).toBe(true);
  writeFileSync(join(home, 'ui-next'), '');
  expect(hubNextOn(cfg({}, home))).toBe(true);
  expect(accountNextOn(undefined, cfg({ next: true }))).toBe(true);
  expect(accountNextOn('owner', cfg({ next: true }))).toBe(true);
  // a member's session never gets the owner's Next look (parsed transfer progress included)
  expect(accountNextOn('bob', cfg({ next: true }))).toBe(false);
  expect(accountNextOn(undefined, cfg({}))).toBe(false);
});
