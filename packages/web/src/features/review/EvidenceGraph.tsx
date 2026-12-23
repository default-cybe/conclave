/**
 * The attack map of one hunt (HuntMap.tsx), on React Flow like the workflow canvas: its
 * endpoints and files, the findings on them, the weaknesses and fixes they
 * share, and the chains worth testing (graphModel.ts). It draws what the hunts
 * recorded and calls nothing. Map is a network with the project in the middle
 * (networkLayout.ts); Paths is the same as a tree in columns.
 *
 * Pinch, wheel or the buttons zoom, drag pans, Reset view goes back. On the
 * network, pointing at a mark lights what it connects to and a mark can be
 * dragged. Tab
 * reaches the nodes, Enter picks one: a finding opens its evidence
 * (onSelect), any node lights its path and lists its findings under the map.
 * Projects and path groups fold. The List view says the same as plain nested
 * lists and opens first on a phone. A new set of rows opens fresh; an edit to
 * the same rows keeps the view.
 */
import '@xyflow/react/dist/base.css';
import './evidence-graph.css';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { BaseEdge, Handle, MarkerType, MiniMap, Position, ReactFlow, ReactFlowProvider, useReactFlow, useStore, type Edge, type EdgeProps, type Node, type NodeProps } from '@xyflow/react';
import type { ReviewRow, ReviewSurface } from '@conclave/core/client/review';
import { cn } from '@/lib/text';
import { useIsMobile } from '@/lib/hooks';
import { Button } from '@/components/ui/Button';
import { Checkbox, Input, Segmented } from '@/components/ui/Field';
import { ListRow, MetaLine, StateWord } from '@/components/ui/List';
import { Notice, SectionHeading, TextAction } from '@/components/ui/Section';
import { FilterLinks } from '@/components/ui/Tags';
import { EmptyState } from '@/components/ui/EmptyState';
import { useWeaknesses } from './classification';
import { DRAW_LIMIT, STATES, STATE_TONE, buildGraph, chainsOf, clean, datasetKey, filterRows, groupRows, heat, locationInfo, related, sharedFixes, spent, stateOf, stateWords, weaknessOf, type Chain, type EvGraph, type EvKind, type EvNode, type StateFilter } from './graphModel';
import { MapControls } from './MapControls';
import { busiest, layoutNetwork, markOf, placeLabel } from './networkLayout';

export interface EvidenceGraphProps {
  rows: ReviewRow[];
  /** Entry points the hunts mapped, drawn with or without a finding on them. */
  surface?: ReviewSurface[];
  onSelect: (row: ReviewRow) => void;
  /** The pick is no longer a finding, so an open one can close. */
  onClear?: () => void;
  /** One board for as long as this stays the same: rows that arrive later join it, and its filters, folds, pick and place stay. */
  board?: string;
  /** A short map alone: no filters, no key, no other views. */
  compact?: boolean;
}

type View = 'map' | 'paths' | 'list';
const KIND_WORD: Record<EvKind, string> = { project: 'Project', asset: 'Place', finding: 'Finding', weakness: 'Weakness', fix: 'Shared fix' };
/** Rows listed under a picked node, and per step of the list view. */
const PANEL_MAX = 50;
const LIST_STEP = 100;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

interface EvData extends Record<string, unknown> {
  node: EvNode;
  /** A weakness's name, once the bundled list is read. */
  name?: string;
  dim: boolean;
  onToggle: (n: EvNode) => void;
}

/** A closed finding looks like a refuted one, with its own word. */
const drawnAs = (r: ReviewRow) => (spent(r) ? 'refuted' : stateOf(r));

/** A node of the network: a mark with its words under it. Colour is severity; a filled mark is confirmed, a ring is not yet. */
const NetNodeView = memo(function NetNodeView({ data }: NodeProps<Node<EvData>>) {
  const { node: n, name, dim, onToggle } = data;
  const row = n.rows[0];
  const st = n.kind === 'finding' ? drawnAs(row) : undefined;
  const mark = markOf(n);
  const middle = { left: '50%', top: mark / 2, transform: 'translate(-50%, -50%)' };
  const more = n.folds && n.collapsed && (
    <button type="button" className="net-more nodrag nopan" aria-expanded={false} aria-label={`Expand ${n.label}`} onClick={(e) => (e.stopPropagation(), onToggle(n))} onKeyDown={(e) => e.stopPropagation()}>
      +{n.rows.length + (n.quiet ?? 0)}
    </button>
  );
  return (
    <div
      data-kind={n.kind}
      data-state={st}
      data-severity={st && row.severity}
      data-heat={n.kind === 'asset' ? heat(n.rows) : undefined}
      data-quiet={n.kind === 'asset' && !n.rows.length ? '' : undefined}
      title={`${n.kind === 'weakness' && name ? `${n.label} ${name}` : n.kind === 'asset' ? n.sub : n.label}\n${n.kind === 'asset' ? '' : n.sub}`.trim()}
      className={cn('net-node', dim && 'ev-dim')}
      style={{ width: n.w, height: n.h }}
    >
      <span className="net-mark" style={{ width: mark, height: mark }}>
        {n.kind === 'project' && n.rows.length > 0 && n.rows.length}
      </span>
      <Handle type="target" position={Position.Top} isConnectable={false} style={middle} />
      <Handle type="source" position={Position.Top} isConnectable={false} style={middle} />
      {n.kind === 'asset' ? (
        <span className="net-place">
          {n.methods?.map((m) => (
            <span key={m} className="ev-method" data-method={m}>
              {m}
            </span>
          ))}
          <span className="truncate">{placeLabel(n)}</span>
          {more}
        </span>
      ) : (
        <span className="net-words">
          {n.kind === 'weakness' && <span className="ev-ink">{n.label}</span>}
          <span className={cn('net-title', n.kind === 'project' ? 'truncate' : 'line-clamp-2')}>{n.kind === 'weakness' ? (name ?? 'Weakness') : n.label}</span>
          {st && <span className="net-state">{[row.severity, row.status ?? st].filter(Boolean).join(', ')}</span>}
          {n.kind === 'fix' && <span className="net-state">Shared fix</span>}
          {more}
        </span>
      )}
    </div>
  );
});

/** A straight link between two marks. A chain bows aside and ends in an arrow at the mark it leads to; picking an end names what joins them. */
function NetEdge({ id, sourceX: x, sourceY: y, targetX, targetY, markerEnd, data }: EdgeProps) {
  if (!markerEnd) return <BaseEdge id={id} path={`M${x} ${y} L${targetX} ${targetY}`} />;
  const dx = targetX - x;
  const dy = targetY - y;
  // bow upward: words hang under a mark and would hide an arrow that comes from below
  const bow = dx < 0 ? 0.3 : -0.3;
  const cx = x + dx / 2 - dy * bow;
  const cy = y + dy / 2 + dx * bow - 40;
  const last = Math.hypot(targetX - cx, targetY - cy) || 1;
  const stop = Math.min(0.9, (Number(data?.stop) || 0) / last);
  return <BaseEdge id={id} path={`M${x} ${y} Q${cx} ${cy} ${targetX - (targetX - cx) * stop} ${targetY - (targetY - cy) * stop}`} markerEnd={markerEnd} />;
}

const EvNodeView = memo(function EvNodeView({ data }: NodeProps<Node<EvData>>) {
  const { node: n, name, dim, onToggle } = data;
  const row = n.rows[0];
  const st = n.kind === 'finding' ? drawnAs(row) : undefined;
  const loc = st && row.location ? locationInfo(row.location) : undefined;
  return (
    <div
      data-kind={n.kind}
      data-location={n.loc}
      data-state={st}
      data-severity={st && row.severity}
      data-quiet={n.kind === 'asset' && !n.rows.length ? '' : undefined}
      title={`${n.kind === 'weakness' && name ? `${n.label} ${name}` : n.label}\n${n.sub}`}
      className={cn('ev-node', dim && 'ev-dim')}
      style={{ width: n.w, height: n.h }}
    >
      {n.kind !== 'project' && <Handle type="target" position={Position.Left} isConnectable={false} />}
      {n.folds && (
        <button
          type="button"
          className="ev-fold nodrag nopan"
          aria-expanded={!n.collapsed}
          aria-label={`${n.collapsed ? 'Expand' : 'Collapse'} ${n.label}`}
          onClick={(e) => (e.stopPropagation(), onToggle(n))}
          onKeyDown={(e) => e.stopPropagation()}
        >
          {n.collapsed ? <ChevronRight aria-hidden /> : <ChevronDown aria-hidden />}
        </button>
      )}
      {n.kind === 'project' && (
        <span className="min-w-0 flex-1">
          <span className="ev-title block truncate">{n.label}</span>
          <span className="ev-meta block truncate">{n.sub}</span>
        </span>
      )}
      {n.kind === 'asset' && (
        <>
          {n.methods?.map((m) => (
            <span key={m} className="ev-method" data-method={m}>
              {m}
            </span>
          ))}
          <span className="ev-path">{n.label}</span>
        </>
      )}
      {(n.kind === 'project' || n.kind === 'asset') &&
        (n.rows.length ? (
          <span className="ev-count" data-heat={heat(n.rows)} aria-label={plural(n.rows.length, 'finding')}>
            {n.rows.length}
          </span>
        ) : (
          n.collapsed && <span className="ev-meta">{n.quiet}</span>
        ))}
      {st && (
        <>
          <span className="ev-title line-clamp-2">{n.label}</span>
          <span className="ev-meta flex items-center gap-2.5">
            {/* refuted is good news here: quiet, not the alarm tone lists use */}
            {st === 'refuted' ? <span>{row.status ?? st}</span> : <StateWord tone={STATE_TONE[st]}>{st}</StateWord>}
            {row.severity && <span className="ev-sev">{row.severity}</span>}
            {weaknessOf(row) && <span className="mono">{weaknessOf(row)}</span>}
            {loc && <span className="mono ml-auto truncate">{loc.kind === 'Source' && loc.line ? `${loc.label}:${loc.line}` : loc.label}</span>}
          </span>
        </>
      )}
      {(n.kind === 'weakness' || n.kind === 'fix') && (
        <>
          <span className="ev-meta flex gap-2.5">
            <span className="ev-ink">{n.kind === 'weakness' ? n.label : 'Shared fix'}</span>
            <span className="ml-auto">{plural(n.rows.length, 'finding')}</span>
          </span>
          <span className="ev-title truncate">{n.kind === 'fix' ? n.label : (name ?? 'Weakness')}</span>
        </>
      )}
      {(n.kind === 'project' || n.kind === 'asset') && <Handle id="tree" type="source" position={Position.Bottom} isConnectable={false} style={{ left: 10 }} />}
      {n.kind !== 'weakness' && n.kind !== 'fix' && <Handle id="out" type="source" position={Position.Right} isConnectable={false} />}
      {/* chains meet a finding above and below its weakness line, never on it */}
      {st && <Handle id="chain-in" type="target" position={Position.Right} isConnectable={false} style={{ top: '24%' }} />}
      {st && <Handle id="chain-out" type="source" position={Position.Right} isConnectable={false} style={{ top: '76%' }} />}
    </div>
  );
});

/** Down the parent's left edge and across to the child, like a file tree. */
function TreeEdge({ id, sourceX: x, sourceY, targetX, targetY }: EdgeProps) {
  return <BaseEdge id={id} path={`M${x} ${sourceY} V${targetY - 5} Q${x} ${targetY} ${x + 5} ${targetY} H${targetX}`} />;
}

/** Out of a finding's right side and back into another's, with the word that joins them. */
function ChainEdge({ id, sourceX, sourceY, targetX, targetY, markerEnd, label }: EdgeProps) {
  const bow = Math.min(70 + Math.abs(targetY - sourceY) * 0.2, 130);
  return <BaseEdge id={id} path={`M${sourceX} ${sourceY} C${sourceX + bow} ${sourceY}, ${targetX + bow} ${targetY}, ${targetX} ${targetY}`} markerEnd={markerEnd} label={label} labelX={sourceX + 62} labelY={sourceY + 15} labelBgPadding={[4, 2]} labelBgBorderRadius={3} />;
}

const NODE_TYPES = { ev: EvNodeView, net: NetNodeView };
const EDGE_TYPES = { tree: TreeEdge, chain: ChainEdge, net: NetEdge };

export function EvidenceGraph(props: EvidenceGraphProps) {
  // a new set of findings: fresh filters, folds, pick and view
  return (
    <ReactFlowProvider key={props.board ?? datasetKey(props.rows)}>
      <Board {...props} />
    </ReactFlowProvider>
  );
}

function Board({ rows, surface, onSelect, onClear, board, compact }: EvidenceGraphProps) {
  const phone = useIsMobile();
  const [view, setView] = useState<View>(phone && !compact ? 'list' : 'map');
  const [state, setState] = useState<StateFilter>('all');
  const [query, setQuery] = useState('');
  const [hideQuiet, setHideQuiet] = useState(false);
  // folds the owner set; the rest open the way the model says
  const [folds, setFolds] = useState<Map<string, boolean>>(new Map());
  const [picked, setPicked] = useState<string>();

  const filtering = state !== 'all' || !!query.trim();
  const shown = useMemo(() => filterRows(rows, state, query), [rows, state, query]);
  const graph = useMemo(
    // a filter is about findings: places it says nothing about would drown the matches
    () => buildGraph(shown, { surface: filtering ? [] : surface, hideQuiet, folded: (id, opens) => folds.get(id) ?? opens }),
    [shown, surface, filtering, hideQuiet, folds],
  );
  const drawn = useMemo(() => {
    if (view !== 'map') return graph;
    if (!compact) return layoutNetwork(graph, phone);
    // a look at it: places and findings, large enough to read
    const nodes = graph.nodes.filter((n) => n.kind !== 'weakness' && n.kind !== 'fix');
    const kept = new Set(nodes.map((n) => n.id));
    return layoutNetwork({ ...graph, nodes, edges: graph.edges.filter((e) => kept.has(e.from) && kept.has(e.to)) }, phone, !phone);
  }, [graph, view, phone, compact]);
  const pick = graph.nodes.find((n) => n.id === picked);
  const chains = useMemo(() => chainsOf(shown), [shown]);

  // the network keeps its project and folds the places round it; the tree folds to one line per project
  const foldAll = (to: boolean) => setFolds(new Map(graph.nodes.filter((n) => n.folds && (!to || (n.kind === 'project') !== (view === 'map'))).map((n) => [n.id, to])));
  const activate = (n: EvNode) => {
    setPicked(n.id);
    if (n.kind === 'finding') onSelect(n.rows[0]);
    else onClear?.();
  };
  const clear = () => {
    setPicked(undefined);
    onClear?.();
  };

  if (!rows.length && !surface?.length)
    return (
      <EmptyState wave={false} className="mt-2">
        {board ? 'Nothing to map yet. A hunt adds its endpoints when recon ends, and its findings as it records them.' : 'Nothing to map for this hunt yet. It adds its endpoints when recon ends, and its findings as it records them.'}
      </EmptyState>
    );

  const asked = board && JSON.stringify([state, query, hideQuiet, [...folds]]);
  const map = <MapView key={view} net={view === 'map'} asked={asked} compact={compact} graph={drawn} picked={pick?.id} onActivate={activate} onToggle={(n) => setFolds((f) => new Map(f).set(n.id, !n.collapsed))} onClear={clear} />;
  if (compact) return map;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2" onKeyDown={(e) => e.key === 'Escape' && clear()}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <FilterLinks label="Filter by state" value={state} onChange={setState} options={[{ value: 'all' as StateFilter, label: 'All', count: rows.length }, ...STATES.map((s) => ({ value: s as StateFilter, label: s[0].toUpperCase() + s.slice(1), count: rows.filter((r) => stateOf(r) === s).length }))]} />
        <div className="ml-auto flex min-w-0 flex-[1_1_230px] items-center justify-end gap-2 phone:basis-full">
          <div className="min-w-28 max-w-56 flex-1 phone:max-w-none">
            <Input size="sm" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter by words" aria-label="Filter the map by words" />
          </div>
          <Segmented<View> size="sm" label="View" value={view} onChange={setView} options={[{ value: 'map', label: 'Map' }, { value: 'paths', label: 'Paths' }, { value: 'list', label: 'List' }]} />
        </div>
      </div>

      {shown.length === 0 && (filtering || view === 'list') ? (
        <p className="m-0 text-[13px] text-fg-3 phone:text-[14px]">
          {filtering ? 'Nothing matches these filters. ' : 'No findings recorded here yet. The map has the endpoints. '}
          {filtering && (
            <button type="button" className="link" onClick={() => (setState('all'), setQuery(''))}>
              Clear them
            </button>
          )}
        </p>
      ) : view !== 'list' ? (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-fg-3 phone:text-[14px]">
            <MetaLine
              parts={[
                graph.places > 0 && plural(graph.places, 'endpoint or file', 'endpoints and files'),
                graph.quiet > 0 && `${graph.quiet} with no finding`,
                plural(graph.drawn, 'finding'),
                chains.length > 0 && <span className="text-signal">{plural(chains.length, 'chain')} to test</span>,
              ]}
              className="phone:flex phone:flex-wrap"
            />
            <span className="ml-auto flex flex-wrap items-center gap-1">
              {graph.quiet > 0 && <Checkbox className="mr-2" checked={hideQuiet} onChange={setHideQuiet} label="Only places with findings" />}
              <Button size="sm" variant="quiet" onClick={() => foldAll(false)}>Expand all</Button>
              <Button size="sm" variant="quiet" onClick={() => foldAll(true)}>Collapse all</Button>
            </span>
          </div>
          {map}
          {view === 'map' && <Legend chains={chains.length > 0} quiet={graph.quiet > 0} />}
          {pick && <Linked key={pick.id} node={pick} chains={chains} onSelect={onSelect} onList={() => setView('list')} onClear={clear} />}
          {graph.omitted > 0 && (
            <Notice action={{ label: 'Open the list', onClick: () => setView('list') }}>
              <span role="status">
                The map draws the newest {DRAW_LIMIT} findings; {graph.omitted} more match. Narrow the filters, fold projects, or use the list.
              </span>
            </Notice>
          )}
        </>
      ) : (
        <ListView rows={shown} onSelect={onSelect} />
      )}
    </div>
  );
}

/** What the marks mean, in the words the rest of the desk uses. */
function Legend({ chains, quiet }: { chains: boolean; quiet: boolean }) {
  const key = (mark: string, words: string) => (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn('net-key', mark)} aria-hidden />
      {words}
    </span>
  );
  return (
    <p aria-label="What the marks mean" className="m-0 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-fg-3 phone:text-[13px]">
      {key('is-high', 'High')}
      {key('is-medium', 'Medium')}
      {key('is-low', 'Low')}
      {key('is-ring', 'Ring: not confirmed yet')}
      {key('is-place', 'Endpoint or file')}
      {quiet && key('is-quiet', 'No finding yet')}
      {key('is-weakness', 'Weakness')}
      {chains && key('is-chain', 'Chain to test')}
    </p>
  );
}

function MapView({ net, asked, compact, graph, picked: chosen, onActivate, onToggle, onClear }: { net: boolean; /** The filters and folds asked for, on a board that takes new rows: what changes without them is news. */ asked?: string; compact?: boolean; graph: EvGraph; picked?: string; onActivate: (n: EvNode) => void; onToggle: (n: EvNode) => void; onClear: () => void }) {
  const flow = useReactFlow();
  const names = useWeaknesses()?.byId;
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<string>();
  // marks the owner dragged, until the map is drawn anew
  const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>({});
  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  // pointing at a mark previews what picking it lights
  const picked = chosen ?? (hover && byId.has(hover) ? hover : undefined);
  const lit = useMemo(() => related(graph, picked), [graph, picked]);
  const nodes: Node<EvData>[] = useMemo(
    () =>
      graph.nodes.map((n) => ({
        id: n.id,
        type: net ? 'net' : 'ev',
        position: moved[n.id] ?? { x: n.x, y: n.y },
        initialWidth: n.w,
        initialHeight: n.h,
        // without it React Flow drops a node's line ends each time the nodes are built again, and may not find them back
        measured: { width: n.w, height: n.h },
        draggable: net,
        connectable: false,
        selected: n.id === chosen,
        className: 'rounded-[var(--r-2)]',
        ariaLabel: `${KIND_WORD[n.kind]}: ${[...(n.methods ?? []), n.kind === 'asset' ? n.sub : n.label].join(' ')}. ${n.kind === 'asset' ? (n.rows.length ? plural(n.rows.length, 'finding') : 'No finding') : n.sub}${n.collapsed ? ', collapsed' : ''}`,
        data: { node: n, name: n.kind === 'weakness' ? names?.get(Number(n.label.slice(4)))?.name : undefined, dim: !!picked && !lit.has(n.id), onToggle },
      })),
    [net, graph, moved, lit, picked, chosen, names, onToggle],
  );
  const edges: Edge[] = useMemo(
    () =>
      graph.edges.map((e) => {
        const on = lit.has(e.from) && lit.has(e.to);
        const row = e.kind === 'on' ? byId.get(e.to)!.rows[0] : undefined;
        return {
          id: e.id, source: e.from, target: e.to, focusable: false, selectable: false,
          ...(net
            ? { type: 'net', data: { stop: markOf(byId.get(e.to)!) / 2 + 4 } }
            : { type: e.kind === 'has' ? 'tree' : e.kind === 'chain' ? 'chain' : 'default', sourceHandle: e.kind === 'has' ? 'tree' : e.kind === 'chain' ? 'chain-out' : 'out', targetHandle: e.kind === 'chain' ? 'chain-in' : null }),
          label: e.label,
          markerEnd: e.kind === 'chain' ? { type: MarkerType.ArrowClosed, color: 'var(--signal)', width: 14, height: 14 } : undefined,
          zIndex: e.kind === 'chain' && !net ? 1 : 0,
          className: cn(`ev-${e.kind}`, row && !spent(row) && row.severity && `ev-${row.severity}`, picked && (on ? 'ev-live' : 'ev-dim')),
        };
      }),
    [net, graph, byId, lit, picked],
  );
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);

  const home = () => {
    const { w, h } = graph.bounds;
    if (net) {
      // whole when its words stay readable, else where the worst findings are, else around the project
      setMoved({});
      const zoom = Math.max(0.55, Math.min(1.1, (width - 32) / w, (height - 32) / h));
      const at = zoom > 0.55 ? undefined : (busiest(graph.nodes, width / zoom, height / zoom) ?? graph.nodes.find((n) => n.kind === 'project'));
      const [cx, cy] = at ? [at.x + at.w / 2, at.y + at.h / 2] : [w / 2, h / 2];
      return void flow.setViewport({ x: width / 2 - cx * zoom, y: height / 2 - cy * zoom, zoom });
    }
    // a big tree would open unreadable: start at the top left, readable, instead
    const zoom = Math.max(0.63, Math.min(1.1, (width - 40) / w, Math.max(0.8, (height - 40) / h)));
    void flow.setViewport({ x: Math.max(20, (width - w * zoom) / 2), y: Math.max(20, (height - h * zoom) / 2), zoom });
  };
  // go home when what is drawn changes (filters, folds); when only the room changes, keep the picked node in sight
  const shape = graph.nodes.map((n) => n.id).join('\n');
  const drawnShape = useRef('');
  const drawnFor = useRef<string>(undefined);
  const drawnAt = useRef(byId);
  useEffect(() => {
    const id = chosen ?? graph.nodes[0]?.id;
    const from = moved[id] ?? drawnAt.current.get(id);
    const to = moved[id] ?? byId.get(id);
    drawnAt.current = byId;
    if (asked !== undefined && drawnFor.current === asked && drawnShape.current !== shape) {
      // news from a running hunt: the picked mark, or the project, stays where it is on screen
      drawnShape.current = shape;
      const v = flow.getViewport();
      if (from && to) void flow.setViewport({ x: v.x + (from.x - to.x) * v.zoom, y: v.y + (from.y - to.y) * v.zoom, zoom: v.zoom });
      return;
    }
    const t = setTimeout(() => {
      const at = chosen && drawnShape.current === shape ? byId.get(chosen) : undefined;
      drawnShape.current = shape;
      drawnFor.current = asked;
      if (at) {
        const { x, y } = moved[at.id] ?? at;
        void flow.setCenter(x + at.w / 2, y + at.h / 2, { zoom: flow.getZoom(), duration: 180 });
      } else home();
    }, 60);
    return () => clearTimeout(t);
  }, [shape, width, height]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={box} role="region" aria-label="Attack map" aria-describedby="cv-evidence-map-help" className={cn('ev-canvas relative overflow-hidden rounded-[var(--r-2)] border border-rule', compact && 'ev-compact')}>
      <p id="cv-evidence-map-help" className="sr-only">
        Each project's endpoints and files, the findings on them, and the weaknesses and fixes they share. A chain joins two findings when one gives what the other needs; it is not proven. Tab to a node and press Enter to pick it; a finding opens its evidence. Escape clears the pick. The List view has the same findings.
      </p>
      <ReactFlow
        className="ev-map"
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        nodesDraggable={net}
        nodeDragThreshold={4}
        onNodesChange={(changes) => {
          for (const c of changes) if (c.type === 'position' && c.position) setMoved((m) => ({ ...m, [c.id]: c.position! }));
        }}
        onNodeMouseEnter={net ? (_, n) => setHover(n.id) : undefined}
        onNodeMouseLeave={net ? () => setHover(undefined) : undefined}
        nodesConnectable={false}
        elementsSelectable
        onlyRenderVisibleElements={nodes.length > 200}
        minZoom={Math.min(0.15, Math.max(1, width - 40) / Math.max(1, graph.bounds.w), Math.max(1, height - 40) / Math.max(1, graph.bounds.h))}
        maxZoom={1.8}
        defaultViewport={{ x: 20, y: 20, zoom: 0.9 }}
        proOptions={{ hideAttribution: true }}
        deleteKeyCode={null}
        onNodeClick={(_, n) => {
          const ev = byId.get(n.id);
          if (ev) onActivate(ev);
        }}
        onPaneClick={onClear}
        onKeyDown={(e) => {
          const id = (e.target as HTMLElement).closest('.react-flow__node')?.getAttribute('data-id');
          const ev = id ? byId.get(id) : undefined;
          if (ev && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            onActivate(ev);
          }
        }}
      >
        {/* only once the map is much taller than its frame: on a small one it hides nodes and says nothing */}
        {graph.bounds.h > 2 * height && <MiniMap<Node<EvData>>
          pannable zoomable position="bottom-left" style={{ width: 136, height: 84 }}
          bgColor="var(--bg-raise)" maskColor="var(--scrim)" maskStrokeColor="var(--edge)" maskStrokeWidth={1}
          nodeColor={(n) => (n.selected ? 'var(--signal)' : { project: 'var(--fg-2)', asset: 'var(--fg-4)', finding: { hot: 'var(--fault)', warm: 'var(--warn)', '': 'var(--fg-4)' }[heat(n.data.node.rows) ?? ''], weakness: 'var(--syn-kw)', fix: 'var(--ok)' }[n.data.node.kind])}
        />}
      </ReactFlow>
      <MapControls box={box} home={home} onFit={() => void flow.fitView({ padding: 0.06, maxZoom: 1.1, duration: 180 })} />
    </div>
  );
}

/** Under the map: the picked node in full and the findings it stands for, each one opening its evidence. */
function Linked({ node, chains, onSelect, onList, onClear }: { node: EvNode; chains: Chain[]; onSelect: (r: ReviewRow) => void; onList: () => void; onClear: () => void }) {
  const weakness = useWeaknesses()?.byId.get(node.kind === 'weakness' ? Number(node.label.slice(4)) : -1);
  const finding = node.kind === 'finding';
  const row = node.rows[0];
  const list = finding ? [] : node.rows.slice(0, PANEL_MAX);
  const links = finding ? chains.filter((c) => c.from === row || c.to === row) : [];
  return (
    <section aria-label={`Picked ${KIND_WORD[node.kind].toLowerCase()}`} className="@container min-w-0">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1" aria-live="polite">
          <MetaLine parts={[node.loc ?? KIND_WORD[node.kind], node.methods?.join(' '), stateWords(node.rows), finding && clean(row.sessionTitle), node.kind === 'project' && node.sub]} className="text-[12px] text-fg-2 phone:text-[13px]" />
          <p className={cn('scroll-y m-0 max-h-16 text-[14px] text-fg [overflow-wrap:anywhere]', (finding || node.kind === 'asset') && 'mono')}>
            {finding ? clean(row.entry || row.location, 2000) || 'No location recorded' : node.kind === 'asset' ? node.sub : node.kind === 'weakness' ? `${node.label} ${weakness?.name ?? ''}` : node.label}
          </p>
          {node.kind === 'asset' && !node.rows.length && <p className="m-0 mt-1 text-[13px] text-fg-3 phone:text-[14px]">No finding recorded here. That does not mean it was tested or is safe.</p>}
        </div>
        {(list.length > 0 || links.length > 0) && (
          <ul className="rows scroll-y order-last max-h-32 w-full @xl:order-none @xl:w-[46%]" aria-label={finding ? 'Chains to test' : 'Findings here'}>
            {list.map((r, i) => (
              <li key={`${r.sessionId}\u0000${r.id}\u0000${i}`}>
                <RowButton row={r} onSelect={onSelect} />
              </li>
            ))}
            {links.map((c, i) => {
              const other = c.from === row ? c.to : c.from;
              const title = clean(other.title, 200) || 'Untitled finding';
              return (
                <li key={i}>
                  <ListRow title={title} meta={c.from === row ? `This gives ${clean(c.word)}, which it needs` : `It gives ${clean(c.word)}, which this needs`} state="to test" stateTone="signal" onClick={() => onSelect(other)} aria-label={`Open evidence: ${title}, chain to test`} />
                </li>
              );
            })}
          </ul>
        )}
        <Button size="sm" variant="quiet" onClick={onClear}>Clear selection</Button>
      </div>
      {!finding && node.rows.length > list.length && <TextAction label={`${node.rows.length - list.length} more in the list`} onClick={onList} className="mt-2 inline-block" />}
    </section>
  );
}

function RowButton({ row, onSelect }: { row: ReviewRow; onSelect: (r: ReviewRow) => void }) {
  const st = stateOf(row);
  const title = clean(row.title, 200) || 'Untitled finding';
  const fix = clean(row.fix, 160);
  const where = clean(row.entry || row.location, 160);
  return <ListRow title={title} meta={<MetaLine parts={[row.severity, weaknessOf(row), where && <span className="mono truncate">{where}</span>, clean(row.sessionTitle, 80), fix && `fix: ${fix}`]} />} state={st} stateTone={STATE_TONE[st]} onClick={() => onSelect(row)} aria-label={`Open evidence: ${title}, ${st}`} />;
}

/** The same records as nested lists: project, location, findings; then the shared remediation. Screen readers and phones start here. */
function ListView({ rows, onSelect }: EvidenceGraphProps) {
  const [limit, setLimit] = useState(LIST_STEP);
  const groups = useMemo(() => groupRows(rows), [rows]);
  const fixes = useMemo(() => [...sharedFixes(rows)], [rows]);
  let left = limit;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      {groups.map((p) => {
        if (left <= 0) return null;
        return (
          <section key={p.id} aria-label={`Project ${p.label}`}>
            <SectionHeading as="h3" count={[...p.assets.values()].reduce((s, a) => s + a.items.length, 0)}>
              {p.label}
            </SectionHeading>
            <p className="m-0 mt-0.5 text-[12px] text-fg-3 [overflow-wrap:anywhere] phone:text-[13px]">{p.sub}</p>
            {[...p.assets.values()].map((a) => {
              if (left <= 0) return null;
              const items = a.items.slice(0, left);
              left -= items.length;
              return (
                <div key={a.id} className="mt-3">
                  <h4 className={cn('m-0 text-[12px] font-medium text-fg-2 [overflow-wrap:anywhere] phone:text-[13px]', a.label && 'mono')}>{a.label ? `Location: ${clean(items[0].row.location, 2000)}` : 'No location recorded'}</h4>
                  <ul className="rows mt-1">
                    {items.map((it) => (
                      <li key={it.id}>
                        <RowButton row={it.row} onSelect={onSelect} />
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </section>
        );
      })}
      {rows.length > limit && (
        <div>
          <Button size="sm" variant="outline" onClick={() => setLimit((n) => n + LIST_STEP)}>
            Show {Math.min(LIST_STEP, rows.length - limit)} more of {rows.length - limit}
          </Button>
        </div>
      )}
      {fixes.length > 0 && (
        <section aria-label="Shared remediation">
          <SectionHeading as="h3" count={fixes.length}>
            Shared remediation
          </SectionHeading>
          <p className="m-0 mt-0.5 text-[12px] text-fg-3 phone:text-[13px]">Fix text that more than one finding records word for word. Not a claim that the findings are related.</p>
          {fixes.map(([text, rs]) => (
            <div key={text} className="mt-3">
              <h4 className="m-0 text-[13px] font-medium text-fg [overflow-wrap:anywhere] phone:text-[14px]">{text}</h4>
              <ul className="rows mt-1">
                {rs.slice(0, PANEL_MAX).map((r, i) => (
                  <li key={`${r.sessionId}\u0000${r.id}\u0000${i}`}>
                    <RowButton row={r} onSelect={onSelect} />
                  </li>
                ))}
              </ul>
              {rs.length > PANEL_MAX && <p className="m-0 mt-1 text-[12px] text-fg-3">{rs.length - PANEL_MAX} more findings record this fix.</p>}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
