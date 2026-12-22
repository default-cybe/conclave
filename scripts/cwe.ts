/**
 * Build packages/web/src/features/review/cwe.json, the bundled weakness map:
 * MITRE CWE names, parents and example CVEs, the NIST Bugs Framework class where
 * NIST publishes one, and the hunt classes of the hunt-classes skill.
 *
 *   curl -LO https://cwe.mitre.org/data/xml/cwec_latest.xml.zip
 *   unzip cwec_latest.xml.zip && bun scripts/cwe.ts cwec_v5.1.xml
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const { DOMParser } = createRequire(join(root, 'packages/core/package.json'))('linkedom');

// https://pages.nist.gov/BF/info/cwes-to-bf-classes/ read 2026-12-22. Input and memory lists are NIST's own.
// Data type classes are only published as a figure, so only the CWEs its text names are here.
// NIST's memory page still uses MAL and MDL; both are MMN now.
const BF: Record<string, string> = {
  DVL: '138 153 155 158 159 160 162 164 89 90 91 564 643 652 943 77 78 624 79 80 81 83 82 85 86 87 94 95 96 97 98 149 692 917 1336 88 93 113 134 140 141 142 143 144 145 146 147 148 150 151 152 154 157 22 23 24 25 26 27 28 29 30 31 32 33 34 35 36 37 38 39 40 41 42 43 44 45 46 47 48 49 50 51 52 53 54 55 56 57 58 73 99 117 641 1236',
  DVR: '129 170 606 781 1285 1289 130 230 232 1288 1284 1287',
  MMN: '400 770 789 401 404 771 415 590 761 762 763',
  MUS: '457 456 665 908 909 226 244 459 476 119 822 588 843 416 825 118 120 121 122 123 125 126 466 805 806 787 788 124 127 786 824',
  TCV: '704 681',
  TCM: '682 697 351 190',
};

// names hunters search by that MITRE does not list
const COMMON: Record<number, string[]> = { 78: ['RCE'], 94: ['RCE', 'Remote code execution'], 269: ['Privilege escalation'], 284: ['Broken access control'], 287: ['Authentication bypass'] };

const file = process.argv[2];
if (!file) throw new Error('usage: bun scripts/cwe.ts <cwec.xml>');
const doc = new DOMParser().parseFromString(readFileSync(file, 'utf8'), 'text/xml');
const catalog = doc.querySelector('Weakness_Catalog');

const bf = new Map<number, string>();
for (const [name, ids] of Object.entries(BF)) for (const id of ids.split(' ')) bf.set(Number(id), name);

const rows = [...doc.querySelectorAll('Weaknesses > Weakness')]
  .filter((w) => w.getAttribute('Status') !== 'Deprecated')
  .map((w) => {
    const id = Number(w.getAttribute('ID'));
    const parents = [...w.querySelectorAll('Related_Weaknesses > Related_Weakness')]
      .filter((r) => r.getAttribute('Nature') === 'ChildOf' && r.getAttribute('View_ID') === '1000')
      .map((r) => Number(r.getAttribute('CWE_ID')));
    const cves = [...w.querySelectorAll('Observed_Example > Reference')].map((r) => r.textContent.trim()).filter((c) => /^CVE-\d{4}-\d{4,}$/.test(c));
    // the names people use: SQLi, XSS, IDOR
    const terms = [...w.querySelectorAll('Alternate_Terms > Alternate_Term > Term')].flatMap((t) => t.textContent.split(' / ')).map((t) => t.trim());
    return [id, w.getAttribute('Name'), w.getAttribute('Abstraction'), w.querySelector('Mapping_Notes > Usage')?.textContent ?? '', [...new Set(parents)], [...new Set(cves)].map((c) => c.slice(4)), bf.get(id) ?? '', [...terms, ...(COMMON[id] ?? [])]];
  })
  .sort((a, b) => (a[0] as number) - (b[0] as number));

const known = new Set(rows.map((r) => r[0]));
const skill = readFileSync(join(root, 'packages/core/src/skills-defaults/hunt-classes/SKILL.md'), 'utf8');
const hunt = Object.fromEntries(
  [...skill.matchAll(/^\| ([a-z][a-z-]+) \| [^|]+ \| [^|]+ \| ([^|]+) \|/gm)].map((m) => [m[1], (m[2].match(/\d+/g) ?? []).map(Number)]),
);
for (const [name, ids] of Object.entries(hunt)) for (const id of ids) if (!known.has(id)) throw new Error(`${name}: CWE-${id} is not a weakness in this catalog`);
for (const id of bf.keys()) if (!known.has(id)) throw new Error(`BF: CWE-${id} is not a weakness in this catalog`);

/**
 * Where the map draws each weakness: one round group per pillar, each weakness by its first parent, and the
 * groups packed into a wide frame. Worked out here because it is slow. It has no random step, so the same
 * catalog always gives the same map.
 */
function layout(): Array<[number, number]> {
  const at = new Map(rows.map((r, i) => [r[0] as number, i]));
  const up = rows.map((r) => at.get((r[4] as number[])[0]) ?? -1);
  const kids = rows.map((_, i) => up.flatMap((p, k) => (p === i ? [k] : [])));
  const radius = rows.map((r, i) => (up[i] < 0 ? 26 : 9 + Math.min(9, Math.sqrt((r[5] as string[]).length) * 2)));
  const x = rows.map(() => 0);
  const y = rows.map(() => 0);
  const leaves = (i: number): number => (kids[i].length ? kids[i].reduce((s, k) => s + leaves(k), 0) : 1);
  const under = (i: number): number[] => [i, ...kids[i].flatMap(under)];
  const fan = (i: number, from: number, to: number, depth: number) => {
    let a = from;
    for (const k of kids[i]) {
      const share = ((to - from) * leaves(k)) / leaves(i);
      x[k] = Math.cos(a + share / 2) * depth * 90;
      y[k] = Math.sin(a + share / 2) * depth * 90;
      fan(k, a, a + share, depth + 1);
      a += share;
    }
  };
  const groups = up.flatMap((p, root) => {
    if (p >= 0) return [];
    const all = under(root);
    fan(root, 0, Math.PI * 2, 1);
    for (let round = 0; round < 700; round++) {
      const cool = 1 - round / 700;
      for (const i of all.slice(1)) {
        // toward the parent, and a little toward the middle so the group stays round
        const dx = x[up[i]] - x[i];
        const dy = y[up[i]] - y[i];
        const d = Math.hypot(dx, dy) || 1;
        const pull = ((d - radius[i] - radius[up[i]] - 14) / d) * 0.12 * cool;
        x[i] += dx * pull - x[i] * 0.004 * cool;
        y[i] += dy * pull - y[i] * 0.004 * cool;
      }
      for (let m = 0; m < all.length; m++)
        for (let n = m + 1; n < all.length; n++) {
          const [i, j] = [all[m], all[n]];
          const dx = x[j] - x[i];
          const dy = y[j] - y[i];
          const d = Math.hypot(dx, dy) || 0.01;
          const need = radius[i] + radius[j] + (i === root ? 34 : 13);
          if (d >= need) continue;
          // the pillar stays in the middle
          const push = ((need - d) / d) * (i === root ? 1 : 0.5);
          if (i !== root) {
            x[i] -= dx * push;
            y[i] -= dy * push;
          }
          x[j] += dx * push;
          y[j] += dy * push;
        }
    }
    // the middle of the group is the middle of its marks: a big branch can lean to one side
    const mid = (at: number[]) => (Math.max(...all.map((i) => at[i])) + Math.min(...all.map((i) => at[i]))) / 2;
    const [mx, my] = [mid(x), mid(y)];
    for (const i of all) {
      x[i] -= mx;
      y[i] -= my;
    }
    // room for the pillar's name above it, which is wider than a small group
    return [{ all, r: Math.max(250, Math.max(...all.map((i) => Math.hypot(x[i], y[i]) + radius[i])) + 48) }];
  });
  // the largest group first; each next one takes the free place nearest the middle of a wide frame
  const placed: Array<{ cx: number; cy: number; r: number }> = [];
  for (const g of groups.sort((a, b) => b.r - a.r)) {
    let best = { cx: 0, cy: 0, r: g.r, cost: placed.length ? Infinity : 0 };
    for (const q of placed)
      for (let step = 0; step < 180; step++) {
        const cx = q.cx + Math.cos((step * Math.PI) / 90) * (q.r + g.r);
        const cy = q.cy + Math.sin((step * Math.PI) / 90) * (q.r + g.r);
        const cost = Math.hypot(cx, cy * 2.6);
        if (cost < best.cost && placed.every((o) => Math.hypot(o.cx - cx, o.cy - cy) >= o.r + g.r - 0.5)) best = { cx, cy, r: g.r, cost };
      }
    placed.push(best);
    for (const i of g.all) {
      x[i] += best.cx;
      y[i] += best.cy;
    }
  }
  const left = Math.min(...x);
  const top = Math.min(...y);
  return rows.map((_, i) => [Math.round(x[i] - left), Math.round(y[i] - top)]);
}

writeFileSync(join(root, 'packages/web/src/features/review/cwe.json'), JSON.stringify({ version: catalog.getAttribute('Version'), date: catalog.getAttribute('Date'), hunt, rows, at: layout() }) + '\n');
console.log(`${rows.length} weaknesses, ${new Set(rows.flatMap((r) => r[5] as string[])).size} example CVEs, ${bf.size} with a BF class, ${Object.keys(hunt).length} hunt classes`);
