/**
 * The evidence map: documented review records as a relationship view, on
 * React Flow like the workflow canvas. Projects (device and folder), the
 * locations the findings were recorded at, the findings, and remediation
 * text that several findings record word for word (graphModel.ts). Nothing
 * is inferred: no attack paths, no links from similar words, no calls out.
 *
 * Pinch, wheel or the buttons zoom, drag pans, Reset fits. Tab reaches the
 * nodes, Enter picks one: a finding opens its evidence (onSelect), any node
 * lights its wires and lists its findings under the map. Projects fold. The
 * List view says the same as plain nested lists and opens first on a phone.
 * A new set of rows opens fresh; an edit to the same rows keeps the view.
 */
import '@xyflow/react/dist/base.css';
import './evidence-graph.css';
import { memo, useEffect, useMemo, useState } from 'react';
import { Handle, MiniMap, Position, ReactFlow, ReactFlowProvider, useReactFlow, useStore, type Edge, type Node, type NodeProps } from '@xyflow/react';
import type { ReviewRow } from '@conclave/core/client';
import { cn } from '@/lib/text';
import { useIsMobile } from '@/lib/hooks';
import { Button } from '@/components/ui/Button';
import { Input, Segmented } from '@/components/ui/Field';
import { ListRow, MetaLine, StateWord } from '@/components/ui/List';
import { Notice, SectionHeading, TextAction } from '@/components/ui/Section';
import { FilterLinks } from '@/components/ui/Tags';
import { EmptyState } from '@/components/ui/EmptyState';
import { COLLAPSE_AT, DRAW_LIMIT, NODE_H, NODE_W, STATES, STATE_TONE, buildGraph, clean, datasetKey, filterRows, groupRows, locationInfo, weaknessTag, neighbours, sharedFixes, stateOf, stateWords, type EvKind, type EvNode, type StateFilter } from './graphModel';

export interface EvidenceGraphProps {
  rows: ReviewRow[];
  onSelect: (row: ReviewRow) => void;
}

type View = 'map' | 'list';
const KIND_WORD: Record<EvKind, string> = { project: 'Project', asset: 'Location', finding: 'Finding', fix: 'Remediation' };
/** Rows listed under a picked node, and per step of the list view. */
const PANEL_MAX = 50;
const LIST_STEP = 100;

interface EvData extends Record<string, unknown> {
  node: EvNode;
  lit: boolean;
  dim: boolean;
  onToggle: (id: string) => void;
  outgoing: boolean;
}

const EvNodeView = memo(function EvNodeView({ data }: NodeProps<Node<EvData>>) {
  const { node: n, lit, dim, onToggle } = data;
  const row = n.rows[0];
  const st = n.kind === 'finding' ? stateOf(row) : undefined;
  const tag = st && weaknessTag(row.title);
  const loc = n.kind === 'asset' ? locationInfo(row.location) : undefined;
  const count = `${n.rows.length} ${n.rows.length === 1 ? 'finding' : 'findings'}`;
  return (
    <div
      data-kind={n.kind}
      data-location={loc?.kind}
      title={`${n.label}\n${n.sub}`}
      className={cn('ev-node', lit && 'ev-related', dim && 'opacity-40')}
      style={{ width: NODE_W, height: NODE_H }}
    >
      {n.kind !== 'project' && <Handle type="target" position={Position.Left} isConnectable={false} />}
      <div className="ev-caption">
        {loc ? (
          <>
            {loc.method && <span className="mono">{loc.method}</span>}
            {loc.kind}
            {loc.line && <span className="num ml-auto">Line {loc.line}</span>}
          </>
        ) : st ? (
          <>
            <span className="truncate">{tag || 'Finding'}</span>
            <span className="ml-auto text-fg-2">Review: <StateWord tone={STATE_TONE[st]}>{st}</StateWord></span>
          </>
        ) : n.kind === 'fix' ? (
          <>Shared fix <span className="ml-auto">{count}</span></>
        ) : (
          <>Project <span className="text-fg-2">{count}</span></>
        )}
        {n.kind === 'project' && (
          <button
            type="button"
            className="nodrag nopan link ml-auto shrink-0 px-1 text-fg-2"
            aria-expanded={!n.collapsed}
            aria-label={`${n.collapsed ? 'Expand' : 'Collapse'} ${n.label}, ${n.rows.length} ${n.rows.length === 1 ? 'finding' : 'findings'}`}
            onClick={(e) => (e.stopPropagation(), onToggle(n.id))}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {n.collapsed ? `Show ${n.rows.length}` : 'Hide'}
          </button>
        )}
      </div>
      <span className={cn('ev-title', loc && 'mono', n.kind === 'project' ? 'truncate' : 'line-clamp-2')}>{loc?.label || n.label}</span>
      {n.kind === 'project' && <span className="truncate text-[13px] text-fg-2">{clean(row.device, 200) || 'No device recorded'}</span>}
      <Handle type="source" position={Position.Right} isConnectable={false} className={data.outgoing ? undefined : 'invisible'} />
    </div>
  );
});

const NODE_TYPES = { ev: EvNodeView };

export function EvidenceGraph({ rows, onSelect }: EvidenceGraphProps) {
  // a new set of findings: fresh filters, folds, pick and view
  return (
    <ReactFlowProvider key={datasetKey(rows)}>
      <Board rows={Array.isArray(rows) ? rows : []} onSelect={onSelect} />
    </ReactFlowProvider>
  );
}

function Board({ rows, onSelect }: EvidenceGraphProps) {
  const phone = useIsMobile();
  const [view, setView] = useState<View>(phone ? 'list' : 'map');
  const [state, setState] = useState<StateFilter>('all');
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(() => (rows.length > COLLAPSE_AT ? new Set(groupRows(rows).map((p) => p.id)) : new Set()));
  const [picked, setPicked] = useState<string>();

  const shown = useMemo(() => filterRows(rows, state, query), [rows, state, query]);
  const graph = useMemo(() => buildGraph(shown, collapsed), [shown, collapsed]);
  const pick = graph.nodes.find((n) => n.id === picked);
  const lit = useMemo(() => neighbours(graph, pick?.id), [graph, pick?.id]);
  const projectIds = useMemo(() => graph.nodes.filter((n) => n.kind === 'project').map((n) => n.id), [graph]);

  const toggle = (id: string) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const activate = (n: EvNode) => {
    setPicked(n.id);
    if (n.kind === 'finding') onSelect(n.rows[0]);
  };

  if (!rows.length)
    return (
      <EmptyState wave={false} className="mt-2">
        No documented review records to map yet. Findings show here once a review records them.
      </EmptyState>
    );

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2" onKeyDown={(e) => e.key === 'Escape' && setPicked(undefined)}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <FilterLinks label="Filter by state" value={state} onChange={setState} options={[{ value: 'all' as StateFilter, label: 'All', count: rows.length }, ...STATES.map((s) => ({ value: s as StateFilter, label: s[0].toUpperCase() + s.slice(1), count: rows.filter((r) => stateOf(r) === s).length }))]} />
        <div className="ml-auto flex min-w-0 flex-[1_1_230px] items-center justify-end gap-2 phone:basis-full">
          <div className="min-w-28 max-w-56 flex-1 phone:max-w-none">
            <Input size="sm" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter by words" aria-label="Filter the map by words" />
          </div>
          <Segmented<View> size="sm" label="View" value={view} onChange={setView} options={[{ value: 'map', label: 'Map' }, { value: 'list', label: 'List' }]} />
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="m-0 text-[13px] text-fg-3 phone:text-[14px]">
          Nothing matches these filters.{' '}
          <button type="button" className="link" onClick={() => (setState('all'), setQuery(''))}>
            Clear them
          </button>
        </p>
      ) : view === 'map' ? (
        <>
          <MapView graph={graph} lit={lit} picked={pick?.id} onActivate={activate} onToggle={toggle} onClear={() => setPicked(undefined)} onExpandAll={() => setCollapsed(new Set())} onCollapseAll={() => setCollapsed(new Set(projectIds))} />
          {pick && <Linked key={pick.id} node={pick} onSelect={onSelect} onList={() => setView('list')} onClear={() => setPicked(undefined)} />}
          {graph.omitted > 0 && (
            <Notice action={{ label: 'Open the list', onClick: () => setView('list') }}>
              <span role="status">
                The map draws the newest {DRAW_LIMIT} findings; {graph.omitted} more match. Narrow the filters, hide projects, or use the list.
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

function MapView({ graph, lit, picked, onActivate, onToggle, onClear, onExpandAll, onCollapseAll }: { graph: ReturnType<typeof buildGraph>; lit: Set<string>; picked?: string; onActivate: (n: EvNode) => void; onToggle: (id: string) => void; onClear: () => void; onExpandAll: () => void; onCollapseAll: () => void }) {
  const flow = useReactFlow();
  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  const outgoing = useMemo(() => new Set(graph.edges.map((e) => e.from)), [graph]);
  const nodes: Node<EvData>[] = useMemo(
    () =>
      graph.nodes.map((n) => ({
        id: n.id,
        type: 'ev',
        position: { x: n.x, y: n.y },
        initialWidth: NODE_W,
        initialHeight: NODE_H,
        draggable: false,
        connectable: false,
        selected: n.id === picked,
        className: 'rounded-[var(--r-2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal',
        ariaLabel: `${KIND_WORD[n.kind]}: ${n.label}. ${n.sub}${n.kind === 'project' && n.collapsed ? ', collapsed' : ''}`,
        data: { node: n, lit: lit.has(n.id), dim: !!picked && !lit.has(n.id), outgoing: outgoing.has(n.id), onToggle },
      })),
    [graph, lit, picked, outgoing, onToggle],
  );
  const edges: Edge[] = useMemo(() => graph.edges.map((e) => {
    const live = e.from === picked || e.to === picked;
    return {
      id: e.id, source: e.from, target: e.to, focusable: false, selectable: false,
      className: cn(byId.get(e.to)?.kind === 'fix' && 'ev-shared', live && 'ev-live', picked && !live && 'opacity-40'),
    };
  }), [graph, byId, picked]);
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  const zoomPercent = useStore((s) => Math.round(s.transform[2] * 100));
  const locations = graph.nodes.filter((n) => n.kind === 'asset').length;
  const fixes = graph.nodes.filter((n) => n.kind === 'fix').length;

  const fit = () => {
    // a big map would open unreadable: start at the top left, readable, instead
    const { w, h } = graph.bounds;
    const zoom = Math.max(0.63, Math.min(1.1, (width - 32) / w, Math.max(0.78, (height - 32) / h)));
    void flow.setViewport({ x: Math.max(16, (width - w * zoom) / 2), y: Math.max(16, (height - h * zoom) / 2), zoom });
  };
  // refit when what is drawn changes (filters, folds); a pick alone keeps the view
  const shape = graph.nodes.map((n) => n.id).join('\n');
  useEffect(() => {
    const t = setTimeout(() => fit(), 60);
    return () => clearTimeout(t);
  }, [shape, width, height]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <div className="flex flex-wrap items-center gap-1" role="toolbar" aria-label="Map controls">
        <Button size="sm" variant="outline" onClick={() => void flow.zoomOut({ duration: 150 })}>Zoom out</Button>
        <span className="num w-11 text-center text-[12px] text-fg-2">{zoomPercent}%</span>
        <Button size="sm" variant="outline" onClick={() => void flow.zoomIn({ duration: 150 })}>Zoom in</Button>
        <Button size="sm" variant="quiet" onClick={() => void flow.fitView({ padding: 0.06, maxZoom: 1.1 })}>Fit all</Button>
        <Button size="sm" variant="quiet" onClick={fit}>
          Reset view
        </Button>
        <span className="mx-1 h-4 w-px bg-rule phone:hidden" aria-hidden />
        <Button size="sm" variant="quiet" onClick={onExpandAll}>Expand all</Button>
        <Button size="sm" variant="quiet" onClick={onCollapseAll}>Collapse all</Button>
        <MetaLine className="ml-auto text-[12px] text-fg-2 phone:hidden" parts={[
          `${locations} ${locations === 1 ? 'location' : 'locations'}`,
          `${graph.drawn} ${graph.drawn === 1 ? 'finding' : 'findings'} drawn`,
          fixes > 0 && `${fixes} shared ${fixes === 1 ? 'fix' : 'fixes'}`,
        ]} />
      </div>
      <div role="region" aria-label="Evidence map" aria-describedby="cv-evidence-map-help" className="relative h-[clamp(360px,calc(100dvh-350px),760px)] overflow-hidden rounded-[var(--r-2)] border border-rule phone:h-[58vh]">
        <p id="cv-evidence-map-help" className="sr-only">
          Only recorded links are drawn: project, recorded location, finding, and remediation that several findings share word for word. Tab to a node and press Enter to pick it; a finding opens its evidence. Escape clears the pick. The List view has the same records.
        </p>
        <ReactFlow
          className="ev-map"
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable
          minZoom={Math.min(0.15, Math.max(1, height - 40) / graph.bounds.h)}
          maxZoom={1.8}
          defaultViewport={{ x: 16, y: 16, zoom: 0.9 }}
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
          <MiniMap<Node<EvData>>
            pannable zoomable position="bottom-left" style={{ width: 136, height: 76 }}
            bgColor="var(--bg-raise)" maskColor="var(--scrim)" maskStrokeColor="var(--edge)" maskStrokeWidth={1}
            nodeColor={(n) => n.selected ? 'var(--signal)' : { project: 'var(--warn)', asset: 'var(--syn-type)', finding: 'var(--fg-2)', fix: 'var(--ok)' }[n.data.node.kind]}
          />
        </ReactFlow>
      </div>
    </div>
  );
}

/** Under the map: the picked node in full and the findings it stands for, each one opening its evidence. */
function Linked({ node, onSelect, onList, onClear }: { node: EvNode; onSelect: (r: ReviewRow) => void; onList: () => void; onClear: () => void }) {
  const finding = node.kind === 'finding';
  const list = finding ? [] : node.rows.slice(0, PANEL_MAX);
  const row = node.rows[0];
  const location = clean(row.location, 2000);
  return (
    <section aria-label={`Picked ${KIND_WORD[node.kind].toLowerCase()}`} className="@container min-w-0">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1" aria-live="polite">
          <MetaLine parts={[node.kind === 'asset' ? locationInfo(row.location).kind : KIND_WORD[node.kind], stateWords(node.rows), finding && clean(row.sessionTitle), node.kind === 'project' && node.sub]} className="text-[12px] text-fg-2" />
          <p className={cn('scroll-y m-0 max-h-16 text-[14px] text-fg [overflow-wrap:anywhere]', (finding || node.kind === 'asset') && 'mono')}>{finding || node.kind === 'asset' ? location || 'No location recorded' : node.label}</p>
        </div>
        {!finding && (
          <ul className="rows scroll-y order-last max-h-24 w-full @xl:order-none @xl:w-[42%]">
            {list.map((r, i) => (
              <li key={`${r.sessionId}\u0000${r.id}\u0000${i}`}>
                <RowButton row={r} onSelect={onSelect} />
              </li>
            ))}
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
  const fix = clean(row.fix, 160);
  return <ListRow title={clean(row.title, 200) || 'Untitled finding'} meta={<MetaLine parts={[clean(row.location, 160) && <span className="mono truncate">{clean(row.location, 160)}</span>, clean(row.sessionTitle, 80), fix && `fix: ${fix}`]} />} state={st} stateTone={STATE_TONE[st]} onClick={() => onSelect(row)} aria-label={`Open evidence: ${clean(row.title, 200) || 'Untitled finding'}, ${st}`} />;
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
