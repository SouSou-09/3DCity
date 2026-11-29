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
}

const turn = (a: number, b: number, f: number): number => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * f;
};
const ease = (u: number): number => u * u * (3 - 2 * u);

/** Cars under way: each follows its lane behind the one in front, and junctions let one street through at a time. */
export class Traffic {
  readonly cars = new Map<number, Car>();
  private lanes = new Map<number, Car[]>();
  private locks = new Map<number, { edge: number; count: number; since: number }>();
  private nextId = 1;
  private p = [0, 0, 0, 1, 0];
  time = 0;
  /** Cars that set off, and those that had to be let through a junction after waiting too long. */
  stats = { trips: 0, forced: 0 };
  why: Record<string, number> = {};
  private fail(why: string): false {
    this.why[why] = (this.why[why] ?? 0) + 1;
    return false;
  }

  constructor(private net: Network) {}

  add(veh: number, model: string, tint: number, at: Space, keen: number): Car {
    const car: Car = {
      id: this.nextId++, veh, model, tint, len: CAR_SIZE.get(model)?.len ?? 4.5, x: at.x, y: at.y, h: at.h, yaw: at.yaw, phase: PARKED, v: 0, keen, people: [],
      legs: [], li: 0, s: 0, u: 0, curve: [], clen: 0, yaw0: 0, yaw1: 0, dest: null, done: null, lock: -1, key: -1, wait: 0,
    };
    this.cars.set(car.id, car);
    return car;
  }
  remove(car: Car): void {
    this.leaveLane(car);
    this.cars.delete(car.id);
  }

  /** Sends a parked car to another space; `done` is called when it stands there. False if no road leads there. */
  depart(car: Car, dest: Space, done: () => void): boolean {
    const net = this.net;
    const from = net.kerb(car.x, car.y, 'drive', car.legs.length ? car.legs[car.legs.length - 1].edge : -1);
    const to = net.kerb(dest.x, dest.y, 'drive', dest.edge);
    if (!from || !to) return this.fail('kerb');
    const legs = net.legs('drive', from, to);
    if (!legs) return this.fail('noroute');
    if (!legs.length || legs.some((l) => Number.isNaN(l.x))) return this.fail('nolane');
    // Join the lane a little ahead of the space, and leave it a little short of the one driven to.
    const first = legs[0];
    const d0 = Math.sign(first.b - first.a) || 1;
    first.a = Math.min(net.len[first.edge], Math.max(0, first.a + d0 * Math.min(6, Math.abs(first.b - first.a) * 0.5)));
    const last = legs[legs.length - 1];
    const d1 = Math.sign(last.b - last.a) || 1;
    last.b = last.b - d1 * Math.min(5, Math.abs(last.b - last.a) * 0.5);
    car.legs = legs;
    car.li = 0;
    car.s = 0;
    car.dest = dest;
    car.done = done;
    car.phase = LEAVING;
    car.u = -1;
    car.wait = 0;
    car.v = 0;
    this.stats.trips++;
    return true;
  }

  private laneKey(leg: Leg): number {
    return leg.edge * 2 + (leg.b >= leg.a ? 0 : 1);
  }
  private joinLane(car: Car): void {
    car.key = this.laneKey(car.legs[car.li]);
    const list = this.lanes.get(car.key);
    if (list) list.push(car);
    else this.lanes.set(car.key, [car]);
  }
  private leaveLane(car: Car): void {
    if (car.key < 0) return;
    const list = this.lanes.get(car.key)!;
    const i = list.indexOf(car);
    if (i >= 0) list.splice(i, 1);
    car.key = -1;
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
    const p = this.net.at(leg.edge, leg.a + sign * car.s, leg.x, this.p);
    car.x = p[0];
    car.h = p[1];
    car.y = p[2];
    car.yaw = Math.atan2(sign * p[4], sign * p[3]);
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
    for (const car of this.cars.values()) {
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
      const next = last ? null : car.legs[car.li + 1];
      if (next && rem < 30) {
        // The junction is taken by one street at a time, and nobody drives into it without room to leave it.
        lockKey = this.nodeAfter(leg);
        const lock = this.locks.get(lockKey);
        const held = lock && lock.count > 0 && (lock.edge !== leg.edge || this.time - lock.since > 14);
        if ((held || this.ahead(next, 0, null) < 7) && car.wait < 75) go = false;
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
        this.leaveLane(car);
        this.place(car);
        if (last) {
          const d = car.dest!;
          this.bend(car, d.x, d.y, d.h, d.yaw, false);
          // Whichever way round is nearer; the space decides how the car ends up standing.
          car.phase = ARRIVING;
        } else {
          if (car.wait >= 75) this.stats.forced++;
          const nl = next!;
          const sign = nl.b >= nl.a ? 1 : -1;
          const p = net.at(nl.edge, nl.a, nl.x, this.p);
          const lock = this.locks.get(lockKey);
          if (lock && lock.count > 0) lock.count++;
          else this.locks.set(lockKey, { edge: leg.edge, count: 1, since: this.time });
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
  }
}
