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
    expect(file.hunt['outbound-fetch']).toEqual([918]);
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
    const loop = indexWeaknesses({ version: 'x', date: '', hunt: { h: [1] }, rows: [[1, 'One', 'Base', 'Allowed', [2], [], '', []], [2, 'Two', 'Base', 'Allowed', [1], [], '', []]] });
    expect([...loop.byId.values()].map((w) => w.hunts)).toEqual([['h'], ['h']]);
  });

  test('the hunt classes are those of the hunt-classes skill, with the same CWEs', () => {
    const skill = readFileSync(join(import.meta.dir, '../../core/src/skills-defaults/hunt-classes/SKILL.md'), 'utf8');
    const table = skill
      .split('\n')
      .filter((l) => l.startsWith('| ') && !l.startsWith('| Id ') && !l.startsWith('| ---'))
      .map((l) => l.split('|').map((c) => c.trim()));
    expect(table).toHaveLength(21);
    expect(Object.keys(file.hunt).sort()).toEqual(table.map((c) => c[1]).sort());
    for (const c of table) expect(file.hunt[c[1]]).toEqual((c[4].match(/\d+/g) ?? []).map(Number));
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
