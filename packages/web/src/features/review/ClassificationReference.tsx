/**
 * The Weaknesses view of the Security desk: MITRE's CWE catalogue as a map
 * (WeaknessMap.tsx) or a tree, with the hunt classes that sweep each weakness,
 * its NIST BF class and the CVEs MITRE cites.
 * Everything comes from the bundled cwe.json (classification.ts); it needs no hub rows.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/text';
import { plural } from '@/lib/format';
import { useIsMobile, useLoad } from '@/lib/hooks';
import { FilterLinks, IconButton, Input, ListRow, LoadingRows, SectionHeading, Segmented } from '@/components/ui';
import { findWeaknesses, loadWeaknesses, type Weakness, type Weaknesses } from './classification';
import { WeaknessMap } from './WeaknessMap';

const T13 = 'text-[13px] leading-[1.5] phone:text-[14px]';
const FIRST_CVES = 8;

const BF_NAMES: Record<string, string> = {
  DVL: 'Data Validation',
  DVR: 'Data Verification',
  MMN: 'Memory Management',
  MUS: 'Memory Use',
  TCV: 'Type Conversion',
  TCM: 'Type Computation',
};

const USAGE: Record<string, { text: string; warn?: boolean }> = {
  Allowed: { text: 'MITRE allows mapping a finding to it.' },
  'Allowed-with-Review': { text: 'MITRE allows mapping a finding to it after a review. Check first whether a more specific weakness fits.' },
  Discouraged: { text: 'Discouraged: MITRE advises against mapping a finding to it. Use a more specific weakness.', warn: true },
  Prohibited: { text: 'Prohibited: MITRE says not to map a finding to it. Use a more specific weakness.', warn: true },
};

type Filter = 'all' | 'swept' | 'gap' | 'out';
const reach = (w: Weakness): Filter => (w.hunts.length ? 'swept' : w.out ? 'out' : 'gap');
const passes = (w: Weakness, f: Filter) => f === 'all' || reach(w) === f;

const OUT: Record<string, string> = {
  hardware: 'No hunt looks for it: finding it takes the chip, its design files or lab equipment.',
  style: 'No hunt looks for it: it is about how code is written or documented, and gives an attacker nothing by itself.',
  heading: 'No hunt names it: it is a heading. The hunts sweep the weaknesses under it.',
};

/** Every weakness under this one, once each: a weakness can have several parents. */
function under(all: Weaknesses, id: number): Weakness[] {
  const seen = new Set([id]);
  const walk = (at: number) => {
    for (const c of all.byId.get(at)?.children ?? []) if (!seen.has(c)) walk((seen.add(c), c));
  };
  walk(id);
  seen.delete(id);
  return [...seen].map((x) => all.byId.get(x)!);
}

function Nvd({ cve, children }: { cve: string; children?: ReactNode }) {
  return (
    <a href={`https://nvd.nist.gov/vuln/detail/${encodeURIComponent(cve)}`} target="_blank" rel="noopener noreferrer" className="link">
      {children ?? cve}
    </a>
  );
}

export default function ClassificationReference() {
  const { data, error, loading, reload } = useLoad(loadWeaknesses, []);
  if (data) return <Catalogue all={data} />;
  if (error && !loading)
    return (
      <p role="alert" className={cn('mt-6 text-fault', T13)}>
        The weakness catalogue could not be read.{' '}
        <button type="button" className="link" onClick={reload}>
          Try again
        </button>
      </p>
    );
  return <LoadingRows loading rows={4} className="mt-6" />;
}

function Catalogue({ all }: { all: Weaknesses }) {
  const phone = useIsMobile();
  const [view, setView] = useState<'map' | 'list'>(phone ? 'list' : 'map');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  // ?cwe= opens on one weakness: a project's Weaknesses tab links here
  const [picked, setPicked] = useState<number | undefined>(() => all.byId.get(Number(new URLSearchParams(globalThis.location?.search).get('cwe')))?.id);
  // a narrow desk shows the list or the picked weakness, not both
  const [reading, setReading] = useState(picked !== undefined);
  const listRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  const every = useMemo(() => [...all.byId.values()], [all]);
  const below = useMemo(() => new Map(every.map((w) => [w.id, under(all, w.id)])), [all, every]);
  const count = (list: Weakness[], f: Filter) => list.filter((w) => passes(w, f)).length;
  const why = (reason: string) => every.filter((w) => w.out === reason).length;
  const gaps = count(every, 'gap');

  const q = query.trim();
  const found = useMemo(() => (q ? findWeaknesses(all, q) : every), [all, every, q]);
  const shown = useMemo(() => found.filter((w) => passes(w, filter)), [found, filter]);
  const chosen = picked === undefined ? undefined : all.byId.get(picked);

  // the pressed row or link can be gone or hidden by now: move focus to what replaced it
  useEffect(() => {
    if (picked === undefined) return;
    if (!reading) listRef.current?.querySelector<HTMLElement>('[aria-pressed=true]')?.focus();
    else if (!listRef.current?.offsetParent || document.activeElement === document.body) titleRef.current?.focus();
  }, [picked, reading]);

  const pick = (id: number) => {
    setPicked(id);
    setReading(true);
  };
  const search = (text: string) => {
    setQuery(text);
    setFilter('all');
    setReading(false);
    // the map lights what was found, so the pick lets go of it
    if (view === 'map') setPicked(undefined);
  };
  const clear = () => {
    setPicked(undefined);
    setReading(false);
  };
  const toggle = (path: string, on: boolean) =>
    setOpen((was) => {
      const next = new Set(was);
      if (on) next.add(path);
      else next.delete(path);
      return next;
    });

  const row = (w: Weakness) => {
    const kids = below.get(w.id)!;
    return (
      <ListRow
        title={w.name}
        titleClassName="whitespace-normal [overflow-wrap:anywhere]"
        meta={`CWE-${w.id}${kids.length ? `, ${kids.length} under it, ${kids.filter((k) => k.hunts.length).length} swept` : ''}`}
        // a hunt that names a pillar does not sweep all of it, so the word would mislead there
        state={w.hunts.length && w.level !== 'Pillar' ? 'swept' : undefined}
        selected={w.id === picked}
        onClick={() => pick(w.id)}
      />
    );
  };

  /** One level of the tree. `path` holds the ids above, so a cycle stops and each place opens by itself. */
  const branch = (ids: number[], path: number[]): ReactNode => (
    <ul className={cn('rows', path.length > 0 && 'ml-3 border-l border-rule')} aria-label={path.length ? `Under CWE-${path.at(-1)}` : 'Weakness tree'}>
      {ids
        .filter((id) => !path.includes(id) && [all.byId.get(id)!, ...below.get(id)!].some((w) => passes(w, filter)))
        .map((id) => {
          const w = all.byId.get(id)!;
          const here = [...path, id];
          const key = here.join('/');
          const isOpen = open.has(key);
          return (
            <li key={id}>
              <div className="flex items-start">
                {w.children.length ? (
                  <IconButton label={`${isOpen ? 'Close' : 'Open'} CWE-${id}`} size="sm" tooltip={false} aria-expanded={isOpen} className="mt-1.5" onClick={() => toggle(key, !isOpen)}>
                    <ChevronRight aria-hidden className={cn('transition-transform duration-[var(--dur-1)]', isOpen && 'rotate-90')} />
                  </IconButton>
                ) : (
                  <span className="w-[26px] shrink-0" />
                )}
                <div className="min-w-0 flex-1">{row(w)}</div>
              </div>
              {isOpen && branch(w.children, here)}
            </li>
          );
        })}
    </ul>
  );

  const matches = (
    <>
      <SearchNote all={all} q={q} found={found.length} />
      {found.length > 0 && !shown.length && (
        <p className={cn('m-0 text-fg-3', T13)}>
          None of them pass this filter.{' '}
          <button type="button" className="link" onClick={() => setFilter('all')}>
            Show all
          </button>
        </p>
      )}
      <ul className="rows" aria-label="Matching weaknesses">
        {shown.map((w) => (
          <li key={w.id}>{row(w)}</li>
        ))}
      </ul>
    </>
  );
  const detail = chosen && <Detail all={all} w={chosen} titleRef={titleRef} onPick={pick} onSearch={search} />;

  return (
    <div className="mt-4">
      <div className={cn(reading && view === 'list' && '@max-3xl:hidden')}>
        <p className={cn('m-0 max-w-[80ch] text-fg-3', T13)}>
          Hunt classes sweep {count(every, 'swept')} of {every.length} weaknesses.{gaps > 0 && ` ${gaps} are not swept yet.`} No hunt can find the other {count(every, 'out')}: {why('hardware')} need the chip itself, {why('style')} are about code style, {why('heading')} are headings. Swept means a hunt class looks for it when its trigger shows in the target. It does not mean your code was tested or is safe.
        </p>
        <div className="mt-4 grid gap-3">
          <Input
            type="search"
            aria-label="Search weaknesses"
            placeholder="SSRF, CWE-639, CVE id, hunt class or BF class"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            maxLength={200}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPicked(undefined);
              setReading(false);
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <FilterLinks<Filter>
              label="Filter by hunt"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: 'All', count: found.length },
                { value: 'swept', label: 'Swept by a hunt', count: count(found, 'swept') },
                ...(gaps ? [{ value: 'gap' as const, label: 'Not swept', count: count(found, 'gap') }] : []),
                { value: 'out', label: 'Not for hunts', count: count(found, 'out') },
              ]}
            />
            <Segmented size="sm" label="View" value={view} onChange={setView} options={[{ value: 'map', label: 'Map' }, { value: 'list', label: 'List' }]} />
          </div>
        </div>
      </div>

      {view === 'map' ? (
        <>
          <div data-graph-frame className={cn('mt-3 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4', (detail || q) && '@3xl:grid-cols-[minmax(0,1fr)_minmax(280px,34%)]')} onKeyDown={(e) => e.key === 'Escape' && clear()}>
            <div className="min-w-0">
              <WeaknessMap all={all} found={q || filter !== 'all' ? shown : undefined} picked={chosen} onPick={pick} onClear={clear} />
              <MapKey />
            </div>
            {(detail || q) && (
              <aside key={picked} aria-label={detail ? 'Picked weakness' : 'Search results'} className="min-w-0 @3xl:max-h-[calc(100dvh-14rem)] @3xl:overflow-y-auto">
                {detail && (
                  <button type="button" className={cn('link mb-3', T13)} onClick={clear}>
                    {q ? 'Back to the results' : 'Close'}
                  </button>
                )}
                {detail || matches}
              </aside>
            )}
          </div>
        </>
      ) : (
        <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-8 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div ref={listRef} className={cn(reading && '@max-3xl:hidden')}>
            {q ? matches : branch(all.roots, [])}
          </div>
          <div className={cn('@3xl:sticky @3xl:top-4 @3xl:max-h-[calc(100dvh-6rem)] @3xl:self-start @3xl:overflow-y-auto', !reading && '@max-3xl:hidden')} key={picked}>
            {detail ? (
              <>
                <button type="button" className={cn('link mb-3 @3xl:hidden', T13)} onClick={() => setReading(false)}>
                  Back to the list
                </button>
                {detail}
              </>
            ) : (
              <p className={cn('m-0 pt-2 text-fg-3', T13)}>Pick a weakness to see where it sits, which hunts sweep it and the CVEs MITRE cites for it.</p>
            )}
          </div>
        </div>
      )}

      <p className="m-0 mt-8 border-t border-rule pt-3 text-[12px] leading-[1.5] text-fg-3 phone:text-[13px]">
        CWE {all.version}, The MITRE Corporation. Example CVEs are MITRE's, not a full list. BF classes from NIST, which publishes them for input and memory bugs only.
      </p>
    </div>
  );
}

/** What the marks of the map mean. */
function MapKey() {
  const key = (mark: string, words: string) => (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn('wm-key', mark)} aria-hidden />
      {words}
    </span>
  );
  return (
    <p aria-label="What the marks mean" className="m-0 mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-fg-3 phone:text-[13px]">
      {key('is-swept', 'Swept by a hunt')}
      {key('', 'Not for hunts: hardware, code style or a heading')}
      <span>Bigger: more example CVEs</span>
      {key('is-link', 'Above or under the picked one')}
      {key('is-shared', 'Shares an example CVE with it')}
    </p>
  );
}

/** What a search found, in words: a CVE and an unknown number need more than an empty list. */
function SearchNote({ all, q, found }: { all: Weaknesses; q: string; found: number }) {
  const cve = /^CVE-\d{4}-\d{4,19}$/i.test(q) ? q.toUpperCase() : undefined;
  let note: ReactNode;
  if (cve)
    note = (
      <>
        {all.byCve.has(cve) ? `MITRE cites ${cve} under ${plural(found, 'weakness', 'weaknesses')}.` : `MITRE cites no weakness for ${cve}. One may still apply.`} <Nvd cve={cve}>Read it on NVD</Nvd>
      </>
    );
  else if (found) return null;
  else if (/^(cwe-?)?\d+$/i.test(q)) note = `CWE-${q.replace(/\D/g, '')} is not in this list. It may be a category, a view or a deprecated entry, which are left out.`;
  else if (q.toLowerCase() === 'incomplete-fix') note = 'The incomplete-fix hunt has no weakness of its own. It uses the CWE of the original bug.';
  else note = 'No weakness matches. Try fewer words, or a full CVE id.';
  return (
    <p role="status" className={cn('m-0 mb-3 text-fg-2 [overflow-wrap:anywhere]', T13)}>
      {note}
    </p>
  );
}

function Part({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section className="mt-6" aria-label={title}>
      <SectionHeading as="h3" count={count}>
        {title}
      </SectionHeading>
      <div className={cn('pt-2 text-fg-2', T13)}>{children}</div>
    </section>
  );
}

function Detail({ all, w, titleRef, onPick, onSearch }: { all: Weaknesses; w: Weakness; titleRef: React.Ref<HTMLHeadingElement>; onPick: (id: number) => void; onSearch: (q: string) => void }) {
  const [more, setMore] = useState(false);
  const usage = USAGE[w.usage] ?? { text: `MITRE's mapping advice: ${w.usage || 'none given'}.` };
  const cves = more ? w.cves : w.cves.slice(0, FIRST_CVES);
  const ref = (id: number) => (
    <button type="button" className="link text-left" onClick={() => onPick(id)}>
      CWE-{id} {all.byId.get(id)?.name}
    </button>
  );
  const refs = (ids: number[]) => (
    <ul className="m-0 grid list-none gap-1.5 p-0">
      {ids.map((id) => (
        <li key={id}>{ref(id)}</li>
      ))}
    </ul>
  );
  return (
    <article aria-label={`CWE-${w.id}`}>
      <h2 ref={titleRef} tabIndex={-1} className="m-0 text-[16px] leading-[1.4] font-semibold text-fg outline-none [overflow-wrap:anywhere] phone:text-[17px]">
        CWE-{w.id} {w.name}
      </h2>
      {w.terms.length > 0 && <p className={cn('m-0 mt-1 text-fg-2', T13)}>Also called {w.terms.join(', ')}.</p>}
      <p className={cn('m-0 mt-1 text-fg-3', T13)}>
        {w.level}. <span className={cn(usage.warn && 'text-warn')}>{usage.text}</span>
      </p>

      <Part title="Hunt classes" count={w.hunts.length}>
        {w.hunts.length ? (
          <>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {w.hunts.map((h) => (
                <button key={h} type="button" className="link" onClick={() => onSearch(h)}>
                  {h}
                </button>
              ))}
            </div>
            {w.level === 'Pillar' && <p className="m-0 mt-1.5 text-fg-3">They list this pillar itself, not everything under it.</p>}
          </>
        ) : (
          (OUT[w.out ?? ''] ?? 'No hunt class sweeps it yet.')
        )}
      </Part>

      <Part title="NIST Bugs Framework">
        {w.bf ? (
          <button type="button" className="link" onClick={() => onSearch(w.bf)}>
            {w.bf} {BF_NAMES[w.bf]}
          </button>
        ) : (
          'NIST publishes no BF class for it.'
        )}
      </Part>

      <Part title="Parents" count={w.parents.length}>
        {w.parents.length ? refs(w.parents) : 'None. It is a top level pillar.'}
      </Part>
      {w.children.length > 0 && (
        <Part title="Children" count={w.children.length}>
          {refs(w.children)}
        </Part>
      )}

      <Part title="Example CVEs" count={w.cves.length}>
        {w.cves.length ? (
          <ul className="m-0 grid list-none gap-2.5 p-0">
            {cves.map((c) => {
              const others = all.byCve.get(c)!.filter((id) => id !== w.id);
              return (
                <li key={c}>
                  <Nvd cve={c} />
                  {others.length > 0 && (
                    <div className="mt-1 ml-3 grid gap-1 text-fg-3">
                      <span>Also cited under</span>
                      {others.map((id) => (
                        <div key={id}>{ref(id)}</div>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          'MITRE cites none.'
        )}
        {w.cves.length > cves.length && (
          <button type="button" className="link mt-3" onClick={() => setMore(true)}>
            Show all {w.cves.length}
          </button>
        )}
      </Part>
    </article>
  );
}
