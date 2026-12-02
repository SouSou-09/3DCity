import { CAR_SIZE } from '../assets/mesh/vehicles';
import { Leg, Network } from './network';

/** Somewhere a car stands: a marked space, a drive or a length of kerb. */
export interface Space {
  x: number;
  y: number;
  h: number;
  yaw: number;
  /** Street it is reached from, if known. */
  edge: number;
  /** Side of that street it stands on (sign of the lane's across-position), if it must be reached driving that way. */
  side?: 1 | -1;
}
export const PARKED = 0;
export const LEAVING = 1;
export const DRIVING = 2;
export const TURNING = 3;
export const ARRIVING = 4;

/** A car that has left the place it is kept: under way, or standing where its driver went. */
export interface Car {
  id: number;
  /** The parked car of the city it is, hidden there while it is away. */
  veh: number;
  model: string;
  tint: number;
  len: number;
  x: number;
  y: number;
  h: number;
  /** The nose points along (cos yaw, sin yaw) on the map. */
  yaw: number;
  phase: number;
  /** Metres per second, and how fast its driver likes to go against the limit. */
  v: number;
  keen: number;
  /** Driver first, then whoever rides along. */
  people: number[];
  legs: Leg[];
  li: number;
  /** Metres along the present leg. */
  s: number;
  /** Progress along a curve (out of a space, through a junction, into a space) and the curve: x0, y0, cx, cy, x1, y1, h0, h1. */
  u: number;
  curve: number[];
  clen: number;
  yaw0: number;
  yaw1: number;
  dest: Space | null;
  done: (() => void) | null;
  /** Junction it holds, the lane list it is in, and how long it has stood waiting. */
  lock: number;
  key: number;
  wait: number;
  /** Changing lanes: how far through (-1: not), from which across-position, when it last began, and the lane it is leaving. */
  lc: number;
  lx0: number;
  lcAt: number;
  key2: number;
  /** Stays in its lane when it stops at its space (a bus at a stop), for those behind to wait or pass. */
  hold?: boolean;
}

const turn = (a: number, b: number, f: number): number => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * f;
};
const ease = (u: number): number => u * u * (3 - 2 * u);

export const GREEN = 0;
export const YELLOW = 1;
export const RED = 2;
/** Seconds of a signal's cycle: green, yellow and all-red for the one pair of arms, then for the other. */
const CYCLE = [24, 3, 2, 20, 3, 2];
const PERIOD = CYCLE.reduce((a, b) => a + b, 0);
const LC_TIME = 3.2;

/**
 * Cars under way: each follows its lane behind the one in front and changes lanes for its next turn or to pass.
 * At signals the arms take turns by pairs, facing each other; elsewhere the pair of arms already moving goes on while the others wait.
 */
export class Traffic {
  readonly cars = new Map<number, Car>();
  private lanes = new Map<number, Car[]>();
  private locks = new Map<number, { group: number; count: number; since: number }>();
  /** For each street end that comes into a junction (edge * 2 + end): the junction, and which pair of its arms it belongs to. */
  private armOf = new Map<number, { j: number; group: number }>();
  private nextId = 1;
  private p = [0, 0, 0, 1, 0];
  time = 0;
  /** Cars that set off, and those that had to be let through a junction after waiting too long. */
  stats = { trips: 0, forced: 0, changes: 0, reds: 0 };
  why: Record<string, number> = {};
  private fail(why: string): false {
    this.why[why] = (this.why[why] ?? 0) + 1;
    return false;
  }

  constructor(private net: Network) {
    net.roads.junctions.forEach((J, j) => {
      const d0 = J.arms[0]?.dir;
      for (const arm of J.arms) this.armOf.set(arm.edge * 2 + arm.end, { j, group: !d0 || Math.abs(arm.dir.x * d0.x + arm.dir.y * d0.y) > 0.6 ? 0 : 1 });
    });
  }
  /** What a signal shows to one pair of arms just now. */
  light(j: number, group: number): number {
    const start = group ? CYCLE[0] + CYCLE[1] + CYCLE[2] : 0;
    const [g, y] = group ? [CYCLE[3], CYCLE[4]] : [CYCLE[0], CYCLE[1]];
    const t = (this.time + j * 7.31 - start + 2 * PERIOD) % PERIOD;
    return t < g ? GREEN : t < g + y ? YELLOW : RED;
  }
  /** The signal phase for the arm a street end comes in by: junction, pair, and whether there are signals. */
  armAt(edge: number, end: 0 | 1): { j: number; group: number; signal: boolean } | null {
    const a = this.armOf.get(edge * 2 + end);
    return a ? { ...a, signal: this.net.roads.junctions[a.j].signal } : null;
  }
  private lanesOf(leg: Leg): number[] {
    return this.net.lanes[leg.edge * 2 + (leg.b >= leg.a ? 0 : 1)];
  }
  /** Which way a car turns from one leg into the next: + right, - left, in radians. */
  private turnOf(a: Leg, b: Leg): number {
    const p = this.net.at(a.edge, a.b, a.x, [0, 0, 0, 1, 0]);
    const q = this.net.at(b.edge, b.a, b.x, [0, 0, 0, 1, 0]);
    const [sa, sb] = [a.b >= a.a ? 1 : -1, b.b >= b.a ? 1 : -1];
    let d = Math.atan2(sb * q[4], sb * q[3]) - Math.atan2(sa * p[4], sa * p[3]);
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    return d;
  }
  /** Lanes to drive in: in from a turn the nearest lane, out for the next turn the lane it leaves from. */
  private planLanes(car: Car, legs: Leg[]): void {
    let lane = 0;
    for (let i = 0; i < legs.length; i++) {
      const leg = legs[i];
      const n = this.lanesOf(leg).length;
      if (i) {
        const t = this.turnOf(legs[i - 1], leg);
        lane = t > 0.4 ? 0 : t < -0.4 ? n - 1 : Math.min(lane, n - 1);
      }
      const t = i + 1 < legs.length ? this.turnOf(leg, legs[i + 1]) : 1;
      leg.want = n < 2 ? 0 : t > 0.4 ? 0 : t < -0.4 ? n - 1 : (car.id + i) % n;
      leg.lane = Math.min(lane, n - 1);
      leg.x = this.lanesOf(leg)[leg.lane];
      lane = leg.want;
    }
  }
  /** Room to move over into lane `to` beside the car: ahead, and behind for whoever comes along there. */
  private clear(leg: Leg, to: number, car: Car): boolean {
    const tmp = { ...leg, lane: to };
    return this.ahead(tmp, car.s, car) > 6 && this.behind(tmp, car.s) > car.len + 8 + car.v * 0.6;
  }

  add(veh: number, model: string, tint: number, at: Space, keen: number): Car {
    const car: Car = {
      id: this.nextId++, veh, model, tint, len: CAR_SIZE.get(model)?.len ?? 4.5, x: at.x, y: at.y, h: at.h, yaw: at.yaw, phase: PARKED, v: 0, keen, people: [],
      legs: [], li: 0, s: 0, u: 0, curve: [], clen: 0, yaw0: 0, yaw1: 0, dest: null, done: null, lock: -1, key: -1, wait: 0, lc: -1, lx0: 0, lcAt: -99, key2: -1,
    };
    this.cars.set(car.id, car);
    return car;
  }
  remove(car: Car): void {
    this.leaveLane(car);
    this.cars.delete(car.id);
    const at = this.after(car.id - 1);
    if (this.moving[at] === car) this.moving.splice(at, 1);
  }
  /** The cars that are not standing parked, by id: the order of `cars`, which `step` goes through. Most cars stand parked most of the time. */
  private moving: Car[] = [];
  /** Where in `moving` the first car after id `id` is. */
  private after(id: number): number {
    const list = this.moving;
    let [lo, hi] = [0, list.length];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].id <= id) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** Sends a parked car to another space; `done` is called when it stands there. False if no road leads there. */
  depart(car: Car, dest: Space, done: () => void): boolean {
    const net = this.net;
    this.leaveLane(car);
    const from = net.kerb(car.x, car.y, 'drive', car.legs.length ? car.legs[car.legs.length - 1].edge : -1);
    const to = net.kerb(dest.x, dest.y, 'drive', dest.edge);
    if (!from || !to) return this.fail('kerb');
    const legs = (dest.side ? net.legs('drive', from, to, dest.side) : null) ?? net.legs('drive', from, to);
    if (!legs) return this.fail('noroute');
    if (!legs.length || legs.some((l) => Number.isNaN(l.x))) return this.fail('nolane');
    // Join the lane a little ahead of the space, and leave it a little short of the one driven to.
    const first = legs[0];
    const d0 = Math.sign(first.b - first.a) || 1;
    first.a = Math.min(net.len[first.edge], Math.max(0, first.a + d0 * Math.min(6, Math.abs(first.b - first.a) * 0.5)));
    const last = legs[legs.length - 1];
    const d1 = Math.sign(last.b - last.a) || 1;
    last.b = last.b - d1 * Math.min(5, Math.abs(last.b - last.a) * 0.5);
    if (legs.some((l) => !this.lanesOf(l) || this.lanesOf(l).some((x) => Number.isNaN(x)))) return this.fail('nolane');
    this.planLanes(car, legs);
    car.legs = legs;
    car.li = 0;
    car.s = 0;
    car.dest = dest;
    car.done = done;
    car.phase = LEAVING;
    const at = this.after(car.id - 1);
    if (this.moving[at] !== car) this.moving.splice(at, 0, car);
    car.u = -1;
    car.wait = 0;
    car.v = 0;
    this.stats.trips++;
    return true;
  }

  private laneKey(leg: Leg): number {
    return (leg.edge * 2 + (leg.b >= leg.a ? 0 : 1)) * 4 + (leg.lane ?? 0);
  }
  private joinLane(car: Car): void {
    car.key = this.laneKey(car.legs[car.li]);
    const list = this.lanes.get(car.key);
    if (list) list.push(car);
    else this.lanes.set(car.key, [car]);
  }
  private leaveLane(car: Car): void {
    this.leaveKey2(car);
    car.lc = -1;
    if (car.key < 0) return;
    const list = this.lanes.get(car.key)!;
    const i = list.indexOf(car);
    if (i >= 0) list.splice(i, 1);
    car.key = -1;
  }
  private leaveKey2(car: Car): void {
    if (car.key2 < 0) return;
    const list = this.lanes.get(car.key2);
    const i = list ? list.indexOf(car) : -1;
    if (i >= 0) list!.splice(i, 1);
    car.key2 = -1;
  }
  /** Distance to the nearest car ahead in the same lane, bumper to bumper, from a point `s` metres along a leg. */
  private ahead(leg: Leg, s: number, self: Car | null): number {
    let gap = Infinity;
    const sign = leg.b >= leg.a ? 1 : -1;
    for (const c of this.lanes.get(this.laneKey(leg)) ?? []) {
      if (c === self) continue;
      const cl = c.legs[c.li];
      const d = sign * (cl.a + sign * c.s - leg.a) - s - c.len / 2;
      if (d > -c.len / 2 && d < gap) gap = d;
    }
    return gap;
  }
  private behind(leg: Leg, s: number): number {
    let gap = Infinity;
    const sign = leg.b >= leg.a ? 1 : -1;
    for (const c of this.lanes.get(this.laneKey(leg)) ?? []) {
      const cl = c.legs[c.li];
      const d = s - sign * (cl.a + sign * c.s - leg.a);
      if (d > 0 && d < gap) gap = d;
    }
    return gap;
  }
  private place(car: Car): void {
    const leg = car.legs[car.li];
    const sign = leg.b >= leg.a ? 1 : -1;
    const u = car.lc;
    const x = u >= 0 ? car.lx0 + (leg.x - car.lx0) * ease(u) : leg.x;
    const p = this.net.at(leg.edge, leg.a + sign * car.s, x, this.p);
    car.x = p[0];
    car.h = p[1];
    car.y = p[2];
    // Moving across, it points a little the way it goes.
    const slip = u >= 0 ? ((leg.x - car.lx0) * 6 * u * (1 - u)) / LC_TIME : 0;
    car.yaw = Math.atan2(sign * p[4], sign * p[3]) + sign * Math.atan2(slip, Math.max(2, car.v));
  }
  /** A curve from where the car stands to a point with a heading: bends through where the two headings meet. */
  private bend(car: Car, x1: number, y1: number, h1: number, yaw1: number, loose: boolean): void {
    const [x0, y0] = [car.x, car.y];
    const [c1, s1] = [Math.cos(yaw1), Math.sin(yaw1)];
    const d = Math.hypot(x1 - x0, y1 - y0);
    let [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
    if (loose) {
      [cx, cy] = [x1 - c1 * Math.min(6, d * 0.6), y1 - s1 * Math.min(6, d * 0.6)];
    } else {
      const [c0, s0] = [Math.cos(car.yaw), Math.sin(car.yaw)];
      const det = c0 * -s1 + s0 * c1;
      if (Math.abs(det) > 0.15) {
        const t = ((x1 - x0) * -s1 + (y1 - y0) * c1) / det;
        const w = ((x1 - x0) * -s0 + (y1 - y0) * c0) / det;
        if (t > 0 && w > 0 && t < d * 2 && w < d * 2) [cx, cy] = [x0 + c0 * t, y0 + s0 * t];
      }
    }
    car.curve = [x0, y0, cx, cy, x1, y1, car.h, h1];
    car.clen = Math.max(0.5, (Math.hypot(cx - x0, cy - y0) + Math.hypot(x1 - cx, y1 - cy) + d) / 2);
    car.yaw0 = car.yaw;
    car.yaw1 = yaw1;
    car.u = 0;
  }
  private along(car: Car, free: boolean): void {
    const [x0, y0, cx, cy, x1, y1, h0, h1] = car.curve;
    const u = Math.min(1, car.u);
    const w = 1 - u;
    car.x = w * w * x0 + 2 * w * u * cx + u * u * x1;
    car.y = w * w * y0 + 2 * w * u * cy + u * u * y1;
    car.h = h0 + (h1 - h0) * u;
    // Through a junction the car points along its path; in and out of a space it swings round from one heading to the other.
    car.yaw = free ? turn(car.yaw0, car.yaw1, ease(u)) : Math.atan2(2 * w * (cy - y0) + 2 * u * (y1 - cy), 2 * w * (cx - x0) + 2 * u * (x1 - cx));
  }
  private nodeAfter(leg: Leg): number {
    const e = this.net.city.graph.edges[leg.edge];
    const node = leg.b >= leg.a ? e.b : e.a;
    const j = this.net.junction[node];
    return j >= 0 ? j : 100000 + node;
  }

  step(dt: number): void {
    this.time += dt;
    const net = this.net;
    const list = this.moving;
    // Cars set off by what happens on the way are gone through too, if they come later in the order.
    for (let id = -1, at = this.after(-1); at < list.length; at = this.after(id)) {
      const car = list[at];
      id = car.id;
      if (car.phase === PARKED) continue;
      if (car.phase === LEAVING) {
        const leg = car.legs[0];
        if (car.u < 0) {
          // Waits for a gap in the lane.
          car.wait += dt;
          if (car.wait < 1.5 || (car.wait < 40 && (this.ahead(leg, 0, null) < 5 || this.behind(leg, 0) < 14))) continue;
          const sign = leg.b >= leg.a ? 1 : -1;
          const p = net.at(leg.edge, leg.a, leg.x, this.p);
          this.bend(car, p[0], p[2], p[1], Math.atan2(sign * p[4], sign * p[3]), true);
          car.wait = 0;
        }
        car.v = Math.min(3, car.v + 1.5 * dt);
        car.u += (car.v * dt) / car.clen;
        this.along(car, true);
        if (car.u >= 1) {
          car.phase = DRIVING;
          car.s = 0;
          this.joinLane(car);
          this.place(car);
        }
        continue;
      }
      if (car.phase === ARRIVING) {
        car.v = Math.max(1.5, Math.min(3, car.v - 2 * dt));
        car.u += (car.v * dt) / car.clen;
        this.along(car, true);
        if (car.u >= 1) {
          const d = car.dest!;
          [car.x, car.y, car.h, car.yaw, car.phase, car.v] = [d.x, d.y, d.h, d.yaw, PARKED, 0];
          const done = car.done;
          car.done = null;
          done?.();
        }
        continue;
      }
      if (car.phase === TURNING) {
        car.v = Math.min(Math.max(car.v, 2) + 1.5 * dt, 7.5);
        car.u += (car.v * dt) / car.clen;
        if (car.u >= 1) {
          const lock = this.locks.get(car.lock);
          if (lock) lock.count--;
          car.lock = -1;
          car.li++;
          car.s = 0;
          car.phase = DRIVING;
          this.joinLane(car);
          this.place(car);
        } else this.along(car, false);
        continue;
      }
      // --- In a lane. ---
      const leg = car.legs[car.li];
      const length = Math.abs(leg.b - leg.a);
      const rem = length - car.s;
      const last = car.li === car.legs.length - 1;
      let go = true;
      let lockKey = -1;
      let group = leg.edge;
      const next = last ? null : car.legs[car.li + 1];
      const arm = next ? this.armOf.get(leg.edge * 2 + (leg.b >= leg.a ? 1 : 0)) : undefined;
      const signal = !!arm && net.roads.junctions[arm.j].signal;
      if (next && signal && rem < 45) {
        // Stops at the line on red, and on yellow when there is room to stop; nobody drives in without room to leave.
        const light = this.light(arm!.j, arm!.group);
        const room = rem - 1.5;
        const brake = (car.v * car.v) / (2 * 4) + 1;
        if (light === RED && (car.v < 3 || room > (car.v * car.v) / (2 * 7))) go = false;
        else if (light === YELLOW && (car.v < 1 || room > brake)) go = false;
        if (!go && room < 3 && car.v < 0.5 && light === RED) car.wait = 0;
        if (rem < 30 && this.ahead(next, 0, null) < 7 && car.wait < 90) go = false;
      } else if (next && rem < 30) {
        // Without signals the pair of arms already going on goes on, the others wait their turn; nobody drives in without room to leave.
        lockKey = this.nodeAfter(leg);
        if (arm) group = arm.group;
        const lock = this.locks.get(lockKey);
        const held = lock && lock.count > 0 && (lock.group !== group || this.time - lock.since > 14);
        if ((held || this.ahead(next, 0, null) < 7) && car.wait < 75) go = false;
      }
      // Over to the lane for the next turn, or into the next lane to pass a slow car; never in the last stretch before a junction.
      const lanes = this.lanesOf(leg);
      if (car.lc >= 0) {
        car.lc += dt / LC_TIME;
        if (car.lc >= 1) {
          car.lc = -1;
          this.leaveKey2(car);
        }
      } else if (lanes.length > 1 && rem > 35 && car.s > 8 && this.time - car.lcAt > 5) {
        const cur = leg.lane ?? 0;
        const want = leg.want ?? cur;
        let to = -1;
        if (want !== cur) to = cur + Math.sign(want - cur);
        else if (rem > 70 && car.v < net.speed[leg.edge] * car.keen * 0.6) {
          const g = this.ahead(leg, car.s, car);
          if (g < 22)
            for (const k of [cur + 1, cur - 1])
              if (k >= 0 && k < lanes.length && this.ahead({ ...leg, lane: k }, car.s, car) > g + 25) {
                to = k;
                break;
              }
        }
        if (to >= 0 && to < lanes.length && this.clear(leg, to, car)) {
          car.lx0 = leg.x;
          car.key2 = car.key;
          leg.lane = to;
          leg.x = lanes[to];
          car.key = this.laneKey(leg);
          const list = this.lanes.get(car.key);
          if (list) list.push(car);
          else this.lanes.set(car.key, [car]);
          car.lc = 0;
          car.lcAt = this.time;
          this.stats.changes++;
        }
      }
      const stop = last || !go ? rem - (last ? 0 : 1.5) : Infinity;
      const gap = Math.min(this.ahead(leg, car.s, car) - car.len / 2 - 2, stop);
      const limit = net.speed[leg.edge] * car.keen * (rem < 22 && next ? 0.55 : 1);
      const want = Math.min(limit, Math.sqrt(Math.max(0, 2 * 3 * gap)));
      car.v = want > car.v ? Math.min(want, car.v + 2.2 * dt) : Math.max(want, car.v - 5 * dt);
      const move = Math.max(0, Math.min(car.v * dt, gap));
      car.s += move;
      car.wait = car.v < 0.3 ? car.wait + dt : 0;
      if (length - car.s <= (last ? 0.3 : 1.6) && (last || go)) {
        if (!(last && car.hold)) this.leaveLane(car);
        this.place(car);
        if (last) {
          const d = car.dest!;
          this.bend(car, d.x, d.y, d.h, d.yaw, false);
          // Whichever way round is nearer; the space decides how the car ends up standing.
          car.phase = ARRIVING;
        } else {
          if (car.wait >= 75 && !signal) this.stats.forced++;
          const nl = next!;
          const sign = nl.b >= nl.a ? 1 : -1;
          const p = net.at(nl.edge, nl.a, nl.x, this.p);
          if (lockKey >= 0) {
            const lock = this.locks.get(lockKey);
            if (lock && lock.count > 0) lock.count++;
            else this.locks.set(lockKey, { group, count: 1, since: this.time });
          }
          car.lock = lockKey;
          this.bend(car, p[0], p[2], p[1], Math.atan2(sign * p[4], sign * p[3]), false);
          car.phase = TURNING;
          if (car.clen < 1) car.u = 1;
        }
        car.wait = 0;
        continue;
      }
      this.place(car);
    }
    if (list.some((c) => c.phase === PARKED)) this.moving = list.filter((c) => c.phase !== PARKED);
  }
}
