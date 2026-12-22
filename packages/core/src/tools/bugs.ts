/**
 * Bug dashboard tools (review/bugs.ts). The list is read-only; writes ask in
 * default mode like GoalUpdate. The host's store is the session's account's.
 * Untrusted agents never get them (UNTRUSTED_DENY).
 */
import { BUG_BATCH_MAX, BUG_SEVERITIES, BUG_STATUSES, bugMatches, type Bug, type BugStatus } from '../client/bugs';
import { BugInputError } from '../review/bugs';
import type { Tool } from './types';
import { fail } from './util';

const NO_BUGS = 'The Bug dashboard is not available on this hub.';

/** One JSON line, empty fields left out. */
function line({ createdAt: _created, updatedAt, ...b }: Bug): string {
  const kept = Object.entries(b).filter(([, v]) => v !== '' && v !== null);
  return JSON.stringify({ ...Object.fromEntries(kept), updated: new Date(updatedAt).toISOString().slice(0, 10) });
}

export const BugListTool: Tool<{ status?: BugStatus; query?: string }> = {
  name: 'BugList',
  description: "List the bugs on the owner's Bug dashboard with their ids. query matches title, target, vendor, CWE and ref.",
  inputSchema: {
    type: 'object',
    properties: { status: { type: 'string', enum: [...BUG_STATUSES] }, query: { type: 'string' } },
    additionalProperties: false,
  },
  readOnly: true,
  summarize: (i) => `List bugs${i.status ? `: ${i.status}` : ''}`,
  async run(input, ctx) {
    if (!ctx.host.bugs) return fail(NO_BUGS);
    const list = ctx.host.bugs.list().filter((b) => (!input.status || b.status === input.status) && bugMatches(b, input.query ?? ''));
    return { content: list.length ? list.map(line).join('\n') : 'No bugs match.' };
  },
};

export const BugSaveTool: Tool<{ bugs: Array<Partial<Bug>> }> = {
  name: 'BugSave',
  description: 'Add or change bugs on the Bug dashboard. With id, only the fields given change. Without id, a new bug: title, target and status are needed. One bad item and nothing is saved.',
  inputSchema: {
    type: 'object',
    properties: {
      bugs: {
        type: 'array',
        minItems: 1,
        maxItems: BUG_BATCH_MAX,
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            target: { type: 'string', description: 'Product' },
            vendor: { type: 'string', description: 'Vendor or program' },
            status: { type: 'string', enum: [...BUG_STATUSES] },
            severity: { type: 'string', enum: [...BUG_SEVERITIES] },
            cvss: { type: ['number', 'null'], description: 'Leave out when you give cvssVector' },
            cvssVector: { type: 'string', description: 'CVSS:3.1/... or CVSS:4.0/..., base metrics only. The score is computed from it' },
            cwe: { type: 'string', description: 'CWE-639' },
            ref: { type: 'string', description: 'GHSA, CVE or case number' },
            url: { type: 'string', description: 'https' },
            foundAt: { type: 'string', description: 'YYYY-MM-DD' },
            reportedAt: { type: 'string', description: 'YYYY-MM-DD' },
            reward: { type: 'string' },
            note: { type: 'string' },
          },
          additionalProperties: false,
        },
      },
    },
    required: ['bugs'],
    additionalProperties: false,
  },
  readOnly: false,
  summarize: (i) => {
    const list = Array.isArray(i.bugs) ? i.bugs : [];
    return list.length === 1 ? `Save bug: ${String(list[0]?.title ?? list[0]?.id ?? '').slice(0, 80)}` : `Save ${list.length} bugs`;
  },
  async run(input, ctx) {
    if (!ctx.host.bugs) return fail(NO_BUGS);
    try {
      return { content: ['Saved:', ...ctx.host.bugs.save(input.bugs).map((b) => `- ${b.id} ${b.title}`)].join('\n') };
    } catch (err) {
      if (err instanceof BugInputError) return fail(err.message);
      throw err;
    }
  },
};

export const BugDeleteTool: Tool<{ id: string }> = {
  name: 'BugDelete',
  description: 'Remove one bug from the Bug dashboard, by its id.',
  inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
  readOnly: false,
  summarize: (i) => `Delete bug ${i.id}`,
  async run(input, ctx) {
    if (!ctx.host.bugs) return fail(NO_BUGS);
    const bug = ctx.host.bugs.remove(String(input.id ?? ''));
    return bug ? { content: `Deleted ${bug.id} ${bug.title}` } : fail(`There is no bug ${input.id}. BugList shows the ids.`);
  },
};
