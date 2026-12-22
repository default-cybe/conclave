/**
 * The weakness catalogue as a map (ClassificationReference.tsx): each of
 * MITRE's weaknesses is a mark, grouped round its pillar and joined to its
 * parent. A filled mark is swept by a hunt class, a hollow one is not, and
 * the more CVEs MITRE cites for it the bigger it is. Places come from cwe.json.
 *
 * React Flow only pans and zooms here: the marks are one SVG, because a DOM
 * node for each of 957 is slow. Names appear as there is room for them.
 * Picking a mark lights the weaknesses above and below it and, dashed, those
 * that share a CVE with it. The pillar names are buttons; for one weakness by
 * keyboard, search lists the matches beside the map.
 */
import '@xyflow/react/dist/base.css';
import './weakness-map.css';
import { memo, useEffect, useMemo, useRef } from 'react';
import { getViewportForBounds, ReactFlow, ReactFlowProvider, useReactFlow, useStore, ViewportPortal } from '@xyflow/react';
import { cn } from '@/lib/text';
import { plural } from '@/lib/format';
import { useIsMobile } from '@/lib/hooks';
import { MapControls } from './MapControls';
import type { Weakness, Weaknesses } from './classification';

/** MITRE's pillar names are sentences: these are what they are about. */
const PILLARS: Record<number, string> = {
  284: 'Access control',
  435: 'Component interaction',
  664: 'Resource lifetime',
  682: 'Calculation',
  691: 'Control flow',
  693: 'Protection mechanisms',
  697: 'Comparison',
  703: 'Error handling',
  707: 'Input neutralization',
  710: 'Coding standards',
};
const NAME_MAX = 36;

/** A name short enough for the map: MITRE's, or what people call it when that is long. */
export function shortName(w: Weakness): string {
  const name = PILLARS[w.id] ?? (w.name.length > NAME_MAX ? w.terms.find((t) => !/[,/]/.test(t)) : undefined) ?? w.name;
  return name.length > NAME_MAX ? `${name.slice(0, NAME_MAX - 1).trimEnd()}…` : name;
}

/** The size scripts/cwe.ts left room for. */
export const markRadius = (w: Weakness) => (w.parents.length ? 9 + Math.min(9, Math.sqrt(w.cves.length) * 2) : 26);
const swept = (w: Weakness) => w.hunts.length > 0 && w.level !== 'Pillar';

/** What picking a weakness lights: every weakness above it, the ones right under it, and those MITRE cites for one of the same CVEs. */
export function linkedTo(all: Weaknesses, w: Weakness): { lines: Array<[number, number]>; shared: number[]; ids: Set<number> } {
  const ids = new Set([w.id]);
  const lines: Array<[number, number]> = [];
  const up = (id: number) => {
    for (const p of all.byId.get(id)!.parents) {
      lines.push([id, p]);
      if (!ids.has(p)) up((ids.add(p), p));
    }
  };
  up(w.id);
  for (const c of w.children) {
    lines.push([c, w.id]);
    ids.add(c);
  }
  const shared = [...new Set(w.cves.flatMap((c) => all.byCve.get(c)!))].filter((id) => !ids.has(id));
  for (const id of shared) ids.add(id);
  return { lines, shared, ids };
}

/** The names that fit at this zoom without covering each other, the first in the list first. Measured on screen. */
export function placeNames(list: Weakness[], zoom: number): Weakness[] {
  const taken: Array<[number, number, number, number]> = [];
  return list.filter((w) => {
    const half = shortName(w).length * 3.3 + 5;
    const top = (w.y + markRadius(w)) * zoom;
    const box: [number, number, number, number] = [w.x * zoom - half, top, w.x * zoom + half, top + 17];
    if (taken.some((t) => box[0] < t[2] && t[0] < box[2] && box[1] < t[3] && t[1] < box[3])) return false;
    taken.push(box);
    return true;
  });
}

interface Group {
  root: Weakness;
  list: Weakness[];
  /** The ring round its marks. */
  x: number;
  y: number;
  r: number;
}

/** Each pillar with the weaknesses drawn round it: a weakness with several parents is drawn under its first. */
export function groupsOf(all: Weaknesses): Group[] {
  const rootOf = (w: Weakness): number => (w.parents.length ? rootOf(all.byId.get(w.parents[0])!) : w.id);
  const lists = new Map<number, Weakness[]>(all.roots.map((id) => [id, []]));
  for (const w of all.byId.values()) lists.get(rootOf(w))!.push(w);
  return [...lists].map(([id, list]) => {
    const x = middle(list.map((w) => w.x));
    const y = middle(list.map((w) => w.y));
    return { root: all.byId.get(id)!, list, x, y, r: Math.max(...list.map((w) => Math.hypot(w.x - x, w.y - y) + markRadius(w))) + 12 };
  });
}

interface MapProps {
  all: Weaknesses;
  /** What a search or filter found; the rest dims. Absent when nothing is asked. */
  found?: Weakness[];
  picked?: Weakness;
  onPick: (id: number) => void;
  onClear: () => void;
}

/** The same map for a phone: the groups in centred rows, largest first, each with room for its name at the zoom a phone opens on. */
export function stacked(all: Weaknesses): Weaknesses {
  const ROW = 1900;
  const NAME = 120;
  // a letter is about 40 units wide there; 4 more for the count
  const cell = (g: Group) => Math.max(2 * g.r + 40, (shortName(g.root).length + 4) * 40);
  const wide = (row: Group[]) => row.reduce((n, g) => n + cell(g), 0);
  const rows: Group[][] = [];
  for (const g of groupsOf(all).sort((a, b) => b.r - a.r)) {
    const row = rows.at(-1);
    if (row && wide(row) + cell(g) <= ROW) row.push(g);
    else rows.push([g]);
  }
  const byId = new Map(all.byId);
  let top = 0;
  for (const row of rows) {
    const high = 2 * row[0].r;
    let left = -wide(row) / 2;
    for (const g of row) {
      const dx = left + cell(g) / 2 - g.x;
      const dy = top + NAME + high / 2 - g.y;
      for (const w of g.list) byId.set(w.id, { ...w, x: w.x + dx, y: w.y + dy });
      left += cell(g);
    }
    top += NAME + high;
  }
  return { ...all, byId };
}

export function WeaknessMap({ all: wide, found, picked, ...rest }: MapProps) {
  const phone = useIsMobile();
  const all = useMemo(() => (phone ? stacked(wide) : wide), [wide, phone]);
  // the caller's weaknesses, at the places drawn here
  const here = useMemo(() => found?.map((w) => all.byId.get(w.id)!), [all, found]);
  return (
    <ReactFlowProvider>
      <Board all={all} found={here} picked={picked && all.byId.get(picked.id)} {...rest} />
    </ReactFlowProvider>
  );
}

const Marks = memo(function Marks({ list, lit, picked }: { list: Weakness[]; lit?: ReadonlySet<number>; picked?: number }) {
  return list.map((w) => (
    <circle key={w.id} data-id={w.id} cx={w.x} cy={w.y} r={markRadius(w)} className={cn('wm-mark', swept(w) && 'is-swept', !w.parents.length && 'is-pillar', lit && !lit.has(w.id) && 'is-dim', w.id === picked && 'is-picked')}>
      <title>{`CWE-${w.id} ${w.name}\n${w.hunts.length ? `Hunt classes: ${w.hunts.join(', ')}` : 'No hunt class sweeps it'}\n${plural(w.cves.length, 'example CVE')}`}</title>
    </circle>
  ));
});

function Board({ all, found, picked, onPick, onClear }: MapProps) {
  const flow = useReactFlow();
  const box = useRef<HTMLDivElement>(null);
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  // names are placed again only every 15% of zoom, not on every wheel step
  const zoom = useStore((s) => 1.15 ** Math.round(Math.log(s.transform[2]) / Math.log(1.15)));
  const every = useMemo(() => [...all.byId.values()], [all]);
  const groups = useMemo(() => groupsOf(all), [all]);
  const tree = useMemo(() => every.filter((w) => w.parents.length).map((w) => line(w, all.byId.get(w.parents[0])!)).join(''), [all, every]);
  const link = useMemo(() => (picked ? linkedTo(all, picked) : undefined), [all, picked]);
  const lit = useMemo(() => link?.ids ?? (found && new Set(found.map((w) => w.id))), [link, found]);

  const names = useMemo(() => {
    const cited = (a: Weakness, b: Weakness) => b.cves.length - a.cves.length || a.id - b.id;
    const list = every.filter((w) => w.parents.length && (!lit || lit.has(w.id)));
    // zoomed out only the pillars are named, unless what is lit is few enough to name
    const ranked = list.length <= 40 ? list : list.filter((w) => markRadius(w) * zoom >= 8);
    ranked.sort((a, b) => Number(b === picked) - Number(a === picked) || cited(a, b));
    return placeNames(ranked, zoom);
  }, [every, lit, picked, zoom]);

  const show = (list: Weakness[]) => {
    const xs = list.map((w) => w.x);
    // a pillar's name stands above its ring
    const ys = [...list.map((w) => w.y), ...groups.filter((g) => list.length > 1 && g.list.every((w) => list.includes(w))).map((g) => g.y - g.r - 70)];
    // around one mark or a few, keep enough of the map to see where they are
    const w = Math.max(700, Math.max(...xs) - Math.min(...xs) + 120);
    const h = Math.max(420, Math.max(...ys) - Math.min(...ys) + 120);
    // on a narrow map the controls would cover the last group
    const padding = width < 480 ? ({ x: 0.02, top: 0.02, bottom: '44px' } as const) : 0.02;
    void flow.setViewport(getViewportForBounds({ x: middle(xs) - w / 2, y: middle(ys) - h / 2, width: w, height: h }, width, height, ZOOM.min, ZOOM.max, padding), { duration: 250 });
  };

  // open on everything, or on what the search found
  const asked = found?.map((w) => w.id).join() ?? '';
  const ready = width > 0 && height > 0;
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => show(found?.length ? found : every), 60);
    return () => clearTimeout(t);
  }, [asked, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // a pick from far out goes to it and what it lights; close in the map stays put unless the pick is out of sight
  useEffect(() => {
    if (!picked || !ready) return;
    const t = setTimeout(() => {
      const at = flow.getViewport();
      const x = picked.x * at.zoom + at.x;
      const y = picked.y * at.zoom + at.y;
      if (!picked.parents.length) show(groups.find((g) => g.root === picked)!.list);
      else if (at.zoom < 0.6 || x < 60 || y < 40 || x > width - 60 || y > height - 60) show([picked, ...link!.lines.flatMap(([a, b]) => [all.byId.get(a)!, all.byId.get(b)!])]);
    }, 80);
    return () => clearTimeout(t);
  }, [picked, ready, width, height]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = (g: Group) => onPick(g.root.id);

  return (
    <div ref={box} role="region" aria-label="Weakness map" aria-describedby="cv-weakness-map-help" className="wm-canvas relative overflow-hidden rounded-[var(--r-2)] border border-rule">
      <p id="cv-weakness-map-help" className="sr-only">
        Every weakness grouped by its pillar. The pillar names are buttons that open the pillar and zoom to it. Search to list the matching weaknesses beside the map. The List view has the same weaknesses.
      </p>
      <ReactFlow
        className="wm-map"
        nodes={NONE}
        edges={NONE}
        minZoom={ZOOM.min}
        maxZoom={ZOOM.max}
        nodesDraggable={false}
        nodesConnectable={false}
        proOptions={{ hideAttribution: true }}
        deleteKeyCode={null}
        onPaneClick={onClear}
      >
        <ViewportPortal>
          <svg
            width={1}
            height={1}
            className="wm-svg"
            onClick={(e) => {
              const id = (e.target as Element).getAttribute('data-id');
              if (id) onPick(Number(id));
            }}
          >
            {groups.map((g) => (
              <circle key={g.root.id} className="wm-group" cx={g.x} cy={g.y} r={g.r} />
            ))}
            <path className={cn('wm-line', lit && 'is-dim')} d={tree} />
            {link && <path className="wm-shared" d={link.shared.map((id) => line(picked!, all.byId.get(id)!)).join('')} />}
            {link && <path className="wm-link" d={link.lines.map(([a, b]) => line(all.byId.get(a)!, all.byId.get(b)!)).join('')} />}
            <Marks list={every} lit={lit} picked={picked?.id} />
            <g aria-hidden style={{ fontSize: 12 / zoom, strokeWidth: 4 / zoom }}>
              {names.map((w) => (
                <text key={w.id} className={cn('wm-name', w === picked && 'is-picked')} x={w.x} y={w.y + markRadius(w) + 13 / zoom}>
                  {shortName(w)}
                </text>
              ))}
            </g>
            {groups.map((g) => (
              <g
                key={g.root.id}
                role="button"
                tabIndex={0}
                aria-label={`${PILLARS[g.root.id] ?? g.root.name}: ${plural(g.list.length - 1, 'weakness', 'weaknesses')}, ${g.list.filter(swept).length} swept by a hunt`}
                className={cn('wm-pillar', lit && !lit.has(g.root.id) && 'is-dim')}
                style={{ fontSize: (width < 480 ? 12 : 14) / zoom, strokeWidth: 5 / zoom }}
                onClick={() => open(g)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  e.preventDefault();
                  open(g);
                }}
              >
                <text x={g.x} y={g.y - g.r - 6 / zoom}>
                  {PILLARS[g.root.id] ?? shortName(g.root)} <tspan className="wm-count">{g.list.length - 1}</tspan>
                </text>
              </g>
            ))}
          </svg>
        </ViewportPortal>
      </ReactFlow>
      <MapControls box={box} home={() => show(every)} />
    </div>
  );
}

const middle = (at: number[]) => (Math.min(...at) + Math.max(...at)) / 2;
const ZOOM = { min: 0.1, max: 3 };
const NONE: never[] = [];
const line = (a: Weakness, b: Weakness) => `M${a.x} ${a.y}L${b.x} ${b.y}`;
