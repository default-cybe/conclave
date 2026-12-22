/**
 * CVSS 3.1 and 4.0 base scores from a vector string. Pure.
 * Only base metrics: a vector with threat, environmental or supplemental metrics is refused,
 * because its score would not be the base score.
 *
 * V4_SCORES is the base part of FIRST's MacroVector lookup table (cvss_lookup.js in
 * github.com/FIRSTdotorg/cvss-v4-calculator). Copyright (c) 2023 FIRST.ORG, Inc., Red Hat,
 * and contributors. SPDX-License-Identifier: BSD-2-Clause
 */

export type CvssResult = { ok: true; score: number } | { ok: false; why: string };

type Metrics = Record<string, string>;

/** Metric to its values, in the order the specification gives. */
const V31: Metrics = { AV: 'NALP', AC: 'LH', PR: 'NLH', UI: 'NR', S: 'UC', C: 'HLN', I: 'HLN', A: 'HLN' };
/** Values run from most to least severe, so an index is the distance from the worst. */
const V40: Metrics = { AV: 'NALP', AC: 'LH', AT: 'NP', PR: 'NLH', UI: 'NPA', VC: 'HLN', VI: 'HLN', VA: 'HLN', SC: 'HLN', SI: 'HLN', SA: 'HLN' };

const no = (why: string): CvssResult => ({ ok: false, why });

export function cvssBase(vector: string): CvssResult {
  const [head, ...parts] = vector.split('/');
  const v4 = head === 'CVSS:4.0';
  if (!v4 && head !== 'CVSS:3.1') return no('it must start with CVSS:3.1/ or CVSS:4.0/');
  const spec = v4 ? V40 : V31;
  const m: Metrics = {};
  for (const part of parts) {
    const [key, value, extra] = part.split(':');
    if (!Object.hasOwn(spec, key)) return no(`${part || 'an empty part'} is not a base metric of ${head}`);
    if (extra !== undefined || value?.length !== 1 || !spec[key].includes(value)) return no(`${key} must be one of ${[...spec[key]].join(', ')}`);
    if (Object.hasOwn(m, key)) return no(`${key} is there twice`);
    m[key] = value;
  }
  const missing = Object.keys(spec).filter((k) => !Object.hasOwn(m, k));
  if (missing.length) return no(`${missing.join(', ')} missing`);
  // 4.0 fixes the order of the metrics, 3.1 does not
  if (v4 && Object.keys(m).join() !== Object.keys(spec).join()) return no(`the metrics must be in the order ${Object.keys(spec).join(', ')}`);
  return { ok: true, score: v4 ? score40(m) : score31(m) };
}

/** Specification 3.1, sections 7.1 and 7.4. */
function score31(m: Metrics): number {
  const changed = m.S === 'C';
  const cia = { H: 0.56, L: 0.22, N: 0 } as Record<string, number>;
  const iss = 1 - (1 - cia[m.C]) * (1 - cia[m.I]) * (1 - cia[m.A]);
  const impact = changed ? 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02) ** 15 : 6.42 * iss;
  if (impact <= 0) return 0;
  const av = { N: 0.85, A: 0.62, L: 0.55, P: 0.2 }[m.AV]!;
  const ac = m.AC === 'L' ? 0.77 : 0.44;
  const pr = (changed ? { N: 0.85, L: 0.68, H: 0.5 } : { N: 0.85, L: 0.62, H: 0.27 })[m.PR]!;
  const ui = m.UI === 'N' ? 0.85 : 0.62;
  return roundUp(Math.min((changed ? 1.08 : 1) * (impact + 8.22 * av * ac * pr * ui), 10));
}

/** Specification 3.1, appendix A: up to one decimal, without floating point surprises. */
function roundUp(n: number): number {
  const i = Math.round(n * 100_000);
  return i % 10_000 === 0 ? i / 100_000 : (Math.floor(i / 10_000) + 1) / 10;
}

/** By EQ1 and EQ2, then by EQ3+EQ6 (00, 01, 10, 11, 21), then EQ4 (1, 2). EQ5 is 0 in a base score. */
const V4_SCORES: Record<string, number[][]> = {
  '00': [[10, 9.3], [9.6, 9], [9.3, 8.8], [9.2, 8], [7.9, 6.9]],
  '01': [[9.5, 9.2], [9.1, 8.1], [9.2, 8.4], [8.2, 7], [7.1, 6.3]],
  '10': [[9.4, 8.7], [8.9, 7.5], [8.6, 7.2], [7.6, 5.7], [6.5, 5.3]],
  '11': [[9, 7.7], [7.7, 6.6], [7.4, 6.1], [5.9, 5.2], [5.8, 2.3]],
  '20': [[8.6, 7], [7.4, 5.4], [7.2, 5.3], [5.7, 3.6], [4.7, 2.4]],
  '21': [[7.3, 5.4], [5.5, 4.3], [6.1, 4.6], [5.1, 1.8], [2.4, 1]],
};

/**
 * Specification 4.0, section 8.2, for base metrics only. The score of the vector's MacroVector,
 * less the mean of how far the vector sits towards the next lower MacroVector in each EQ.
 */
function score40(m: Metrics): number {
  const sum = (...keys: string[]) => keys.reduce((n, k) => n + V40[k].indexOf(m[k]), 0);
  if (sum('VC', 'VI', 'VA', 'SC', 'SI', 'SA') === 12) return 0;
  const worst = [m.AV, m.PR, m.UI].filter((v) => v === 'N').length;
  const eq1 = worst === 3 ? 0 : worst && m.AV !== 'P' ? 1 : 2;
  const eq2 = m.AC === 'L' && m.AT === 'N' ? 0 : 1;
  // CR, IR and AR count as High in a base score, so EQ6 follows EQ3: 00, 10 or 21
  const eq36 = m.VC === 'H' && m.VI === 'H' ? 0 : m.VC === 'H' || m.VI === 'H' || m.VA === 'H' ? 2 : 4;
  const eq4 = m.SC === 'H' || m.SI === 'H' || m.SA === 'H' ? 0 : 1;
  const at = (a: number, b: number, c: number, d: number) => V4_SCORES[`${a}${b}`]?.[c]?.[d];
  const value = at(eq1, eq2, eq36, eq4)!;

  // per EQ: the next lower score, the distance from its worst vector, and its depth
  const steps: Array<[lower: number | undefined, distance: number, depth: number]> = [
    [at(eq1 + 1, eq2, eq36, eq4), sum('AV', 'PR', 'UI') - [0, 1, 3][eq1], [1, 4, 5][eq1]],
    [at(eq1, eq2 + 1, eq36, eq4), sum('AC', 'AT') - eq2, eq2 + 1],
    // 00 has two lower neighbours, 01 and 10, and the higher score counts; 10 goes to 11; 21 has none
    [eq36 === 0 ? Math.max(at(eq1, eq2, 1, eq4)!, at(eq1, eq2, 2, eq4)!) : eq36 === 2 ? at(eq1, eq2, 3, eq4) : undefined, sum('VC', 'VI', 'VA') - [0, 0, 1, 0, 3][eq36], [7, 0, 8, 0, 10][eq36]],
    [at(eq1, eq2, eq36, eq4 + 1), sum('SC', 'SI', 'SA') - [0, 3][eq4], [5, 4][eq4]],
    // EQ5 always has a lower neighbour and the vector is always at its worst
    [value, 0, 1],
  ];
  const real = steps.filter((s): s is [number, number, number] => s[0] !== undefined);
  // in 0.1 steps and in this order, as FIRST's calculator does it, so an exact half (4.95) rounds the same way
  const mean = real.reduce((n, [lower, distance, depth]) => n + (value - lower) * ((distance * 0.1) / (depth * 0.1)), 0) / real.length;
  return Math.round(Math.max(0, value - mean) * 10) / 10;
}
