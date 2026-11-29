import { generateCity } from '../src/gen/city';
import { buildRoadModel } from '../src/place/roadModel';
import { placeOpenSpace } from '../src/place/openSpace';
import { placeStreetFurniture } from '../src/place/streetFurniture';
import { placeVehicles } from '../src/place/vehicles';
import { buildRailModel } from '../src/place/railModel';
import { Life } from '../src/sim/life';

const seed = Number(process.argv[2] ?? 1);
const hours = Number(process.argv[3] ?? 3);
const city = generateCity({ seed, size: 4800 });
const roads = buildRoadModel(city);
const open = placeOpenSpace(city, roads);
const furniture = placeStreetFurniture(city, roads);
const vehicles = placeVehicles(city, open.buildings, furniture);
const rail = buildRailModel(city, roads);
const life = new Life({ city, roads, open, furniture, vehicles, rail }, undefined, 7);
const T = life.transit;
console.log('lines', T.lines.map((l) => `${l.kind}:${l.kind === 'bus' ? l.halts.length : l.at.length}st/${Math.round(l.len)}m`).join(' '), 'vehicles', T.vehicles.length);
const t0 = Date.now();
for (let k = 0; k < hours * 3600; k += 1) {
  life.step(1);
  if (k % 1800 === 0) {
    const riding = T.vehicles.reduce((n, v) => n + v.riders.reduce((m, r) => m + r.ids.length, 0), 0);
    console.log(`t+${k / 3600}h census`, life.census().join(','), 'riding', riding, JSON.stringify(T.stats), 'traffic', JSON.stringify(life.traffic.stats), JSON.stringify(life.why));
  }
}
console.log('secs', (Date.now() - t0) / 1000);
