import { describe, expect, it, vi } from 'vitest';
import { generateCity } from '../src/gen/city';
import { buildRoadModel } from '../src/place/roadModel';
import { placeOpenSpace } from '../src/place/openSpace';
import { placeStreetFurniture } from '../src/place/streetFurniture';
import { placeVehicles } from '../src/place/vehicles';
import { JOBS, dwellings, populate } from '../src/sim/residents';
import { Life } from '../src/sim/life';
import { Network } from '../src/sim/network';

vi.setConfig({ testTimeout: 600_000 });

const city = generateCity({ seed: 1, size: 4800 });
const roads = buildRoadModel(city);
const open = placeOpenSpace(city, roads);
const furniture = placeStreetFurniture(city, roads);
const vehicles = placeVehicles(city, open.buildings, furniture);

describe('residents', () => {
  const pop = populate(city, open.buildings);
  it('gives every home a household, with a grown-up in it', () => {
    let homes = 0;
    open.buildings.list.forEach((b) => (homes += dwellings(b)?.units ?? 0));
    expect(pop.homes.length).toBe(homes);
    expect(pop.homes.filter((h) => h.kind === 'house').length).toBeGreaterThan(5000);
    for (const h of pop.homes) {
      expect(h.people.length, `home ${h.id}`).toBeGreaterThan(0);
      expect(h.people.some((p) => pop.people[p].age >= 18), `home ${h.id}`).toBe(true);
    }
  });
  it('gives each person a job or school that fits their age, a nature and a look', () => {
    for (const p of pop.people) {
      expect(JOBS[p.job]).toBeDefined();
      if (p.age < 6) expect(p.job).toBe('infant');
      else if (p.age < 18) expect(['pupil', 'junior', 'senior']).toContain(p.job);
      if (JOBS[p.job].at.length && p.job !== 'pupil' && p.job !== 'junior' && p.job !== 'senior') expect(p.work, p.job).toBeGreaterThanOrEqual(0);
      if (p.work >= 0) expect(JOBS[p.job].at as readonly string[]).toContain(pop.places[p.work].kind);
      for (const t of p.traits) expect(t >= 0 && t <= 1).toBe(true);
      expect(p.hobbies.length).toBeGreaterThan(0);
      expect(p.look.sex).toBe(p.sex);
      if (p.drives) expect(p.age).toBeGreaterThanOrEqual(17);
    }
    // People differ from one another: many names, jobs and natures.
    // A household shares its name, so names repeat across a family but not much further.
    expect(new Set(pop.people.map((p) => `${p.first} ${p.last}`)).size).toBeGreaterThan(pop.people.length * 0.12);
    expect(new Set(pop.people.map((p) => p.first)).size).toBeGreaterThan(100);
    expect(Object.keys(pop.stats.jobs).length).toBeGreaterThan(30);
    expect(new Set(pop.people.map((p) => p.traits.map((t) => Math.round(t * 4)).join())).size).toBeGreaterThan(1000);
  });
  it('is the same for the same seed', () => {
    const again = populate(city, open.buildings);
    expect(again.people.length).toBe(pop.people.length);
    expect(again.people[1234]).toEqual(pop.people[1234]);
  });
});

describe('ways through the streets', () => {
  const net = new Network(city, roads);
  it('reaches almost every junction on foot and by car', () => {
    const n = city.graph.nodes.length;
    for (const mode of ['walk', 'drive'] as const) {
      const t = net.tree(mode, city.graph.edges.findIndex((e) => e.cls === 'local') >= 0 ? city.graph.edges.find((e) => e.cls === 'local')!.a : 0);
      expect(Array.from(t.dist).filter(Number.isFinite).length, mode).toBeGreaterThan(n * 0.95);
    }
  });
  it('keeps cars in their lanes and people on the pavement', () => {
    const e = city.graph.edges.findIndex((x, i) => x.cls === 'local' && net.line[i] && net.len[i] > 60);
    const k = (s: number, side: 1 | -1) => ({ edge: e, s, side });
    const walk = net.legs('walk', k(10, 1), k(50, 1))!;
    expect(walk).toHaveLength(1);
    expect(walk[0].x).toBeGreaterThan(0);
    const drive = net.legs('drive', k(10, 1), k(50, 1))!;
    expect(drive[0].x).toBeGreaterThan(0);
    // Against the direction of the street, the car keeps to the other side.
    const back = net.legs('drive', k(50, 1), k(10, 1))!;
    expect(back[0].x).toBeLessThan(0);
  });
});

describe('life in the city', () => {
  const life = new Life({ city, roads, open, furniture, vehicles }, undefined, 6);
  const day: number[][] = [];
  for (let h = 0; h < 24; h++) {
    for (let k = 0; k < 3600; k += 2) life.step(2);
    day.push(life.census());
  }
  it('starts everyone where the hour would find them', () => {
    expect(life.pop.people.length).toBeGreaterThan(20000);
    expect(life.homeCar.filter((c) => c >= 0).length).toBeGreaterThan(5000);
  });
  it('goes out in the day and is home by night, with nobody lost on the way', () => {
    const [inside, walking, outside, driving, riding] = [0, 1, 2, 3, 4];
    // 06:00 + h + 1: the morning rush, the afternoon, the small hours.
    const at = (hour: number) => day[(hour - 7 + 24) % 24];
    expect(at(8)[walking]).toBeGreaterThan(1000);
    expect(at(8)[driving] + at(8)[riding]).toBeGreaterThan(100);
    expect(at(15)[outside]).toBeGreaterThan(100);
    expect(at(3)[inside]).toBeGreaterThan(life.pop.people.length * 0.99);
    expect(life.stats.stuck).toBeLessThan(life.pop.people.length * 0.002);
    expect(life.stats.drives).toBeGreaterThan(5000);
    expect(life.stats.chats + life.stats.visits).toBeGreaterThan(1000);
    expect(life.stats.parties).toBeGreaterThan(1000);
    expect(life.traffic.stats.trips).toBeGreaterThan(5000);
  });
  it('can say what each person is doing', () => {
    for (const id of [0, 77, 5000, 30000]) {
      const d = life.describe(id);
      expect(d.name.length).toBeGreaterThan(3);
      expect(d.act.length).toBeGreaterThan(0);
      expect(d.nature.length).toBeGreaterThan(0);
    }
  });
  it('brings the cars home', () => {
    // At 06:00 the next day only the cars of those on a night shift are still out.
    expect(life.traffic.cars.size).toBeLessThan(life.homeCar.filter((c) => c >= 0).length * 0.12);
  });
});
