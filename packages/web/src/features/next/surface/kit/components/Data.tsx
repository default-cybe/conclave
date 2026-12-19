import { useEffect, useRef, useState } from 'react';
import { isObject, writable } from '@conclave/core/surface/spec';
import { metersOf } from '../../../chat/progress';
import { Handles } from './Inputs';
import { clamp, display, list, records, type Part, type Row } from '../bindings';

export function Metric({ label, p }: Part) {
  const n = typeof p.value === 'number' ? p.value : undefined;
  const value = n !== undefined && p.format === 'percent' ? `${(n * 100).toFixed(1)}%` : display(p.value ?? '—');
  return <div className="sk-stack"><small>{label}</small><strong className="sk-metric">{value} {p.unit}</strong>
    <span>{n !== undefined && p.baseline != null && `Change ${+(n - p.baseline).toPrecision(6)} `}{p.target != null && `Target ${p.target} `}{p.status} {p.asOf}</span></div>;
}

export function Progress({ label, p, follow }: Part) {
  const snapshot = p.follow && follow?.(p.follow.toolUseId);
  const rows = snapshot?.items.length ? metersOf(snapshot) : [{ key: 'meter', name: label, done: p.done, total: p.total, phase: p.phase, unit: '' }];
  return <>{rows.map(({ key, name, done, total, phase, unit }) => <div key={key}>
    <div role="status">{name || label || snapshot?.verb} {phase} {p.status}</div>
    {done != null && <span>{done}{total > 0 && ` / ${total}`} {unit}</span>}
    <progress aria-label={name || label || 'Progress'} max={total > 0 ? total : 1} value={total > 0 ? done : undefined} />{p.detail}
  </div>)}</>;
}

export function Log({ p, label }: Part) {
  const [query, filter] = useState('');
  const [paused, pause] = useState<boolean>();
  const box = useRef<HTMLPreElement>(null);
  const stopped = paused ?? p.paused;
  const last = useRef(p.stream);
  useEffect(() => { if (!stopped) last.current = p.stream; }, [p.stream, stopped]);
  const lines = list(stopped ? last.current : p.stream).filter(r => !isObject(r) || !p.levels || p.levels.includes(r.level)).map(display)
    .filter(l => l.toLowerCase().includes(query.toLowerCase())).slice(-clamp(p.maxLines ?? 200, 1, 1000));
  useEffect(() => { if (p.follow && !stopped && box.current) box.current.scrollTop = box.current.scrollHeight; }, [p.stream, p.follow, stopped]);
  return <><div className="sk-row"><strong>{label}</strong><input type="search" aria-label="Filter log" value={query} onChange={e => filter(e.target.value)} />
    {p.follow && <button type="button" onClick={() => pause(!stopped)}>{stopped ? 'Follow' : 'Pause'}</button>}</div>
    <pre ref={box} tabIndex={0}>{lines.join('\n')}</pre></>;
}

function useRows({ p, field, change, disabled }: Part, prop: string) {
  const [local, set] = useState<string[]>([]);
  const f = field(prop);
  const key = f?.type === 'records' ? f.key : 'id';
  const rows = records(p[prop]).map((r, i) => ({ r, id: display(r[key] ?? i) }));
  const selected: string[] = p.selectedIds ?? local;
  const off = disabled || p.selectionMode === 'none' || (p.selectedIds !== undefined && !writable(field('selectedIds')));
  function pick(ids: string[]) { if (!off) p.selectedIds === undefined ? set(ids) : change('selectedIds', ids); }
  const button = (id: string) => ({ type: 'button' as const, disabled: off, 'aria-pressed': selected.includes(id), onClick: () => pick(selected.includes(id) ? selected.filter(k => k !== id) : p.selectionMode === 'single' ? [id] : [...selected, id]) });
  return { rows, button, pick, off, selected, columns: f?.type === 'records' ? f.columns : undefined };
}
const title = (r: Row, id: string) => display(r.label ?? r.title ?? r.name ?? id);

export function Table(props: Part) {
  const { p, narrow, label } = props;
  const { rows, button, columns } = useRows(props, 'rows');
  const [page, go] = useState(0);
  const [sort, order] = useState({ key: '', dir: 1 });
  const [details, show] = useState<string>();
  const sheet = useRef<HTMLDialogElement>(null);
  const cols = records(p.columns ?? columns ?? Object.keys(rows[0]?.r ?? {})).map(r => ({ key: display(r.key ?? r.id), label: display(r.label ?? r.key ?? r.id) }));
  const visible = narrow ? cols.slice(0, 2) : cols;
  const size = Math.floor(clamp(p.pageSize ?? 20, 1, 100));
  const last = Math.max(0, Math.ceil(rows.length / size) - 1);
  const current = Math.min(last, page);
  const row = rows.find(item => item.id === details)?.r;
  if (sort.key) rows.sort((a, b) => sort.dir * display(a.r[sort.key]).localeCompare(display(b.r[sort.key]), undefined, { numeric: true }));
  return <><div className="sk-scroll"><table><caption>{label}</caption><thead><tr><th>Select</th>{visible.map(c => <th key={c.key}>
    <button type="button" onClick={() => order({ key: c.key, dir: sort.key === c.key ? -sort.dir : 1 })}>{c.label}</button></th>)}{narrow && <th>Row</th>}</tr></thead>
    <tbody>{rows.slice(current * size, (current + 1) * size).map(({ r, id }) => <tr key={id}><td><button {...button(id)}>{id}</button></td>
      {visible.map(c => <td key={c.key}>{display(r[c.key])}</td>)}{narrow && <td><button type="button" onClick={() => { show(id); sheet.current?.showModal(); }}>Details</button></td>}</tr>)}</tbody></table></div>
    {last > 0 && <div className="sk-row"><button type="button" disabled={!current} onClick={() => go(current - 1)}>Previous</button>{current + 1} / {last + 1}<button type="button" disabled={current === last} onClick={() => go(current + 1)}>Next</button></div>}
    <dialog ref={sheet} aria-label="Row details"><button type="button" onClick={() => sheet.current?.close()}>Close</button>{row && Object.entries(row).map(([k, v]) => <p key={k}><strong>{k}</strong> {display(v)}</p>)}</dialog></>;
}

export function Board(props: Part) {
  const { p, narrow, label } = props;
  const { rows, button } = useRows(props, 'cards');
  const [moves, move] = useState<Record<string, string>>({});
  const group = (r: Row) => display(r[p.groupBy ?? 'laneId'] ?? r.lane ?? r.status ?? 'Other');
  const lanes = new Map(records(p.lanes).map(r => [display(r.id), title(r, display(r.id))]));
  for (const { r } of rows) if (!lanes.has(group(r))) lanes.set(group(r), group(r));
  const groups = [...lanes].map(([key, name]) => ({ key, name, cards: rows.filter(({ id, r }) => (Object.hasOwn(moves, id) ? moves[id] : group(r)) === key) }));
  return <><strong>{label}</strong>
    <div className={narrow ? 'sk-stack' : 'sk-lanes'}>{groups.map(g => <details key={g.key} open><summary>{g.name} ({g.cards.length})</summary>
      {g.cards.map(({ r, id }) => <div key={id}><button {...button(id)}>{title(r, id)}{list(p.cardFields).map(k => <small key={String(k)}>{display(r[String(k)])}</small>)}</button>
        {p.reorder && <label>Move locally<select disabled={props.disabled} value={g.key} onChange={e => move({ ...moves, [id]: e.target.value })}>{groups.map(x => <option key={x.key} value={x.key}>{x.name}</option>)}</select></label>}</div>)}
    </details>)}</div></>;
}

export function Graph(props: Part) {
  const { p, label, narrow } = props;
  const { rows, button } = useRows(props, 'nodes');
  const edges = records(p.edges);
  const expanded = props.field('expandedIds');
  return <><strong>{label}</strong><div className={narrow || p.direction === 'vertical' ? 'sk-stack' : 'sk-row'}>
    {rows.map(({ r, id }, i) => <div key={id}><button {...button(id)}>{title(r, id)}</button>
      {writable(expanded) && <button type="button" disabled={props.disabled} aria-expanded={p.expandedIds.includes(id)} onClick={() => props.change('expandedIds', p.expandedIds.includes(id) ? p.expandedIds.filter((k: string) => k !== id) : [...p.expandedIds, id])}>Details</button>}
      {p.expandedIds?.includes(id) && <small>{display(r.detail ?? r)}</small>}
      {!edges.length && p.layout === 'chain' && i < rows.length - 1 && <span> then </span>}
      {edges.filter(e => display(e.from ?? e.source) === id).map((edge, j) => <small key={j}>{p.edgeLabels !== false && display(edge.label)} to {display(edge.to ?? edge.target)}</small>)}
    </div>)}
  </div></>;
}

export function Chart(props: Part) {
  const { p, label } = props;
  const { rows, button, selected, pick, off } = useRows(props, 'rows');
  const points = rows.map(({ r, id }, i) => ({ id, x: r[p.x ?? 'x'] ?? i, y: r[p.y ?? 'y'], series: display(r[p.series]) })).filter(pt => Number.isFinite(pt.y));
  const ys = points.map(pt => Number(pt.y));
  const xs = points.map((pt, i) => typeof pt.x === 'number' ? pt.x : i);
  const bottom = Math.min(0, ...ys), top = Math.max(0, ...ys), left = Math.min(...xs), right = Math.max(...xs);
  const y = (n: number) => 145 - (n - bottom) / (top - bottom || 1) * 140;
  const plot = points.map((pt, i) => ({ ...pt, cx: 14 + (xs[i] - left) / (right - left || 1) * 332, cy: y(ys[i]) }));
  return <><strong>{label} {p.units}</strong><svg role="img" aria-label={label || 'Chart'} viewBox="0 0 360 150">
    {[...new Set(plot.map(pt => pt.series))].map((series, i) => {
      const group = plot.filter(pt => pt.series === series);
      const path = group.map(pt => `${pt.cx},${pt.cy}`).join(' ');
      return <g key={series} color={i % 2 ? 'var(--p-assistant)' : 'var(--p-base)'}>
        {p.kind === 'area' && <polygon points={`${group[0].cx},${y(0)} ${path} ${group.at(-1)!.cx},${y(0)}`} fill="currentColor" opacity=".2" />}
        {p.kind !== 'bar' && p.kind !== 'scatter' && <polyline points={path} stroke="currentColor" fill="none" />}
        {group.map(pt => <g key={pt.id} fill={selected.includes(pt.id) ? 'var(--p-ink)' : 'currentColor'} onClick={button(pt.id).onClick}><title>{`${display(pt.x)}: ${display(pt.y)}`}</title>
          {p.kind === 'bar' ? <rect x={pt.cx - 5} y={Math.min(y(0), pt.cy)} width="10" height={Math.abs(pt.cy - y(0))} /> : <circle cx={pt.cx} cy={pt.cy} r="4" />}</g>)}
      </g>;
    })}</svg>
    <select multiple={p.brush} aria-label="Chart selection" disabled={off} value={p.brush ? selected : selected[0] ?? ''} onChange={e => pick(Array.from(e.target.selectedOptions, o => o.value).filter(Boolean))}>
      {!p.brush && <option value="">Choose point</option>}{points.map(pt => <option key={pt.id} value={pt.id}>{pt.series} {display(pt.x)}: {display(pt.y)}</option>)}
    </select></>;
}

export function Timeline(props: Part) {
  const { p, label } = props;
  const { rows, button } = useRows(props, 'items');
  const range = props.field('window');
  const time = (v: unknown) => typeof v === 'number' ? v : Date.parse(display(v));
  const spans = rows.map(({ r, id }) => ({ r, id, start: time(r.start ?? r.time), end: time(r.end ?? r.start ?? r.time) })).sort((a, b) => a.start - b.start);
  const [low, high] = p.window ?? [Math.min(...spans.map(s => s.start).filter(Number.isFinite)), Math.max(...spans.map(s => s.end).filter(Number.isFinite))];
  const lanes = new Map(records(p.lanes).map(r => [display(r.id), title(r, display(r.id))]));
  const at = (v: number) => clamp((v - low) / (high - low || 1) * 100, 0, 100);
  return <div className="sk-stack"><strong>{label} {p.zone}</strong>
    {p.editable && range?.type === 'range' && writable(range) && <Handles label="Time window" min={range.min} max={range.max} step={range.step ?? p.snap} gap={range.minGap} unit={range.unit} disabled={props.disabled} value={p.window} set={v => props.change('window', v)} />}
    {spans.filter(s => !p.window || s.end >= low && s.start <= high).map(({ r, id, start, end }) => {
    const lane = display(r.laneId ?? r.lane);
    return <button key={id} {...button(id)}>{lanes.get(lane) ?? lane} {title(r, id)} · {display(r.start ?? r.time)} {display(r.end)}
      {Number.isFinite(start) && Number.isFinite(end) && <div className="sk-duration" style={{ marginLeft: `${at(start)}%`, width: `${at(end) - at(start)}%` }} />}</button>;
  })}</div>;
}
