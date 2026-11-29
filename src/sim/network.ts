import { layout } from '../assets/mesh/section';
import { City } from '../gen/city';
import { RoadModel } from '../place/roadModel';

export type Mode = 'walk' | 'drive';
/** A point beside a street: the edge, the distance along its line and the side (1 = right of the edge's direction). */
export interface Kerb {
  edge: number;
  s: number;
  side: 1 | -1;
}
/** One street of a route, travelled from `a` to `b` metres along its line at `x` metres to the right of it. */
export interface Leg {
  edge: number;
  a: number;
  b: number;
  x: number;
  /** Which of the lanes the way it goes (0: nearest the kerb), and the one it should be in to take the next turn. */
  lane?: number;
  want?: number;
}
export interface Tree {
  /** For each node the edge to take towards the destination (-1: none), and how far it is. */
  next: Int32Array;
  dist: Float32Array;
}
const SPEED: Record<string, number> = { highway: 25, ramp: 14, arterial: 13.5, collector: 11, local: 8.5, alley: 4, path: 0 };

/** The streets as people walk them and cars drive them: lines with their lengths, where the pavements and the lanes lie, and the ways between places. */
export class Network {
  /** Line of each edge as built: x, height, y per point; and the distance along it at each point. */
  readonly line: (Float32Array | null)[] = [];
  readonly cum: Float32Array[] = [];
  readonly len: Float32Array;
  /** Middle of the pavement left and right of the line, its height above the road, and the middle of the lane each way (NaN: none). */
  readonly walkX: Float32Array;
  readonly walkY: Float32Array;
  readonly laneX: Float32Array;
  readonly speed: Float32Array;
  readonly walkable: Uint8Array;
  /** Junction of each node, or -1. */
  readonly junction: Int32Array;
  /** The lanes each way along each street (edge * 2, +1 against it): across-positions from the kerb inwards. */
  readonly lanes: number[][] = [];
  private trees = new Map<number, Tree>();
  private grid = new Map<number, number[]>();
  private readonly CELL = 40;

  constructor(readonly city: City, readonly roads: RoadModel) {
    const g = city.graph;
    const n = g.edges.length;
    this.len = new Float32Array(n);
    this.walkX = new Float32Array(n * 2);
    this.walkY = new Float32Array(n * 2);
    this.laneX = new Float32Array(n * 2).fill(NaN);
    this.speed = new Float32Array(n);
    this.walkable = new Uint8Array(n);
    this.junction = new Int32Array(g.nodes.length).fill(-1);
    roads.junctions.forEach((j, i) => j.nodes.forEach((k) => (this.junction[k] = i)));
    g.edges.forEach((e, i) => {
      const src = roads.lines[i];
      this.speed[i] = SPEED[e.cls] ?? 8;
      if (!src || src.length < 2) {
        this.line.push(null);
        this.cum.push(new Float32Array(0));
        // A street swallowed by a junction still joins its two ends.
        this.walkable[i] = e.cls === 'highway' || e.cls === 'ramp' ? 0 : 1;
        if (e.cls !== 'path') this.laneX[i * 2] = this.laneX[i * 2 + 1] = 0;
        this.lanes[i * 2] = [this.laneX[i * 2]];
        this.lanes[i * 2 + 1] = [this.laneX[i * 2 + 1]];
        return;
      }
      const line = new Float32Array(src.length * 3);
      const cum = new Float32Array(src.length);
      src.forEach((p, k) => {
        line.set(p, k * 3);
        if (k) cum[k] = cum[k - 1] + Math.hypot(p[0] - src[k - 1][0], p[2] - src[k - 1][2]);
      });
      this.line.push(line);
      this.cum.push(cum);
      this.len[i] = cum[cum.length - 1];
      const sec = roads.sections[i];
      const lay = layout(sec);
      [sec.left, sec.right].forEach((side, k) => {
        const sign = k ? 1 : -1;
        const kerb = Math.abs(lay.road[k]) + (side.curb ? 0.15 : 0);
        // On the pavement where there is one, and along the edge of the road where there is none.
        this.walkX[i * 2 + k] = sign * (side.walk ? kerb + (side.verge?.w ?? 0) + side.walk.w * 0.5 : Math.max(0.4, Math.abs(lay.road[k]) - 0.7));
        this.walkY[i * 2 + k] = side.walk && side.curb ? (side.curbH ?? 0.15) : 0;
      });
      this.walkable[i] = e.cls === 'highway' || e.cls === 'ramp' ? 0 : 1;
      if (e.cls === 'path') this.walkX[i * 2] = this.walkX[i * 2 + 1] = 0;
      // Traffic keeps right: the lane nearest the kerb each way, and the one lane of an alley both ways.
      const [fw, bw]: number[][] = [[], []];
      for (const l of lay.lanes) {
        if (l.lane.kind !== 'drive') continue;
        const mid = (l.x0 + l.x1) / 2;
        if (l.lane.dir > 0) fw.push(mid);
        else if (l.lane.dir < 0) bw.push(mid);
        if (l.lane.dir >= 0) this.laneX[i * 2] = mid;
        if (l.lane.dir <= 0 && Number.isNaN(this.laneX[i * 2 + 1])) this.laneX[i * 2 + 1] = mid;
      }
      this.lanes[i * 2] = fw.length > 1 ? fw.sort((p, q) => Math.abs(q) - Math.abs(p)) : [this.laneX[i * 2]];
      this.lanes[i * 2 + 1] = bw.length > 1 ? bw.sort((p, q) => Math.abs(q) - Math.abs(p)) : [this.laneX[i * 2 + 1]];
      for (let k = 0; k < src.length; k++) {
        const key = Math.floor(src[k][0] / this.CELL) * 4096 + Math.floor(src[k][2] / this.CELL);
        const list = this.grid.get(key);
        if (!list) this.grid.set(key, [i]);
        else if (list[list.length - 1] !== i) list.push(i);
      }
    });
  }

  /** Whether the edge can be taken from node `from`. */
  private open(mode: Mode, edge: number, from: number): boolean {
    if (mode === 'walk') return this.walkable[edge] === 1;
    return !Number.isNaN(this.laneX[edge * 2 + (this.city.graph.edges[edge].a === from ? 0 : 1)]);
  }
  private cost(mode: Mode, edge: number): number {
    const l = Math.max(1, this.len[edge]) + 8;
    return mode === 'walk' ? l * (this.city.graph.edges[edge].cls === 'arterial' ? 1.1 : 1) : l / this.speed[edge];
  }

  /** Shortest ways from everywhere to one node. Kept, as many go to the same places. */
  tree(mode: Mode, dest: number): Tree {
    const key = dest * 2 + (mode === 'walk' ? 0 : 1);
    const had = this.trees.get(key);
    if (had) return had;
    const g = this.city.graph;
    const n = g.nodes.length;
    const dist = new Float64Array(n).fill(Infinity);
    const next = new Int32Array(n).fill(-1);
    // A binary heap of [distance, node].
    const heap: number[] = [];
    const push = (d: number, v: number): void => {
      let i = heap.length;
      heap.push(d, v);
      while (i > 0) {
        const p = ((i / 2 - 1) >> 1) * 2;
        if (heap[p] <= d) break;
        heap[i] = heap[p];
        heap[i + 1] = heap[p + 1];
        i = p;
      }
      heap[i] = d;
      heap[i + 1] = v;
    };
    const pop = (): [number, number] => {
      const top: [number, number] = [heap[0], heap[1]];
      const v = heap.pop()!;
      const d = heap.pop()!;
      const m = heap.length;
      if (m) {
        let i = 0;
        for (;;) {
          let c = i * 2 + 2;
          if (c >= m) break;
          if (c + 2 < m && heap[c + 2] < heap[c]) c += 2;
          if (heap[c] >= d) break;
          heap[i] = heap[c];
          heap[i + 1] = heap[c + 1];
          i = c;
        }
        heap[i] = d;
        heap[i + 1] = v;
      }
      return top;
    };
    dist[dest] = 0;
    push(0, dest);
    while (heap.length) {
      const [d, v] = pop();
      if (d > dist[v]) continue;
      for (const ei of g.nodes[v].edges) {
        const e = g.edges[ei];
        const u = e.a === v ? e.b : e.a;
        // Searched from the destination outwards: the edge must be open from `u` towards `v`.
        if (u === v || !this.open(mode, ei, u)) continue;
        const nd = d + this.cost(mode, ei);
        if (nd < dist[u]) {
          dist[u] = nd;
          next[u] = ei;
          push(nd, u);
        }
      }
    }
    // Every node's tree is kept once made (about 15 kB each): people keep going to the same places.
    const t = { next, dist: Float32Array.from(dist) };
    this.trees.set(key, t);
    return t;
  }

  /** The streets from one node to another, each with the node it is left by; null if there is no way. */
  route(mode: Mode, from: number, to: number): { edge: number; to: number }[] | null {
    const t = this.tree(mode, to);
    if (!Number.isFinite(t.dist[from])) return null;
    const out: { edge: number; to: number }[] = [];
    const g = this.city.graph;
    for (let v = from, k = 0; v !== to && k < 4000; k++) {
      const ei = t.next[v];
      const e = g.edges[ei];
      v = e.a === v ? e.b : e.a;
      out.push({ edge: ei, to: v });
    }
    return out;
  }

  /** Point `s` metres along an edge's line and `x` metres to its right: [x, height, y, tx, ty]. */
  at(edge: number, s: number, x: number, out: number[] = [0, 0, 0, 1, 0]): number[] {
    const line = this.line[edge];
    const g = this.city.graph;
    if (!line) {
      const [a, b] = [g.nodes[g.edges[edge].a], g.nodes[g.edges[edge].b]];
      out[0] = (a.x + b.x) / 2;
      out[1] = NaN;
      out[2] = (a.y + b.y) / 2;
      return out;
    }
    const cum = this.cum[edge];
    let [lo, hi] = [0, cum.length - 1];
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (cum[m] <= s) lo = m;
      else hi = m;
    }
    const l = cum[hi] - cum[lo] || 1;
    const f = Math.min(1, Math.max(0, (s - cum[lo]) / l));
    const [ax, ah, ay, bx, bh, by] = [line[lo * 3], line[lo * 3 + 1], line[lo * 3 + 2], line[hi * 3], line[hi * 3 + 1], line[hi * 3 + 2]];
    const [tx, ty] = [(bx - ax) / l, (by - ay) / l];
    out[0] = ax + (bx - ax) * f - ty * x;
    out[1] = ah + (bh - ah) * f;
    out[2] = ay + (by - ay) * f + tx * x;
    out[3] = tx;
    out[4] = ty;
    return out;
  }

  /** Where a point lies along an edge: distance along the line and metres to its right. */
  project(edge: number, x: number, y: number): { s: number; off: number } {
    const line = this.line[edge];
    if (!line) return { s: 0, off: 0 };
    const cum = this.cum[edge];
    let [best, s, off] = [Infinity, 0, 0];
    for (let i = 1; i < cum.length; i++) {
      const [ax, ay, bx, by] = [line[i * 3 - 3], line[i * 3 - 1], line[i * 3], line[i * 3 + 2]];
      const [vx, vy] = [bx - ax, by - ay];
      const l = Math.hypot(vx, vy) || 1;
      const t = Math.min(1, Math.max(0, ((x - ax) * vx + (y - ay) * vy) / (l * l)));
      const d = Math.hypot(x - ax - vx * t, y - ay - vy * t);
      if (d < best) [best, s, off] = [d, cum[i - 1] + t * l, ((x - ax) * -vy + (y - ay) * vx) / l];
    }
    return { s, off };
  }

  /** The kerb nearest a point: on the given street if it was built, else on whichever street passes closest. */
  kerb(x: number, y: number, mode: Mode, hint = -1): Kerb | null {
    const ok = (e: number): boolean => !!this.line[e] && (mode === 'walk' ? this.walkable[e] === 1 : this.city.graph.edges[e].cls !== 'path' && this.city.graph.edges[e].cls !== 'highway' && this.city.graph.edges[e].cls !== 'ramp');
    let edge = hint >= 0 && ok(hint) ? hint : -1;
    if (edge < 0) {
      let best = Infinity;
      for (let r = 0; r <= 3 && edge < 0; r++)
        for (let i = -r; i <= r; i++)
          for (let j = -r; j <= r; j++)
            for (const e of this.grid.get((Math.floor(x / this.CELL) + i) * 4096 + Math.floor(y / this.CELL) + j) ?? []) {
              if (!ok(e)) continue;
              const p = this.project(e, x, y);
              const q = this.at(e, p.s, 0);
              const d = Math.hypot(q[0] - x, q[2] - y);
              if (d < best) [best, edge] = [d, e];
            }
      if (edge < 0) return null;
    }
    const p = this.project(edge, x, y);
    return { edge, s: p.s, side: p.off >= 0 ? 1 : -1 };
  }

  /** Streets to follow from one kerb to another; lanes for cars, pavements for people. Null if there is no way. */
  /** For cars, `arrive` asks to come along the last street in the lane on that side of it. */
  legs(mode: Mode, from: Kerb, to: Kerb, arrive?: 1 | -1): Leg[] | null {
    const g = this.city.graph;
    const xOf = (edge: number, forward: boolean, side: 1 | -1): number => (mode === 'drive' ? this.laneX[edge * 2 + (forward ? 0 : 1)] : this.walkX[edge * 2 + (side > 0 ? 1 : 0)]);
    if (from.edge === to.edge) {
      const fwd = to.s >= from.s;
      const x = xOf(from.edge, fwd, from.side);
      if (mode === 'walk' || (!Number.isNaN(x) && (!arrive || (Math.sign(x) || 1) === arrive))) return [{ edge: from.edge, a: from.s, b: to.s, x }];
    }
    const [ef, et] = [g.edges[from.edge], g.edges[to.edge]];
    // Leave by whichever end of the street gives the shorter way, and arrive by whichever end is reached first.
    let best: { cost: number; out: number; into: number } | null = null;
    for (const out of [ef.a, ef.b]) {
      if (mode === 'drive' && Number.isNaN(this.laneX[from.edge * 2 + (out === ef.b ? 0 : 1)])) continue;
      for (const into of [et.a, et.b]) {
        const xIn = this.laneX[to.edge * 2 + (into === et.a ? 0 : 1)];
        if (mode === 'drive' && (Number.isNaN(xIn) || (arrive && (Math.sign(xIn) || 1) !== arrive))) continue;
        const d = this.tree(mode, into).dist[out];
        if (!Number.isFinite(d)) continue;
        const unit = mode === 'walk' ? 1 : 1 / this.speed[from.edge];
        const cost = d + (out === ef.b ? this.len[from.edge] - from.s : from.s) * unit + (into === et.a ? to.s : this.len[to.edge] - to.s) * (mode === 'walk' ? 1 : 1 / this.speed[to.edge]);
        if (!best || cost < best.cost) best = { cost, out, into };
      }
    }
    if (!best) return null;
    const mid = this.route(mode, best.out, best.into);
    if (!mid) return null;
    const legs: Leg[] = [];
    // People keep to the side of the street they set out on, as seen in their direction of travel, and cross for the last street.
    const fwd0 = best.out === ef.b;
    const hand = (fwd0 ? from.side : -from.side) as 1 | -1;
    legs.push({ edge: from.edge, a: from.s, b: fwd0 ? this.len[from.edge] : 0, x: xOf(from.edge, fwd0, from.side) });
    let at = best.out;
    for (const step of mid) {
      const fwd = g.edges[step.edge].a === at;
      at = step.to;
      if (!this.line[step.edge]) continue;
      legs.push({ edge: step.edge, a: fwd ? 0 : this.len[step.edge], b: fwd ? this.len[step.edge] : 0, x: xOf(step.edge, fwd, (fwd ? hand : -hand) as 1 | -1) });
    }
    const fwd1 = best.into === et.a;
    legs.push({ edge: to.edge, a: fwd1 ? 0 : this.len[to.edge], b: to.s, x: xOf(to.edge, fwd1, to.side) });
    return legs;
  }
}
