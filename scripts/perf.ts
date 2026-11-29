import { generateCity } from '../src/gen/city';
import { buildRoadModel } from '../src/place/roadModel';
import { placeOpenSpace } from '../src/place/openSpace';
import { placeStreetFurniture } from '../src/place/streetFurniture';
import { placeVehicles } from '../src/place/vehicles';
import { buildRailModel } from '../src/place/railModel';
import { Life } from '../src/sim/life';

// Time of each stage of making a city, and of a second of its life at the 3D view's default pace.
const seed = Number(process.argv[2] ?? 1);
const t = (name: string, f: () => unknown): any => {
  const t0 = performance.now();
  const r = f();
  console.log(name.padEnd(12), (performance.now() - t0).toFixed(0).padStart(6), 'ms');
  return r;
};
const city = t('city', () => generateCity({ seed, size: 4800 }));
const roads = t('roads', () => buildRoadModel(city));
const open = t('open', () => placeOpenSpace(city, roads));
const furniture = t('furniture', () => placeStreetFurniture(city, roads));
const rail = t('rail', () => buildRailModel(city, roads));
const vehicles = t('vehicles', () => placeVehicles(city, open.buildings, furniture));
const life = t('life', () => new Life({ city, roads, open, furniture, vehicles, rail }, undefined, 8));
// 30 city seconds per real second, stepped at 60 frames per second.
const frames = 600;
const t0 = performance.now();
for (let i = 0; i < frames; i++) life.step(0.5);
console.log('life.step', ((performance.now() - t0) / frames).toFixed(2), 'ms per frame at 30x');
