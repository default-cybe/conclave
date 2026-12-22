const cveId = /^CVE-\d{4}-\d{4,19}$/;
const cweId = /^CWE-[1-9]\d{0,8}$/;

export interface Weakness {
  name: string;
  status: string;
  usage: string;
  parents: Map<string, Set<string>>;
  children: Map<string, Set<string>>;
  examples: Set<string>;
}

function add(groups: Map<string, Set<string>>, group: string, id: string) {
  if (!groups.has(group)) groups.set(group, new Set());
  groups.get(group)!.add(id);
}

// Only called on the pinned catalog. Keep no XML nodes, prose or URLs.
export function indexCatalog(doc: Document) {
  const rows = new Map<string, Weakness>();
  const examples = new Map<string, Set<string>>();
  for (const node of doc.querySelectorAll('Weakness_Catalog > Weaknesses > Weakness')) {
    const id = `CWE-${node.getAttribute('ID')}`;
    const row: Weakness = {
      name: node.getAttribute('Name')!,
      status: node.getAttribute('Status')!,
      usage: node.querySelector('Mapping_Notes > Usage')?.textContent ?? 'Not specified',
      parents: new Map(), children: new Map(), examples: new Set(),
    };
    rows.set(id, row);
    for (const rel of node.querySelectorAll('Related_Weaknesses > Related_Weakness[Nature="ChildOf"]')) {
      add(row.parents, rel.getAttribute('View_ID')!, `CWE-${rel.getAttribute('CWE_ID')}`);
    }
    for (const ref of node.querySelectorAll('Observed_Example > Reference')) {
      const value = ref.textContent?.trim() ?? '';
      if (cveId.test(value)) {
        row.examples.add(value);
        add(examples, value, id);
      }
    }
  }
  for (const [id, row] of rows) {
    for (const [view, parents] of row.parents) {
      for (const parent of parents) {
        const target = rows.get(parent);
        if (target) add(target.children, view, id);
      }
    }
  }
  const deprecated = [...rows.values()].filter((row) => row.status === 'Deprecated').length;
  const sorted = [...rows].sort(([, a], [, b]) => a.name.localeCompare(b.name, 'en'));
  function groups(query: string) {
    const term = query.trim().toUpperCase();
    const matches = new Map<string, string[]>();
    for (const [id, row] of sorted) {
      const name = row.name.toUpperCase();
      if (!name.includes(term) && !id.includes(term)) continue;
      const initial = name.match(/[A-Z]/)?.[0] ?? '#';
      if (!matches.has(initial)) matches.set(initial, []);
      matches.get(initial)!.push(id);
    }
    return matches;
  }
  return { rows, examples, deprecated, groups };
}

export async function readCatalog(file: Blob) {
  // Authenticate the exact uncompressed 2026-12-16 release before invoking any XML parser.
  if (file.size !== 19_201_307 || !crypto.subtle) throw new Error();
  const bytes = await file.arrayBuffer();
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('') !== '80a5cc6afa1a8921a914cd7a36b46cdea8581f56ee634a948b20e9fa7ee84d8e') throw new Error();
  const catalog = indexCatalog(new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml'));
  if (catalog.rows.size !== 985 || catalog.deprecated !== 28) throw new Error();
  return catalog;
}

export interface RecordLabels {
  labels: Set<string>;
  missing: boolean;
  ambiguous: boolean;
  rejected: boolean;
}

function list(value: unknown, limit: number): unknown[] {
  if (!Array.isArray(value) || value.length > limit) throw new Error();
  return value;
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
  return value as Record<string, unknown>;
}

export async function readNvd(file: Blob) {
  if (file.size > 8 * 1024 * 1024) throw new Error();
  const data = object(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())));
  if (data.version !== '2.0' || data.format !== 'NVD_CVE') throw new Error();
  const records = new Map<string, RecordLabels>();
  const summary = { multi: 0, missing: 0, uncertain: 0, rejected: 0 };
  const assignments = new Map<string, Set<string>>();
  for (const item of list(data.vulnerabilities, 2000)) {
    const cve = object(object(item).cve);
    const id = cve.id;
    if (typeof id !== 'string' || !cveId.test(id) || records.has(id)) throw new Error();
    const row: RecordLabels = { labels: new Set(), missing: false, ambiguous: false, rejected: cve.vulnStatus === 'Rejected' };
    for (const weakness of list(cve.weaknesses === undefined ? [] : cve.weaknesses, 64)) {
      for (const description of list(object(weakness).description, 32)) {
        const value = object(description).value;
        if (typeof value !== 'string') throw new Error();
        if (value === 'NVD-CWE-noinfo') row.missing = true;
        else if (!cweId.test(value)) row.ambiguous = true;
        else {
          row.labels.add(value);
          if (row.labels.size > 64) throw new Error();
          if (!row.rejected) add(assignments, value, id);
        }
      }
    }
    if (!row.labels.size && !row.ambiguous) row.missing = true;
    if (row.rejected) summary.rejected++;
    else {
      if (row.labels.size > 1) summary.multi++;
      if (row.missing) summary.missing++;
      if (row.ambiguous) summary.uncertain++;
    }
    records.set(id, row);
  }
  return { records, assignments, summary };
}
