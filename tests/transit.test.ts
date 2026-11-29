import { describe, expect, it, vi } from 'vitest';
import { TRANSIT } from '../src/assets/mesh/transit';
import { MODELS } from '../src/assets/mesh/registry';
import { generateCity } from '../src/gen/city';
import { buildRailModel } from '../src/place/railModel';
import { buildRoadModel } from '../src/place/roadModel';
import { placeOpenSpace } from '../src/place/openSpace';
import { placeStreetFurniture } from '../src/place/streetFurniture';
import { placeVehicles } from '../src/place/vehicles';
import { Life } from '../src/sim/life';
import { DRIVING, RED, TURNING } from '../src/sim/traffic';

vi.setConfig({ testTimeout: 600_000 });

describe('bus and train models', () => {
  it('are built with glass, seats and room to stand', () => {
    const models = MODELS.filter((m) => m.category === 'transit');
    expect(models.length).toBeGreaterThanOrEqual(8);
    for (const m of models) {
      const d = m.build();
      expect(d.parts.some((p) => p.material === 'vehicle/glass'), m.id).toBe(true);
      expect(d.parts.some((p) => p.material === 'vehicle/transit-seat'), m.id).toBe(true);
      const t = TRANSIT.get(m.id)!;
      expect(t.places.filter((p) => !p.stand).length, m.id).toBeGreaterThanOrEqual(15);
      // Every place is inside the body, on its floor.
      for (const p of t.places) {
        expect(Math.abs(p.x), m.id).toBeLessThan(t.len / 2);
        expect(Math.abs(p.z), m.id).toBeLessThan(t.wid / 2);
        expect(p.y, m.id).toBeGreaterThan(0.2);
      }
    }
  });
});

describe('transit and traffic', () => {
  const city = generateCity({ seed: 1, size: 4800 });
  const roads = buildRoadModel(city);
  const open = placeOpenSpace(city, roads);
  const furniture = placeStreetFurniture(city, roads);
  const vehicles = placeVehicles(city, open.buildings, furniture);
  const rail = buildRailModel(city, roads);
  const life = new Life({ city, roads, open, furniture, vehicles, rail }, undefined, 7);
  const T = life.transit;
  const tr = life.traffic;
  let reds = 0;
  let seenRiders = 0;
  let outsideRiders = 0;
  const was = new Map<number, { phase: number; v: number; edge: number; end: 0 | 1 }>();
  for (let k = 0; k < 5400; k++) {
    life.step(1);
    for (const car of tr.cars.values()) {
      const p = was.get(car.id);
      if (p && p.phase === DRIVING && car.phase === TURNING && p.v < 1) {
        const arm = tr.armAt(p.edge, p.end);
        if (arm?.signal && tr.light(arm.j, arm.group) === RED) reds++;
      }
      const leg = car.legs[car.li];
      if (leg) was.set(car.id, { phase: car.phase, v: car.v, edge: leg.edge, end: leg.b >= leg.a ? 1 : 0 });
    }
    if (k % 600 === 599) {
      const on = new Set<number>();
      for (const v of T.vehicles) for (const r of v.riders) for (const id of r.ids) on.add(id);
      for (const v of T.vehicles) {
        const u = v.units[0];
        life.each(u.x, u.y, 200, (s) => {
          if (on.has(s.id)) {
            seenRiders++;
            if (life.modeOf(s.id) !== 4) outsideRiders++;
          }
        });
      }
    }
  }

  it('runs buses round their stops and trains between the stations', () => {
    expect(T.lines.filter((l) => l.kind === 'bus').length).toBeGreaterThanOrEqual(4);
    expect(T.lines.filter((l) => l.kind === 'train').length).toBeGreaterThanOrEqual(1);
    expect(T.stats.boarded).toBeGreaterThan(500);
    expect(T.stats.alighted).toBeGreaterThan(300);
    // A few in the morning rush find every bus full and walk on instead.
    expect(T.stats.lost).toBeLessThan(T.stats.boarded * 0.15);
  });
  it('shows the riders in their seats instead of hiding them', () => {
    expect(seenRiders).toBeGreaterThan(20);
    expect(outsideRiders).toBe(0);
  });
  it('changes lanes, and never moves off from a red light', () => {
    expect(tr.stats.changes).toBeGreaterThan(1000);
    expect(reds, `${reds} of ${tr.stats.trips}`).toBe(0);
  });
  it('never lets both pairs of arms of a signal go at once', () => {
    for (let j = 0; j < 40; j++) for (let t = 0; t < 120; t++) {
      tr.time += 0.5;
      // While one pair has green or yellow the other has red, and both have red in between.
      if (tr.light(j, 0) !== RED) expect(tr.light(j, 1)).toBe(RED);
      if (tr.light(j, 1) !== RED) expect(tr.light(j, 0)).toBe(RED);
    }
  });
});
