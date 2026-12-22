/**
 * The attack map as a network (tested in test/review-graph.test.tsx): the same
 * nodes and links graphModel.ts builds, placed around their project instead of
 * in columns. Each place fans its own places and findings out away from where
 * it hangs; weaknesses sit by the findings that share them. Then links pull,
 * and boxes push until none overlap. Pure, with no random step, so the same
 * findings always draw the same map.
 */
import { stateOf, type EvGraph, type EvNode } from './graphModel';

/** The mark's width: a project largest, a finding by its severity. */
export function markOf(n: EvNode): number {
  if (n.kind === 'project') return 56;
  if (n.kind === 'finding') return stateOf(n.rows[0]) === 'refuted' ? 18 : { high: 34, medium: 28, low: 22 }[n.rows[0].severity ?? 'low'];
  return n.kind === 'asset' ? 14 : 20;
}

/** A place's words. A lone {id} says nothing by itself, so it brings the step before it. */
export const placeLabel = (n: EvNode) => (/^\/?\{id\}/.test(n.label) ? n.sub.split('/').slice(-2).join('/').replace(/^(?=[^/])/, '/') : n.label);

/** Mark and words as one box, so words never cover each other. */
function sizeOf(n: EvNode): { w: number; h: number } {
  const mark = markOf(n);
  if (n.kind === 'project') return { w: 170, h: mark + 42 };
  if (n.kind === 'finding') return { w: 164, h: mark + 56 };
  if (n.kind === 'asset') return { w: Math.min(230, Math.max(64, (placeLabel(n).length + (n.methods ?? []).join(' ').length) * 7.6 + 34)), h: mark + 24 };
  return { w: 150, h: mark + 54 };
}

const FULL = Math.PI * 2;
const PAD = 16;
const REST = { has: 120, on: 125, is: 135, fix: 135, chain: 240 } as const;
/** How hard a link pulls: the tree holds the shape, a chain only leans. */
const PULL = { has: 0.09, on: 0.09, is: 0.05, fix: 0.04, chain: 0.01 } as const;

const WEIGHT = { high: 9, medium: 3, low: 1 } as const;
/** The finding to centre a `w` by `h` frame on, so the most severe open ones are in sight. Undefined when none is open. */
export function busiest(nodes: EvNode[], w: number, h: number): EvNode | undefined {
  const open = nodes.filter((n) => n.kind === 'finding' && stateOf(n.rows[0]) !== 'refuted');
  const mid = (n: EvNode) => [n.x + n.w / 2, n.y + n.h / 2];
  let best: EvNode | undefined;
  let most = 0;
  for (const c of open) {
    const [cx, cy] = mid(c);
    let sum = 0;
    for (const n of open) {
      const [x, y] = mid(n);
      if (Math.abs(x - cx) <= (w - n.w) / 2 && Math.abs(y - cy) <= (h - n.h) / 2) sum += WEIGHT[n.rows[0].severity ?? 'low'];
    }
    if (sum > most) [best, most] = [c, sum];
  }
  return best;
}

/** `tall` for a phone: the map grows down instead of across. `flat` for a low, wide frame. */
export function layoutNetwork(g: EvGraph, tall = false, flat = false): EvGraph {
  // a step down counts for more than a step across, so the map takes the shape of its frame
  const lean = tall ? 0.8 : flat ? 3.4 : 1.8;
  const nodes = g.nodes.map((n) => ({ ...n, ...sizeOf(n) }));
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const x = new Float64Array(nodes.length);
  const y = new Float64Array(nodes.length);
  // sizes on their own: push reads them for every pair, every round
  const w = Float64Array.from(nodes, (n) => n.w);
  const h = Float64Array.from(nodes, (n) => n.h);
  const kids = new Map<number, number[]>();
  for (const e of g.edges) if (e.kind === 'has' || e.kind === 'on') kids.set(index.get(e.from)!, [...(kids.get(index.get(e.from)!) ?? []), index.get(e.to)!]);

  /** The room a node and everything under it needs, across. */
  const room = new Map<number, number>();
  const measure = (i: number): number => {
    const need = (kids.get(i) ?? []).reduce((s, k) => s + measure(k), 0);
    const r = Math.max(120, need / 3.4);
    room.set(i, r);
    return need ? Math.max(150, r * 1.5) : 130;
  };
  /** Children on an arc around their parent, facing away from where it hangs. */
  const fan = (i: number, toward: number, arc: number) => {
    const list = kids.get(i) ?? [];
    const share = list.map((k) => Math.max(130, (room.get(k) ?? 120) * (kids.has(k) ? 1.5 : 1)));
    const total = share.reduce((s, v) => s + v, 0);
    let a = toward - arc / 2;
    if (arc === FULL) {
      // round the project: its biggest branch runs along the longer side of the frame
      const big = share.indexOf(Math.max(...share));
      a = toward - (arc * (share.slice(0, big).reduce((s, v) => s + v, 0) + share[big] / 2)) / total;
    }
    list.forEach((k, n) => {
      const mid = a + (arc * share[n]) / total / 2;
      a += (arc * share[n]) / total;
      x[k] = x[i] + Math.cos(mid) * room.get(i)! * (tall ? 0.9 : 1.35);
      y[k] = y[i] + (Math.sin(mid) * room.get(i)!) / (tall ? 0.8 : 1.35);
      fan(k, mid, Math.min(4, 1 + (kids.get(k)?.length ?? 0) * 0.6));
    });
  };
  let left = 0;
  nodes.forEach((n, i) => {
    if (n.kind !== 'project') return;
    measure(i);
    x[i] = left;
    left += room.get(i)! * 4;
    fan(i, tall ? Math.PI / 2 : 0, FULL);
  });

  // what findings share starts at their middle, a step further from the project
  const hub = nodes.findIndex((n) => n.kind === 'project');
  nodes.forEach((n, i) => {
    if (n.kind !== 'weakness' && n.kind !== 'fix') return;
    const on = g.edges.filter((e) => e.to === n.id).map((e) => index.get(e.from)!);
    const mx = on.reduce((s, k) => s + x[k], 0) / on.length;
    const my = on.reduce((s, k) => s + y[k], 0) / on.length;
    const away = Math.atan2(my - y[hub], mx - x[hub]);
    x[i] = mx + Math.cos(away) * 150 + i * 0.01;
    y[i] = my + Math.sin(away) * 110;
  });

  const links = g.edges.map((e) => ({ a: index.get(e.from)!, b: index.get(e.to)!, rest: REST[e.kind], pull: PULL[e.kind] }));
  /** Pushes overlapping boxes apart along the shorter way out. False when none overlapped. */
  const push = () => {
    let hit = false;
    for (let i = 0; i < nodes.length; i++)
      for (let j = i + 1; j < nodes.length; j++) {
        const dy = y[j] - y[i];
        const oy = (h[i] + h[j]) / 2 + PAD - Math.abs(dy);
        if (oy <= 0) continue;
        const dx = x[j] - x[i];
        const ox = (w[i] + w[j]) / 2 + PAD - Math.abs(dx);
        if (ox <= 0) continue;
        hit = true;
        if (ox < oy * lean) {
          const by = ((dx < 0 ? -1 : 1) * (ox + 0.1)) / 2;
          x[i] -= by;
          x[j] += by;
        } else {
          const by = ((dy < 0 ? -1 : 1) * (oy + 0.1)) / 2;
          y[i] -= by;
          y[j] += by;
        }
      }
    return hit;
  };
  // fewer rounds on a big map: every round compares every pair
  const rounds = Math.min(260, Math.round(24_000 / Math.max(1, nodes.length)));
  for (let r = 0; r < rounds; r++) {
    for (const l of links) {
      const dx = x[l.b] - x[l.a];
      const dy = y[l.b] - y[l.a];
      const d = Math.hypot(dx, dy * lean) || 1;
      const by = ((d - l.rest) / d) * l.pull * (1 - r / rounds);
      x[l.a] += dx * by;
      y[l.a] += dy * by;
      x[l.b] -= dx * by;
      y[l.b] -= dy * by;
    }
    push();
  }
  for (let r = 0; r < 600 && push(); r++);

  const minX = Math.min(...nodes.map((n, i) => x[i] - n.w / 2));
  const minY = Math.min(...nodes.map((n, i) => y[i] - n.h / 2));
  nodes.forEach((n, i) => {
    n.x = x[i] - n.w / 2 - minX;
    n.y = y[i] - n.h / 2 - minY;
  });
  return { ...g, nodes, bounds: { w: Math.max(0, ...nodes.map((n) => n.x + n.w)), h: Math.max(0, ...nodes.map((n) => n.y + n.h)) } };
}
