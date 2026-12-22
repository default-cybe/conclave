/**
 * The Security desk's views across projects (data in hubRows.ts): the
 * findings inbox, assets by documented location, a comparison of two
 * sessions of one project, and the evidence graph. Each row opens beside
 * the list with its recorded evidence, a way to its session and chat, and
 * notes saved on the hub.
 *
 * Rows come from the hub's finding index only: never an imported file, never
 * an incognito session. Nothing is scanned or probed; assets are the
 * locations the findings recorded.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Session } from '@conclave/core/types';
import { loadMessages, useHub } from '@/store/store';
import { cn } from '@/lib/text';
import { plural, relTime } from '@/lib/format';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Field';
import { ListRow, MetaLine, StateWord } from '@/components/ui/List';
import { Notice, SectionHeading, TextAction } from '@/components/ui/Section';
import { FilterLinks } from '@/components/ui/Tags';
import { EmptyState, LoadingRows } from '@/components/ui/EmptyState';
import { isFinding, type FindingMeta } from '@/features/chat/FindingCard';
import { modeOf } from '@/features/home/start';
import { EvidenceGraph } from './EvidenceGraph';
import { FindingParts } from './Evidence';
import { HubNotes } from './HubNotes';
import {
  assetGroups,
  compareRows,
  countStates,
  hasDraft,
  loadInbox,
  loadSession,
  NO_FILTER,
  pickRows,
  projectKey,
  projectName,
  projectsOf,
  ROW_TONE,
  sameProject,
  sessionsOf,
  stateMove,
  STATES,
  useReviewRows,
  visibleRows,
  type FocusWhere,
  type Match,
  type ReviewRow,
  type RowFilter,
} from './hubRows';

export type ProjectView = 'inbox' | 'assets' | 'compare' | 'graph';

export const VIEW_WORDS: Record<ProjectView, string> = { inbox: 'All findings', assets: 'Assets', compare: 'Compare', graph: 'Graph' };

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const T13 = 'text-[13px] phone:text-[14px]';

/** The loaded hub rows this person may see, newest first. */
function useInboxRows(): ReviewRow[] {
  const ids = useReviewRows((s) => s.inbox.ids);
  const byId = useReviewRows((s) => s.byId);
  const sessions = useHub((s) => s.sessions);
  return useMemo(() => visibleRows(ids.map((id) => byId[id]).filter(Boolean), sessions), [ids, byId, sessions]);
}

export function ProjectViews({ view, onOpen, currentProject }: { view: ProjectView; onOpen: (row: ReviewRow, where: FocusWhere) => void; currentProject?: Pick<ReviewRow, 'device' | 'cwd'> }) {
  const inbox = useReviewRows((s) => s.inbox);
  const rows = useInboxRows();
  const [listFilter, setListFilter] = useState<RowFilter>(NO_FILTER);
  const [graphFilter, setGraphFilter] = useState<RowFilter>();
  const [picked, setPicked] = useState<string | null>(null);
  // A graph always shows one project. Never fall through to a different folder for an empty project.
  const graphProject = currentProject ?? rows[0] ?? inbox.surface[0];
  const filter = view !== 'graph' ? listFilter : graphFilter ?? { ...NO_FILTER, project: graphProject ? projectKey(graphProject) : '' };
  const setFilter = (next: RowFilter) => {
    setPicked(null);
    if (view === 'graph') setGraphFilter(next);
    else setListFilter(next);
  };
  const byId = useReviewRows((s) => s.byId);
  const sessions = useHub((s) => s.sessions);
  const selected = picked ? byId[picked] : undefined;
  const chosen = view === 'graph' && selected && !pickRows([selected], filter).length ? undefined : selected;
  const detailRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (inbox.status === 'idle') void loadInbox();
  }, [inbox.status]);
  // a new view starts on its list
  useEffect(() => setPicked(null), [view]);

  const pick = (r: ReviewRow) => {
    setPicked(r.id);
    if (view === 'graph' || view === 'compare') requestAnimationFrame(() => {
      const detail = detailRef.current;
      const panel = detail?.parentElement;
      const map = panel?.previousElementSibling;
      if (view === 'compare' || (panel && map && panel.getBoundingClientRect().top >= map.getBoundingClientRect().bottom)) {
        detail?.scrollIntoView?.({ block: 'start' });
      }
    });
  };

  if (inbox.status === 'idle' || inbox.status === 'loading') return <LoadingRows loading rows={4} className="mt-6" />;
  if (inbox.status === 'unavailable')
    return (
      <div className="mt-8 max-w-[640px]">
        <EmptyState>This hub does not list findings across sessions yet. Update the hub to use All findings, Assets, Compare and the graph, and to keep notes on the hub. Each session's own desk still works.</EmptyState>
      </div>
    );
  if (inbox.status === 'error')
    return (
      <p role="alert" className={cn('mt-6 text-fault', T13)}>
        The findings could not be read: {inbox.error}.{' '}
        <button type="button" className="link" onClick={() => void loadInbox()}>
          Try again
        </button>
      </p>
    );
  // a hunt maps its endpoints before it finds anything
  if (!rows.length && !(view === 'graph' && inbox.surface.length))
    return (
      <div className="mt-8 max-w-[640px]">
        <EmptyState>No findings from Security sessions yet. When a hunt posts one, it shows here with its project, session and evidence.</EmptyState>
      </div>
    );

  const scoped = pickRows(rows, { ...filter, state: 'all', query: '' });
  const shown = pickRows(rows, filter);
  const detail = chosen && (
    <div ref={detailRef} className="scroll-mt-4">
      <button type="button" className={cn('link mb-3', T13, view !== 'graph' && view !== 'compare' && '@3xl:hidden')} onClick={() => setPicked(null)}>
        {view === 'graph' || view === 'compare' ? 'Close' : 'Back to the list'}
      </button>
      <RowDetail key={chosen.id} row={chosen} onOpen={onOpen} />
    </div>
  );

  return (
    <div>
      {/* a narrow desk shows the open row alone, under the tabs */}
      <div className={cn(chosen && (view === 'inbox' || view === 'assets') && '@max-3xl:hidden')}>
        <LoadedLine count={rows.length} more={!!inbox.next} loading={inbox.more} error={inbox.error} />
        {view !== 'compare' && <Filters rows={rows} mapped={view === 'graph' ? inbox.surface : []} filter={filter} onChange={setFilter} withState={view !== 'graph'} />}
      </div>

      {view === 'inbox' && (
        <ListAndDetail chosen={!!chosen} detail={detail} empty={!shown.length} onClear={() => setFilter(NO_FILTER)}>
          <ul className="rows" aria-label="Findings">
            {shown.map((r) => (
              <li key={r.id}>
                <RowItem row={r} selected={r.id === picked} onClick={() => pick(r)} />
              </li>
            ))}
          </ul>
        </ListAndDetail>
      )}
      {view === 'assets' && (
        <ListAndDetail chosen={!!chosen} detail={detail} empty={!shown.length} onClear={() => setFilter(NO_FILTER)}>
          <Assets rows={shown} picked={picked} onPick={pick} />
        </ListAndDetail>
      )}
      {view === 'compare' && (
        <>
          <Compare rows={rows} sessions={sessions} picked={picked} onPick={pick} />
          {detail && <div className="mt-8 border-t border-rule pt-5">{detail}</div>}
        </>
      )}
      {view === 'graph' && (
        <div data-graph-frame className={cn('mt-4 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4', detail && '@4xl:grid-cols-[minmax(0,1fr)_minmax(280px,30%)]')}>
          <EvidenceGraph rows={scoped} surface={inbox.surface.filter((s) => (filter.session === 'all' ? projectKey(s) === filter.project : s.sessionId === filter.session))} onSelect={pick} onClear={() => setPicked(null)} />
          {detail && <aside aria-label="Selected evidence" className="min-w-0 border-t border-rule pt-4 @4xl:max-h-[76vh] @4xl:overflow-y-auto @4xl:border-t-0 @4xl:border-l @4xl:pt-0 @4xl:pl-4">{detail}</aside>}
        </div>
      )}
    </div>
  );
}

/** How many rows are loaded, and Load more while the hub has older ones. Views built from them say so. */
function LoadedLine({ count, more, loading, error }: { count: number; more: boolean; loading: boolean; error?: string }) {
  return (
    <div className={cn('mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-fg-3', T13)}>
      <span role="status">
        {more ? `The newest ${count} findings are loaded. Older ones are still on the hub, so counts here are partial.` : `${plural(count, 'finding')} from the hub, all loaded.`}
      </span>
      {more && (
        <Button size="sm" variant="outline" onClick={() => void loadInbox(true)} disabled={loading}>
          {loading ? 'Loading…' : 'Load more'}
        </Button>
      )}
      <TextAction label="Refresh" onClick={() => void loadInbox()} />
      {error && (
        <span role="alert" className="text-fault">
          Loading more failed: {error}.
        </span>
      )}
    </div>
  );
}

/** `mapped`: projects whose endpoints a hunt mapped, so one without a finding can still be opened. */
function Filters({ rows, mapped, filter, onChange, withState }: { rows: ReviewRow[]; mapped: Array<Pick<ReviewRow, 'device' | 'cwd'>>; filter: RowFilter; onChange: (f: RowFilter) => void; withState: boolean }) {
  const devices = useHub((s) => s.devices);
  const projects = projectsOf(rows);
  const bare = [...new Map(mapped.map((s) => [projectKey(s), s])).entries()].filter(([key]) => !projects.some((p) => p.key === key));
  const inProject = filter.project === 'all' ? rows : rows.filter((r) => projectKey(r) === filter.project);
  const sessions = sessionsOf(inProject);
  const counts = countStates(pickRows(rows, { ...filter, state: 'all' }));
  return (
    <div className="mt-4 grid gap-3">
      <div className={cn('grid gap-2 phone:grid-cols-1', withState ? 'grid-cols-3' : 'grid-cols-2')}>
        <Select aria-label="Project" value={filter.project} onChange={(e) => onChange({ ...filter, project: e.target.value, session: 'all' })}>
          {withState && <option value="all">All projects ({projects.length})</option>}
          {!withState && !inProject.length && !bare.some(([key]) => key === filter.project) && <option value={filter.project}>No loaded findings for this project</option>}
          {bare.map(([key, s]) => (
            <option key={key} value={key}>
              {s.cwd} on {devices[s.device]?.name ?? (s.device || 'unknown device')} (no findings yet)
            </option>
          ))}
          {projects.map((p) => (
            <option key={p.key} value={p.key}>
              {p.cwd || p.name} on {devices[p.device]?.name ?? (p.device || 'unknown device')} ({p.count})
            </option>
          ))}
        </Select>
        <Select aria-label="Session" value={filter.session} onChange={(e) => onChange({ ...filter, session: e.target.value })}>
          <option value="all">All sessions ({sessions.length})</option>
          {sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title || 'Untitled session'} ({s.count})
            </option>
          ))}
        </Select>
        {withState && <Input size="sm" type="search" value={filter.query} onChange={(e) => onChange({ ...filter, query: e.target.value })} placeholder="Search findings, places, notes" aria-label="Search findings" />}
      </div>
      {withState && (
        <FilterLinks
          label="Filter by state"
          value={filter.state}
          onChange={(state) => onChange({ ...filter, state })}
          options={[{ value: 'all' as const, label: 'All', count: counts.confirmed + counts.partial + counts.refuted }, ...STATES.map((s) => ({ value: s, label: cap(s), count: counts[s] }))]}
        />
      )}
    </div>
  );
}

/** The list beside the open row on a wide desk; on a narrow one the list until a row is picked. */
function ListAndDetail({ chosen, detail, empty, onClear, children }: { chosen: boolean; detail: ReactNode; empty: boolean; onClear: () => void; children: ReactNode }) {
  if (empty)
    return (
      <p className={cn('mt-6 text-fg-3', T13)}>
        Nothing matches these filters.{' '}
        <button type="button" className="link" onClick={onClear}>
          Clear them
        </button>
      </p>
    );
  return (
    <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-8 @3xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <div className={cn(chosen && '@max-3xl:hidden')}>{children}</div>
      <div className={cn(!chosen && '@max-3xl:hidden')}>{detail ?? <p className={cn('m-0 pt-2 text-fg-3', T13)}>Pick a finding to see its evidence, its session and its notes.</p>}</div>
    </div>
  );
}

function RowItem({ row, selected, onClick, extra }: { row: ReviewRow; selected?: boolean; onClick: () => void; extra?: ReactNode }) {
  const live = useReviewRows((s) => s.byId[row.id]) ?? row;
  return (
    <ListRow
      title={live.title || 'Untitled finding'}
      meta={<MetaLine parts={[live.location && <span className="mono truncate">{live.location}</span>, projectName(live), live.sessionTitle, extra, hasDraft(live.id) ? 'draft' : (live.note || live.fix) && 'noted']} />}
      time={live.createdAt ? relTime(live.createdAt) : undefined}
      state={live.state}
      stateTone={ROW_TONE[live.state]}
      selected={selected}
      onClick={onClick}
    />
  );
}

function Assets({ rows, picked, onPick }: { rows: ReviewRow[]; picked: string | null; onPick: (r: ReviewRow) => void }) {
  const devices = useHub((s) => s.devices);
  const [open, setOpen] = useState<string | null>(null);
  const groups = assetGroups(rows);
  const toggle = (k: string) => setOpen((o) => (o === k ? null : k));
  const words = (c: Record<string, number>) => STATES.filter((s) => c[s]).map((s) => `${c[s]} ${s}`).join(', ');
  return (
    <div>
      <p className={cn('m-0 mb-4 text-fg-3', T13)}>Grouped by the locations the findings record. Nothing is scanned or looked up.</p>
      {groups.map((g) => (
        <section key={g.project.key} className="mb-6" aria-label={g.project.name}>
          <SectionHeading as="h3" count={g.assets.length + (g.unknown.length ? 1 : 0)}>
            {g.project.name} <span className="font-normal text-fg-3">on {devices[g.project.device]?.name ?? (g.project.device || 'unknown device')}</span>
          </SectionHeading>
          <ul className="rows">
            {[...g.assets.map((a) => ({ key: a.key, name: a.resource, unknown: false, rows: a.rows, meta: `${words(a.counts)}, ${plural(a.sessions, 'session')}` })), ...(g.unknown.length ? [{ key: `${g.project.key}\u0000?`, name: 'Unknown location', unknown: true, rows: g.unknown, meta: `${words(countStates(g.unknown))}, no place recorded` }] : [])].map((a) => (
              <li key={a.key}>
                <button type="button" aria-expanded={open === a.key} onClick={() => toggle(a.key)} className="flex w-full items-baseline gap-3 px-3 py-[var(--row-py)] text-left hover:bg-hover">
                  <span className="min-w-0 flex-1">
                    <span className={cn('t-row block [overflow-wrap:anywhere]', a.unknown ? 'text-fg-2' : 'mono text-fg')}>{a.name}</span>
                    <span className={cn('mt-0.5 block text-[12px] text-fg-3 phone:text-[13px]')}>{a.meta}</span>
                  </span>
                  <span className="num shrink-0 text-[12px] text-fg-3 phone:text-[13px]">{plural(a.rows.length, 'finding')}</span>
                </button>
                {open === a.key && (
                  <ul className="rows mb-2 ml-3 border-l border-rule" aria-label={a.unknown ? 'Findings with no location' : `Findings at ${a.name}`}>
                    {a.rows.map((r) => (
                      <li key={r.id}>
                        <RowItem row={r} selected={r.id === picked} onClick={() => onPick(r)} />
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Compare
// ---------------------------------------------------------------------------

function Compare({ rows, sessions, picked, onPick }: { rows: ReviewRow[]; sessions: Record<string, Session>; picked: string | null; onPick: (r: ReviewRow) => void }) {
  const devices = useHub((s) => s.devices);
  const loads = useReviewRows((s) => s.sessions);
  const byId = useReviewRows((s) => s.byId);
  // the Security sessions this hub lists too, so a session with no row yet can be picked
  const hunts = useMemo(() => Object.values(sessions).filter((s) => modeOf(s) === 'security' && !s.incognito && s.cwd), [sessions]);
  const all = useMemo(() => sessionsOf(rows, hunts), [rows, hunts]);
  const projects = useMemo(() => {
    const m = new Map<string, { key: string; device: string; cwd: string; ids: string[] }>();
    for (const s of all) {
      const k = projectKey(s);
      const p = m.get(k) ?? { key: k, device: s.device, cwd: s.cwd, ids: [] };
      p.ids.push(s.id);
      m.set(k, p);
    }
    return [...m.values()].filter((p) => p.ids.length >= 2);
  }, [all]);
  const [project, setProject] = useState('');
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const proj = projects.find((p) => p.key === project) ?? projects[0];
  const list = all.filter((s) => proj && projectKey(s) === proj.key);
  // defaults: the newest as Later, the one before it as Earlier
  const later = list.find((s) => s.id === b) ?? list[0];
  const earlier = list.find((s) => s.id === a) ?? list.find((s) => s.id !== later?.id);

  useEffect(() => {
    if (earlier && later && earlier.id !== later.id) {
      void loadSession(earlier.id);
      void loadSession(later.id);
    }
  }, [earlier?.id, later?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!projects.length)
    return (
      <div className="mt-6 max-w-[640px]">
        <EmptyState>A comparison needs two Security sessions in the same folder on the same device. None of the loaded projects has two yet.</EmptyState>
      </div>
    );

  const la = earlier && loads[earlier.id];
  const lb = later && loads[later.id];
  const same = earlier && later && earlier.id === later.id;
  const ready = la?.status === 'ready' && lb?.status === 'ready';
  const label = (s: { title: string; at: number; count: number }) => `${s.title || 'Untitled session'}${s.at ? `, ${relTime(s.at)}` : ''}`;
  const res = ready && !same && earlier && later && sameProject(earlier, later) ? compareRows(la.ids.map((id) => byId[id]).filter(Boolean), lb.ids.map((id) => byId[id]).filter(Boolean), { a: la.complete, b: lb.complete }) : undefined;
  const failed = [la, lb].find((l) => l?.status === 'error' || l?.status === 'unavailable');

  return (
    <div className="mt-4">
      <div className="grid grid-cols-3 gap-2 phone:grid-cols-1">
        <label className="grid gap-1">
          <span className={cn('text-fg-2', T13)}>Project</span>
          <Select value={proj?.key ?? ''} onChange={(e) => (setProject(e.target.value), setA(''), setB(''))}>
            {projects.map((p) => (
              <option key={p.key} value={p.key}>
                {projectName(p)} on {devices[p.device]?.name ?? (p.device || 'unknown device')}
              </option>
            ))}
          </Select>
        </label>
        <label className="grid gap-1">
          <span className={cn('text-fg-2', T13)}>Earlier session</span>
          <Select value={earlier?.id ?? ''} onChange={(e) => setA(e.target.value)}>
            {list.map((s) => (
              <option key={s.id} value={s.id}>
                {label(s)}
              </option>
            ))}
          </Select>
        </label>
        <label className="grid gap-1">
          <span className={cn('text-fg-2', T13)}>Later session</span>
          <Select value={later?.id ?? ''} onChange={(e) => setB(e.target.value)}>
            {list.map((s) => (
              <option key={s.id} value={s.id}>
                {label(s)}
              </option>
            ))}
          </Select>
        </label>
      </div>
      <p className={cn('m-0 mt-2 text-fg-3', T13)}>Findings match on their title and recorded location. Each session is read whole from the hub.</p>

      {same ? (
        <p role="alert" className={cn('mt-5 text-warn', T13)}>
          Pick two different sessions.
        </p>
      ) : failed ? (
        <p role="alert" className={cn('mt-5 text-fault', T13)}>
          {failed.status === 'unavailable' ? 'This hub cannot read one session at a time yet, so no comparison is shown.' : `A session could not be read: ${failed.error}. No comparison is shown.`}
        </p>
      ) : !res ? (
        <LoadingRows loading rows={3} className="mt-5" />
      ) : (
        <div className="mt-5">
          {res.partial && (
            <Notice tone="warn" className="mb-2">
              <span role="status">Partial: a session has more findings than were read. "New" and "Not seen" cover the loaded rows only and may be wrong.</span>
            </Notice>
          )}
          <p role="status" className={cn('m-0 text-fg-2', T13)}>
            {res.both.length} in both, {res.added.length} new in the later session, {res.notSeen.length} not seen in it.
          </p>
          <MatchList title="In both" help="Recorded in both sessions." matches={res.both} side="b" picked={picked} onPick={onPick} moves />
          <MatchList title={res.partial ? 'New in the loaded rows of the later session' : 'New in the later session'} help="Recorded in the later session only." matches={res.added} side="b" picked={picked} onPick={onPick} />
          <MatchList
            title={res.partial ? 'Not seen in the loaded rows of the later session' : 'Not seen in the later session'}
            help="Recorded earlier, not recorded in the later session. Not seen does not mean fixed: the later session may not have looked."
            matches={res.notSeen}
            side="a"
            picked={picked}
            onPick={onPick}
          />
        </div>
      )}
    </div>
  );
}

function MatchList({ title, help, matches, side, picked, onPick, moves }: { title: string; help: string; matches: Match[]; side: 'a' | 'b'; picked: string | null; onPick: (r: ReviewRow) => void; moves?: boolean }) {
  return (
    <section className="mt-6" aria-label={title}>
      <SectionHeading as="h3" count={matches.length}>
        {title}
      </SectionHeading>
      <p className={cn('m-0 mb-2 text-fg-3', T13)}>{help}</p>
      {matches.length === 0 ? (
        <p className={cn('m-0 text-fg-3', T13)}>None.</p>
      ) : (
        <ul className="rows">
          {matches.map((m) => {
            const row = m[side][0];
            const mv = stateMove(m);
            const dupes = [m.a.length > 1 && `recorded ${m.a.length} times earlier`, m.b.length > 1 && `${m.b.length} times later`].filter(Boolean).join(', ') || undefined;
            return (
              <li key={m.key}>
                <RowItem row={row} selected={row.id === picked} onClick={() => onPick(row)} extra={[moves && mv.moved && `${mv.from} then ${mv.to}`, dupes].filter(Boolean).join(', ') || undefined} />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// One row
// ---------------------------------------------------------------------------

export function RowDetail({ row, onOpen }: { row: ReviewRow; onOpen: (row: ReviewRow, where: FocusWhere) => void }) {
  const live = useReviewRows((s) => s.byId[row.id]) ?? row;
  const device = useHub((s) => s.devices[live.device]?.name ?? live.device);
  const message = useHub((s) => s.messages[live.sessionId]?.find((m) => m.id === live.id));
  const loaded = useHub((s) => !!s.messagesLoaded[live.sessionId]);
  const [asked, setAsked] = useState(false);
  const f = message && isFinding(message) ? (message.meta as unknown as FindingMeta) : undefined;
  return (
    <article aria-label={live.title || 'Finding'}>
      <div className="flex items-baseline gap-3">
        <h3 className="m-0 min-w-0 flex-1 text-[16px] leading-[1.4] font-semibold text-fg phone:text-[17px]">{live.title || 'Untitled finding'}</h3>
        <StateWord tone={ROW_TONE[live.state]} className="text-[13px] phone:text-[14px]">
          {live.state}
        </StateWord>
      </div>
      <MetaLine parts={[live.location ? <span className="mono [overflow-wrap:anywhere]">{live.location}</span> : 'no location recorded', live.createdAt ? relTime(live.createdAt) : undefined]} className="mt-1" />
      <MetaLine parts={[projectName(live), device, live.cwd && <span className="mono truncate">{live.cwd}</span>]} className="mt-0.5" />
      {live.summary && <p className="m-0 mt-3 text-[14px] leading-[1.55] whitespace-pre-wrap text-fg-2 [overflow-wrap:anywhere] phone:text-[15px]">{live.summary}</p>}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => onOpen(live, 'review')}>
          Open in {live.sessionTitle ? `“${live.sessionTitle}”` : 'its session'}
        </Button>
        <Button size="sm" variant="quiet" onClick={() => onOpen(live, 'chat')}>
          Show in chat
        </Button>
      </div>

      {f ? (
        <FindingParts f={f} />
      ) : loaded || asked ? (
        <p className={cn('m-0 mt-5 text-fg-3', T13)}>{loaded ? 'The evidence is further back in the session. Show in chat to read it there.' : 'Loading the evidence…'}</p>
      ) : (
        <p className={cn('m-0 mt-5 text-fg-3', T13)}>
          The runs and votes are in the session.{' '}
          <button type="button" className="link" onClick={() => (setAsked(true), void loadMessages(live.sessionId))}>
            Load the evidence
          </button>
        </p>
      )}
      <HubNotes key={live.id} row={live} />
    </article>
  );
}
