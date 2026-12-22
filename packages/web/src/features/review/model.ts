/**
 * The Security review desk's data, pure (tested in test/review-desk.test.ts):
 * the session's own finding notices as read-only rows, an imported report
 * file as rows, the status breakdown, filters, and the Markdown draft.
 *
 * Nothing here calls the hub, the model or the network. An imported file is
 * read in this page only, and its rows live in the desk's state, so they go
 * when the session changes. Notes are kept in memory per session id.
 */
import type { Message } from '@conclave/core/types';
import type { StateTone } from '@/components/ui/List';
import { isFinding, type FindingMeta } from '@/features/chat/FindingCard';
import { parseReviewReport, REPORT_LIMITS, type ReviewReport } from './imports';

export type DeskSource = 'session' | 'import';

export interface DeskItem {
  key: string;
  title: string;
  /** The state as a word ("confirmed", "needs review"). */
  state: string;
  tone: StateTone;
  /** The group the row is listed under, also the filter value. */
  group: string;
  detail: string;
  location?: string;
  severity?: string;
  /** A session finding: its notice, for Show in chat and the full card fields. */
  messageId?: string;
  finding?: FindingMeta;
}

export interface Slice {
  label: string;
  count: number;
  tone: StateTone;
}

/** The order groups are listed in, per source. */
export const SESSION_GROUPS = ['confirmed', 'partial', 'refuted'] as const;
export const IMPORT_GROUPS = ['needs review', 'passed', 'not scored'] as const;

const FINDING_TONE: Record<string, StateTone> = { confirmed: 'ok', partial: 'warn', refuted: 'fault' };

/** The finding notices in this transcript, newest last, as the card reads them (an unknown state reads partial). */
export function findingItems(messages: Message[] | undefined): DeskItem[] {
  const out: DeskItem[] = [];
  for (const m of messages ?? []) {
    if (!isFinding(m)) continue;
    const f = m.meta as unknown as FindingMeta;
    const state = f.state === 'confirmed' || f.state === 'refuted' ? f.state : 'partial';
    out.push({
      key: `f:${m.id}`,
      title: str(f.title) || 'Untitled finding',
      state,
      tone: FINDING_TONE[state],
      group: state,
      detail: str(f.summary),
      location: str(f.where) || undefined,
      messageId: m.id,
      finding: f,
    });
  }
  return out;
}

const IMPORT_WORD: Record<ReviewReport['items'][number]['state'], { word: string; tone: StateTone }> = {
  review: { word: 'needs review', tone: 'warn' },
  passed: { word: 'passed', tone: 'ok' },
  unscored: { word: 'not scored', tone: 'dim' },
};

const GROUP_TONE: Record<string, StateTone> = { ...FINDING_TONE, 'needs review': 'warn', passed: 'ok', 'not scored': 'dim' };

let imports = 0;
/** A number per import in this page, never reused, for importItems. */
export const nextImportId = () => ++imports;

/** An imported report's rows. Keys carry the import number, so notes never move to a later file. */
export function importItems(report: ReviewReport, importId: number): DeskItem[] {
  return report.items.map((it, i) => {
    const w = IMPORT_WORD[it.state] ?? IMPORT_WORD.review;
    return { key: `i${importId}:${i}`, title: it.title || 'Untitled result', state: w.word, tone: w.tone, group: w.word, detail: it.detail, location: it.location, severity: it.severity };
  });
}

/** Counts per group in order, for the bar and the filter links. Groups with none stay, so the words do not move. */
export function breakdown(items: DeskItem[], source: DeskSource, report?: ReviewReport): Slice[] {
  // the file's own totals count every result, the shown rows only the kept ones
  if (source === 'import' && report?.totals)
    return [
      { label: 'failed', count: report.totals.failed, tone: 'fault' },
      { label: 'passed', count: report.totals.passed, tone: 'ok' },
      { label: 'not scored', count: report.totals.unscored, tone: 'dim' },
    ];
  const groups: readonly string[] = source === 'session' ? SESSION_GROUPS : IMPORT_GROUPS;
  return groups.map((g) => ({ label: g, count: items.filter((i) => i.group === g).length, tone: GROUP_TONE[g] }));
}

/** "2 confirmed, 1 partial, no refuted": the bar's words, for screen readers too. */
export function breakdownWords(slices: Slice[]): string {
  return slices.map((s) => `${s.count || 'no'} ${s.label}`).join(', ');
}

/** The rows a filter shows: one group (or all) and words found in the title, detail, place or severity. */
export function filterItems(items: DeskItem[], group: string, query: string): DeskItem[] {
  const q = query.trim().toLowerCase();
  return items.filter((i) => (group === 'all' || i.group === group) && (!q || [i.title, i.detail, i.location, i.severity].some((v) => v?.toLowerCase().includes(q))));
}

// ---------------------------------------------------------------------------
// Notes, in memory per session
// ---------------------------------------------------------------------------

export interface ItemNote {
  note: string;
  fix: string;
}

const NOTES = new Map<string, Record<string, ItemNote>>();

/** The notes of one session (a copy). Another session's never show here. */
export function notesOf(sessionId: string): Record<string, ItemNote> {
  return { ...NOTES.get(sessionId) };
}

export function saveNote(sessionId: string, key: string, n: ItemNote) {
  const all = { ...NOTES.get(sessionId) };
  if (!n.note.trim() && !n.fix.trim()) delete all[key];
  else all[key] = n;
  NOTES.set(sessionId, all);
}

// ---------------------------------------------------------------------------
// Report file import
// ---------------------------------------------------------------------------

/** Reads a local file in this page and parses it; a file over the parser's limit is refused before reading. Throws an Error to show. */
export async function readReport(file: Pick<File, 'size' | 'text'>): Promise<ReviewReport> {
  if (file.size > REPORT_LIMITS.bytes) throw new Error('Report is larger than 2 MiB');
  const text = await file.text();
  return parseReviewReport(text);
}

// ---------------------------------------------------------------------------
// Draft export
// ---------------------------------------------------------------------------

function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** A fence longer than any backtick run inside, so the text cannot close it. */
function fenced(text: string): string {
  const run = Math.max(0, ...(text.match(/`+/g) ?? []).map((r) => r.length));
  const f = '`'.repeat(Math.max(3, run + 1));
  return `${f}text\n${text}\n${f}`;
}

/** One line of untrusted text: no line breaks, so it cannot start a heading or a list. */
const line = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

function itemBlock(i: DeskItem, n: ItemNote | undefined): string {
  const out = [`### ${line(i.title)}`, '', `- State: ${i.state}`];
  if (i.location) out.push(`- Where: ${line(i.location)}`);
  if (i.severity) out.push(`- Severity: ${line(i.severity)}`);
  if (i.detail) out.push('', fenced(i.detail));
  const ev = i.finding?.oracle?.evidence;
  if (typeof ev === 'string' && ev) out.push('', 'Evidence, as recorded in the session:', '', fenced(ev));
  if (n?.note.trim()) out.push('', 'Notes:', '', fenced(n.note.trim()));
  if (n?.fix.trim()) out.push('', 'Remediation:', '', fenced(n.fix.trim()));
  return out.join('\n');
}

/** The Markdown draft: the session's findings, then the imported file, each with its notes. Nothing is sent anywhere. */
export function draftMarkdown(d: { project: string; findings: DeskItem[]; imported?: { name: string; report: ReviewReport; items: DeskItem[] }; notes: Record<string, ItemNote> }): string {
  const out = [`# Review draft${d.project ? `: ${line(d.project)}` : ''}`, '', 'Draft from the Conclave review desk. Not submitted. Check every line before you share it.', ''];
  out.push(`## Findings from this session (${d.findings.length})`, '');
  if (!d.findings.length) out.push('None.', '');
  for (const i of d.findings) out.push(itemBlock(i, d.notes[i.key]), '');
  if (d.imported) {
    const { name, report, items } = d.imported;
    out.push(`## Imported ${report.format} report: ${line(name)}`, '', 'A local file, read on this device. Not checked by Conclave.', '');
    if (report.totals) out.push(`Totals in the file: ${report.totals.passed} passed, ${report.totals.failed} failed, ${report.totals.unscored} not scored.`, '');
    if (report.omitted) out.push(`${report.omitted} more results in the file are not listed.`, '');
    for (const i of items) out.push(itemBlock(i, d.notes[i.key]), '');
  }
  return `${out.join('\n').trimEnd()}\n`;
}
