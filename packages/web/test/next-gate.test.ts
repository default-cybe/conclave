/**
 * The Next look before paint (public/theme.js): html gets data-look only for
 * the sign in the hub granted it to (src/lib/next/prefs.ts grantOf). No
 * grant, another token or another hub: Classic, with no Next attribute.
 *
 *   cd packages/web && bun test test/next-gate.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { tokenTag } from '../src/lib/api';

const src = readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8');

function paint(store: Record<string, unknown>): Record<string, string> {
  const dataset: Record<string, string> = {};
  const root = { dataset, style: { setProperty() {} } };
  const doc = { documentElement: root, querySelector: () => null };
  const ls = { getItem: (k: string) => (k in store ? JSON.stringify(store[k]) : null) };
  new Function('document', 'localStorage', 'matchMedia', src)(doc, ls, () => ({ matches: false }));
  return dataset;
}

const conn = { baseUrl: 'https://hub.test', token: 'tok-owner-123' };
const grant = `${conn.baseUrl}|${tokenTag(conn.token)}`;

describe('theme.js and the Next grant', () => {
  test('no grant: no Next attributes', () => {
    const d = paint({ 'conclave.connection': conn, 'conclave.next': { look: 'next', theme: 'lichen' } });
    expect(d.look).toBeUndefined();
    expect(d.nextTheme).toBeUndefined();
    expect(d.theme).toBe('dark');
  });

  test("another sign in's grant: no Next attributes", () => {
    expect(paint({ 'conclave.connection': { ...conn, token: 'tok-member' }, 'conclave.next': { grant, look: 'next' } }).look).toBeUndefined();
    expect(paint({ 'conclave.connection': { ...conn, baseUrl: 'https://other.test' }, 'conclave.next': { grant, look: 'next' } }).look).toBeUndefined();
  });

  test('granted but Classic chosen: no Next attributes', () => {
    expect(paint({ 'conclave.connection': conn, 'conclave.next': { grant, look: 'classic' } }).look).toBeUndefined();
  });

  test('the granted sign in with Next on: look, palette and adaptive', () => {
    const d = paint({ 'conclave.connection': conn, 'conclave.next': { grant, look: 'next', theme: 'lichen', adaptive: true } });
    expect(d.look).toBe('next');
    expect(d.nextTheme).toBe('lichen');
    expect(d.nextAdaptive).toBe('');
  });

  test('no palette saved: Dusk, the default', () => {
    expect(paint({ 'conclave.connection': conn, 'conclave.next': { grant, look: 'next' } }).nextTheme).toBe('dusk');
  });
});
