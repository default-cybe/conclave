/**
 * The bundled weakness map (cwe.json, made by scripts/cwe.ts): MITRE CWE names,
 * parents and example CVEs, the NIST Bugs Framework class where NIST publishes
 * one, and the hunt classes that sweep for each. Read once, on first use.
 */
import { useEffect, useState } from 'react';

export interface Weakness {
  id: number;
  name: string;
  /** Pillar, Class, Base, Variant or Compound. */
  level: string;
  /** Whether MITRE wants findings mapped to it: Allowed, Allowed-with-Review, Discouraged or Prohibited. */
  usage: string;
  parents: number[];
  children: number[];
  cves: string[];
  bf: string;
  /** Other names people use, most of them MITRE's: SQLi, XSS, IDOR. */
  terms: string[];
  /** Hunt classes that list it, or list a weakness above it. */
  hunts: string[];
  /** Why no hunt looks for it, when none can: hardware, style or heading. */
  out?: string;
  /** Where the map draws it. */
  x: number;
  y: number;
}

export interface Weaknesses {
  version: string;
  date: string;
  byId: Map<number, Weakness>;
  /** The CVEs MITRE cites, with every weakness that cites each. */
  byCve: Map<string, number[]>;
  roots: number[];
}

type Row = [id: number, name: string, level: string, usage: string, parents: number[], cves: string[], bf: string, terms: string[]];
export interface CweFile {
  version: string;
  date: string;
  hunt: Record<string, number[]>;
  /** Weaknesses no hunt looks for, by reason. */
  out: Record<string, number[]>;
  rows: Row[];
  /** The map place of each row, worked out by scripts/cwe.ts. */
  at: Array<[x: number, y: number]>;
}

export function indexWeaknesses(file: CweFile): Weaknesses {
  const byId = new Map<number, Weakness>();
  const byCve = new Map<string, number[]>();
  file.rows.forEach(([id, name, level, usage, parents, cves, bf, terms], i) => {
    const full = cves.map((c) => `CVE-${c}`);
    const [x, y] = file.at[i];
    byId.set(id, { id, name, level, usage, parents, children: [], cves: full, bf, terms, hunts: [], x, y });
    for (const c of full) byCve.set(c, [...(byCve.get(c) ?? []), id]);
  });
  for (const w of byId.values()) for (const p of w.parents) byId.get(p)?.children.push(w.id);
  for (const [why, ids] of Object.entries(file.out)) for (const id of ids) byId.get(id)!.out = why;
  for (const [hunt, ids] of Object.entries(file.hunt)) {
    const seen = new Set<number>();
    const mark = (id: number) => {
      const w = byId.get(id);
      if (!w || seen.has(id)) return;
      seen.add(id);
      // a chip weakness under a swept one is still out of a hunt's reach
      if (!w.out) w.hunts.push(hunt);
      // a pillar is a whole tenth of the catalog: naming it does not cover all of it
      if (w.level !== 'Pillar') w.children.forEach(mark);
    };
    ids.forEach(mark);
  }
  return { version: file.version, date: file.date, byId, byCve, roots: [...byId.values()].filter((w) => !w.parents.length).map((w) => w.id) };
}

/** Weaknesses matching an id, a CVE, a BF or hunt class, or every word of a name. */
export function findWeaknesses(all: Weaknesses, query: string): Weakness[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const cve = all.byCve.get(q.toUpperCase());
  if (cve) return cve.map((id) => all.byId.get(id)!);
  const id = /^(?:cwe-?)?(\d{1,5})$/.exec(q)?.[1];
  if (id) return [all.byId.get(Number(id))].filter((w) => !!w);
  // from the start of a word, so "rce" is not in "resource"
  const words = q.split(/\s+/).map((x) => new RegExp(`(^|[^a-z0-9])${x.replace(/[^a-z0-9]/g, '\\$&')}`));
  const called = (w: Weakness) => w.terms.some((t) => t.toLowerCase() === q);
  return [...all.byId.values()]
    .filter((w) => w.hunts.includes(q) || w.bf.toLowerCase() === q || [w.name, ...w.terms].some((n) => words.every((x) => x.test(n.toLowerCase()))))
    // "xss" is CWE-79 before the variants that mention it
    .sort((a, b) => Number(called(b)) - Number(called(a)));
}

let loaded: Promise<Weaknesses> | undefined;
/** Read once. A failed read is forgotten, so the next call tries again. */
export const loadWeaknesses = () =>
  (loaded ??= import('./cwe.json').then(
    (m) => indexWeaknesses(m.default as unknown as CweFile),
    (e) => {
      loaded = undefined;
      throw e;
    },
  ));

/** The map once it is read. Until then, and when it cannot be read, callers show ids alone. */
export function useWeaknesses(): Weaknesses | undefined {
  const [all, setAll] = useState<Weaknesses>();
  useEffect(() => {
    let live = true;
    loadWeaknesses().then(
      (w) => live && setAll(w),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  return all;
}
