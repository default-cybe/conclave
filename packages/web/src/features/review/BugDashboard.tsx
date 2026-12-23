/**
 * The Bug dashboard (/bugs): every bug the person found and reported, with
 * where each report stands. Read only: the Security agent writes the rows
 * (core tools/bugs.ts), so a change is asked for in a chat.
 */
import { useId, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Bug, BugSeverity, BugStatus } from '@conclave/core/client';
import type { SecurityRetest } from '@conclave/core/client/security-projects';
import { BUG_SEVERITIES, BUG_STATUSES, bugMatches, isHttpsUrl } from '@conclave/core/client/bugs';
import { api } from '@/lib/api';
import { cn } from '@/lib/text';
import { plural, relTime } from '@/lib/format';
import { useLoad, useMedia } from '@/lib/hooks';
import { EmptyState, LoadingRows } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Field';
import { STATE_TEXT, StateWord, type StateTone } from '@/components/ui/List';
import { Page, PageHeader } from '@/components/ui/Page';
import { Table, type Column } from '@/components/ui/Table';
import { FilterLinks } from '@/components/ui/Tags';
import { ModeOffNote } from '@/features/home/modes';
import { useWeaknesses, type Weaknesses } from './classification';
import { RetestList, retestWord } from './FindingStatus';
import { retestsOf } from './projects';

const STATUS: Record<BugStatus, { label: string; tone: StateTone }> = {
  'to-report': { label: 'To report', tone: 'warn' },
  reported: { label: 'Reported', tone: 'signal' },
  accepted: { label: 'Accepted', tone: 'ok' },
  fixed: { label: 'Fixed', tone: 'ok' },
  duplicate: { label: 'Duplicate', tone: 'dim' },
  closed: { label: 'Closed', tone: 'dim' },
  parked: { label: 'Parked', tone: 'dim' },
};
const SEVERITY: Record<BugSeverity, { label: string; tone: StateTone }> = {
  critical: { label: 'Critical', tone: 'fault' },
  high: { label: 'High', tone: 'warn' },
  medium: { label: 'Medium', tone: 'neutral' },
  low: { label: 'Low', tone: 'dim' },
  unknown: { label: 'Unknown', tone: 'dim' },
};

/** Worst first, then the higher CVSS. */
const bySeverity = (a: Bug, b: Bug) => BUG_SEVERITIES.indexOf(a.severity) - BUG_SEVERITIES.indexOf(b.severity) || (b.cvss ?? -1) - (a.cvss ?? -1);
const byStatus = (a: Bug, b: Bug) => BUG_STATUSES.indexOf(a.status) - BUG_STATUSES.indexOf(b.status) || bySeverity(a, b);

/** "31 bugs, 9 with vendors, 4 to report": with vendors is reported or accepted, not fixed yet. */
function summary(bugs: Bug[]): string {
  const count = (...s: BugStatus[]) => bugs.filter((b) => s.includes(b.status)).length;
  const open = count('reported', 'accepted');
  return [plural(bugs.length, 'bug'), `${open} with ${open === 1 ? 'a vendor' : 'vendors'}`, `${count('to-report')} to report`].join(', ');
}

/** The title and its product; with a note, a reward or retests, a button that opens them under it. */
function BugCell({ bug, retests, children }: { bug: Bug; retests: SecurityRetest[]; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const more = !!(bug.note || bug.reward || retests.length);
  const words = (
    <>
      <span className="font-medium text-fg [overflow-wrap:anywhere]">{bug.title}</span>
      {more && <ChevronRight aria-hidden size={13} className={cn('ml-1 inline-block align-[-2px] text-fg-3 transition-transform duration-[var(--dur-1)]', open && 'rotate-90')} />}
      <span className="mt-0.5 block text-[12px] font-normal text-fg-3 phone:text-[13px]">{[bug.target, bug.vendor].filter(Boolean).join(', ')}</span>
      {retests[0] && (
        <span className="mt-0.5 block text-[12px] font-normal text-fg-3 phone:text-[13px]">
          Retested {relTime(retests[0].at)}: <span className="text-fg-2">{retestWord(retests[0])}</span>
        </span>
      )}
    </>
  );
  return (
    <>
      {more ? (
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="block w-full text-left">
          {words}
        </button>
      ) : (
        <div>{words}</div>
      )}
      {children}
      {more && open && (
        <div id={id} className="mt-2 max-w-[70ch] text-[13px] leading-[1.5] font-normal text-fg-2 [overflow-wrap:anywhere]">
          {bug.note && <p className="whitespace-pre-line">{bug.note}</p>}
          {bug.reward && <p>Reward: {bug.reward}</p>}
          {retests.length > 0 && (
            <>
              <p className={cn('text-fg-3', (bug.note || bug.reward) && 'mt-2')}>Retests</p>
              <RetestList list={retests} />
            </>
          )}
        </div>
      )}
    </>
  );
}

function Severity({ bug }: { bug: Bug }) {
  const s = SEVERITY[bug.severity];
  return (
    <span className="whitespace-nowrap">
      <span className={STATE_TEXT[s.tone]}>{s.label}</span>
      {bug.cvss !== null && <span className="num ml-1.5 text-fg-3">{bug.cvss.toFixed(1)}</span>}
    </span>
  );
}

function Status({ bug }: { bug: Bug }) {
  return <StateWord tone={STATUS[bug.status].tone}>{STATUS[bug.status].label}</StateWord>;
}

function Reference({ bug }: { bug: Bug }) {
  // the hub checks this too; a link is only ever https
  if (!isHttpsUrl(bug.url)) return bug.ref ? <span className="mono text-fg-2 [overflow-wrap:anywhere]">{bug.ref}</span> : null;
  return (
    <a href={bug.url} target="_blank" rel="noopener noreferrer" className="link mono [overflow-wrap:anywhere]">
      {bug.ref || new URL(bug.url).hostname}
    </a>
  );
}

function Weakness({ cwe, all }: { cwe: string; all: Weaknesses | undefined }) {
  const name = cwe && all?.byId.get(Number(cwe.slice(4)))?.name;
  return (
    <>
      <span className="mono whitespace-nowrap text-fg-2">{cwe}</span>
      {name && <span className="mt-0.5 line-clamp-2 text-[12px] text-fg-3">{name}</span>}
    </>
  );
}

const columns = (all: Weaknesses | undefined, retests?: SecurityRetest[]): Column<Bug>[] => [
  { key: 'title', header: 'Bug', title: true, render: (b) => <BugCell bug={b} retests={retestsOf(retests, b.id)} /> },
  { key: 'severity', header: 'Severity', width: '11%', sort: bySeverity, render: (b) => <Severity bug={b} /> },
  { key: 'cwe', header: 'Weakness', width: '21%', render: (b) => <Weakness cwe={b.cwe} all={all} /> },
  { key: 'status', header: 'Status', width: '9%', sort: byStatus, render: (b) => <Status bug={b} /> },
  { key: 'ref', header: 'Reference', width: '15%', render: (b) => <Reference bug={b} /> },
  // numeric: the first click puts the latest on top
  { key: 'reportedAt', header: 'Reported', width: 92, numeric: true, dim: true, className: 'whitespace-nowrap', sort: (a, b) => a.reportedAt.localeCompare(b.reportedAt) },
];

export function BugRows({ bugs, retests }: { bugs: Bug[]; retests?: SecurityRetest[] }) {
  const all = useWeaknesses();
  // not 639px: beside the open sidebar a tablet leaves the table under 500px
  const narrow = useMedia('(max-width: 1023px)');
  if (narrow)
    return (
      <ul aria-label="Bugs" className="rows">
        {[...bugs].sort(byStatus).map((b) => (
          <li key={b.id} className="py-3 text-[15px] leading-[1.4]">
            <BugCell bug={b} retests={retestsOf(retests, b.id)}>
              <p className="mt-1.5 flex flex-wrap items-baseline gap-x-3 text-[13px]">
                <Severity bug={b} />
                <Status bug={b} />
                {b.cwe && <span className="mono text-fg-2">{b.cwe}</span>}
              </p>
              {(b.ref || b.url) && (
                <p className="mt-1 text-[13px]">
                  <Reference bug={b} />
                </p>
              )}
            </BugCell>
          </li>
        ))}
      </ul>
    );
  return <Table caption="Bugs" columns={columns(all, retests)} rows={bugs} rowKey={(b) => b.id} defaultSort={{ key: 'status', dir: 'asc' }} phoneRows={false} />;
}

function Bugs({ bugs }: { bugs: Bug[] }) {
  const [status, setStatus] = useState<BugStatus | 'all'>('all');
  const [query, setQuery] = useState('');
  const shown = bugs.filter((b) => (status === 'all' || b.status === status) && bugMatches(b, query));
  const options = BUG_STATUSES.map((s) => ({ value: s, label: STATUS[s].label, count: bugs.filter((b) => b.status === s).length })).filter((o) => o.count);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <FilterLinks label="Status" value={status} onChange={setStatus} options={[{ value: 'all', label: 'All', count: bugs.length }, ...options]} />
        <div className="w-[240px] max-sm:w-full">
          <Input size="sm" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search bugs" aria-label="Search bugs" />
        </div>
      </div>
      {shown.length ? <BugRows bugs={shown} /> : <p className="py-4 text-[13px] text-fg-3 phone:text-[14px]">No bugs match.</p>}
    </>
  );
}

export default function BugDashboard() {
  const { data, loading, error, reload } = useLoad(() => api().bugs(), []);
  const bugs = data?.items;
  return (
    <Page>
      <PageHeader title="Bug dashboard" sub={bugs?.length ? summary(bugs) : undefined} />
      <ModeOffNote mode="security" className="mb-3" />
      {error ? (
        <p role="alert" className="text-[13px] text-fault phone:text-[14px]">
          The bugs could not be read: {error}.{' '}
          <button type="button" className="link" onClick={reload}>
            Try again
          </button>
        </p>
      ) : !bugs ? (
        <LoadingRows loading={loading} />
      ) : bugs.length ? (
        <Bugs bugs={bugs} />
      ) : (
        <EmptyState>No bugs yet. Tell the Security agent about one, for example: add the acme invoice bug, high, CWE-639, reported today.</EmptyState>
      )}
    </Page>
  );
}
