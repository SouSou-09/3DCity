import { TRANSIT } from '../assets/mesh/transit';
import { City } from '../gen/city';
import { RailModel } from '../place/railModel';
import { RailTrack, trackAt } from '../place/railProfile';
import { RoadModel } from '../place/roadModel';
import { hash } from '../place/site';
import { Leg, Network } from './network';
import { Car, Space, Traffic } from './traffic';

/** Where people wait for a bus or a train, and where they get off. */
export interface Halt {
  x: number;
  y: number;
  h: number;
  edge: number;
}
/** A ride someone could take: on which line, from which halt to which, and about how long it all takes. */
export interface Trip {
  line: number;
  from: number;
  to: number;
  A: Halt;
  B: Halt;
  train: boolean;
  time: number;
}
/** One body that moves: a bus, or one car of a train. */
export interface Unit {
  model: string;
  x: number;
  y: number;
  h: number;
  yaw: number;
}
interface Rider {
  /** Whoever got on, and those who came along. */
  ids: number[];
  unit: number;
  places: number[];
  off: number;
}
interface Line {
  kind: 'bus' | 'train';
  /** Bus: the stops in order round the loop. Train: the platforms, two to a station (station * 2, +1 for the way down the line). */
  halts: Halt[];
  /** Bus: where it pulls in at each stop. */
  spaces: Space[];
  /** Bus: distance round the loop at each stop. Train: distance along the track to each station. */
  at: number[];
  len: number;
  track: RailTrack | null;
}
export interface Vehicle {
  id: number;
  line: number;
  kind: 'bus' | 'train';
  tint: number;
  units: Unit[];
  riders: Rider[];
  used: Uint8Array[];
  /** The stop (bus) or station (train) it stands at or makes for next. */
  stop: number;
  dir: 1 | -1;
  /** Train: distance of its middle along the track. */
  s: number;
  v: number;
  until: number;
  moving: boolean;
  car: Car | null;
}
export interface TransitHooks {
  /** Someone waiting has got on. */
  board(id: number): void;
  /** Someone riding has got off at their stop. */
  alight(id: number): void;
}

const UNIT = 20.4;
const BUS_TINTS = [0xe9e3d2, 0x2f6fb5, 0x3a8a4f, 0xd9a521, 0xc5432f];
const TRAIN_TINTS = [0x2a7d3c, 0xe07b17, 0x2b5fb0, 0xc22f2f];
const WALK = 1.3;

/** Buses round their loops between the stops, and trains up and down the line between the stations, with the people on board. */
export class Transit {
  readonly lines: Line[] = [];
  readonly vehicles: Vehicle[] = [];
  private waiting = new Map<number, { ids: number[]; off: number }[]>();
  private waitOf = new Map<number, number>();
  private riding = new Map<number, Vehicle>();
  time = 0;
  stats = { boarded: 0, alighted: 0, full: 0, lost: 0 };

  constructor(
    private net: Network,
    private traffic: Traffic,
    stops: Halt[],
    city: City,
    roads: RoadModel,
    rail: RailModel | undefined,
    ground: (x: number, y: number) => number,
    private hooks: TransitHooks,
    private seed: number
  ) {
    this.busLines(stops);
    this.trainLines(city, roads, rail, ground);
  }

  // --- Lines ---
  private busLines(stops: Halt[]): void {
    const net = this.net;
    const kerbs = stops.map((s) => (s.edge >= 0 ? net.kerb(s.x, s.y, 'walk', s.edge) : null));
    const onEdge = new Map<number, number[]>();
    kerbs.forEach((k, i) => {
      if (k) onEdge.set(k.edge, [...(onEdge.get(k.edge) ?? []), i]);
    });
    const ok = stops.map((_, i) => i).filter((i) => kerbs[i]);
    const order = [...ok].sort((a, b) => hash(this.seed, 7101, a) - hash(this.seed, 7101, b));
    const covered = new Uint8Array(stops.length);
    const want = Math.max(2, Math.min(10, Math.round(ok.length / 14)));
    // The stops along the way, on the side the bus keeps to, not too close one after another.
    const along = (legs: Leg[], out: number[]): void => {
      for (const leg of legs) {
        const fwd = leg.b >= leg.a;
        const side = Math.sign(leg.x) || (fwd ? 1 : -1);
        const [lo, hi] = [Math.min(leg.a, leg.b) + 6, Math.max(leg.a, leg.b) - 6];
        const here = (onEdge.get(leg.edge) ?? []).filter((i) => kerbs[i]!.side === side && kerbs[i]!.s > lo && kerbs[i]!.s < hi);
        here.sort((a, b) => (fwd ? 1 : -1) * (kerbs[a]!.s - kerbs[b]!.s));
        for (const i of here) {
          const p = out.length ? stops[out[out.length - 1]] : null;
          if (p && Math.hypot(p.x - stops[i].x, p.y - stops[i].y) < 220) continue;
          if (out.includes(i)) continue;
          out.push(i);
        }
      }
    };
    const kerbOf = (i: number) => net.kerb(stops[i].x, stops[i].y, 'drive', stops[i].edge);
    for (let t = 0; t < order.length && this.lines.length < want; t++) {
      const a = order[t];
      if (covered[a]) continue;
      const A = stops[a];
      let [b, best] = [-1, -1];
      for (const i of ok) {
        const d = Math.hypot(stops[i].x - A.x, stops[i].y - A.y);
        if (d < 1300 || d > 3200) continue;
        const score = d + (covered[i] ? 0 : 2000);
        if (score > best) [b, best] = [i, score];
      }
      if (b < 0) continue;
      const [ka, kb] = [kerbOf(a), kerbOf(b)];
      if (!ka || !kb) continue;
      const go = net.legs('drive', ka, kb);
      const back = net.legs('drive', kb, ka);
      if (!go || !back || go.some((l) => Number.isNaN(l.x)) || back.some((l) => Number.isNaN(l.x))) continue;
      const seq: number[] = [];
      along(go, seq);
      along(back, seq);
      if (seq.length < 4) continue;
      const line: Line = { kind: 'bus', halts: [], spaces: [], at: [], len: 0, track: null };
      let run = 0;
      seq.forEach((i, k) => {
        const s = stops[i];
        const kb2 = kerbs[i]!;
        const leg = [...go, ...back].find((l) => l.edge === kb2.edge && (Math.sign(l.x) || 1) === kb2.side)!;
        const fwd = leg.b >= leg.a ? 1 : -1;
        const p = net.at(kb2.edge, kb2.s, leg.x + kb2.side * 1.1);
        if (k) {
          const q = stops[seq[k - 1]];
          run += Math.hypot(q.x - s.x, q.y - s.y) * 1.25;
        }
        line.halts.push(s);
        line.spaces.push({ x: p[0], y: p[2], h: p[1], yaw: Math.atan2(fwd * p[4], fwd * p[3]), edge: kb2.edge, side: kb2.side });
        line.at.push(run);
      });
      const [f, l] = [stops[seq[0]], stops[seq[seq.length - 1]]];
      line.len = run + Math.hypot(f.x - l.x, f.y - l.y) * 1.25;
      for (const i of seq) for (const j of ok) if (Math.hypot(stops[i].x - stops[j].x, stops[i].y - stops[j].y) < 300) covered[j] = 1;
      const id = this.lines.length;
      this.lines.push(line);
      const model = line.len > 7000 ? 'transit/bus-city' : line.len > 4500 ? 'transit/bus-midi' : 'transit/bus-mini';
      const n = Math.max(3, Math.min(9, Math.round(line.len / 6.5 / 480)));
      for (let k = 0; k < n; k++) {
        const at = Math.floor((k * seq.length) / n);
        const car = this.traffic.add(-1, model, BUS_TINTS[id % BUS_TINTS.length], line.spaces[at], 0.9);
        const sp = line.spaces[at];
        car.len = TRANSIT.get(model)!.len;
        car.hold = true;
        this.vehicles.push({
          id: this.vehicles.length, line: id, kind: 'bus', tint: car.tint, units: [{ model, x: sp.x, y: sp.y, h: sp.h, yaw: sp.yaw }], riders: [],
          used: [new Uint8Array(TRANSIT.get(model)!.places.length)], stop: at, dir: 1, s: 0, v: 0, until: 5 + 25 * hash(this.seed, 7102, id, k), moving: false, car,
        });
      }
    }
  }
  private trainLines(city: City, roads: RoadModel, rail: RailModel | undefined, ground: (x: number, y: number) => number): void {
    if (!rail) return;
    for (const tr of roads.rail.lines) {
      if (tr.kind !== 'main' || tr.tracks < 2) continue;
      const sts = rail.stations.filter((b) => city.stations[b.id]?.line === tr.line).sort((a, b) => a.s0 + a.s1 - b.s0 - b.s1);
      if (sts.length < 2) continue;
      const line: Line = { kind: 'train', halts: [], spaces: [], at: [], len: 0, track: tr };
      for (const st of sts) {
        const sc = (st.s0 + st.s1) / 2;
        const q = trackAt(tr, sc);
        const elevated = tr.structure[q.i] === 'elevated';
        line.at.push(sc);
        // On the platform beside the track each way; under a viaduct, at the foot of the stairs.
        for (const dir of [1, -1]) {
          const lat = -dir * (elevated ? 12 : 5.6);
          const [x, y] = [q.p.x + q.tan.y * lat, q.p.y - q.tan.x * lat];
          line.halts.push({ x, y, h: elevated ? ground(x, y) : q.h + st.h, edge: -1 });
        }
      }
      line.len = line.at[line.at.length - 1] - line.at[0];
      const id = this.lines.length;
      this.lines.push(line);
      const cars = sts.some((s) => s.kind === 'central') ? 6 : 4;
      const cycle = (2 * line.len) / 13 + 2 * sts.length * 30;
      const n = Math.max(2, Math.min(10, Math.ceil(cycle / 420)));
      for (let k = 0; k < n; k++) {
        const old = k % 3 === 2;
        const models = Array.from({ length: cars }, (_, p) => (p === 0 || p === cars - 1 ? (old ? 'transit/train-old-cab' : 'transit/train-cab') : old ? 'transit/train-old-car' : p % 2 ? 'transit/train-panto' : 'transit/train-car'));
        const f = k / n;
        const dir: 1 | -1 = f < 0.5 ? 1 : -1;
        const s = dir > 0 ? line.at[0] + line.len * 2 * f : line.at[line.at.length - 1] - line.len * (2 * f - 1);
        let stop = dir > 0 ? line.at.findIndex((a) => a > s + 1) : line.at.length - 1 - [...line.at].reverse().findIndex((a) => a < s - 1);
        if (stop < 0 || stop >= line.at.length) stop = dir > 0 ? line.at.length - 1 : 0;
        const v: Vehicle = {
          id: this.vehicles.length, line: id, kind: 'train', tint: TRAIN_TINTS[(id + k) % TRAIN_TINTS.length], units: models.map((model) => ({ model, x: 0, y: 0, h: 0, yaw: 0 })), riders: [],
          used: models.map((m) => new Uint8Array(TRANSIT.get(m)!.places.length)), stop, dir, s, v: 0, until: 0, moving: true, car: null,
        };
        this.poseTrain(v);
        this.vehicles.push(v);
      }
    }
  }

  // --- Choosing a ride ---
  /** The quickest ride from one place to another, if it beats walking. */
  plan(fx: number, fy: number, tx: number, ty: number): Trip | null {
    const walk = Math.hypot(tx - fx, ty - fy) / WALK;
    let best: Trip | null = null;
    this.lines.forEach((line, id) => {
      const train = line.kind === 'train';
      const reach = train ? 1300 : 750;
      const near = (x: number, y: number): { i: number; d: number }[] => {
        const out: { i: number; d: number }[] = [];
        const n = train ? line.at.length : line.halts.length;
        for (let i = 0; i < n; i++) {
          const h = line.halts[train ? i * 2 : i];
          const d = Math.hypot(h.x - x, h.y - y);
          if (d < reach) out.push({ i, d });
        }
        return out.sort((a, b) => a.d - b.d).slice(0, 3);
      };
      const A = near(fx, fy);
      if (!A.length) return;
      const B = near(tx, ty);
      for (const a of A)
        for (const b of B) {
          if (a.i === b.i) continue;
          const ride = train ? Math.abs(line.at[b.i] - line.at[a.i]) / 13 + Math.abs(b.i - a.i) * 30 + 240 : ((line.at[b.i] - line.at[a.i] + line.len) % line.len) / 6 + 300;
          const time = (a.d + b.d) / WALK + ride;
          if (time > walk * 0.85 || (best && time >= best.time)) continue;
          const dir = b.i > a.i ? 0 : 1;
          const [from, to] = train ? [a.i * 2 + dir, b.i * 2 + dir] : [a.i, b.i];
          best = { line: id, from, to, A: line.halts[from], B: line.halts[to], train, time };
        }
    });
    return best;
  }
  /** Stands someone (and whoever is with them) at a halt, to get on the first bus or train there that goes their way. */
  wait(trip: Trip, ids: number[]): void {
    const key = trip.line * 8192 + trip.from;
    const list = this.waiting.get(key) ?? [];
    list.push({ ids, off: trip.to });
    this.waiting.set(key, list);
    this.waitOf.set(ids[0], key);
  }
  /** Gives up waiting. */
  cancel(id: number): void {
    const key = this.waitOf.get(id);
    if (key === undefined) return;
    this.waitOf.delete(id);
    const list = this.waiting.get(key)!;
    const i = list.findIndex((w) => w.ids[0] === id);
    if (i >= 0) list.splice(i, 1);
    this.stats.lost++;
  }

  // --- Running ---
  step(dt: number): void {
    this.time += dt;
    for (const v of this.vehicles) {
      if (v.kind === 'bus') this.stepBus(v);
      else this.stepTrain(v, dt);
    }
  }
  private stepBus(v: Vehicle): void {
    const car = v.car!;
    const u = v.units[0];
    [u.x, u.y, u.h, u.yaw] = [car.x, car.y, car.h, car.yaw];
    if (v.moving || this.time < v.until) return;
    const line = this.lines[v.line];
    v.stop = (v.stop + 1) % line.halts.length;
    v.moving = true;
    const there = (): void => {
      v.moving = false;
      const n = this.exchange(v, v.line * 8192 + v.stop);
      v.until = this.time + 12 + 2.5 * n;
    };
    if (!this.traffic.depart(car, line.spaces[v.stop], there)) {
      const sp = line.spaces[v.stop];
      [car.x, car.y, car.h, car.yaw] = [sp.x, sp.y, sp.h, sp.yaw];
      there();
    }
  }
  private stepTrain(v: Vehicle, dt: number): void {
    const line = this.lines[v.line];
    const last = line.at.length - 1;
    if (!v.moving) {
      if (this.time < v.until) return;
      v.moving = true;
    }
    const target = line.at[v.stop];
    const rem = (target - v.s) * v.dir;
    const vmax = 22;
    if (rem <= (v.v * v.v) / (2 * 0.9) + 1) v.v = Math.max(0.6, v.v - 0.9 * dt);
    else v.v = Math.min(vmax, v.v + 0.8 * dt);
    const move = Math.min(v.v * dt, Math.max(0, rem));
    v.s += v.dir * move;
    if (rem - move <= 0.05) {
      v.s = target;
      v.v = 0;
      v.moving = false;
      const end = (v.dir > 0 && v.stop === last) || (v.dir < 0 && v.stop === 0);
      // Off first; at the end of the line it changes ends and waits to go back.
      this.exchange(v, -1);
      if (end) v.dir = v.dir > 0 ? -1 : 1;
      const n = this.exchange(v, v.line * 8192 + v.stop * 2 + (v.dir > 0 ? 0 : 1));
      v.until = this.time + (end ? 90 : 25) + n * 0.4;
      v.stop = Math.max(0, Math.min(last, v.stop + v.dir));
    }
    this.poseTrain(v);
  }
  private poseTrain(v: Vehicle): void {
    const tr = this.lines[v.line].track!;
    const n = v.units.length;
    const lat = -2 * v.dir;
    v.units.forEach((u, p) => {
      const sc = v.s + (p - (n - 1) / 2) * UNIT;
      const a = trackAt(tr, sc - 7);
      const b = trackAt(tr, sc + 7);
      const ax = a.p.x + a.tan.y * lat;
      const ay = a.p.y - a.tan.x * lat;
      const bx = b.p.x + b.tan.y * lat;
      const by = b.p.y - b.tan.x * lat;
      u.x = (ax + bx) / 2;
      u.y = (ay + by) / 2;
      u.h = (a.h + b.h) / 2;
      // The cab at each end looks out of the train; the cars between all face up the line.
      u.yaw = Math.atan2(by - ay, bx - ax) + (p === 0 ? Math.PI : 0);
    });
  }
  /** Lets off whoever gets off here, then on whoever waits at `key` while there is room. -1: off only. How many came on. */
  private exchange(v: Vehicle, key: number): number {
    const here = v.kind === 'train' ? v.stop * 2 : v.stop;
    if (key < 0 || v.kind === 'bus') {
      for (let i = v.riders.length - 1; i >= 0; i--) {
        const r = v.riders[i];
        if ((v.kind === 'train' ? r.off >> 1 : r.off) !== (v.kind === 'train' ? here >> 1 : here)) continue;
        v.riders.splice(i, 1);
        for (const p of r.places) v.used[r.unit][p] = 0;
        this.riding.delete(r.ids[0]);
        this.stats.alighted++;
        this.hooks.alight(r.ids[0]);
      }
      if (key < 0) return 0;
    }
    const list = this.waiting.get(key);
    if (!list || !list.length) return 0;
    let n = 0;
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      const seat = this.seat(v, w.ids.length);
      if (!seat) {
        this.stats.full++;
        continue;
      }
      list.splice(i--, 1);
      this.waitOf.delete(w.ids[0]);
      v.riders.push({ ids: w.ids, unit: seat.unit, places: seat.places, off: w.off });
      this.riding.set(w.ids[0], v);
      this.stats.boarded++;
      n += w.ids.length;
      this.hooks.board(w.ids[0]);
    }
    return n;
  }
  /** Places for `n` people together in one bus or car: seats while there are any, then room to stand. */
  private seat(v: Vehicle, n: number): { unit: number; places: number[] } | null {
    const k0 = Math.floor(hash(this.seed, 7103, v.id, Math.floor(this.time)) * v.units.length);
    for (const stand of [false, true])
      for (let t = 0; t < v.units.length; t++) {
        const unit = (k0 + t) % v.units.length;
        const places = TRANSIT.get(v.units[unit].model)!.places;
        const used = v.used[unit];
        const got: number[] = [];
        const start = Math.floor(hash(this.seed, 7104, v.id, this.stats.boarded) * places.length);
        for (let q = 0; q < places.length && got.length < n; q++) {
          const i = (start + q) % places.length;
          if (!used[i] && (stand || !places[i].stand)) got.push(i);
        }
        if (got.length === n) {
          for (const i of got) used[i] = 1;
          return { unit, places: got };
        }
      }
    return null;
  }

  // --- For the view ---
  /** Calls `fn` for each body (bus or railcar) within `r` of a point. */
  eachUnit(cx: number, cy: number, r: number, fn: (u: Unit, v: Vehicle) => void): void {
    for (const v of this.vehicles) {
      if (v.kind === 'bus') continue;
      for (const u of v.units) if (Math.abs(u.x - cx) < r && Math.abs(u.y - cy) < r) fn(u, v);
    }
  }
  /** Calls `fn` for everyone on board within `r` of a point, where they sit or stand. */
  eachRider(cx: number, cy: number, r: number, fn: (id: number, x: number, h: number, y: number, yaw: number, sit: boolean) => void): void {
    for (const v of this.vehicles) {
      if (!v.riders.length) continue;
      const u0 = v.units[0];
      if (Math.abs(u0.x - cx) > r + 130 || Math.abs(u0.y - cy) > r + 130) continue;
      for (const rd of v.riders) {
        const u = v.units[rd.unit];
        if (Math.abs(u.x - cx) > r || Math.abs(u.y - cy) > r) continue;
        const places = TRANSIT.get(u.model)!.places;
        const [c, s] = [Math.cos(u.yaw), Math.sin(u.yaw)];
        rd.ids.forEach((id, k) => {
          const p = places[rd.places[k]];
          const fwd = p.stand ? 0 : 0.1;
          const [px, pz] = [p.x + p.fx * fwd, p.z + p.fz * fwd];
          const [mx, my] = [c * p.fx - s * p.fz, s * p.fx + c * p.fz];
          fn(id, u.x + c * px - s * pz, u.h + p.y, u.y + s * px + c * pz, Math.atan2(-mx, my), !p.stand);
        });
      }
    }
  }
  /** The bus or train someone rides in. */
  vehicleOf(id: number): Vehicle | null {
    return this.riding.get(id) ?? null;
  }
}
