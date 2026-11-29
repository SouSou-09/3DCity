import { createHash } from 'node:crypto';
import { generateCity } from '../src/gen/city';
import { buildRoadModel } from '../src/place/roadModel';
import { placeOpenSpace } from '../src/place/openSpace';
import { placeStreetFurniture } from '../src/place/streetFurniture';
import { placeVehicles } from '../src/place/vehicles';
import { buildRailModel } from '../src/place/railModel';
import { Life } from '../src/sim/life';
import { MODELS } from '../src/assets/mesh/registry';

// A hash of everything each stage of making a city produces, to check that a change to how it is computed changes nothing in what.
function digest(root: unknown): string {
  const h = createHash('sha1');
  const seen = new Map<object, number>();
  const f64 = new Float64Array(1);
  const num = (v: number): void => {
    f64[0] = v;
    h.update(new Uint8Array(f64.buffer));
  };
  const walk = (v: unknown): void => {
    if (v === null || v === undefined) return void h.update(String(v));
    switch (typeof v) {
      case 'number': return num(v);
      case 'string': return void h.update('s' + v.length + v);
      case 'boolean': return void h.update(v ? 'T' : 'F');
      case 'function': return;
      case 'object': break;
      default: return void h.update(String(v));
    }
    const o = v as object;
    const r = seen.get(o);
    if (r !== undefined) return void h.update('@' + r);
    seen.set(o, seen.size);
    if (ArrayBuffer.isView(o)) return void h.update(new Uint8Array((o as Uint8Array).buffer, (o as Uint8Array).byteOffset, (o as Uint8Array).byteLength));
    if (o instanceof Map) {
      h.update('M' + o.size);
      for (const [k, x] of o) { walk(k); walk(x); }
      return;
    }
    if (o instanceof Set) {
      h.update('S' + o.size);
      for (const x of o) walk(x);
      return;
    }
    if (Array.isArray(o)) {
      h.update('A' + o.length);
      for (const x of o) walk(x);
      return;
    }
    for (const k of Object.keys(o)) {
      h.update('k' + k);
      walk((o as Record<string, unknown>)[k]);
    }
  };
  walk(root);
  return h.digest('hex').slice(0, 16);
}

const seeds = process.argv.slice(2).map(Number);
for (const seed of seeds.length ? seeds : [1]) {
  const city = generateCity({ seed, size: 4800 });
  city.stats.ms = 0;
  const stats = city.stats;
  const out: Record<string, string> = { city: digest({ ...city, stats }) };
  const roads = buildRoadModel(city);
  out.roads = digest(roads);
  const open = placeOpenSpace(city, roads);
  out.open = digest(open);
  if (process.env.KEYS) for (const k of Object.keys(open)) out["open." + k] = digest((open as unknown as Record<string, unknown>)[k]);
  const furniture = placeStreetFurniture(city, roads);
  out.furniture = digest(furniture);
  const rail = buildRailModel(city, roads);
  out.rail = digest(rail);
  const vehicles = placeVehicles(city, open.buildings, furniture);
  out.vehicles = digest(vehicles);
  if (process.env.STOP) { console.log(seed, JSON.stringify(out)); continue; }
  const life = new Life({ city, roads, open, furniture, vehicles, rail }, undefined, 8);
  out.people = digest(life.pop);
  for (let i = 0; i < 600; i++) life.step(1);
  out.life = digest({ census: life.census(), stats: life.stats, traffic: life.traffic.stats, transit: life.transit.stats, cars: [...life.traffic.cars.values()].map((c) => [c.x, c.y, c.v]) });
  if (seed === (seeds[0] ?? 1)) out.models = digest(MODELS.map((m) => m.build()));
  console.log(seed, JSON.stringify(out));
}
