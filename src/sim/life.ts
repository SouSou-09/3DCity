import { Rng } from '../core/rng';
import { City } from '../gen/city';
import { OpenSpace } from '../place/openSpace';
import { RoadModel } from '../place/roadModel';
import { hash } from '../place/site';
import { StreetFurniture } from '../place/streetFurniture';
import { FreeSpace, Vehicles } from '../place/vehicles';
import { Kerb, Network } from './network';
import { HOBBY_NAME, Home, JOBS, Place, PlaceKind, Population, Resident, natureOf, populate } from './residents';
import { Car, Space, Traffic } from './traffic';
import { Halt, Transit, Trip } from './transit';
import { RailModel } from '../place/railModel';

export type PoseKind = 'walk' | 'jog' | 'stand' | 'talk' | 'sit' | 'garden';
export const POSE_KINDS: PoseKind[] = ['walk', 'jog', 'stand', 'talk', 'sit', 'garden'];
/** Clothes: everyday, for work, for running. */
export type Dress = 0 | 1 | 2;

/** Somewhere a person can stand: a door or a point out of doors, with the kerb it is reached from. */
interface Spot {
  x: number;
  y: number;
  h: number;
  kerb: Kerb | null;
  via?: [number, number];
}
type Dest = { t: 'home' } | { t: 'place'; id: number } | { t: 'spot'; spot: Spot };
type Step =
  | { k: 'in'; until: number; dur?: number; act: string; free?: boolean }
  | { k: 'out'; until: number; dur?: number; act: string; pose: PoseKind; yaw?: number; seat?: number; leisure?: boolean }
  | { k: 'go'; to: Dest; by: 'auto' | 'walk' | 'car'; act: string; jog?: boolean; leisure?: boolean; direct?: boolean }
  | { k: 'walk'; to: Spot; arrive: number; act: string; jog?: boolean; leisure?: boolean; direct?: boolean }
  | { k: 'drive'; near: Spot; lot: number; home?: boolean; act: string }
  | { k: 'ride'; trip: Trip; act: string; wait: string; off: Spot }
  | { k: 'meet'; home: number }
  | { k: 'party'; chance: number }
  | { k: 'drop' }
  | { k: 'bag'; on: boolean }
  | { k: 'dress'; as: Dress };

const INSIDE = 0;
const WALKING = 1;
const STANDING = 2;
const IN_CAR = 3;
const RIDING = 4;
const FOLLOWING = 5;
export const MODE_NAME = ['屋内', '歩行中', '屋外', '車で移動中', 'バス・電車で移動中', '同行中'];

interface Agent {
  id: number;
  plan: Step[];
  pi: number;
  /** -1 at home, a place's id, or -2 out of doors. */
  at: number;
  mode: number;
  spot: Spot | null;
  path: Float32Array | null;
  cum: Float32Array | null;
  t0: number;
  d0: number;
  pace: number;
  yaw: number;
  pose: PoseKind;
  act: string;
  wake: number;
  bag: boolean;
  dress: Dress;
  leisure: boolean;
  leader: number;
  party: number[] | null;
  car: Car | null;
  /** Until when it stands talking, with whom, and when it last did. */
  talkUntil: number;
  pal: number;
  chatAt: number;
  slot: number;
}
export interface Seen {
  id: number;
  x: number;
  h: number;
  y: number;
  yaw: number;
  pose: PoseKind;
  /** Metres walked, for the stride. */
  phase: number;
  bag: boolean;
  dress: Dress;
}
export interface LifeWorld {
  city: City;
  roads: RoadModel;
  open: OpenSpace;
  furniture: StreetFurniture;
  vehicles: Vehicles;
  /** The stations as built, for the trains; without it no trains run. */
  rail?: RailModel;
}
const DAY = 86400;
const DAYS = ['月', '火', '水', '木', '金', '土', '日'];
const PLACE_NAME: Record<PlaceKind, string> = {
  shop: '店', food: '飲食店', bank: '銀行', gas: 'ガソリンスタンド', garage: '自動車修理工場', bigbox: '大型店', office: 'オフィス', hotel: 'ホテル', factory: '工場・倉庫', school: '学校',
  university: '大学', hospital: '病院', clinic: '診療所', fire: '消防署', police: '警察署', church: '教会', library: '図書館', hall: '役所', post: '郵便局', museum: '博物館', community: '集会所',
};
const ROLE_NAME: Record<Resident['role'], string> = { head: '世帯主', partner: '配偶者', child: '子', elder: '親', mate: '同居人' };
const HOME_ACTS = ['家でくつろいでいる', '家事をしている', '音楽を聴いている', '昼寝をしている', '家で片づけをしている'];
const NO_CAR = /taxi|police|truck-box/;

/** The lives of everyone in the city: where each person is and what they are doing, from one moment to the next. */
export class Life {
  readonly pop: Population;
  readonly net: Network;
  readonly traffic: Traffic;
  /** Seconds since Monday 00:00. */
  time = 7 * 3600;
  private agents: Agent[] = [];
  private heapT: number[] = [];
  private heapI: number[] = [];
  private outside: number[] = [];
  private seed: number;
  private homeKerb: (Kerb | null | undefined)[] = [];
  private placeKerb: (Kerb | null | undefined)[] = [];
  private near = new Map<number, { shops: number[]; food: number[]; homes: number[]; parks: number[]; church: number }>();
  private byKind = new Map<PlaceKind, Place[]>();
  private placeGrid = new Map<number, number[]>();
  private homeGrid = new Map<number, number[]>();
  private benches: { x: number; y: number; h: number; yaw: number; busy: boolean; park: number }[] = [];
  private benchGrid = new Map<number, number[]>();
  private stops: Halt[] = [];
  readonly transit: Transit;
  /** The parked car each household keeps (-1: none), and the car while it is out. */
  readonly homeCar: Int32Array;
  private carOut: (Car | null)[] = [];
  private free: FreeSpace[];
  private taken: Uint8Array;
  private freeGrid = new Map<number, number[]>();
  private freeByLot = new Map<number, number[]>();
  private held = new Map<number, number>();
  private lastChat = 0;
  private q: Seen = { id: 0, x: 0, h: 0, y: 0, yaw: 0, pose: 'stand', phase: 0, bag: false, dress: 0 };
  /** Called when a parked car of the city leaves its place (false) or comes back to it (true). */
  onCar: ((veh: number, shown: boolean) => void) | null = null;
  /** Why plans went wrong, by reason. */
  why: Record<string, number> = {};
  private stuck(why: string): void {
    this.stats.stuck++;
    this.why[why] = (this.why[why] ?? 0) + 1;
  }
  stats = { chats: 0, visits: 0, walks: 0, drives: 0, rides: 0, parties: 0, stuck: 0, cars: 0, walkedOn: 0 };

  /** `start` is the hour of Monday the city wakes up to. */
  constructor(readonly world: LifeWorld, pop?: Population, start = 7) {
    const { city, roads, open, furniture, vehicles } = world;
    this.seed = city.config.seed;
    this.pop = pop ?? populate(city, open.buildings);
    this.net = new Network(city, roads);
    this.traffic = new Traffic(this.net);
    for (const p of this.pop.places) {
      const same = this.byKind.get(p.kind);
      if (same) same.push(p);
      else this.byKind.set(p.kind, [p]);
      const k = Math.floor(p.x / 200) * 4096 + Math.floor(p.y / 200);
      const cell = this.placeGrid.get(k);
      if (cell) cell.push(p.id);
      else this.placeGrid.set(k, [p.id]);
    }
    for (const h of this.pop.homes) {
      const k = Math.floor(h.x / 80) * 4096 + Math.floor(h.y / 80);
      const list = this.homeGrid.get(k);
      if (list) list.push(h.id);
      else this.homeGrid.set(k, [h.id]);
    }
    // Benches in the parks and along the streets.
    for (const it of open.items) if (it.kind === 'bench') this.benches.push({ x: it.x, y: it.y, h: it.h, yaw: it.yaw, busy: false, park: it.park ?? -1 });
    for (const it of furniture.items) {
      if (it.kind === 'bench') this.benches.push({ x: it.x, y: it.y, h: it.h, yaw: it.yaw, busy: false, park: -1 });
      if (it.kind === 'busstop') this.stops.push({ x: it.x, y: it.y, h: it.h, edge: it.edge ?? -1 });
    }
    this.benches.forEach((b, i) => {
      const k = Math.floor(b.x / 120) * 4096 + Math.floor(b.y / 120);
      this.benchGrid.set(k, [...(this.benchGrid.get(k) ?? []), i]);
    });
    this.transit = new Transit(this.net, this.traffic, this.stops, city, roads, world.rail, (x, y) => open.site.heightAt(x, y), {
      board: (id) => this.boarded(id),
      alight: (id) => this.alighted(id),
    }, this.seed);
    // Places to leave a car.
    this.free = vehicles.free;
    this.taken = new Uint8Array(this.free.length);
    this.free.forEach((f, i) => {
      const k = Math.floor(f.x / 80) * 4096 + Math.floor(f.y / 80);
      this.freeGrid.set(k, [...(this.freeGrid.get(k) ?? []), i]);
      if (f.lot !== undefined) this.freeByLot.set(f.lot, [...(this.freeByLot.get(f.lot) ?? []), i]);
    });
    // --- Whose car is whose: the one on the household's own lot, else one at the kerb near by. ---
    this.homeCar = new Int32Array(this.pop.homes.length).fill(-1);
    const byLot = new Map<number, number[]>();
    const kerbGrid = new Map<number, number[]>();
    vehicles.items.forEach((v, i) => {
      if (NO_CAR.test(v.model)) return;
      if (v.lot !== undefined) byLot.set(v.lot, [...(byLot.get(v.lot) ?? []), i]);
      else kerbGrid.set(Math.floor(v.x / 60) * 4096 + Math.floor(v.y / 60), [...(kerbGrid.get(Math.floor(v.x / 60) * 4096 + Math.floor(v.y / 60)) ?? []), i]);
    });
    const owned = new Uint8Array(vehicles.items.length);
    for (const pass of [0, 1])
      for (const home of this.pop.homes) {
        if (this.homeCar[home.id] >= 0 || !home.people.some((p) => this.pop.people[p].drives)) continue;
        const wants = hash(this.seed, 4401, home.id) < (home.kind === 'house' || home.kind === 'duplex' ? 0.97 : home.kind === 'tower' ? 0.45 : 0.6) + home.wealth * 0.1;
        if (!wants) continue;
        if (pass === 0) {
          const own = (byLot.get(home.lot) ?? []).find((i) => !owned[i]);
          if (own !== undefined) [this.homeCar[home.id], owned[own]] = [own, 1];
          continue;
        }
        let [best, d] = [-1, 70];
        for (let i = -1; i <= 1; i++)
          for (let j = -1; j <= 1; j++)
            for (const c of kerbGrid.get((Math.floor(home.x / 60) + i) * 4096 + Math.floor(home.y / 60) + j) ?? []) {
              const v = vehicles.items[c];
              if (!owned[c] && Math.hypot(v.x - home.x, v.y - home.y) < d) [best, d] = [c, Math.hypot(v.x - home.x, v.y - home.y)];
            }
        if (best >= 0) [this.homeCar[home.id], owned[best]] = [best, 1];
      }
    this.stats.cars = this.homeCar.reduce((a, c) => a + (c >= 0 ? 1 : 0), 0);
    // --- Everyone starts the week at home. ---
    for (const p of this.pop.people) {
      const calm = p.traits[4];
      const pace = (p.age < 12 ? 1.0 + p.age * 0.02 : p.age > 60 ? Math.max(0.75, 1.36 - (p.age - 60) * 0.014) : 1.36) * (0.92 + 0.2 * (1 - calm));
      this.agents.push({
        id: p.id, plan: [], pi: 0, at: -1, mode: INSIDE, spot: null, path: null, cum: null, t0: 0, d0: 0, pace, yaw: 0, pose: 'stand', act: '', wake: NaN, bag: false, dress: 0,
        leisure: false, leader: -1, party: null, car: null, talkUntil: 0, pal: -1, chatAt: -1e9, slot: -1,
      });
    }
    this.time = start * 3600;
    // Whatever each person would already have done by the hour the city starts at is taken as done: they are where it left them.
    this.warming = true;
    for (const a of this.agents) this.run(a);
    this.warming = false;
  }
  private warming = false;
  /** Puts someone at the end of a trip without making it. */
  private arriveAt(a: Agent, st: Step & { k: 'go' }): void {
    const P = this.pop.people[a.id];
    const H = this.pop.homes[P.home];
    // Whoever would have driven there has the household's car standing there too, to drive home in.
    if (st.to.t === 'place' && st.by !== 'walk' && a.mode === INSIDE && a.at === -1 && P.drives && this.homeCar[H.id] >= 0 && !this.carOut[H.id]) {
      const pl = this.pop.places[st.to.id];
      const found = Math.hypot(pl.x - H.x, pl.y - H.y) > 650 ? this.findSpace(pl.x, pl.y, pl.lot) : null;
      if (found) {
        const veh = this.homeCar[H.id];
        const v = this.world.vehicles.items[veh];
        a.car = this.carOut[H.id] = this.traffic.add(veh, v.model, v.tint, found.space, 0.85 + 0.3 * (1 - P.traits[4]));
        this.held.set(a.car.id, found.index);
      }
    }
    if (st.to.t === 'home' && a.car) this.park(a, true);
    if (st.to.t === 'spot') {
      a.at = -2;
      a.spot = st.to.spot;
      this.setMode(a, STANDING);
      a.pose = 'stand';
      return;
    }
    a.at = st.to.t === 'home' ? -1 : st.to.id;
    a.spot = null;
    this.setMode(a, INSIDE);
  }

  // --- Time ---
  get clock(): string {
    const d = Math.floor(this.time / DAY) % 7;
    const s = this.time % DAY;
    return `${DAYS[d]}曜 ${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
  }
  private schedule(a: Agent, t: number): void {
    a.wake = t;
    const [T, I] = [this.heapT, this.heapI];
    let i = T.length;
    T.push(t);
    I.push(a.id);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (T[p] <= t) break;
      T[i] = T[p];
      I[i] = I[p];
      i = p;
    }
    T[i] = t;
    I[i] = a.id;
  }
  private pop1(): number {
    const [T, I] = [this.heapT, this.heapI];
    const top = I[0];
    const t = T.pop()!;
    const id = I.pop()!;
    const n = T.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && T[c + 1] < T[c]) c++;
        if (T[c] >= t) break;
        T[i] = T[c];
        I[i] = I[c];
        i = c;
      }
      T[i] = t;
      I[i] = id;
    }
    return top;
  }

  /** Moves the city on by `dt` seconds. */
  step(dt: number): void {
    const n = Math.max(1, Math.min(10, Math.ceil(dt / 0.5)));
    for (let k = 0; k < n; k++) {
      this.time += dt / n;
      this.traffic.step(dt / n);
      this.transit.step(dt / n);
      while (this.heapT.length && this.heapT[0] <= this.time) {
        const t = this.heapT[0];
        const a = this.agents[this.pop1()];
        if (a.wake !== t) continue;
        a.wake = NaN;
        this.woke(a);
      }
    }
    if (this.time - this.lastChat >= 2) {
      this.lastChat = this.time;
      this.chats();
    }
  }

  // --- Where things are ---
  private kerbOfHome(h: Home): Kerb | null {
    let k = this.homeKerb[h.id];
    if (k === undefined) k = this.homeKerb[h.id] = this.net.kerb(h.x, h.y, 'walk', this.world.city.land.lots[h.lot].edge);
    return k;
  }
  private homeSpot(h: Home): Spot {
    return { x: h.x, y: h.y, h: h.h, kerb: this.kerbOfHome(h) };
  }
  private placeSpot(p: Place): Spot {
    let k = this.placeKerb[p.id];
    if (k === undefined) k = this.placeKerb[p.id] = this.net.kerb(p.x, p.y, 'walk', this.world.city.land.lots[p.lot].edge);
    return { x: p.x, y: p.y, h: p.h, kerb: k };
  }
  private spotAt(x: number, y: number, h?: number, hint = -1): Spot {
    return { x, y, h: h ?? this.world.open.site.heightAt(x, y), kerb: this.net.kerb(x, y, 'walk', hint) };
  }
  private kerbPoint(k: Kerb): [number, number, number] {
    const p = this.net.at(k.edge, k.s, this.net.walkX[k.edge * 2 + (k.side > 0 ? 1 : 0)]);
    return [p[0], p[1] + this.net.walkY[k.edge * 2 + (k.side > 0 ? 1 : 0)], p[2]];
  }
  private here(a: Agent): Spot {
    if (a.mode === INSIDE || !a.spot) return a.at >= 0 ? this.placeSpot(this.pop.places[a.at]) : this.homeSpot(this.pop.homes[this.pop.people[a.id].home]);
    return a.spot;
  }
  private kindGrids = new Map<string, Map<number, number[]>>();
  private closestAt = new Map<string, number[]>();
  /** The grid of places, of those kinds only. */
  private kindGrid(kinds: PlaceKind[]): Map<number, number[]> {
    const key = kinds.join();
    let g = this.kindGrids.get(key);
    if (!g) {
      g = new Map();
      for (const [k, ids] of this.placeGrid) {
        const some = ids.filter((id) => kinds.includes(this.pop.places[id].kind));
        if (some.length) g.set(k, some);
      }
      this.kindGrids.set(key, g);
    }
    return g;
  }
  private nearOf(h: Home): { shops: number[]; food: number[]; homes: number[]; parks: number[]; church: number } {
    let n = this.near.get(h.id);
    if (n) return n;
    const closest = (kinds: PlaceKind[], count: number): number[] => {
      // Homes of a building share a door, and so what is nearest it.
      const key = `${h.x},${h.y},${kinds.join()},${count}`;
      const known = this.closestAt.get(key);
      if (known) return known.slice();
      const found = nearest(kinds, count);
      this.closestAt.set(key, found);
      return found.slice();
    };
    const nearest = (kinds: PlaceKind[], count: number): number[] => {
      // Rings of cells outwards from the home, until enough are found that nothing further out could be nearer.
      const list: [number, number][] = [];
      const [cx, cy] = [Math.floor(h.x / 200), Math.floor(h.y / 200)];
      const grid = this.kindGrid(kinds);
      for (let r = 0; r <= 25; r++) {
        for (let i = -r; i <= r; i++)
          // The ring only: all of the first and last columns, the top and bottom cells of the others.
          for (let j = -r; j <= r; j += Math.abs(i) === r || r === 0 ? 1 : 2 * r) {
            for (const id of grid.get((cx + i) * 4096 + cy + j) ?? []) {
              const p = this.pop.places[id];
              list.push([Math.hypot(p.x - h.x, p.y - h.y) * (p.kind === 'bigbox' ? 0.5 : 1), id]);
            }
          }
        if (list.length >= count && list.filter((e) => e[0] <= r * 200).length >= count) break;
      }
      list.sort((a, b) => a[0] - b[0]);
      return list.slice(0, count).map((e) => e[1]);
    };
    const homes: [number, number][] = [];
    for (let i = -2; i <= 2; i++)
      for (let j = -2; j <= 2; j++)
        for (const o of this.homeGrid.get((Math.floor(h.x / 80) + i) * 4096 + Math.floor(h.y / 80) + j) ?? []) {
          const oh = this.pop.homes[o];
          if (o !== h.id && Math.hypot(oh.x - h.x, oh.y - h.y) < 150) homes.push([Math.hypot(oh.x - h.x, oh.y - h.y) + (oh.building === h.building ? 30 : 0), o]);
        }
    homes.sort((a, b) => a[0] - b[0]);
    // The parks within reach, nearest first.
    const parks = this.world.open.parks.map((p, i) => [Math.hypot(p.centre.x - h.x, p.centre.y - h.y), i]).filter((e) => e[0] < 1400).sort((a, b) => a[0] - b[0]).slice(0, 3).map((e) => e[1]);
    n = { shops: closest(['shop', 'bigbox'], 6), food: closest(['food'], 4), homes: homes.slice(0, 10).map((e) => e[1]), parks, church: closest(['church'], 1)[0] ?? -1 };
    this.near.set(h.id, n);
    return n;
  }

  /** The way on foot from one spot to another: [x, h, y] per point. Null if no street joins them. */
  private pathBetween(A: Spot, B: Spot, direct = false): Float32Array | null {
    const pts: number[] = [A.x, A.h, A.y];
    const add = (x: number, h: number, y: number): void => {
      const n = pts.length;
      if (Math.hypot(pts[n - 3] - x, pts[n - 1] - y) > 0.05) pts.push(x, Number.isNaN(h) ? pts[n - 2] : h, y);
    };
    const net = this.net;
    if (A.via) add(A.via[0], A.h, A.via[1]);
    const far = Math.hypot(A.x - B.x, A.y - B.y);
    if (!direct && A.kerb && B.kerb && far > 30) {
      const legs = net.legs('walk', A.kerb, B.kerb);
      if (!legs) return null;
      for (const leg of legs) {
        if (!net.line[leg.edge]) continue;
        const up = net.walkY[leg.edge * 2 + (leg.x > 0 ? 1 : 0)];
        const put = (s: number): void => {
          const p = net.at(leg.edge, s, leg.x);
          add(p[0], p[1] + up, p[2]);
        };
        const cum = net.cum[leg.edge];
        put(leg.a);
        if (leg.b > leg.a) {
          for (let k = 0; k < cum.length; k++) if (cum[k] > leg.a + 0.3 && cum[k] < leg.b - 0.3) put(cum[k]);
        } else for (let k = cum.length - 1; k >= 0; k--) if (cum[k] < leg.a - 0.3 && cum[k] > leg.b + 0.3) put(cum[k]);
        put(leg.b);
      }
    } else if (!direct && (!A.kerb || !B.kerb) && far > 60) return null;
    if (B.via) add(B.via[0], B.h, B.via[1]);
    add(B.x, B.h, B.y);
    if (pts.length < 6) pts.push(B.x + 0.1, B.h, B.y);
    return new Float32Array(pts);
  }

  // --- Cars ---
  private spaceOf(veh: number): Space {
    const v = this.world.vehicles.items[veh];
    return { x: v.x, y: v.y, h: v.h, yaw: v.yaw, edge: v.edge ?? (v.lot !== undefined ? this.world.city.land.lots[v.lot].edge : -1) };
  }
  /** A free place to leave a car at a lot or near a point; marks it taken. */
  private findSpace(x: number, y: number, lot: number): { space: Space; index: number } | null {
    const lots = this.world.city.land.lots;
    const give = (i: number): { space: Space; index: number } => {
      const f = this.free[i];
      this.taken[i] = 1;
      return { space: { x: f.x, y: f.y, h: f.h, yaw: f.yaw, edge: f.edge ?? (f.lot !== undefined ? lots[f.lot].edge : -1) }, index: i };
    };
    const own = (this.freeByLot.get(lot) ?? []).filter((i) => !this.taken[i]);
    if (own.length) return give(own.reduce((a, i) => (Math.hypot(this.free[i].x - x, this.free[i].y - y) < Math.hypot(this.free[a].x - x, this.free[a].y - y) ? i : a)));
    let [best, d] = [-1, 220];
    for (let i = -3; i <= 3; i++)
      for (let j = -3; j <= 3; j++)
        for (const c of this.freeGrid.get((Math.floor(x / 80) + i) * 4096 + Math.floor(y / 80) + j) ?? []) {
          const f = this.free[c];
          if (this.taken[c]) continue;
          // Other people's drives and the spaces of other people's flats are not for visitors.
          if (f.lot !== undefined && (f.where === 'drive' || lots[f.lot].use.startsWith('R'))) continue;
          const dd = Math.hypot(f.x - x, f.y - y) * (f.where === 'kerb' ? 1 : 1.3);
          if (dd < d) [best, d] = [c, dd];
        }
    return best >= 0 ? give(best) : null;
  }
  private beside(car: { x: number; y: number; h: number; yaw: number }, edge: number): Spot {
    return this.spotAt(car.x + Math.sin(car.yaw) * 1.5, car.y - Math.cos(car.yaw) * 1.5, car.h, edge);
  }

  // --- Plans ---
  private planDay(a: Agent): void {
    this.release(a);
    const P = this.pop.people[a.id];
    const H = this.pop.homes[P.home];
    const now = this.time;
    const day = Math.floor(now / DAY);
    const dow = day % 7;
    const T = (h: number): number => day * DAY + h * 3600;
    const r = new Rng((hash(this.seed, 5501, a.id, day) * 4294967296) >>> 0);
    const [open, tidy, social] = [P.traits[0], P.traits[1], P.traits[2]];
    const near = this.nearOf(H);
    const steps: Step[] = [];
    const has = (h: keyof typeof HOBBY_NAME): boolean => P.hobbies.includes(h);
    const homeAct = (): string => {
      const own: string[] = [];
      if (has('tv')) own.push('テレビを見ている');
      if (has('read')) own.push('本を読んでいる');
      if (has('game')) own.push('ゲームをしている');
      if (has('cook')) own.push('料理をしている');
      if (P.age < 6) return r.next() < 0.5 ? '家で遊んでいる' : 'おもちゃで遊んでいる';
      if (P.age < 18 && r.next() < 0.4) return '宿題をしている';
      return own.length && r.next() < 0.65 ? own[Math.floor(r.next() * own.length)] : HOME_ACTS[Math.floor(r.next() * HOME_ACTS.length)];
    };
    const home: Dest = { t: 'home' };
    const car = this.homeCar[H.id] >= 0 && P.drives;
    const adult = P.age >= 18;
    let t = now;

    /** One trip out and back; returns roughly how long it takes, or 0 and nothing planned if it cannot be made. */
    const outing = (kind: string): number => {
      const mark = steps.length;
      const d = trip(kind);
      if (!d) steps.length = mark;
      return d;
    };
    const trip = (kind: string): number => {
      const party = adult && (kind === 'park' || kind === 'shop' || kind === 'cafe' || kind === 'stroll' || kind === 'drive');
      if (party) steps.push({ k: 'party', chance: kind === 'park' ? 0.8 : kind === 'stroll' ? 0.45 : 0.5 });
      const end = (): void => {
        if (party) steps.push({ k: 'drop' });
      };
      if (kind === 'stroll' || kind === 'jog') {
        // Round the streets near by: out to one corner, on to another, and home.
        const k = this.kerbOfHome(H);
        if (!k) return 0;
        const jog = kind === 'jog';
        const reach = jog ? 500 + r.next() * 500 : 150 + r.next() * 350 * (P.age > 70 ? 0.6 : 1);
        const bench = !jog && r.next() < (P.age > 60 ? 0.5 : 0.2) ? this.findBench(H.x, H.y, reach + 100, -1) : -1;
        if (jog) steps.push({ k: 'dress', as: 2 });
        const label = jog ? 'ジョギングをしている' : '近所を散歩している';
        if (bench >= 0) {
          const b = this.benches[bench];
          steps.push({ k: 'go', to: { t: 'spot', spot: this.spotAt(b.x, b.y, b.h) }, by: 'walk', act: label, leisure: true });
          steps.push({ k: 'out', until: 0, dur: 300 + r.next() * 900, act: 'ベンチに座って休んでいる', pose: 'sit', yaw: b.yaw, seat: bench, leisure: true });
        } else {
          for (let i = 0; i < (jog ? 2 : 1); i++) {
            const g = this.world.city.graph;
            let node = r.next() < 0.5 ? g.edges[k.edge].a : g.edges[k.edge].b;
            let edge = k.edge;
            for (let hop = 0, far = 0; hop < 12 && far < reach; hop++) {
              const opts = g.nodes[node].edges.filter((e) => e !== edge && this.net.walkable[e] && this.net.line[e]);
              if (!opts.length) break;
              edge = opts[Math.floor(r.next() * opts.length)];
              far += this.net.len[edge];
              node = g.edges[edge].a === node ? g.edges[edge].b : g.edges[edge].a;
            }
            if (edge === k.edge) continue;
            const kerb: Kerb = { edge, s: this.net.len[edge] * (0.3 + 0.4 * r.next()), side: r.next() < 0.5 ? 1 : -1 };
            const p = this.kerbPoint(kerb);
            steps.push({ k: 'go', to: { t: 'spot', spot: { x: p[0], y: p[2], h: p[1], kerb } }, by: 'walk', act: label, jog, leisure: !jog });
          }
          if (!jog && r.next() < 0.25) steps.push({ k: 'out', until: 0, dur: 30 + r.next() * 120, act: '立ち止まって景色を眺めている', pose: 'stand', leisure: true });
        }
        steps.push({ k: 'go', to: home, by: 'walk', act: jog ? 'ジョギングから帰っている' : '散歩から帰っている', jog, leisure: !jog });
        if (jog) steps.push({ k: 'dress', as: 0 });
        end();
        return (reach * 2.6) / (jog ? 2.8 : a.pace) + 300;
      }
      if (kind === 'park') {
        if (!near.parks.length) return 0;
        // The bigger the park, the more come to it from further off.
        let pv = r.next() * near.parks.reduce((acc, i) => acc + Math.sqrt(this.world.open.parks[i].area), 0);
        const pk = near.parks.find((i) => (pv -= Math.sqrt(this.world.open.parks[i].area)) < 0) ?? near.parks[0];
        const park = this.world.open.parks[pk];
        const bench = r.next() < 0.6 ? this.findBench(park.centre.x, park.centre.y, 200, pk) : -1;
        let [x, y] = [park.centre.x, park.centre.y];
        const kid = P.age < 13;
        if (bench >= 0) [x, y] = [this.benches[bench].x, this.benches[bench].y];
        else {
          // Children by what they play on; the others anywhere on the open grass, the bigger lawns taking more of them.
          const spots = kid && park.play.length ? park.play : park.lawns.length ? park.lawns : park.worn;
          if (spots.length) {
            let v = r.next() * spots.reduce((a, q) => a + q.r * q.r, 0);
            const s = spots.find((q) => (v -= q.r * q.r) < 0) ?? spots[0];
            const [ang, rad] = [r.next() * 6.283, kid ? s.r + 0.6 + r.next() * 1.5 : Math.sqrt(r.next()) * s.r * 0.9];
            [x, y] = [s.x + Math.cos(ang) * rad, s.y + Math.sin(ang) * rad];
          }
        }
        let via: [number, number] | undefined;
        let hint = -1;
        let best = Infinity;
        for (const e of park.entrances) {
          const d = Math.hypot(e.x - H.x, e.y - H.y) + Math.hypot(e.x - x, e.y - y);
          if (d < best) [best, via, hint] = [d, [e.x + e.nx, e.y + e.ny], e.edge];
        }
        const spot: Spot = { ...this.spotAt(via ? via[0] : x, via ? via[1] : y, undefined, hint), x, y, h: this.world.open.site.heightAt(x, y), ...(via ? { via } : {}) };
        steps.push({ k: 'go', to: { t: 'spot', spot }, by: 'auto', act: '公園へ向かっている', leisure: true });
        const dur = 900 + r.next() * 2400;
        if (bench >= 0) steps.push({ k: 'out', until: 0, dur, act: '公園のベンチでくつろいでいる', pose: 'sit', yaw: this.benches[bench].yaw, seat: bench, leisure: true });
        else steps.push({ k: 'out', until: 0, dur, act: kid ? '公園で遊んでいる' : '公園でのんびりしている', pose: 'stand', yaw: r.next() * 6.283, leisure: true });
        steps.push({ k: 'go', to: home, by: 'auto', act: '公園から帰っている', leisure: true });
        end();
        return dur + (best * 2.6) / a.pace;
      }
      if (kind === 'shop' || kind === 'cafe') {
        const list = kind === 'shop' ? near.shops : near.food;
        if (!list.length) return 0;
        const id = list[Math.floor(Math.pow(r.next(), 1.6) * list.length)];
        const pl = this.pop.places[id];
        const dur = kind === 'shop' ? 600 + r.next() * (pl.kind === 'bigbox' ? 3000 : 1500) : 1800 + r.next() * 2700;
        steps.push({ k: 'go', to: { t: 'place', id }, by: 'auto', act: kind === 'shop' ? '買い物に出かけている' : '食事に出かけている' });
        steps.push({ k: 'in', until: 0, dur, act: kind === 'shop' ? `${PLACE_NAME[pl.kind]}で買い物をしている` : '飲食店で食事をしている' });
        if (kind === 'shop') steps.push({ k: 'bag', on: true });
        steps.push({ k: 'go', to: home, by: 'auto', act: kind === 'shop' ? '買い物から帰っている' : '食事から帰っている' });
        if (kind === 'shop') steps.push({ k: 'bag', on: false });
        end();
        return dur + (Math.hypot(pl.x - H.x, pl.y - H.y) * 2.6) / 1.3;
      }
      if (kind === 'chat') {
        if (!near.homes.length) return 0;
        const other = this.pop.homes[near.homes[Math.floor(r.next() * Math.min(6, near.homes.length))]];
        const k = this.kerbOfHome(other);
        if (!k) return 0;
        const p = this.kerbPoint(k);
        steps.push({ k: 'go', to: { t: 'spot', spot: { x: p[0], y: p[2], h: p[1], kerb: k } }, by: 'walk', act: '近所の家を訪ねている', leisure: true });
        steps.push({ k: 'meet', home: other.id });
        steps.push({ k: 'go', to: home, by: 'walk', act: '家へ戻っている', leisure: true });
        return 900;
      }
      if (kind === 'garden') {
        // In front of the house, between the door and the street.
        const k = this.kerbOfHome(H);
        if (!k) return 0;
        const p = this.kerbPoint(k);
        const [dx, dy] = [p[0] - H.x, p[2] - H.y];
        const d = Math.hypot(dx, dy) || 1;
        const deep = d > 4.5;
        const f = deep ? 0.3 + 0.35 * r.next() : Math.min(0.5, 1 / d);
        const side = deep ? (r.next() - 0.5) * 7 : (r.next() - 0.5) * 1.5;
        const [x, y] = [H.x + dx * f - (dy / d) * side, H.y + dy * f + (dx / d) * side];
        const acts = deep ? ['庭の手入れをしている', '庭の草むしりをしている', '花に水をやっている'] : ['玄関先を掃除している', '玄関先でひと息ついている'];
        const dur = 600 + r.next() * 2400;
        steps.push({ k: 'go', to: { t: 'spot', spot: { x, y, h: H.h + (p[1] - H.h) * f, kerb: k } }, by: 'walk', act: '庭に出ている', direct: true });
        steps.push({ k: 'out', until: 0, dur, act: acts[Math.floor(r.next() * acts.length)], pose: deep ? 'garden' : 'stand', yaw: r.next() * 6.283, leisure: true });
        steps.push({ k: 'go', to: home, by: 'walk', act: '家に入っている', direct: true });
        return dur;
      }
      if (kind === 'drive') {
        if (!car) return 0;
        // Out to somewhere well away, a while there, and back.
        const pls = this.pop.places;
        let dest: Place | null = null;
        for (let k = 0; k < 8 && !dest; k++) {
          const c = pls[Math.floor(r.next() * pls.length)];
          const d = Math.hypot(c.x - H.x, c.y - H.y);
          if (d > 1200 && d < 4200 && (c.kind === 'shop' || c.kind === 'food' || c.kind === 'bigbox' || c.kind === 'gas' || c.kind === 'museum' || c.kind === 'library')) dest = c;
        }
        if (!dest) return 0;
        const dur = 600 + r.next() * 1800;
        steps.push({ k: 'go', to: { t: 'place', id: dest.id }, by: 'car', act: 'ドライブしている' });
        steps.push({ k: 'in', until: 0, dur, act: `ドライブの途中で${PLACE_NAME[dest.kind]}に寄っている` });
        steps.push({ k: 'go', to: home, by: 'car', act: 'ドライブから帰っている' });
        end();
        return dur + (Math.hypot(dest.x - H.x, dest.y - H.y) * 2.8) / 8 + 400;
      }
      return 0;
    };
    /** What to do with a free hour, by what the person likes. */
    const choose = (light: boolean): string => {
      const yard = H.kind === 'house' || H.kind === 'duplex' || H.kind === 'row';
      const kid = P.age < 13;
      const w: [string, number][] = [
        ['stroll', (kid ? 0.3 : 1) + (has('walk') ? 3 : 0) + (P.age > 60 ? 1 : 0)], ['jog', P.age < 14 || P.age > 70 ? 0 : 0.1 + (has('jog') ? 3 : 0)], ['park', (kid ? 1.5 : 0.3) + (has('park') || has('fish') ? 2 : 0)],
        ['shop', light || !adult ? 0.2 : 1.2 + (has('shop') ? 3 : 0)], ['cafe', !adult ? 0.1 : 0.5 + (has('cafe') ? 3 : 0)], ['chat', P.age < 16 ? 0 : 0.2 + social * 0.8 + (has('chat') ? 3 : 0)],
        ['garden', !yard || P.age < 16 ? 0 : 0.5 + (has('garden') ? 3.5 : 0)], ['drive', !car || light ? 0 : 0.25 + (has('drive') ? 3 : 0)],
      ];
      let v = r.next() * w.reduce((s, e) => s + e[1], 0);
      return (w.find((e) => (v -= e[1]) < 0) ?? w[0])[0];
    };
    const idle = (until: number, act = homeAct()): void => {
      if (until > t) steps.push({ k: 'in', until, act, free: true });
      t = Math.max(t, until);
    };

    const spec = JOBS[P.job];
    const works = P.work >= 0 && ((P.days >> dow) & 1) === 1;
    let start = works ? T(P.shift[0]) : 0;
    let end = works ? T(P.shift[1]) : 0;
    const kidBed = P.age < 12 ? -2 : P.age < 18 ? -0.7 : 0;
    const bed = Math.max(now + 600, T(21.8 + 2.4 * r.next() * (1.2 - tidy) + kidBed));
    if (P.age < 6) {
      // The smallest stay in, and go out when someone takes them.
      idle(bed);
    } else if (works && end > now + 3600) {
      const pl = this.pop.places[P.work];
      const D = Math.hypot(pl.x - H.x, pl.y - H.y);
      const by = this.modeFor(a, D, true);
      const travel = by === 'car' ? (D * 1.5) / 8 + 240 : by === 'walk' ? (D * 1.35) / a.pace + 60 : (D * 1.2) / 6 + 900;
      const leave = Math.max(now, start - travel - (tidy > 0.5 ? 240 + 600 * tidy * r.next() : 300 - 900 * (0.5 - tidy) * r.next()));
      if (leave - now > 3 * 3600 && adult) {
        // A late shift leaves the morning free.
        idle(now + 1800 + r.next() * 3600);
        t += outing(choose(false));
        idle(Math.max(t, leave), '出かける支度をしている');
      } else if (leave - now > 4500 && (has('jog') || has('walk')) && r.next() < 0.3) {
        t += outing(has('jog') ? 'jog' : 'stroll');
        idle(leave, '朝の支度をしている');
      } else idle(leave, '朝の支度をしている');
      const school = P.job === 'pupil' || P.job === 'junior' || P.job === 'senior';
      const working = school ? '授業を受けている' : P.job === 'student' ? '大学で講義を受けている' : `${PLACE_NAME[pl.kind]}で働いている`;
      if (P.uniform) steps.push({ k: 'dress', as: 1 });
      steps.push({ k: 'go', to: { t: 'place', id: pl.id }, by: 'auto', act: school || P.job === 'student' ? '登校している' : '出勤している' });
      if (adult && start < T(11.5) && end > T(13.5) && r.next() < 0.25 + 0.3 * open) {
        // Lunch out, at the nearest place to eat.
        let [food, fd] = [-1, 450];
        for (const k of ['food', 'shop'] as PlaceKind[]) for (const c of this.byKind.get(k) ?? []) if (c.id !== pl.id && Math.hypot(c.x - pl.x, c.y - pl.y) < fd) [food, fd] = [c.id, Math.hypot(c.x - pl.x, c.y - pl.y)];
        if (food >= 0) {
          steps.push({ k: 'in', until: T(11.6 + r.next() * 1.2), act: working });
          steps.push({ k: 'go', to: { t: 'place', id: food }, by: 'walk', act: '昼食に出かけている' });
          steps.push({ k: 'in', until: 0, dur: 900 + r.next() * 1500, act: '昼食をとっている' });
          steps.push({ k: 'go', to: { t: 'place', id: pl.id }, by: 'walk', act: '職場へ戻っている' });
        }
      }
      if (start < now) start = now;
      end += school ? 0 : r.next() < 0.3 ? r.next() * 3600 * tidy : 0;
      steps.push({ k: 'in', until: end, act: working });
      const u = r.next();
      let back = end + travel;
      if (adult && u < 0.2 + (has('shop') ? 0.15 : 0) && near.shops.length) {
        const id = near.shops[Math.floor(r.next() * Math.min(3, near.shops.length))];
        const dur = 500 + r.next() * 1300;
        steps.push({ k: 'go', to: { t: 'place', id }, by: 'auto', act: '帰りに買い物へ寄っている' });
        steps.push({ k: 'in', until: 0, dur, act: `${PLACE_NAME[this.pop.places[id].kind]}で買い物をしている` }, { k: 'bag', on: true });
        steps.push({ k: 'go', to: home, by: 'auto', act: '帰宅している' }, { k: 'bag', on: false });
        back += dur + 300;
      } else if (adult && u < 0.3 + (has('cafe') ? 0.15 : 0) && near.food.length) {
        const id = near.food[Math.floor(r.next() * near.food.length)];
        const dur = 2400 + r.next() * 2400;
        steps.push({ k: 'go', to: { t: 'place', id }, by: 'auto', act: '帰りに食事へ寄っている' });
        steps.push({ k: 'in', until: 0, dur, act: '飲食店で食事をしている' });
        steps.push({ k: 'go', to: home, by: 'auto', act: '帰宅している' });
        back += dur + 300;
      } else steps.push({ k: 'go', to: home, by: 'auto', act: school ? '下校している' : '帰宅している' });
      steps.push({ k: 'dress', as: 0 });
      t = back;
      if (t < T(19.3) && r.next() < (school ? 0.45 : 0.3) + 0.15 * open) {
        idle(t + 900 + r.next() * 2700);
        t += outing(choose(true));
      }
      idle(Math.max(bed, t + 600), r.next() < 0.5 ? '夕食をとっている' : homeAct());
    } else {
      // A day at home: a few trips out, by what the person likes, with time indoors between.
      const remote = P.job === 'remote' && dow < 5;
      const n = remote ? 1 + (r.next() < 0.4 ? 1 : 0) : P.age < 18 ? 1 + Math.floor(r.next() * 2) : Math.floor(1 + r.next() * 2.2 + open * 0.8 + (P.job === 'retired' ? 0.3 : 0));
      if (dow === 6 && adult && near.church >= 0 && now < T(9.3) && hash(this.seed, 5502, a.id) < 0.14 + 0.2 * (1 - open)) {
        idle(T(9.2 + r.next() * 0.3), '教会へ行く支度をしている');
        steps.push({ k: 'party', chance: 0.7 }, { k: 'go', to: { t: 'place', id: near.church }, by: 'auto', act: '教会へ向かっている' }, { k: 'in', until: T(11.2 + r.next() * 0.4), act: '礼拝に出ている' });
        steps.push({ k: 'go', to: home, by: 'auto', act: '教会から帰っている' }, { k: 'drop' });
        t = T(11.9);
      }
      idle(Math.max(t, T(8.2 + r.next() * 2.3)), remote ? '在宅で仕事をしている' : '朝食をとっている');
      for (let i = 0; i < n && t < T(19.5); i++) {
        t += outing(choose(false));
        idle(t + 2400 + r.next() * (remote ? 14000 : 7200), remote ? '在宅で仕事をしている' : homeAct());
      }
      idle(Math.max(bed, t + 300), r.next() < 0.4 ? '夕食をとっている' : homeAct());
    }
    // Sleep until it is time to get up for the next day's work, or until one wakes.
    const next = (dow + 1) % 7;
    const up = P.work >= 0 && ((P.days >> next) & 1) === 1 && P.shift[0] < 14 ? Math.max(4.2, Math.min(8.5, P.shift[0] - 1.6 - r.next() * 0.5)) : 6.3 + r.next() * 2.4 + (1 - tidy) * 0.8 - (P.age > 65 ? 0.8 : 0);
    const wake = (Math.floor(t / DAY) + (t % DAY > 5 * 3600 ? 1 : 0)) * DAY + up * 3600;
    steps.push({ k: 'in', until: Math.max(t + 3 * 3600, wake), act: '眠っている' });
    void spec;
    a.plan = steps;
    a.pi = 0;
  }

  private modeFor(a: Agent, dist: number, fromHome: boolean): 'car' | 'walk' | 'ride' {
    const P = this.pop.people[a.id];
    if (a.car) return dist > 350 ? 'car' : 'walk';
    if (fromHome && P.drives && this.homeCar[P.home] >= 0 && !this.carOut[P.home] && dist > 650) return 'car';
    return dist < (P.age < 12 ? 1300 : P.age > 70 ? 900 : 1700) ? 'walk' : 'ride';
  }
  private findBench(x: number, y: number, reach: number, park: number): number {
    let [best, d] = [-1, reach];
    const n = Math.ceil(reach / 120);
    for (let i = -n; i <= n; i++)
      for (let j = -n; j <= n; j++)
        for (const b of this.benchGrid.get((Math.floor(x / 120) + i) * 4096 + Math.floor(y / 120) + j) ?? []) {
          const be = this.benches[b];
          if (be.busy || (park >= 0 && be.park !== park)) continue;
          const dd = Math.hypot(be.x - x, be.y - y) * (0.6 + 0.8 * hash(this.seed, 5503, b, Math.floor(this.time / 600)));
          if (dd < d) [best, d] = [b, dd];
        }
    return best;
  }
  // --- Carrying the plans out ---
  private setMode(a: Agent, mode: number): void {
    const was = a.mode === WALKING || a.mode === STANDING;
    const is = mode === WALKING || mode === STANDING;
    a.mode = mode;
    if (is && !was) {
      a.slot = this.outside.length;
      this.outside.push(a.id);
    } else if (!is && was) {
      const last = this.outside.pop()!;
      if (last !== a.id) {
        this.outside[a.slot] = last;
        this.agents[last].slot = a.slot;
      }
      a.slot = -1;
    }
  }
  private woke(a: Agent): void {
    const st = a.plan[a.pi];
    if (st && st.k === 'walk' && a.mode === WALKING) {
      // Arrived, still facing the way the walk went.
      const p = a.path;
      if (p && p.length >= 6) {
        const n = p.length;
        a.yaw = Math.atan2(-(p[n - 3] - p[n - 6]), p[n - 1] - p[n - 4]);
      }
      a.path = a.cum = null;
      a.spot = st.to;
      a.leisure = false;
      if (st.arrive !== -2) {
        a.at = st.arrive;
        a.spot = null;
        this.setMode(a, INSIDE);
      } else {
        a.at = -2;
        this.setMode(a, STANDING);
        a.pose = 'stand';
      }
    } else if (st && st.k === 'out') {
      if (st.seat !== undefined) this.benches[st.seat].busy = false;
      a.leisure = false;
    } else if (st && st.k === 'ride') {
      // Waited too long: walks the rest of the way instead.
      this.transit.cancel(a.id);
      this.stats.walkedOn++;
    }
    a.pi++;
    this.run(a);
  }
  private run(a: Agent): void {
    const P = this.pop.people[a.id];
    const H = this.pop.homes[P.home];
    for (let guard = 0; guard < 200; guard++) {
      const st = a.plan[a.pi];
      if (!st) {
        if (a.at !== -1 || a.mode !== INSIDE) {
          // Whatever went wrong, the day ends at home.
          this.stuck('noplan');
          this.goHome(a);
        }
        this.planDay(a);
        continue;
      }
      if (st.k === 'in' || st.k === 'out') {
        if (st.dur !== undefined && !st.until) st.until = this.time + st.dur;
        if (st.until <= this.time) {
          a.pi++;
          continue;
        }
        a.act = st.act;
        if (st.k === 'in') {
          if (a.mode !== INSIDE) {
            // Indoors is where the last walk ended; a step indoors after standing outside means going in where one stands.
            a.at = a.at === -2 ? -1 : a.at;
            a.spot = null;
            this.setMode(a, INSIDE);
          }
        } else {
          if (a.mode === INSIDE) {
            a.spot = this.here(a);
            a.at = -2;
          }
          this.setMode(a, STANDING);
          a.pose = st.pose;
          a.leisure = !!st.leisure;
          if (st.yaw !== undefined) a.yaw = st.yaw;
          if (st.seat !== undefined) {
            const b = this.benches[st.seat];
            if (b.busy) {
              // Someone got there first.
              a.pose = 'stand';
              delete st.seat;
            } else {
              b.busy = true;
              a.spot = { x: b.x - Math.sin(b.yaw) * 0.08, y: b.y + Math.cos(b.yaw) * 0.08, h: b.h, kerb: a.spot?.kerb ?? null };
            }
          }
        }
        this.schedule(a, st.until);
        return;
      }
      if (st.k === 'bag') a.bag = st.on;
      else if (st.k === 'dress') a.dress = st.as;
      else if (st.k === 'party') this.gather(a, st.chance);
      else if (st.k === 'drop') this.release(a);
      else if (st.k === 'meet') {
        if (!this.warming && this.meet(a, st.home)) return;
      } else if (st.k === 'go' && this.warming) this.arriveAt(a, st);
      else if (st.k === 'go') {
        // Turned into the walks, drives and rides it takes, which follow in the plan.
        a.plan.splice(a.pi, 1, ...this.expand(a, st));
        continue;
      } else if (st.k === 'walk') {
        const from = this.here(a);
        const path = this.pathBetween(from, st.to, st.direct) ?? this.pathBetween(from, st.to, true)!;
        const n = path.length / 3;
        const cum = new Float32Array(n);
        for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(path[i * 3] - path[i * 3 - 3], path[i * 3 + 2] - path[i * 3 - 1]);
        if (cum[n - 1] > 6000) {
          // Not a walk anyone would take: the streets do not join up.
          this.stuck('longwalk');
          a.spot = st.to;
          a.at = st.arrive;
          if (st.arrive !== -2) {
            a.spot = null;
            this.setMode(a, INSIDE);
          } else this.setMode(a, STANDING);
          a.pi++;
          continue;
        }
        a.path = path;
        a.cum = cum;
        a.t0 = this.time;
        a.d0 = 0;
        a.act = st.act;
        a.leisure = !!st.leisure;
        a.pose = st.jog ? 'jog' : 'walk';
        a.spot = from;
        a.at = -2;
        this.setMode(a, WALKING);
        const pace = this.paceOf(a, !!st.jog);
        this.stats.walks++;
        this.schedule(a, this.time + cum[n - 1] / pace);
        return;
      } else if (st.k === 'drive') {
        if (this.drive(a, st)) return;
      } else if (st.k === 'ride') {
        a.act = st.wait;
        if (a.mode === INSIDE) {
          a.spot = this.here(a);
          a.at = -2;
        }
        this.setMode(a, STANDING);
        a.pose = 'stand';
        this.transit.wait(st.trip, [a.id, ...(a.party ?? [])]);
        this.schedule(a, this.time + 2700);
        return;
      }
      a.pi++;
    }
    // A plan that goes round in circles is dropped.
    this.stuck('loop');
    a.plan = [{ k: 'in', until: this.time + 3600, act: '家でくつろいでいる', free: true }];
    a.pi = 0;
    this.goHome(a);
    this.schedule(a, this.time + 3600);
    void H;
  }
  /** On board: off the street and into the bus or train, until it reaches the stop. */
  private boarded(id: number): void {
    const a = this.agents[id];
    const st = a.plan[a.pi];
    a.wake = NaN;
    if (st && st.k === 'ride') a.act = st.act;
    a.spot = null;
    this.setMode(a, RIDING);
    this.stats.rides++;
  }
  private alighted(id: number): void {
    const a = this.agents[id];
    const st = a.plan[a.pi];
    if (st && st.k === 'ride') a.spot = st.off;
    a.at = -2;
    this.setMode(a, STANDING);
    a.pose = 'stand';
    a.pi++;
    this.run(a);
  }
  private paceOf(a: Agent, jog: boolean): number {
    let pace = jog ? 2.6 + 0.6 * hash(this.seed, 5504, a.id) : a.pace;
    for (const f of a.party ?? []) pace = Math.min(pace, this.agents[f].pace);
    return pace;
  }
  private goHome(a: Agent): void {
    if (a.car) this.park(a, true);
    this.release(a);
    a.path = a.cum = null;
    a.spot = null;
    a.at = -1;
    a.bag = false;
    a.dress = 0;
    this.setMode(a, INSIDE);
  }
  /** Brings the household's car back to where it is kept (`home`), or leaves it standing where it is. */
  private park(a: Agent, home: boolean): void {
    const car = a.car!;
    const P = this.pop.people[a.id];
    if (home) {
      const held = this.held.get(car.id);
      if (held !== undefined) this.taken[held] = 0;
      this.held.delete(car.id);
      this.traffic.remove(car);
      this.onCar?.(car.veh, true);
      this.carOut[P.home] = null;
      a.car = null;
    }
  }
  private expand(a: Agent, st: Step & { k: 'go' }): Step[] {
    const P = this.pop.people[a.id];
    const H = this.pop.homes[P.home];
    const from = this.here(a);
    const to: Spot = st.to.t === 'home' ? this.homeSpot(H) : st.to.t === 'place' ? this.placeSpot(this.pop.places[st.to.id]) : st.to.spot;
    const arrive = st.to.t === 'home' ? -1 : st.to.t === 'place' ? st.to.id : -2;
    if (arrive !== -2 && a.mode === INSIDE && a.at === arrive) return [];
    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    const atHome = a.mode === INSIDE && a.at === -1;
    let by: 'car' | 'walk' | 'ride' = st.by === 'auto' ? this.modeFor(a, dist, atHome) : st.by === 'car' ? (a.car || (atHome && P.drives && this.homeCar[P.home] >= 0 && !this.carOut[P.home]) ? 'car' : 'walk') : 'walk';
    // The car goes home with whoever took it out.
    if (a.car && st.to.t === 'home') by = 'car';
    const walk: Step = { k: 'walk', to, arrive, act: st.act, ...(st.jog ? { jog: true } : {}), ...(st.leisure ? { leisure: true } : {}), ...(st.direct ? { direct: true } : {}) };
    if (by === 'car') {
      if (!a.car) {
        // The car is spoken for from now: it stands where it stood, as a car of its own.
        const veh = this.homeCar[P.home];
        const v = this.world.vehicles.items[veh];
        a.car = this.traffic.add(veh, v.model, v.tint, this.spaceOf(veh), 0.85 + 0.3 * (1 - P.traits[4]));
        this.carOut[P.home] = a.car;
        this.onCar?.(veh, false);
      }
      const lot = st.to.t === 'place' ? this.pop.places[st.to.id].lot : st.to.t === 'home' ? H.lot : -1;
      return [
        { k: 'walk', to: this.beside(a.car, -1), arrive: -2, act: '車へ向かっている', direct: Math.hypot(a.car.x - from.x, a.car.y - from.y) < 60 },
        { k: 'drive', near: to, lot, ...(st.to.t === 'home' ? { home: true } : {}), act: st.act.replace('歩いて', '') },
        { ...walk, direct: true },
      ];
    }
    if (by === 'ride') {
      const trip = this.transit.plan(from.x, from.y, to.x, to.y);
      if (trip) {
        const stand = (s: Halt, k: number): Spot => {
          const spot = this.spotAt(s.x, s.y, s.h, s.edge);
          // People spread out along the pavement by the stop, or along the platform.
          const ang = hash(this.seed, 5506, a.id, k) * 6.283;
          return { ...spot, x: s.x + Math.cos(ang) * 1.6 * hash(this.seed, 5507, a.id, k), y: s.y + Math.sin(ang) * 1.6 * hash(this.seed, 5507, a.id, k) };
        };
        const train = trip.train;
        return [
          { k: 'walk', to: stand(trip.A, 0), arrive: -2, act: train ? '駅へ歩いている' : 'バス停へ歩いている' },
          { k: 'ride', trip, wait: train ? '駅で電車を待っている' : 'バスを待っている', act: train ? '電車に乗っている' : 'バスに乗っている', off: stand(trip.B, 1) },
          walk,
        ];
      }
    }
    return [walk];
  }
  private drive(a: Agent, st: Step & { k: 'drive' }): boolean {
    const car = a.car;
    if (!car) return false;
    const P = this.pop.people[a.id];
    // The place it stood is free again.
    const held = this.held.get(car.id);
    if (held !== undefined) this.taken[held] = 0;
    this.held.delete(car.id);
    let dest: Space;
    if (st.home) dest = this.spaceOf(car.veh);
    else {
      const found = this.findSpace(st.near.x, st.near.y, st.lot);
      if (found) {
        dest = found.space;
        this.held.set(car.id, found.index);
      } else {
        // Nowhere marked: left at the side of the street outside.
        const k = st.near.kerb ?? this.net.kerb(st.near.x, st.near.y, 'drive');
        if (!k) return false;
        const p = this.net.at(k.edge, k.s, this.net.walkX[k.edge * 2 + (k.side > 0 ? 1 : 0)] - k.side * 2.6);
        dest = { x: p[0], y: p[2], h: p[1], yaw: Math.atan2(p[4] * k.side, p[3] * k.side), edge: k.edge };
      }
    }
    const arrived = (): void => {
      a.spot = this.beside(car, dest.edge);
      a.at = -2;
      this.setMode(a, STANDING);
      a.pose = 'stand';
      for (const f of a.party ?? []) this.agents[f].mode = FOLLOWING;
      car.people = [];
      if (st.home) this.park(a, true);
      a.pi++;
      this.run(a);
    };
    a.act = st.act;
    this.setMode(a, IN_CAR);
    car.people = [a.id, ...(a.party ?? [])];
    this.stats.drives++;
    if (!this.traffic.depart(car, dest, arrived)) {
      // No road leads there: the car is simply there.
      [car.x, car.y, car.h, car.yaw] = [dest.x, dest.y, dest.h, dest.yaw];
      this.stuck('nodrive');
      a.wake = NaN;
      arrived();
    }
    void P;
    return true;
  }

  /** Takes along whoever of the household is at home with nothing to do: the small children always, the others as they like. */
  private gather(a: Agent, chance: number): void {
    const P = this.pop.people[a.id];
    if (a.party || a.leader >= 0) return;
    const H = this.pop.homes[P.home];
    const party: number[] = [];
    for (const id of H.people) {
      const f = this.agents[id];
      const Q = this.pop.people[id];
      if (id === a.id || f.mode !== INSIDE || f.at !== -1 || f.leader >= 0 || f.party) continue;
      const st = f.plan[f.pi];
      if (!st || st.k !== 'in' || !st.free) continue;
      const u = hash(this.seed, 5508, id, Math.floor(this.time / 60));
      if (Q.age < 10 ? u < chance + 0.15 : Q.role === 'partner' || Q.role === 'head' ? u < chance * 0.5 : u < chance * 0.25) party.push(id);
      if (party.length >= 4) break;
    }
    if (!party.length) return;
    a.party = party;
    this.stats.parties++;
    for (const id of party) {
      const f = this.agents[id];
      f.leader = a.id;
      f.mode = FOLLOWING;
      f.wake = NaN;
    }
  }
  private release(a: Agent): void {
    const party = a.party;
    if (!party) return;
    a.party = null;
    for (const id of party) {
      const f = this.agents[id];
      f.leader = -1;
      f.mode = INSIDE;
      f.at = -1;
      this.run(f);
    }
  }
  /** Calls on a neighbour: whoever is in and free comes out to the pavement to talk. False if nobody is. */
  private meet(a: Agent, home: number): boolean {
    const H = this.pop.homes[home];
    let best: Agent | null = null;
    for (const id of H.people) {
      const f = this.agents[id];
      const st = f.plan[f.pi];
      if (this.pop.people[id].age < 16 || f.mode !== INSIDE || f.at !== -1 || f.leader >= 0 || f.party || !st || st.k !== 'in' || !st.free) continue;
      if (!best || this.pop.people[id].traits[2] > this.pop.people[best.id].traits[2]) best = f;
    }
    if (!best || !a.spot) return false;
    const [A, B] = [this.pop.people[a.id], this.pop.people[best.id]];
    const dur = 150 + 700 * ((A.traits[2] + B.traits[2]) / 2) * (0.5 + hash(this.seed, 5509, a.id, Math.floor(this.time)));
    const hs = this.homeSpot(H);
    const [dx, dy] = [hs.x - a.spot.x, hs.y - a.spot.y];
    const d = Math.hypot(dx, dy) || 1;
    const to: Spot = { x: a.spot.x + (dx / d) * 0.95, y: a.spot.y + (dy / d) * 0.95, h: a.spot.h, kerb: a.spot.kerb };
    const walkTime = d / best.pace;
    best.plan.splice(best.pi, 0,
      { k: 'walk', to, arrive: -2, act: `訪ねてきた${A.first}さんを迎えに出ている`, direct: true },
      { k: 'out', until: this.time + walkTime + dur, act: `${A.first}さんと立ち話をしている`, pose: 'talk', yaw: Math.atan2(dx, -dy) },
      { k: 'walk', to: hs, arrive: -1, act: '家に戻っている', direct: true });
    best.wake = NaN;
    this.run(best);
    a.plan.splice(a.pi, 1, { k: 'out', until: this.time + walkTime + dur, act: `${B.first}さんと立ち話をしている`, pose: 'talk', yaw: Math.atan2(-dx, dy) });
    this.stats.visits++;
    a.chatAt = best.chatAt = this.time + dur;
    this.run(a);
    return true;
  }

  /** People who know each other stop to talk when they pass in the street. */
  /** Who stands where, for `chats`: by 6 m cell, the id and the place of each, three numbers at a time. */
  private chatGrid = new Map<number, number[]>();
  private chats(): void {
    const grid = this.chatGrid;
    grid.clear();
    const s = this.q;
    for (const id of this.outside) {
      const a = this.agents[id];
      if (!a.leisure || this.time < a.chatAt + 900 || this.time < a.talkUntil) continue;
      this.locate(a, s);
      const [ax, ay] = [s.x, s.y];
      const k = Math.floor(ax / 6) * 8192 + Math.floor(ay / 6);
      for (let i = -1; i <= 1; i++)
        for (let j = -1; j <= 1; j++) {
          const cell = grid.get(k + i * 8192 + j);
          if (!cell) continue;
          for (let c = 0; c < cell.length; c += 3) {
            const o = cell[c];
            const b = this.agents[o];
            // Someone not yet stopped to talk has not moved since being put in the cell.
            if (this.time < b.talkUntil || this.time < b.chatAt + 900) continue;
            const [A, B] = [this.pop.people[id], this.pop.people[o]];
            if (A.home === B.home || A.age < 14 || B.age < 14) continue;
            const [bx, by] = [cell[c + 1], cell[c + 2]];
            const d = Math.hypot(ax - bx, ay - by);
            if (d > 5 || d < 0.3) continue;
            const [ha, hb] = [this.pop.homes[A.home], this.pop.homes[B.home]];
            const known = Math.hypot(ha.x - hb.x, ha.y - hb.y) < 220 || (A.work >= 0 && A.work === B.work);
            a.chatAt = b.chatAt = this.time - 840;
            if (!known || hash(this.seed, 5510, id, o, Math.floor(this.time / 30)) > 0.2 + 0.75 * A.traits[2] * B.traits[2] * 2) continue;
            const until = this.time + 40 + 320 * ((A.traits[2] + B.traits[2]) / 2) * (0.4 + hash(this.seed, 5511, id, o));
            this.pause(a, until, b, bx - ax, by - ay);
            this.pause(b, until, a, ax - bx, ay - by);
            this.stats.chats++;
          }
        }
      if (this.time >= a.talkUntil) {
        const list = grid.get(k);
        if (list) list.push(id, ax, ay);
        else grid.set(k, [id, ax, ay]);
      }
    }
    grid.clear();
  }
  private pause(a: Agent, until: number, with_: Agent, dx: number, dy: number): void {
    a.talkUntil = until;
    a.chatAt = until;
    a.pal = with_.id;
    a.yaw = Math.atan2(-dx, dy);
    const st = a.plan[a.pi];
    if (a.mode === WALKING && a.cum) {
      const len = a.cum[a.cum.length - 1];
      const pace = this.paceOf(a, a.pose === 'jog');
      a.d0 = Math.min(len, a.d0 + Math.max(0, this.time - a.t0) * pace);
      a.t0 = until;
      this.schedule(a, until + (len - a.d0) / pace);
    } else if (st && st.k === 'out' && st.until < until) {
      st.until = until;
      this.schedule(a, until);
    }
  }

  // --- For the view ---
  private locate(a: Agent, s: Seen): void {
    s.id = a.id;
    s.bag = a.bag;
    s.dress = a.dress;
    if (a.mode === WALKING && a.path && a.cum) {
      const cum = a.cum;
      const len = cum[cum.length - 1];
      const jog = a.pose === 'jog';
      const d = Math.min(len, a.d0 + Math.max(0, this.time - a.t0) * this.paceOf(a, jog));
      let [lo, hi] = [0, cum.length - 1];
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1;
        if (cum[m] <= d) lo = m;
        else hi = m;
      }
      const f = (d - cum[lo]) / (cum[hi] - cum[lo] || 1);
      const p = a.path;
      s.x = p[lo * 3] + (p[hi * 3] - p[lo * 3]) * f;
      s.h = p[lo * 3 + 1] + (p[hi * 3 + 1] - p[lo * 3 + 1]) * f;
      s.y = p[lo * 3 + 2] + (p[hi * 3 + 2] - p[lo * 3 + 2]) * f;
      const talking = this.time < a.talkUntil;
      s.yaw = talking ? a.yaw : Math.atan2(-(p[hi * 3] - p[lo * 3]), p[hi * 3 + 2] - p[lo * 3 + 2]);
      s.pose = talking ? 'talk' : a.pose;
      s.phase = d;
      return;
    }
    const sp = a.spot!;
    s.x = sp.x;
    s.h = sp.h;
    s.y = sp.y;
    s.yaw = a.yaw;
    s.pose = this.time < a.talkUntil ? 'talk' : a.pose;
    s.phase = 0;
  }
  /** Calls `fn` for everyone out of doors within `r` metres of a point. The record passed is reused. */
  each(cx: number, cy: number, r: number, fn: (s: Seen) => void): void {
    const s = this.q;
    for (const id of this.outside) {
      const a = this.agents[id];
      const sp = a.spot;
      // A quick look at where the walk began or ends before working out where on it the walker is.
      if (a.mode === WALKING && a.path) {
        const n = a.path.length;
        if (Math.abs((a.path[0] + a.path[n - 3]) / 2 - cx) > r + (a.cum![a.cum!.length - 1] ?? 0) / 2 + 5) continue;
      } else if (sp && (Math.abs(sp.x - cx) > r || Math.abs(sp.y - cy) > r)) continue;
      this.locate(a, s);
      if (Math.abs(s.x - cx) > r || Math.abs(s.y - cy) > r) continue;
      const [x, h, y, yaw, pose, phase] = [s.x, s.h, s.y, s.yaw, s.pose, s.phase];
      fn(s);
      if (!a.party) continue;
      // Whoever comes along walks beside and behind.
      a.party.forEach((f, k) => {
        const side = k % 2 === 0 ? 0.62 : -0.62;
        const back = k < 1 ? 0.1 : 0.75 * Math.ceil(k / 2);
        const [fx, fy] = [-Math.sin(yaw), Math.cos(yaw)];
        const F = this.agents[f];
        s.id = f;
        s.x = x - fx * back + fy * side * (pose === 'sit' ? 1.6 : 1);
        s.y = y - fy * back - fx * side * (pose === 'sit' ? 1.6 : 1);
        s.h = h;
        s.yaw = pose === 'walk' || pose === 'jog' ? yaw : yaw + (k % 2 ? 2.2 : -2.2);
        s.pose = pose === 'sit' || pose === 'garden' ? 'stand' : pose;
        s.phase = phase + k * 0.37;
        s.bag = false;
        s.dress = F.dress;
        fn(s);
      });
    }
    // Those on the buses and trains, in their seats or standing.
    this.transit.eachRider(cx, cy, r, (id, x, h, y, yaw, sit) => {
      const a = this.agents[id];
      s.id = id;
      [s.x, s.h, s.y, s.yaw] = [x, h, y, yaw];
      s.pose = sit ? 'sit' : 'stand';
      s.phase = 0;
      s.bag = a.bag;
      s.dress = a.dress;
      fn(s);
    });
  }
  /** Where someone is, if they can be seen. */
  whereIs(id: number): Seen | null {
    let a = this.agents[id];
    if (a.mode === FOLLOWING) a = this.agents[a.leader];
    if (a.mode === IN_CAR && a.car) return { id, x: a.car.x, h: a.car.h, y: a.car.y, yaw: 0, pose: 'sit', phase: 0, bag: false, dress: 0 };
    if (a.mode === RIDING) {
      const v = this.transit.vehicleOf(a.id);
      const u = v?.units[Math.floor(v.units.length / 2)];
      return u ? { id, x: u.x, h: u.h, y: u.y, yaw: 0, pose: 'sit', phase: 0, bag: false, dress: 0 } : null;
    }
    if (a.mode !== WALKING && a.mode !== STANDING) return null;
    const s = { ...this.q };
    this.locate(a, s);
    return s;
  }
  modeOf(id: number): number {
    const a = this.agents[id];
    return a.mode === FOLLOWING ? this.agents[a.leader].mode : a.mode;
  }
  /** What there is to say about someone, for the panel. */
  describe(id: number): { name: string; age: number; sex: string; role: string; job: string; work: string; shift: string; nature: string[]; hobbies: string[]; act: string; where: string; home: number; car: boolean } {
    const P = this.pop.people[id];
    const a = this.agents[id];
    const lead = a.leader >= 0 ? this.agents[a.leader] : null;
    const L = lead ? this.pop.people[lead.id] : null;
    const act = lead ? `${L!.first}さんと一緒に: ${lead.act}` : this.time < a.talkUntil && a.pal >= 0 ? `${this.pop.people[a.pal].first}さんと立ち話をしている` : a.act;
    const m = lead ? lead : a;
    const where = m.mode === INSIDE ? (m.at >= 0 ? PLACE_NAME[this.pop.places[m.at].kind] : '自宅') : MODE_NAME[m.mode];
    const hm = (h: number): string => `${String(Math.floor(h % 24)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
    return {
      name: `${P.first} ${P.last}`, age: P.age, sex: P.sex === 'm' ? '男' : '女', role: ROLE_NAME[P.role], job: JOBS[P.job].label,
      work: P.work >= 0 ? PLACE_NAME[this.pop.places[P.work].kind] : '', shift: P.days ? `${hm(P.shift[0])}〜${hm(P.shift[1])}` : '',
      nature: natureOf(P.traits), hobbies: P.hobbies.map((h) => HOBBY_NAME[h]), act, where, home: P.home, car: this.homeCar[P.home] >= 0,
    };
  }
  /** How many people are doing what just now. */
  census(): number[] {
    const n = [0, 0, 0, 0, 0, 0];
    for (const a of this.agents) n[a.mode]++;
    return n;
  }
  /** For tests: everything about one person's state. */
  peek(id: number): { mode: number; at: number; act: string; steps: number; car: boolean; leader: number } {
    const a = this.agents[id];
    return { mode: a.mode, at: a.at, act: a.act, steps: a.plan.length - a.pi, car: !!a.car, leader: a.leader };
  }
}
