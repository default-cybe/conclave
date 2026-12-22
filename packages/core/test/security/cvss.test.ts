/**
 * CVSS base scores (security/cvss.ts) against the examples FIRST publishes at
 * first.org/cvss/v3.1/examples and first.org/cvss/v4.0/examples.
 *
 * Three 4.0 examples disagree with themselves on that page (read 2026-12-22):
 * - AV:N/AC:H/AT:P/PR:N/UI:N/VC:H/VI:H/VA:H is labelled base 8.2, which is its score with E:P.
 *   FIRST's calculator gives 9.2 for the base, so it is not in the list.
 * - AV:P/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H is 7.0 in its table and 8.6 in the heading below.
 *   The calculator gives 7.0.
 * - AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:H/VA:N/SC:H/SI:H/SA:H is 9.3 in its table and 9.4 in the heading.
 *   The calculator gives 9.3.
 *
 *   bun test packages/core/test/security/cvss.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { cvssBase } from '../../src/security/cvss';

const V31: Array<[string, number]> = [
  ['AV:N/AC:L/PR:L/UI:N/S:C/C:L/I:L/A:N', 6.4],
  ['AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:N/A:N', 3.1],
  ['AV:N/AC:L/PR:L/UI:N/S:C/C:H/I:H/A:H', 9.9],
  ['AV:L/AC:L/PR:H/UI:N/S:U/C:L/I:L/A:L', 4.2],
  ['AV:N/AC:L/PR:H/UI:N/S:U/C:H/I:H/A:H', 7.2],
  ['AV:L/AC:L/PR:N/UI:R/S:U/C:H/I:H/A:H', 7.8],
  ['AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N', 7.5],
  ['AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', 9.8],
  ['AV:N/AC:H/PR:N/UI:N/S:C/C:N/I:H/A:N', 6.8],
  ['AV:P/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', 6.8],
  ['AV:N/AC:L/PR:N/UI:N/S:C/C:L/I:N/A:N', 5.8],
  ['AV:A/AC:L/PR:N/UI:N/S:C/C:H/I:N/A:H', 9.3],
  ['AV:N/AC:L/PR:L/UI:R/S:C/C:H/I:H/A:H', 9],
  ['AV:A/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', 8.8],
  ['AV:P/AC:L/PR:N/UI:N/S:U/C:N/I:H/A:N', 4.6],
  ['AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:N', 7.4],
  ['AV:N/AC:L/PR:N/UI:R/S:C/C:H/I:H/A:H', 9.6],
  ['AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N', 6.1],
  ['AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:L/A:L', 8.6],
  ['AV:L/AC:L/PR:H/UI:N/S:C/C:H/I:H/A:H', 8.2],
  ['AV:L/AC:L/PR:H/UI:N/S:U/C:N/I:H/A:H', 6],
  ['AV:P/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H', 7.6],
];

const V40: Array<[string, number]> = [
  ['AV:L/AC:L/AT:P/PR:L/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N', 7.3],
  ['AV:N/AC:L/AT:P/PR:N/UI:P/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N', 7.7],
  ['AV:N/AC:L/AT:P/PR:N/UI:N/VC:H/VI:L/VA:L/SC:N/SI:N/SA:N', 8.3],
  ['AV:L/AC:L/AT:N/PR:N/UI:A/VC:L/VI:N/VA:N/SC:N/SI:N/SA:N', 4.6],
  ['AV:N/AC:L/AT:N/PR:N/UI:A/VC:N/VI:N/VA:N/SC:L/SI:L/SA:N', 5.1],
  ['AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:N/SC:L/SI:L/SA:N', 6.9],
  ['AV:L/AC:L/AT:N/PR:H/UI:N/VC:N/VI:N/VA:N/SC:H/SI:N/SA:N', 5.9],
  ['AV:L/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H', 9.4],
  ['AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:H/VA:N/SC:H/SI:H/SA:H', 9.3],
  ['AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:L', 9.3],
  ['AV:A/AC:L/AT:N/PR:N/UI:N/VC:N/VI:L/VA:N/SC:H/SI:N/SA:H', 6.4],
  ['AV:P/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N', 7],
  ['AV:N/AC:L/AT:N/PR:L/UI:N/VC:H/VI:N/VA:N/SC:N/SI:N/SA:N', 7.1],
  ['AV:N/AC:L/AT:P/PR:N/UI:N/VC:H/VI:N/VA:N/SC:N/SI:N/SA:N', 8.2],
  ['AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:H/SC:N/SI:N/SA:L', 8.7],
  ['AV:N/AC:L/AT:N/PR:L/UI:A/VC:H/VI:H/VA:H/SC:L/SI:L/SA:N', 8.5],
  ['AV:N/AC:L/AT:P/PR:L/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N', 7.7],
  ['AV:L/AC:L/AT:N/PR:H/UI:N/VC:H/VI:H/VA:N/SC:N/SI:N/SA:N', 8.3],
  ['AV:L/AC:L/AT:N/PR:N/UI:P/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N', 8.5],
  ['AV:P/AC:L/AT:P/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N', 5.4],
  ['AV:N/AC:L/AT:N/PR:H/UI:N/VC:H/VI:N/VA:N/SC:N/SI:N/SA:N', 6.9],
  ['AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:L/VA:N/SC:L/SI:N/SA:H', 7.8],
  ['AV:N/AC:L/AT:N/PR:L/UI:N/VC:N/VI:N/VA:N/SC:H/SI:L/SA:H', 6.4],
  ['AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:H/SI:H/SA:H', 10],
  ['AV:N/AC:L/AT:P/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N', 9.2],
];

describe("FIRST's published examples", () => {
  test.each(V31)('3.1 %s', (v, score) => expect(cvssBase(`CVSS:3.1/${v}`)).toEqual({ ok: true, score }));
  test.each(V40)('4.0 %s', (v, score) => expect(cvssBase(`CVSS:4.0/${v}`)).toEqual({ ok: true, score }));
});

test('no impact scores 0, and an exact half rounds as FIRST does', () => {
  expect(cvssBase('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:N/I:N/A:N')).toEqual({ ok: true, score: 0 });
  expect(cvssBase('CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:N/VI:N/VA:N/SC:N/SI:N/SA:N')).toEqual({ ok: true, score: 0 });
  // 4.95 before rounding; FIRST's calculator says 4.9
  expect(cvssBase('CVSS:4.0/AV:N/AC:L/AT:P/PR:H/UI:A/VC:L/VI:L/VA:L/SC:H/SI:H/SA:H')).toEqual({ ok: true, score: 4.9 });
});

test('3.1 takes the metrics in any order', () => {
  expect(cvssBase('CVSS:3.1/S:U/AV:N/AC:L/PR:N/UI:N/A:H/C:H/I:H')).toEqual({ ok: true, score: 9.8 });
});

const OK31 = 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H';
const OK40 = 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N';
test.each([
  ['', 'must start with'],
  ['9.8', 'must start with'],
  [OK31.replace('3.1', '3.0'), 'must start with'],
  [OK31.replace('/A:H', ''), 'A missing'],
  [`${OK31}/`, 'an empty part'],
  [`${OK31}/A:H`, 'A is there twice'],
  [`${OK31}/E:P`, 'E:P is not a base metric'],
  [`${OK40}/E:A`, 'E:A is not a base metric'],
  [`${OK31}/constructor:N`, 'is not a base metric'],
  [OK31.replace('UI:N', 'UI:P'), 'UI must be one of N, R'],
  [OK31.replace('AV:N', 'AV:NA'), 'AV must be one of'],
  [OK31.replace('AV:N', 'AV:'), 'AV must be one of'],
  [OK31.replace('AV:N', 'AV:N:N'), 'AV must be one of'],
  [OK31.replace('AV:N', 'av:n'), 'is not a base metric'],
  [OK40.replace('AV:N/AC:L', 'AC:L/AV:N'), 'in the order'],
])('refuses %s', (vector, why) => {
  const r = cvssBase(vector);
  expect(r.ok).toBe(false);
  expect(r.ok ? '' : r.why).toContain(why);
});
