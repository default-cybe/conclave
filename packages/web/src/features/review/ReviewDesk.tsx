/**
 * The review desk of a Security session (lazy, from ReviewSwitch.tsx): the
 * session's finding notices read-only, grouped by state with their
 * evidence, a status bar, filters, notes and remediation per row, and a
 * Markdown draft to copy or download. A SARIF, garak or KTAP file can be
 * opened beside them: it is read in this page only, never sent to the model
 * or the hub, and goes when the session changes.
 */
import { useMemo, useRef, useState, type ReactNode } from 'react';
import type { Session } from '@conclave/core/types';
import { useHub } from '@/store/store';
import { cn } from '@/lib/text';
import { folderName } from '@/lib/format';
import { copyAndTell } from '@/lib/hooks';
import { saveFile } from '@/lib/saveFile';
import { sessionRepo } from '@/lib/github';
import { Button } from '@/components/ui/Button';
import { Field, Input, Textarea } from '@/components/ui/Field';
import { ListRow, MetaLine, StateWord, type StateTone } from '@/components/ui/List';
import { Notice, SectionHeading, TextAction } from '@/components/ui/Section';
import { FilterLinks } from '@/components/ui/Tags';
import { EmptyState, LoadingRows } from '@/components/ui/EmptyState';
import type { FindingMeta } from '@/features/chat/FindingCard';
import { LocalTools } from './LocalTools';
import type { ReviewReport } from './imports';
import { breakdown, draftMarkdown, filterItems, findingItems, importItems, nextImportId, notesOf, readReport, saveNote, type DeskItem, type DeskSource, type ItemNote, type Slice } from './model';

const FILL: Record<StateTone, string> = { ok: 'var(--ok)', warn: 'var(--warn)', fault: 'var(--fault)', dim: 'var(--fg-4)', neutral: 'var(--fg-2)', signal: 'var(--signal)' };
const ACCEPT = '.sarif,.json,.jsonl,.ktap,.tap,.txt,application/json,text/plain';
const arr = <T,>(v: T[] | undefined): T[] => (Array.isArray(v) ? v : []);

export default function ReviewDesk({ session, onShowChat }: { session: Session; onShowChat: (messageId?: string) => void }) {
  const messages = useHub((s) => s.messages[session.id]);
  const loaded = useHub((s) => !!s.messagesLoaded[session.id]);
  const device = useHub((s) => s.devices[session.device]?.name ?? session.device);
  const findings = useMemo(() => findingItems(messages), [messages]);
  const [imported, setImported] = useState<{ name: string; report: ReviewReport; items: DeskItem[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<DeskSource>('session');
  const [group, setGroup] = useState('all');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [notes, setNotes] = useState(() => notesOf(session.id));
  const fileInput = useRef<HTMLInputElement>(null);
  const project = sessionRepo(session)?.repo ?? folderName(session.cwd);

  const src: DeskSource = source === 'import' && imported ? 'import' : 'session';
  const items = src === 'import' ? imported!.items : findings;
  const groups = breakdown(items, src);
  const shown = filterItems(items, group, query);
  const chosen = shown.find((i) => i.key === picked);
  // wide: the first row opens beside the list; narrow: the list until you pick one
  const open = chosen ?? shown[0];

  const pickSource = (s: DeskSource) => {
    setSource(s);
    setGroup('all');
    setPicked(null);
  };
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setError(null);
    try {
      const report = await readReport(f);
      setImported({ name: f.name, report, items: importItems(report, nextImportId()) });
      pickSource('import');
    } catch (e) {
      setError(`${f.name} was not imported: ${e instanceof Error ? e.message : String(e)}. Nothing on the desk changed.`);
    }
  };
  const setNote = (key: string, n: ItemNote) => {
    saveNote(session.id, key, n);
    setNotes(notesOf(session.id));
  };
  const draft = () => draftMarkdown({ project: project || session.title, findings, imported: imported ?? undefined, notes });
  const hasAny = findings.length > 0 || !!imported;

  const importButton = (
    <Button size="sm" variant="outline" onClick={() => fileInput.current?.click()}>
      Import report…
    </Button>
  );

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
      <div className="@container mx-auto w-full max-w-[1180px] px-8 pt-6 pb-10 phone:px-4 phone:pt-4">
        <input ref={fileInput} type="file" accept={ACCEPT} hidden aria-hidden tabIndex={-1} onChange={(e) => void onFile(e.target.files?.[0]).finally(() => (e.target.value = ''))} />
        <header className="flex flex-col gap-3 @3xl:flex-row @3xl:items-end @3xl:gap-6">
          <div className="min-w-0 flex-1">
            <p className="text-[12px] text-fg-3 phone:text-[13px]">Review desk</p>
            <h2 className="t-title truncate text-fg" title={session.cwd}>
              {project || session.title}
            </h2>
            <MetaLine parts={[device, session.cwd && <span className="mono truncate">{session.cwd}</span>, 'read-only']} className="mt-0.5" />
          </div>
          {hasAny && (
            <div className="flex flex-wrap items-center gap-1.5">
              {importButton}
              <LocalTools sessionKey={session.id} />
              <Button size="sm" variant="quiet" onClick={() => void copyAndTell(draft(), 'Copied the review draft.')}>
                Copy draft
              </Button>
              <Button size="sm" variant="outline" onClick={() => void saveFile(`review-draft-${(project || 'session').replace(/[^\w.-]+/g, '-')}.md`, new Blob([draft()], { type: 'text/markdown' }))}>
                Download draft
              </Button>
            </div>
          )}
        </header>

        {error && (
          <p role="alert" className="mt-4 text-[13px] leading-[1.45] text-fault phone:text-[14px]">
            {error}
          </p>
        )}

        {!loaded && !hasAny ? (
          <LoadingRows loading rows={3} className="mt-6" />
        ) : !hasAny ? (
          <DeskEmpty importButton={importButton} onShowChat={() => onShowChat()} sessionKey={session.id} />
        ) : (
          <>
            {imported && (
              <FilterLinks
                label="Source"
                className="mt-5"
                value={src}
                onChange={pickSource}
                options={[
                  { value: 'session', label: 'This session', count: findings.length },
                  { value: 'import', label: `Imported ${imported.report.format}`, count: imported.items.length },
                ]}
              />
            )}
            {src === 'import' && imported && (
              <Notice className="mt-2" action={{ label: 'Remove', onClick: () => (setImported(null), pickSource('session')) }}>
                <span role="status">
                  Imported {imported.report.format} report <span className="mono text-fg-2">{imported.name}</span>. Read on this device only, never sent to the model or the hub, not checked by Conclave. It goes when you leave this session.
                  {imported.report.omitted > 0 && ` ${imported.report.omitted} more results in the file are not listed.`}
                </span>
              </Notice>
            )}

            <StatusBar slices={breakdown(items, src, imported?.report)} totals={src === 'import' && !!imported?.report.totals} />

            <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3">
              <FilterLinks label="Filter by state" value={group} onChange={setGroup} options={[{ value: 'all', label: 'All', count: items.length }, ...groups.map((g) => ({ value: g.label, label: cap(g.label), count: g.count }))]} />
              <div className="ml-auto w-56 phone:ml-0 phone:w-full">
                <Input size="sm" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter by words" aria-label="Filter by words" />
              </div>
            </div>

            {shown.length === 0 ? (
              <p className="mt-6 text-[13px] text-fg-3 phone:text-[14px]">
                Nothing matches these filters.{' '}
                <button type="button" className="link" onClick={() => (setGroup('all'), setQuery(''))}>
                  Clear them
                </button>
              </p>
            ) : (
              <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-8 @3xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
                <div className={cn(chosen && '@max-3xl:hidden')}>
                  {groups
                    .filter((g) => shown.some((i) => i.group === g.label))
                    .map((g) => (
                      <section key={g.label} className="mb-5" aria-label={cap(g.label)}>
                        <SectionHeading as="h3" count={shown.filter((i) => i.group === g.label).length}>
                          {cap(g.label)}
                        </SectionHeading>
                        <ul className="rows">
                          {shown
                            .filter((i) => i.group === g.label)
                            .map((i) => (
                              <li key={i.key}>
                                <ListRow
                                  title={i.title}
                                  meta={<MetaLine parts={[i.location && <span className="mono truncate">{i.location}</span>, i.severity, notes[i.key] && 'noted']} />}
                                  state={i.state}
                                  stateTone={i.tone}
                                  selected={i.key === open?.key}
                                  onClick={() => setPicked(i.key)}
                                />
                              </li>
                            ))}
                        </ul>
                      </section>
                    ))}
                </div>
                {open && (
                  <div className={cn(!chosen && '@max-3xl:hidden')}>
                    <button type="button" className="link mb-3 text-[13px] @3xl:hidden phone:text-[14px]" onClick={() => setPicked(null)}>
                      Back to the list
                    </button>
                    <Detail key={open.key} item={open} note={notes[open.key]} onNote={(n) => setNote(open.key, n)} onShowChat={onShowChat} />
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** The counts as one bar of state colors, with the words under it (no tiles, spec 13). */
function StatusBar({ slices, totals }: { slices: Slice[]; totals: boolean }) {
  const all = slices.reduce((n, s) => n + s.count, 0);
  const words = slices.map((s) => `${s.count} ${s.label}`).join(', ');
  return (
    <div className="mt-5">
      <div role="img" aria-label={`${totals ? 'Totals in the file' : 'Status'}: ${words}`} className="flex h-2 w-full gap-[2px] overflow-hidden rounded-[2px] bg-meter-off">
        {slices
          .filter((s) => s.count > 0)
          .map((s) => (
            <span key={s.label} className="h-full" style={{ flexGrow: s.count, background: FILL[s.tone] }} />
          ))}
      </div>
      <p aria-hidden className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[13px] phone:text-[14px]">
        <span className="text-fg-3">{totals ? 'Totals in the file' : `${all} ${all === 1 ? 'row' : 'rows'}`}</span>
        {slices.map((s) => (
          <span key={s.label}>
            <span className="num text-fg">{s.count}</span> <StateWord tone={s.tone}>{s.label}</StateWord>
          </span>
        ))}
      </p>
    </div>
  );
}

function Part({ title, meta, children }: { title: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <div className="mt-5">
      <div className="flex flex-wrap items-baseline gap-x-2 border-b border-rule pb-1.5">
        <h4 className="m-0 text-[13px] font-semibold text-fg phone:text-[14px]">{title}</h4>
        {meta && <span className="text-[12px] text-fg-3 phone:text-[13px]">{meta}</span>}
      </div>
      {children}
    </div>
  );
}

function Line({ k, v, state, tone }: { k: string; v: ReactNode; state: string; tone: StateTone }) {
  return (
    <li className="grid grid-cols-[minmax(0,140px)_minmax(0,1fr)_auto] items-baseline gap-x-3 py-[7px] text-[13px] phone:grid-cols-[minmax(0,1fr)_auto] phone:text-[14px]">
      <span className="text-fg-2">{k}</span>
      <span className="min-w-0 text-fg-3 phone:order-3 phone:col-span-2">{v}</span>
      <StateWord tone={tone}>{state}</StateWord>
    </li>
  );
}

const PRE = 'mono mt-2 max-h-72 overflow-auto rounded-[var(--r-1)] border border-rule bg-sunk p-3 text-[12px] leading-[1.6] whitespace-pre-wrap text-fg-2 [overflow-wrap:anywhere]';

/** The finding card's parts, as the hub sent them: the runs and evidence, the refuter's votes, the assumptions. */
function FindingParts({ f }: { f: FindingMeta }) {
  const runs = arr(f.oracle?.runs);
  const votes = arr(f.refuter?.votes);
  const assumptions = arr(f.refuter?.assumptions);
  return (
    <>
      <Part title="Evidence" meta={f.oracle ? [f.oracle.on && `on ${f.oracle.on}`, f.oracle.result].filter(Boolean).join(', ') || undefined : 'not run'}>
        {runs.length > 0 && (
          <ul className="rows">
            {runs.map((r, i) => (
              <Line key={i} k={r.label} v={r.detail} state={r.pass ? 'pass' : 'fail'} tone={r.pass ? 'ok' : 'fault'} />
            ))}
          </ul>
        )}
        {typeof f.oracle?.evidence === 'string' && f.oracle.evidence && <pre className={PRE}>{f.oracle.evidence}</pre>}
        {!runs.length && !f.oracle?.evidence && <p className="m-0 py-[7px] text-[13px] text-fg-3 phone:text-[14px]">No run recorded for this finding.</p>}
      </Part>
      {votes.length > 0 && (
        <Part title="Refuter" meta="votes never confirm a finding">
          <ul className="rows">
            {votes.map((v, i) => (
              <Line key={i} k={v.lens} v={v.reason} state={v.vote} tone={v.vote === 'holds' ? 'neutral' : 'fault'} />
            ))}
          </ul>
        </Part>
      )}
      {assumptions.length > 0 && (
        <Part title="Assumptions">
          <ul className="rows">
            {assumptions.map((a, i) => (
              <Line key={i} k={a.tested ? 'tested' : 'untested'} v={<><span className="text-fg">{a.text}</span> {a.how}</>} state={a.tested ? 'checked' : 'open'} tone={a.tested ? 'ok' : 'warn'} />
            ))}
          </ul>
        </Part>
      )}
      {typeof f.next === 'string' && f.next && (
        <Part title="Next">
          <p className="m-0 py-[7px] text-[13px] text-fg-2 phone:text-[14px]">{f.next}</p>
        </Part>
      )}
    </>
  );
}

function Detail({ item, note, onNote, onShowChat }: { item: DeskItem; note?: ItemNote; onNote: (n: ItemNote) => void; onShowChat: (messageId?: string) => void }) {
  const n = note ?? { note: '', fix: '' };
  const f = item.finding;
  return (
    <article aria-label={item.title}>
      <div className="flex items-baseline gap-3">
        <h3 className="m-0 min-w-0 flex-1 text-[16px] leading-[1.4] font-semibold text-fg phone:text-[17px]">
          {f && typeof f.n === 'number' && <span className="font-normal text-fg-3">Finding {f.n} </span>}
          {item.title}
        </h3>
        <StateWord tone={item.tone} className="text-[13px] phone:text-[14px]">
          {item.state}
        </StateWord>
      </div>
      <MetaLine parts={[item.location && <span className="mono [overflow-wrap:anywhere]">{item.location}</span>, item.severity]} className="mt-1" />
      {item.detail && <p className="m-0 mt-3 text-[14px] leading-[1.55] whitespace-pre-wrap text-fg-2 [overflow-wrap:anywhere] phone:text-[15px]">{item.detail}</p>}
      {f ? <FindingParts f={f} /> : <p className="m-0 mt-3 text-[12px] text-fg-3 phone:text-[13px]">From the imported file. Conclave did not check it.</p>}
      {item.messageId && <TextAction label="Show in chat" onClick={() => onShowChat(item.messageId)} className="mt-4 inline-block" />}
      <div className="mt-6 grid gap-4">
        <Field label="Notes" help="Kept in this window for this session only. Never sent to the model.">
          <Textarea minRows={2} maxRows={8} value={n.note} onChange={(e) => onNote({ ...n, note: e.target.value })} />
        </Field>
        <Field label="Remediation">
          <Textarea minRows={2} maxRows={8} value={n.fix} onChange={(e) => onNote({ ...n, fix: e.target.value })} />
        </Field>
      </div>
    </article>
  );
}

/** No finding yet: what lands here and how, and the ways in. */
function DeskEmpty({ importButton, onShowChat, sessionKey }: { importButton: ReactNode; onShowChat: () => void; sessionKey: string }) {
  return (
    <div className="mt-8 max-w-[640px]">
      <EmptyState
        action={
          <div className="flex flex-wrap items-center gap-2">
            {importButton}
            <Button size="sm" variant="quiet" onClick={onShowChat}>
              Open chat
            </Button>
            <LocalTools sessionKey={sessionKey} />
          </div>
        }
      >
        No findings in this session yet. When a hunt posts one, it shows here with its evidence, grouped by state.
      </EmptyState>
      <dl className="rows mt-8 text-[13px] phone:text-[14px]">
        {[
          ['Findings', 'The finding notices of this session, read-only, with the runs, the refuter and the assumptions.'],
          ['Reports', 'A SARIF, garak or KTAP file you open here. Read on this device, never sent to the model.'],
          ['Draft', 'Notes and remediation per row, copied or downloaded as Markdown. Never submitted.'],
        ].map(([k, v]) => (
          <div key={k} className="grid grid-cols-[96px_minmax(0,1fr)] gap-3 py-2">
            <dt className="text-fg-2">{k}</dt>
            <dd className="m-0 text-fg-3">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
