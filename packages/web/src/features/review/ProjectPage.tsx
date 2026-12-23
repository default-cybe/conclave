/**
 * One Security project (/security/p/:id): a target's folder and scope, and
 * what all its chats found together. The tab is in `?view=`. Data and the
 * live reads are in projects.ts; the map, the finding rows, the open finding
 * and the bug rows are the Security desk's own.
 */
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, Ellipsis } from 'lucide-react';
import { useLocation, useParams, useSearch } from 'wouter';
import { ApiError } from '@conclave/core/client';
import type { SecurityProject, SecurityProjectDetail, SecurityProjectPatch, SecurityProjectSession, SecurityScopeView, SecuritySweep } from '@conclave/core/client/security-projects';
import { PROJECT_TEXT_MAX } from '@conclave/core/client/security-projects';
import { api } from '@/lib/api';
import { modelName } from '@/lib/models';
import { hrefOf } from '@/lib/recents';
import { toast, useHub } from '@/store/store';
import { cn } from '@/lib/text';
import { plural, relTime } from '@/lib/format';
import { Button, IconButton } from '@/components/ui/Button';
import { EmptyState, LoadingRows } from '@/components/ui/EmptyState';
import { Field, Input, Textarea } from '@/components/ui/Field';
import { ListRow, MetaLine, StateWord, type StateTone } from '@/components/ui/List';
import { Dialog, Menu } from '@/components/ui/Overlay';
import { Page, PageHeader, usePageHeader } from '@/components/ui/Page';
import { Notice, SectionHeading } from '@/components/ui/Section';
import { Table, type Column } from '@/components/ui/Table';
import { FilterLinks, Tabs } from '@/components/ui/Tags';
import { openNew } from '@/features/home/ModeSwitch';
import { ModeOffNote } from '@/features/home/modes';
import { BugRows } from './BugDashboard';
import { Coverage, EndpointTests } from './EndpointTests';
import { EvidenceGraph } from './EvidenceGraph';
import { ProjectPlace } from './ProjectList';
import { Setup } from './ProjectSetup';
import { ListAndDetail, RowDetail, RowItem } from './ProjectViews';
import { useWeaknesses } from './classification';
import { countStates, newest, NO_FILTER, pickRows, STATES, useReviewRows, type FocusWhere, type ReviewRow, type RowState } from './hubRows';
import { endpointsOf, loadProject, needsWork, notRun, openFinding, projectHref, putProject, retestsOf, useProject, useProjectStore, weaknessGroups, type Endpoint } from './projects';

const VIEWS = ['overview', 'map', 'findings', 'endpoints', 'weaknesses', 'bugs', 'chats', 'setup'] as const;
type View = (typeof VIEWS)[number];
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const T13 = 'text-[13px] phone:text-[14px]';
/** Rows of a list on the Overview; its tab has all of them. */
const FEW = 8;

export default function ProjectPage() {
  const { id = '' } = useParams<{ id: string }>();
  // another project starts with nothing picked
  return <Project key={id} id={id} />;
}

function Project({ id }: { id: string }) {
  const { status, detail, error } = useProject(id);
  usePageHeader(detail?.project.name ?? 'Project', '/security');
  if (detail) return <Open d={detail} error={error} />;
  return (
    <Page>
      <PageHeader title="Project" />
      {status === 'unavailable' ? (
        <EmptyState>This hub does not keep Security projects yet. Update the hub to use them.</EmptyState>
      ) : status === 'gone' ? (
        <GoneNote />
      ) : status === 'error' ? (
        <p role="alert" className={cn('text-fault', T13)}>
          The project could not be read: {error}.{' '}
          <button type="button" className="link" onClick={() => void loadProject(id)}>
            Try again
          </button>
        </p>
      ) : (
        <LoadingRows loading rows={4} />
      )}
    </Page>
  );
}

function GoneNote() {
  const [, navigate] = useLocation();
  return <EmptyState action={{ label: 'All projects', onClick: () => navigate('/security') }}>This project is not on the hub.</EmptyState>;
}

/** The scope in one line; `warn` when hunts cannot rely on it. */
export function scopeWords(s: SecurityScopeView, device: string, today = new Date().toISOString().slice(0, 10)): { text: string; warn?: boolean } {
  if (s.state === 'offline') return { text: `${device} is offline, so its scope.yaml cannot be read now. Everything else is from the hub.`, warn: true };
  if (s.state === 'none') return { text: 'No scope.yaml in this folder, so every host is asked about before any call.', warn: true };
  if (s.state === 'bad') return { text: `scope.yaml cannot be used: ${s.why || 'it could not be read'}`, warn: true };
  if (s.expires && s.expires.slice(0, 10) < today) return { text: `The scope expired on ${s.expires.slice(0, 10)}.`, warn: true };
  if (!s.inScope.length) return { text: 'No host is in scope, so every one is asked about before any call.' };
  const more = s.inScope.length - 3;
  return { text: `In scope: ${s.inScope.slice(0, 3).join(', ')}${more > 0 ? ` and ${more} more` : ''}${s.expires ? `, until ${s.expires.slice(0, 10)}` : ''}` };
}

function Open({ d, error }: { d: SecurityProjectDetail; error?: string }) {
  const { project } = d;
  const [, navigate] = useLocation();
  const q = new URLSearchParams(useSearch()).get('view') as View;
  const view: View = VIEWS.includes(q) ? q : 'overview';
  const [picked, setPicked] = useState<string>();
  const [editing, setEditing] = useState<'brief' | 'name'>();
  const byId = useReviewRows((s) => s.byId);
  // a note saved here is newer than the project's last read
  const rows = useMemo(() => newest(d.findings.map((r) => byId[r.id] ?? r)), [d.findings, byId]);
  const endpoints = useMemo(() => endpointsOf(d.surface, rows, d.tests), [d.surface, rows, d.tests]);
  const weaknesses = useMemo(() => weaknessGroups(rows), [rows]);
  const device = useHub((s) => s.devices[project.device]?.name ?? project.device);
  const scope = scopeWords(d.scope, device);

  const go = (v: View, replace = true) => navigate(projectHref(project.id, v === 'overview' ? undefined : v), { replace });
  const newChat = () => {
    // the composer puts an online device in place of an offline one, and the chat would not be this project's
    if (!useHub.getState().devices[project.device]?.online) return toast({ title: `${device} is offline. A chat of this project can start once it is back.`, level: 'error' });
    openNew('security', navigate, { device: project.device, cwd: project.cwd });
  };
  /** From a list that has no room for it, a finding opens on the Findings tab; Back returns. */
  const show = (r: ReviewRow) => (setPicked(r.id), go('findings', false));
  const onOpen = (row: ReviewRow, where: FocusWhere) => openFinding(row, where, navigate);
  const patch = async (p: SecurityProjectPatch, done?: string): Promise<string | undefined> => {
    try {
      putProject(await api().updateSecurityProject(project.id, p));
      if (done) toast({ title: done, level: 'success' });
      return undefined;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) await loadProject(project.id);
      return e instanceof Error ? e.message : String(e);
    }
  };
  const archive = async (archived: boolean) => {
    const failed = await patch({ archived }, archived ? `Archived ${project.name}` : `Restored ${project.name}`);
    if (failed) toast({ title: failed, level: 'error' });
  };
  const counts: Partial<Record<View, number>> = { findings: rows.filter((r) => !r.status).length, endpoints: endpoints.length, weaknesses: weaknesses.filter((w) => w.cwe).length, bugs: d.bugs.length, chats: d.sessions.length };
  const chosen = rows.find((r) => r.id === picked);

  return (
    <Page>
      <PageHeader
        title={project.name}
        sub={
          <>
            <span className="block [overflow-wrap:anywhere]">
              <ProjectPlace project={project} />
            </span>
            <span className={cn('mt-0.5 block [overflow-wrap:anywhere]', scope.warn && 'text-warn')}>{scope.text}</span>
          </>
        }
        actions={
          <>
            <Button size="sm" variant="primary" onClick={newChat}>
              New chat
            </Button>
            <Menu
              label="Project actions"
              items={[
                { label: 'Rename', onSelect: () => setEditing('name') },
                { label: project.archived ? 'Restore' : 'Archive', onSelect: () => void archive(!project.archived) },
              ]}
              trigger={({ ref, props }) => (
                <IconButton ref={ref} label="Project actions" size="sm" {...props}>
                  <Ellipsis aria-hidden />
                </IconButton>
              )}
            />
          </>
        }
      />
      <ModeOffNote mode="security" className="mb-3" />
      {project.archived && (
        <Notice className="mb-3" action={{ label: 'Restore', onClick: () => void archive(false) }}>
          This project is archived. Its chats and findings are kept.
        </Notice>
      )}
      {error && (
        <Notice tone="warn" className="mb-3" action={{ label: 'Try again', onClick: () => void loadProject(project.id) }}>
          <span role="alert">The last read failed, so this may be old: {error}.</span>
        </Notice>
      )}
      <div className="@container">
        <Tabs label="Project views" value={view} onChange={(v) => go(v)} className="flex-wrap gap-y-6 pb-1 phone:gap-x-4" options={VIEWS.map((v) => ({ value: v, label: cap(v), count: counts[v] || undefined }))} />
        {d.more && view !== 'bugs' && view !== 'chats' && view !== 'setup' && <p className={cn('m-0 mt-4 text-fg-3', T13)}>The newest {rows.length} findings are shown. Older ones are still on the hub, so counts here are partial.</p>}
        {view === 'overview' && <Overview d={d} rows={rows} endpoints={endpoints} onNew={newChat} onPick={show} go={(v) => go(v, false)} />}
        {view === 'map' && <ProjectMap d={d} rows={rows} chosen={chosen} onPick={setPicked} onOpen={onOpen} />}
        {view === 'findings' && <Findings d={d} rows={rows} chosen={chosen} onPick={setPicked} onOpen={onOpen} />}
        {view === 'endpoints' && <Endpoints d={d} list={endpoints} onPick={show} />}
        {view === 'weaknesses' && <Weaknesses groups={weaknesses} onPick={show} />}
        {view === 'bugs' && <Bugs d={d} />}
        {view === 'chats' &&
          (d.sessions.length ? <Chats sessions={d.sessions} className="mt-4" /> : <p className={cn('m-0 mt-4 text-fg-3', T13)}>No chats yet. A new one starts in this folder with the project's brief, scope and findings.</p>)}
        {view === 'setup' && <Setup d={d} onEditBrief={() => setEditing('brief')} onSave={patch} />}
      </div>
      {editing && <Edit key={editing} what={editing} project={project} onClose={() => setEditing(undefined)} onSave={patch} />}
    </Page>
  );
}

const Empty = ({ children }: { children: ReactNode }) => (
  <div className="mt-8 max-w-[640px]">
    <EmptyState wave={false}>{children}</EmptyState>
  </div>
);

/** Edit brief and Rename: one field, saved on the hub. */
function Edit({ what, project, onClose, onSave }: { what: 'brief' | 'name'; project: SecurityProject; onClose: () => void; onSave: (p: SecurityProjectPatch, done: string) => Promise<string | undefined> }) {
  const [text, setText] = useState(project[what]);
  /** The copy the text was edited from: a chat can write the brief while this is open. */
  const [from, setFrom] = useState(project);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (what === 'name' && !text.trim()) return setError('Give the project a name.');
    setBusy(true);
    const failed = await onSave({ [what]: text.trim(), updatedAt: from.updatedAt }, what === 'name' ? 'Renamed the project' : 'Saved the brief');
    setBusy(false);
    if (!failed) return onClose();
    const now = useProjectStore.getState().details[project.id]?.detail?.project ?? from;
    setFrom(now);
    setError(now[what] === from[what] ? failed : `It changed while you were editing, and now reads: ${now[what] || '(empty)'} Save again to replace it with yours.`);
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={what === 'name' ? 'Rename project' : 'Edit brief'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" busy={busy ? 'Saving' : undefined} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      {what === 'name' ? (
        <Field label="Name" error={error} help="Bugs are matched to the project by this name.">
          <Input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void save()} maxLength={PROJECT_TEXT_MAX.name} />
        </Field>
      ) : (
        <Field label="What every chat of this project is told" error={error} help="New chats start with it.">
          <Textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} maxLength={PROJECT_TEXT_MAX.brief} placeholder="The goal, the test accounts to use, what to leave alone." />
        </Field>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

function Overview({ d, rows, endpoints, onNew, onPick, go }: { d: SecurityProjectDetail; rows: ReviewRow[]; endpoints: Endpoint[]; onNew: () => void; onPick: (r: ReviewRow) => void; go: (v: View) => void }) {
  const work = needsWork(rows);
  const open = rows.filter((r) => !r.status);
  const counts = countStates(open);
  const closed = rows.length - open.length;
  const repeats = counts.confirmed + counts.partial - work.length;
  if (!d.sessions.length && !rows.length)
    return (
      <div className="mt-8 max-w-[640px]">
        <EmptyState action={{ label: 'New chat', onClick: onNew }}>No chats yet. Start one in this folder: it gets the brief and the scope, and the entry points and findings it records show here.</EmptyState>
      </div>
    );
  return (
    <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-7">
      <div>
        <p className={cn('m-0 mb-3 text-fg-2', T13)}>
          {[
            ...STATES.map((s) => `${counts[s]} ${s}`),
            ...(closed ? [`${closed} closed`] : []),
            plural(endpoints.length, 'entry point'),
            d.tests ? `${endpoints.filter((e) => !e.tests.length).length} not tested` : `${endpoints.filter((e) => !e.rows.length).length} with no finding yet`,
          ].join(', ')}
        </p>
        <Graph d={d} rows={rows} compact onSelect={onPick} />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-7 @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] @4xl:gap-10">
        <section aria-label="Needs work now">
          <SectionHeading count={work.length || undefined} action={work.length > FEW ? { label: 'All findings', onClick: () => go('findings') } : undefined}>
            Needs work now
          </SectionHeading>
          {work.length ? (
            <ul className="rows">
              {work.slice(0, FEW).map((r) => (
                <li key={r.id}>
                  <RowItem row={r} scoped inset={false} onClick={() => onPick(r)} />
                </li>
              ))}
            </ul>
          ) : (
            <p className={cn('m-0 pt-3 text-fg-3', T13)}>No open finding that is confirmed or partial.</p>
          )}
          {repeats > 0 && <p className={cn('m-0 mt-2 text-fg-3', T13)}>{plural(repeats, 'earlier record')} of the same findings left out.</p>}
        </section>
        <section aria-label="Chats">
          <SectionHeading count={d.sessions.length || undefined} action={d.sessions.length > FEW ? { label: 'All chats', onClick: () => go('chats') } : undefined}>
            Chats
          </SectionHeading>
          <Chats sessions={d.sessions.slice(0, FEW)} />
        </section>
      </div>
      <Sweeps sweeps={d.sweeps} />
    </div>
  );
}

const SWEEPS: Column<SecuritySweep>[] = [
  { key: 'huntClass', header: 'Hunt class', title: true, render: (s) => <span className="mono">{s.huntClass}</span> },
  {
    key: 'checked',
    header: 'Sites read',
    width: '38%',
    render: (s) => (
      <>
        <span className="num">
          {s.checked} of {s.sites}
        </span>
        {s.checked < s.sites && (
          <StateWord tone="warn" className="ml-2">
            partial
          </StateWord>
        )}
      </>
    ),
  },
  { key: 'leads', header: 'Leads', width: 72, numeric: true },
];

function Sweeps({ sweeps }: { sweeps: SecuritySweep[] }) {
  const all = useWeaknesses();
  const classes = useMemo(() => [...new Set([...(all?.byId.values() ?? [])].flatMap((w) => w.hunts))].sort(), [all]);
  const left = notRun(classes, sweeps);
  return (
    <section aria-label="Sweeps" className="@4xl:max-w-[calc(60%-16px)]">
      <SectionHeading count={sweeps.length || undefined} rule={!sweeps.length}>
        Sweeps
      </SectionHeading>
      {sweeps.length > 0 && <Table caption="Sweeps" columns={SWEEPS} rows={sweeps} rowKey={(s) => s.huntClass} />}
      {left.length > 0 && (
        <p className={cn('m-0 mt-3 leading-[1.6] text-fg-3', T13)}>
          {sweeps.length ? 'Not run yet' : 'No hunt class has run yet'}: <span className="text-fg-2">{left.join(', ')}</span>.
        </p>
      )}
    </section>
  );
}

const CHAT_STATE: Record<string, [string, StateTone]> = { running: ['running', 'signal'], waiting_approval: ['waiting', 'warn'], waiting_input: ['waiting', 'warn'], waiting_reset: ['paused', 'warn'], error: ['error', 'fault'] };

function Chats({ sessions, className }: { sessions: SecurityProjectSession[]; className?: string }) {
  const live = useHub((s) => s.sessions);
  return (
    <ul className={cn('rows', className)} aria-label="Chats">
      {sessions.map((c) => {
        const s = live[c.id];
        const [state, tone] = CHAT_STATE[s?.status ?? c.status] ?? [];
        return (
          <li key={c.id}>
            <ListRow inset={false} href={s ? hrefOf(s) : `/s/${c.id}`} title={s?.title || c.title || 'Untitled chat'} meta={<MetaLine parts={[plural(c.findings, 'finding'), modelName(c.model)]} />} time={relTime(Math.max(c.updatedAt, s?.updatedAt ?? 0))} state={state} stateTone={tone} />
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Map and findings
// ---------------------------------------------------------------------------

/** The attack map over every chat: a chat may write the folder another way, and it is still one project. */
function Graph({ d, rows, compact, onSelect, onClear }: { d: SecurityProjectDetail; rows: ReviewRow[]; compact?: boolean; onSelect: (r: ReviewRow) => void; onClear?: () => void }) {
  const { id, device, cwd } = d.project;
  const mine = useMemo(() => rows.map((r) => ({ ...r, device, cwd })), [rows, device, cwd]);
  const surface = useMemo(() => d.surface.map((s) => ({ ...s, device, cwd })), [d.surface, device, cwd]);
  return <EvidenceGraph board={id} compact={compact} rows={mine} surface={surface} onSelect={onSelect} onClear={onClear} />;
}

function ProjectMap({ d, rows, chosen, onPick, onOpen }: { d: SecurityProjectDetail; rows: ReviewRow[]; chosen?: ReviewRow; onPick: (id?: string) => void; onOpen: (r: ReviewRow, where: FocusWhere) => void }) {
  const detailRef = useRef<HTMLElement>(null);
  const pick = (r: ReviewRow) => {
    onPick(r.id);
    // under the map on a narrow page: bring it into sight
    requestAnimationFrame(() => {
      const panel = detailRef.current;
      const map = panel?.previousElementSibling;
      if (panel && map && panel.getBoundingClientRect().top >= map.getBoundingClientRect().bottom) panel.scrollIntoView?.({ block: 'start' });
    });
  };
  return (
    <div data-graph-frame className={cn('mt-4 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4', chosen && '@4xl:grid-cols-[minmax(0,1fr)_minmax(280px,30%)]')}>
      <Graph d={d} rows={rows} onSelect={pick} onClear={() => onPick(undefined)} />
      {chosen && (
        <aside ref={detailRef} aria-label="Selected evidence" className="min-w-0 scroll-mt-4 border-t border-rule pt-4 @4xl:max-h-[76vh] @4xl:overflow-y-auto @4xl:border-t-0 @4xl:border-l @4xl:pt-0 @4xl:pl-4">
          <button type="button" className={cn('link mb-3', T13)} onClick={() => onPick(undefined)}>
            Close
          </button>
          <RowDetail key={chosen.id} row={chosen} onOpen={onOpen} retests={retestsOf(d.retests, chosen.id)} />
        </aside>
      )}
    </div>
  );
}

function Findings({ d, rows, chosen, onPick, onOpen }: { d: SecurityProjectDetail; rows: ReviewRow[]; chosen?: ReviewRow; onPick: (id?: string) => void; onOpen: (r: ReviewRow, where: FocusWhere) => void }) {
  const [state, setState] = useState<'all' | RowState>('all');
  const [query, setQuery] = useState('');
  // a closed finding opened from another tab starts on the list it is in
  const [status, setStatus] = useState<'open' | 'closed'>(chosen?.status ? 'closed' : 'open');
  if (!rows.length) return <Empty>No findings yet. A chat of this project adds them as it records them.</Empty>;
  const matching = pickRows(rows, { ...NO_FILTER, query });
  const closed = matching.filter((r) => r.status);
  const found = status === 'closed' ? closed : matching.filter((r) => !r.status);
  const pickStatus = (s: 'open' | 'closed') => (setStatus(s), onPick(undefined));
  const shown = pickRows(found, { ...NO_FILTER, state });
  const counts = countStates(found);
  return (
    <>
      {/* a narrow page shows the open finding alone */}
      <div className={cn('mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3', chosen && '@max-3xl:hidden')}>
        <div className="flex flex-wrap gap-x-8 gap-y-3">
          <FilterLinks label="Filter by status" value={status} onChange={pickStatus} options={[{ value: 'open' as const, label: 'Open', count: matching.length - closed.length }, { value: 'closed' as const, label: 'Closed', count: closed.length }]} />
          <FilterLinks label="Filter by verdict" value={state} onChange={setState} options={[{ value: 'all' as const, label: 'Any verdict', count: found.length }, ...STATES.map((s) => ({ value: s, label: cap(s), count: counts[s] }))]} />
        </div>
        <div className="w-[260px] max-sm:w-full">
          <Input size="sm" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search findings, places, notes" aria-label="Search findings" />
        </div>
      </div>
      <ListAndDetail
        chosen={!!chosen}
        empty={!shown.length && !chosen && (state !== 'all' || !!query)}
        onClear={() => (setState('all'), setQuery(''))}
        detail={
          chosen && (
            <>
              <button type="button" className={cn('link mb-3 @3xl:hidden', T13)} onClick={() => onPick(undefined)}>
                Back to the list
              </button>
              <RowDetail key={chosen.id} row={chosen} onOpen={onOpen} retests={retestsOf(d.retests, chosen.id)} />
            </>
          )
        }
      >
        {shown.length ? (
          <ul className="rows" aria-label="Findings">
            {shown.map((r) => (
              <li key={r.id}>
                <RowItem row={r} scoped selected={r.id === chosen?.id} onClick={() => onPick(r.id)} />
              </li>
            ))}
          </ul>
        ) : (
          <p className={cn('m-0 pt-2 text-fg-3', T13)}>No {status} findings{query || state !== 'all' ? ' match' : ''}.</p>
        )}
      </ListAndDetail>
    </>
  );
}

// ---------------------------------------------------------------------------
// Endpoints, weaknesses, bugs
// ---------------------------------------------------------------------------

function Endpoints({ d, list, onPick }: { d: SecurityProjectDetail; list: Endpoint[]; onPick: (r: ReviewRow) => void }) {
  const [only, setOnly] = useState<'all' | 'untested' | 'quiet'>('all');
  const [open, setOpen] = useState<string>();
  if (!list.length) return <Empty>No entry points yet. A hunt adds them when its recon ends.</Empty>;
  const quiet = list.filter((e) => !e.rows.length);
  const untested = list.filter((e) => !e.tests.length);
  return (
    <div className="mt-4">
      <FilterLinks label="Filter entry points" value={only} onChange={setOnly} options={[{ value: 'all', label: 'All', count: list.length }, ...(d.tests ? [{ value: 'untested' as const, label: 'Not tested', count: untested.length }] : []), { value: 'quiet', label: 'No finding yet', count: quiet.length }]} />
      {only === 'quiet' && <p className={cn('m-0 mt-2 text-fg-3', T13)}>No finding yet does not mean it was tested or is safe.</p>}
      <ul className="rows mt-3" aria-label="Entry points">
        {(only === 'quiet' ? quiet : only === 'untested' ? untested : list).map((e) => {
          const [, method = '', path = e.entry] = /^([A-Z]+)\s+(\S.*)$/.exec(e.entry) ?? [];
          const has = e.rows.length > 0;
          const more = has || e.tests.length > 0;
          const body = (
            <>
              <span className="mono w-12 shrink-0 text-[12px] text-fg-3 @3xl:w-14">{method}</span>
              <span className={cn('grid min-w-0 flex-1 gap-x-6 gap-y-0.5', d.tests ? '@3xl:grid-cols-[minmax(0,5fr)_minmax(0,4fr)_minmax(0,4fr)]' : '@3xl:grid-cols-2')}>
                <span className="mono text-[13px] text-fg [overflow-wrap:anywhere]">{path}</span>
                <span className={cn('text-[12px] text-fg-3 [overflow-wrap:anywhere] phone:text-[13px]', e.where.length && 'mono')}>{e.where.join(', ') || 'Handler not recorded'}</span>
                {d.tests && (
                  <span className="text-[12px] text-fg-3 phone:text-[13px]">
                    <Coverage tests={e.tests} />
                  </span>
                )}
              </span>
              <span className={cn('num shrink-0 text-right @3xl:w-20 text-[12px] phone:text-[13px]', has ? 'text-fg-2' : 'text-fg-3')}>{has ? plural(e.rows.length, 'finding') : d.tests ? '' : 'none yet'}</span>
              <ChevronRight aria-hidden size={13} className={cn('shrink-0 self-center text-fg-3 transition-transform duration-[var(--dur-1)]', !more && 'invisible', open === e.key && 'rotate-90')} />
            </>
          );
          const cls = 'flex w-full items-baseline gap-2 py-2.5 text-left @3xl:gap-3';
          return (
            <li key={e.key}>
              {more ? (
                <button type="button" aria-expanded={open === e.key} className={cn(cls, 'hover:bg-hover')} onClick={() => setOpen(open === e.key ? undefined : e.key)}>
                  {body}
                </button>
              ) : (
                <div className={cls}>{body}</div>
              )}
              {open === e.key && more && (
                <div className="rows mb-2 ml-3 border-l border-rule">
                  {e.tests.length > 0 && <EndpointTests endpoint={e} sessions={d.sessions} />}
                  {has && (
                    <ul className="rows" aria-label={`Findings at ${e.entry}`}>
                      {e.rows.map((r) => (
                        <li key={r.id}>
                          <RowItem row={r} scoped onClick={() => onPick(r)} />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Weaknesses({ groups, onPick }: { groups: ReturnType<typeof weaknessGroups>; onPick: (r: ReviewRow) => void }) {
  const all = useWeaknesses();
  if (!groups.length) return <Empty>No weaknesses yet. They come from the CWE of each confirmed or partial finding.</Empty>;
  return (
    <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-7">
      {groups.map(({ cwe, rows }) => {
        const id = cwe?.slice(4);
        const name = id && all?.byId.get(Number(id))?.name;
        return (
          <section key={cwe ?? 'none'} aria-label={cwe ?? 'No weakness named'}>
            <SectionHeading count={rows.length} action={id ? { label: 'Catalogue', href: `/security?view=weaknesses&cwe=${id}` } : undefined}>
              {cwe ? (
                <>
                  {cwe} {name && <span className="font-normal text-fg-2">{name}</span>}
                </>
              ) : (
                'No weakness named'
              )}
            </SectionHeading>
            <ul className="rows">
              {rows.map((r) => (
                <li key={r.id}>
                  <RowItem row={r} scoped inset={false} onClick={() => onPick(r)} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function Bugs({ d }: { d: SecurityProjectDetail }) {
  const [, navigate] = useLocation();
  return (
    <div className="mt-4">
      <p className={cn('m-0 mb-3 text-fg-3', T13)}>
        Bugs whose target is named {d.project.name} on the{' '}
        <button type="button" className="link" onClick={() => navigate('/bugs')}>
          Bug dashboard
        </button>
        . Upper and lower case do not matter.
      </p>
      {d.bugs.length ? <BugRows bugs={d.bugs} retests={d.retests} /> : <Empty>{`No bug has this target. Ask a chat to add one with ${d.project.name} as its target.`}</Empty>}
    </div>
  );
}
