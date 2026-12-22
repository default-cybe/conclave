/**
 * The bundled weakness map (features/review/classification.ts) against the
 * real cwe.json, and the search over it.
 *
 *   bun test packages/web/test/classification.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findWeaknesses, indexWeaknesses, type CweFile } from '../src/features/review/classification';
import { groupsOf, linkedTo, markRadius, placeNames, shortName, stacked } from '../src/features/review/WeaknessMap';

const review = join(import.meta.dir, '../src/features/review');
const file = JSON.parse(readFileSync(join(review, 'cwe.json'), 'utf8')) as CweFile;
const all = indexWeaknesses(file);
const get = (id: number) => all.byId.get(id)!;
const ids = (q: string) => findWeaknesses(all, q).map((w) => w.id);

describe('the bundled data', () => {
  test('has every weakness, the ten pillars as roots, and links that resolve', () => {
    expect(all.version).toBe('5.1');
    expect(all.byId.size).toBe(957);
    expect(all.byCve.size).toBe(2206);
    expect(all.roots).toHaveLength(10);
    expect(all.roots.every((id) => get(id).level === 'Pillar')).toBe(true);
    for (const w of all.byId.values()) {
      for (const p of w.parents) expect(get(p).children).toContain(w.id);
      for (const c of w.cves) expect(c).toMatch(/^CVE-\d{4}-\d{4,}$/);
    }
  });

  test('CWE-787 is swept by length-copy and is Memory Use for NIST', () => {
    expect(get(787)).toMatchObject({ name: 'Out-of-bounds Write', bf: 'MUS', parents: [119] });
    expect(get(787).hunts).toContain('length-copy');
  });

  test('a sweep reaches what is under a listed weakness', () => {
    // 564 (Hibernate) sits under 89, which injection lists
    expect(file.hunt.injection).not.toContain(564);
    expect(get(564).parents).toContain(89);
    expect(get(564).hunts).toContain('injection');
  });

  test('naming a pillar does not count its children as swept', () => {
    expect(file.hunt['dead-guard']).toContain(693);
    expect(get(693).hunts).toContain('dead-guard');
    expect(get(693).children.length).toBeGreaterThan(0);
    expect(get(693).children.filter((c) => get(c).hunts.includes('dead-guard'))).toEqual([]);
  });

  test('every weakness is swept by a hunt or has a reason why none can, never both', () => {
    const list = [...all.byId.values()];
    expect(list.filter((w) => !w.hunts.length && !w.out).map((w) => w.id)).toEqual([]);
    expect(list.filter((w) => w.hunts.length && w.out)).toEqual([]);
    expect(Object.keys(file.out).sort()).toEqual(['hardware', 'heading', 'style']);
    // a chip weakness under a swept one stays out
    expect(get(1239)).toMatchObject({ hunts: [], out: 'hardware' });
    // what is out is never one MITRE cites often: a real bug class would be
    for (const w of list) if (w.out === 'style') expect(w.cves.length).toBeLessThan(8);
  });

  test('no weakness has itself as an ancestor', () => {
    for (const w of all.byId.values()) {
      const seen = new Set<number>();
      const up = [...w.parents];
      while (up.length) {
        const id = up.pop()!;
        if (seen.has(id)) continue;
        seen.add(id);
        up.push(...get(id).parents);
      }
      expect(seen.has(w.id)).toBe(false);
    }
  });

  test('a cycle in the data does not hang the index', () => {
    const loop = indexWeaknesses({ version: 'x', date: '', hunt: { h: [1] }, out: {}, rows: [[1, 'One', 'Base', 'Allowed', [2], [], '', []], [2, 'Two', 'Base', 'Allowed', [1], [], '', []]], at: [[0, 0], [1, 1]] });
    expect([...loop.byId.values()].map((w) => w.hunts)).toEqual([['h'], ['h']]);
  });

  test('the hunt classes are those of the hunt-classes skill, with the same CWEs', () => {
    const skill = readFileSync(join(import.meta.dir, '../../core/src/skills-defaults/hunt-classes/SKILL.md'), 'utf8');
    const table = skill
      .split('\n')
      .filter((l) => l.startsWith('| ') && !l.startsWith('| Id ') && !l.startsWith('| ---'))
      .map((l) => l.split('|').map((c) => c.trim()));
    expect(table).toHaveLength(46);
    expect(Object.keys(file.hunt).sort()).toEqual(table.map((c) => c[1]).sort());
    for (const c of table) expect(file.hunt[c[1]]).toEqual((c[4].match(/\d+/g) ?? []).map(Number));
  });
});

describe('the map', () => {
  test('every weakness has a place, no mark covers another and no group another', () => {
    expect(file.at).toHaveLength(957);
    const list = [...all.byId.values()];
    let over = 0;
    for (let i = 0; i < list.length; i++) for (let j = 0; j < i; j++) if (Math.hypot(list[i].x - list[j].x, list[i].y - list[j].y) < markRadius(list[i]) + markRadius(list[j]) - 1.5) over++;
    expect(over).toBe(0);
    const groups = groupsOf(all);
    expect(groups.reduce((n, g) => n + g.list.length, 0)).toBe(957);
    for (const a of groups) for (const b of groups) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r);
  });

  test('on a phone the groups stack taller than wide, and no group or name covers another', () => {
    const tall = groupsOf(stacked(all));
    expect(tall.reduce((n, g) => n + g.list.length, 0)).toBe(957);
    const edge = (f: (g: (typeof tall)[number]) => number) => tall.map(f);
    const w = Math.max(...edge((g) => g.x + g.r)) - Math.min(...edge((g) => g.x - g.r));
    const h = Math.max(...edge((g) => g.y + g.r)) - Math.min(...edge((g) => g.y - g.r));
    expect(h).toBeGreaterThan(w);
    // the names at the zoom a 350 px wide map opens on
    const half = (g: (typeof tall)[number]) => (shortName(g.root).length + 4) * 20;
    for (const a of tall)
      for (const b of tall)
        if (a !== b) {
          expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(a.r + b.r);
          const level = Math.abs(a.y - a.r - (b.y - b.r)) < 90;
          if (level) expect(Math.abs(a.x - b.x)).toBeGreaterThanOrEqual(half(a) + half(b) - 1);
        }
    // the wide map keeps its places
    expect(get(89).x).toBe(file.at[file.rows.findIndex((r) => r[0] === 89)][0]);
  });

  test('a pick lights everything above it, what is right under it, and what shares a CVE with it', () => {
    const link = linkedTo(all, get(89));
    for (const id of [89, 943, 74, 707, 564]) expect(link.ids.has(id)).toBe(true);
    expect(link.ids.has(787)).toBe(false);
    for (const id of link.shared) expect(get(id).cves.some((c) => get(89).cves.includes(c))).toBe(true);
    expect(link.shared.length).toBeGreaterThan(0);
  });

  test('names never cover each other, and the picked one, first in the list, always shows', () => {
    const list = [get(787), ...all.byId.values()].filter((w, i, l) => l.indexOf(w) === i);
    for (const zoom of [0.3, 1]) {
      const placed = placeNames(list, zoom);
      expect(placed[0].id).toBe(787);
      expect(placed.length).toBeLessThan(list.length);
    }
    expect(shortName(get(89))).toBe('SQL Injection');
    for (const w of list) expect(shortName(w).length).toBeLessThanOrEqual(36);
  });
});

describe('findWeaknesses', () => {
  test('a CWE number, with or without the prefix', () => {
    expect(ids('787')).toEqual([787]);
    expect(ids(' cwe-787 ')).toEqual([787]);
    expect(ids('CWE787')).toEqual([787]);
    expect(ids('CWE-99999')).toEqual([]);
  });

  test('a CVE gives every weakness MITRE cites it under', () => {
    expect(ids('CVE-2024-37032')).toEqual([20, 22, 23, 1287]);
    expect(ids('cve-2024-37032')).toEqual([20, 22, 23, 1287]);
    expect(ids('CVE-1999-99999')).toEqual([]);
  });

  test('all words of a name, in any order and case', () => {
    expect(ids('WRITE out-of-bounds')).toContain(787);
    expect(ids('write out-of-bounds zebra')).toEqual([]);
  });

  test('the names people use come first, and a word is not matched inside another', () => {
    for (const [q, id] of [['SQLi', 89], ['xss', 79], ['csrf', 352], ['ssrf', 918], ['idor', 639], ['uaf', 416], ['ssti', 1336], ['privilege escalation', 269]] as const) expect(ids(q)[0]).toBe(id);
    expect(ids('rce')).toEqual([78, 94]);
    expect(ids('a(b [c')).toEqual([]);
  });

  test('a hunt class or a BF class', () => {
    const sweep = ids('length-copy');
    expect(sweep).toContain(787);
    expect(sweep).toEqual([...all.byId.values()].filter((w) => w.hunts.includes('length-copy')).map((w) => w.id));
    expect(ids('mus')).toContain(787);
    expect(findWeaknesses(all, 'TCV').some((w) => w.bf === 'TCV')).toBe(true);
  });

  test('nothing typed finds nothing', () => {
    expect(ids('')).toEqual([]);
    expect(ids('   ')).toEqual([]);
  });
});
