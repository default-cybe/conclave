/**
 * Bug dashboard DTOs (review/bugs.ts, tools/bugs.ts, server routes-review.ts), pure so apps can import them.
 * A row is one bug the account's person found, with where its report stands.
 */

/** In the order the dashboard lists them. */
export const BUG_STATUSES = ['to-report', 'reported', 'accepted', 'fixed', 'duplicate', 'closed', 'parked'] as const;
export type BugStatus = (typeof BUG_STATUSES)[number];

/** Worst first. */
export const BUG_SEVERITIES = ['critical', 'high', 'medium', 'low', 'unknown'] as const;
export type BugSeverity = (typeof BUG_SEVERITIES)[number];

export interface Bug {
  id: string;
  title: string;
  /** The product it is in. */
  target: string;
  /** The vendor or program it goes to. */
  vendor: string;
  status: BugStatus;
  severity: BugSeverity;
  cvss: number | null;
  /** The CVSS 3.1 or 4.0 base vector that `cvss` comes from, or ''. An older hub does not send it. */
  cvssVector?: string;
  /** CWE-<digits>, or ''. */
  cwe: string;
  /** An outside id: a GHSA, a CVE or a case number. */
  ref: string;
  /** https only, or ''. */
  url: string;
  /** YYYY-MM-DD, or ''. */
  foundAt: string;
  reportedAt: string;
  reward: string;
  note: string;
  createdAt: number;
  updatedAt: number;
}

/** GET /api/bugs: the caller's own, newest updated first. */
export interface BugList {
  items: Bug[];
}

/** Most characters in each text field. */
export const BUG_TEXT_MAX = { title: 300, target: 120, vendor: 120, cvssVector: 100, cwe: 12, ref: 120, url: 2000, foundAt: 10, reportedAt: 10, reward: 120, note: 2000 } as const;
/** Most bugs in one BugSave call. */
export const BUG_BATCH_MAX = 100;

export function isHttpsUrl(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/** Every word of the query is in the title, target, vendor, CWE or reference. */
export function bugMatches(b: Pick<Bug, 'title' | 'target' | 'vendor' | 'cwe' | 'ref'>, query: string): boolean {
  const text = [b.title, b.target, b.vendor, b.cwe, b.ref].join('\n').toLowerCase();
  return query.toLowerCase().split(/\s+/).every((w) => text.includes(w));
}
