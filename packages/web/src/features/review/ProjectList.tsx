/**
 * The Projects tab of the Security desk (SecurityPage.tsx): one row per
 * target, last worked in first, as the hub sends them. The counts are over
 * every chat of the project. Archived ones are behind a link.
 */
import { useState } from 'react';
import { Link } from 'wouter';
import { useHub } from '@/store/store';
import { plural, relTime } from '@/lib/format';
import { useMedia } from '@/lib/hooks';
import { EmptyState, LoadingRows } from '@/components/ui/EmptyState';
import { Input } from '@/components/ui/Field';
import { ListRow, MetaLine, StateWord } from '@/components/ui/List';
import { TextAction } from '@/components/ui/Section';
import { Table, type Column } from '@/components/ui/Table';
import { loadProjects, projectHref, useProjects, type ProjectItem } from './projects';

/** More projects than this get a search box. */
const SEARCH_FROM = 8;
const T13 = 'text-[13px] phone:text-[14px]';

/** "~/hunts/acme on arch-desktop" */
export function ProjectPlace({ project }: { project: Pick<ProjectItem, 'device' | 'cwd'> }) {
  const device = useHub((s) => s.devices[project.device]);
  return (
    <>
      <span className="mono">{project.cwd}</span> on {device?.name ?? project.device}
      {device && !device.online && ' (offline)'}
    </>
  );
}

const last = (p: ProjectItem) => (p.running > 0 ? <StateWord tone="signal">running</StateWord> : p.sessions ? relTime(p.lastAt) : 'not yet');
const count = (key: 'confirmed' | 'partial' | 'entries' | 'sessions', header: string, width: number): Column<ProjectItem> => ({ key, header, width, numeric: true, sort: (a, b) => a[key] - b[key], render: (p) => <span className={p[key] ? undefined : 'text-fg-4'}>{p[key]}</span> });

const COLUMNS: Column<ProjectItem>[] = [
  {
    key: 'name',
    header: 'Project',
    title: true,
    render: (p) => (
      <>
        {/* the link covers its row */}
        <Link href={projectHref(p.id)} className="text-fg [overflow-wrap:anywhere] after:absolute after:inset-0">
          {p.name}
        </Link>
        <span className="mt-0.5 block text-[12px] font-normal text-fg-3 [overflow-wrap:anywhere]">
          <ProjectPlace project={p} />
        </span>
      </>
    ),
  },
  count('confirmed', 'Confirmed', 100),
  count('partial', 'Partial', 84),
  count('entries', 'Entry points', 112),
  count('sessions', 'Chats', 76),
  { key: 'lastAt', header: 'Last worked in', width: 130, numeric: true, dim: true, className: 'whitespace-nowrap', sort: (a, b) => a.lastAt - b.lastAt, render: last },
];

function Rows({ items }: { items: ProjectItem[] }) {
  const narrow = useMedia('(max-width: 1023px)');
  if (!narrow) return <Table caption="Projects" columns={COLUMNS} rows={items} rowKey={(p) => p.id} rowClassName={() => 'relative hover:bg-hover'} />;
  return (
    <ul className="rows" aria-label="Projects">
      {items.map((p) => (
        <li key={p.id}>
          <ListRow href={projectHref(p.id)} inset={false} title={p.name} meta={<MetaLine parts={[<ProjectPlace key="place" project={p} />]} />} time={p.running > 0 ? undefined : last(p)} state={p.running > 0 ? last(p) : undefined}>
            <MetaLine parts={[`${p.confirmed} confirmed`, `${p.partial} partial`, plural(p.entries, 'entry point'), plural(p.sessions, 'chat')]} className="mt-0.5 text-[12px] text-fg-2 phone:text-[13px]" />
          </ListRow>
        </li>
      ))}
    </ul>
  );
}

export function ProjectList({ onNew }: { onNew: () => void }) {
  const { status, items, error } = useProjects();
  const [query, setQuery] = useState('');
  const [archived, setArchived] = useState(false);
  if (status === 'unavailable')
    return (
      <div className="mt-8 max-w-[640px]">
        <EmptyState>This hub does not keep Security projects yet. Update the hub to use them. The other tabs still work.</EmptyState>
      </div>
    );
  if (status === 'error')
    return (
      <p role="alert" className={`mt-6 text-fault ${T13}`}>
        The projects could not be read: {error}.{' '}
        <button type="button" className="link" onClick={() => void loadProjects()}>
          Try again
        </button>
      </p>
    );
  if (status !== 'ready') return <LoadingRows loading rows={4} className="mt-6" />;

  const kept = items.filter((p) => p.archived === archived);
  const others = items.length - kept.length;
  const q = query.trim().toLowerCase();
  const shown = kept.filter((p) => `${p.name}\n${p.cwd}\n${p.device}`.toLowerCase().includes(q));
  return (
    <div className="mt-4">
      {error && (
        <p role="alert" className={`m-0 mb-3 text-warn ${T13}`}>
          The last read failed, so this may be old: {error}.{' '}
          <button type="button" className="link" onClick={() => void loadProjects()}>
            Try again
          </button>
        </p>
      )}
      {kept.length > SEARCH_FROM && (
        <div className="mb-3 w-[280px] max-sm:w-full">
          <Input size="sm" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search projects" aria-label="Search projects" />
        </div>
      )}
      {shown.length ? (
        <Rows items={shown} />
      ) : kept.length ? (
        <p className={`m-0 py-4 text-fg-3 ${T13}`}>No project matches.</p>
      ) : archived ? (
        <p className={`m-0 py-4 text-fg-3 ${T13}`}>Nothing is archived.</p>
      ) : (
        <div className="mt-4 max-w-[640px]">
          <EmptyState action={{ label: 'New project', onClick: onNew }}>{others ? 'Every project is archived.' : 'No projects yet. A project is one target: its folder and scope, and every chat, finding and entry point on it.'}</EmptyState>
        </div>
      )}
      {(archived || others > 0) && <TextAction label={archived ? 'Back to projects' : `Archived (${others})`} onClick={() => (setArchived(!archived), setQuery(''))} className="mt-4 inline-block" />}
    </div>
  );
}
