import * as THREE from 'three';
import { MeshBuilder } from '../assets/mesh/builder';
import { Person, PoseId, buildPerson } from '../assets/mesh/people';
import { CAR_SIZE, driverSeat } from '../assets/mesh/vehicles';
import { TOPS } from '../assets/tex/people';
import { Life, Seen } from '../sim/life';
import { Look } from '../sim/residents';
import { PARKED } from '../sim/traffic';
import { Materials } from './materials';

export interface Parts {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
  layer: number;
  tinted: boolean;
}
interface Body {
  geo: THREE.BufferGeometry;
  mats: THREE.Material[];
  morph: boolean;
  /** How far the back reaches behind the feet, for sitting someone in a seat. */
  back: number;
  /** Height of the top of the head. */
  top: number;
  used: number;
}
/** How near people are drawn as themselves, and how far as a small figure. */
const NEAR = 130;
const FAR = 520;
const NEAR_MAX = 140;
const FAR_MAX = 5000;
const CAR_NEAR = 260;
const CAR_FAR = 1500;

const STANDS: PoseId[] = ['stand', 'relaxed', 'pockets', 'relaxed', 'hips'];
const TALKS: PoseId[] = ['relaxed', 'hips', 'pockets', 'point', 'relaxed', 'stand'];
const TOP_COLOUR = new Map(Object.entries(TOPS).map(([id, t]) => [id, (t as { colour: number }).colour]));

/** The people out of doors and the cars away from home: models for those near the camera, figures and blocks further off. */
export class LifeView {
  readonly group = new THREE.Group();
  private bodies = new Map<string, Body>();
  private pool: THREE.Mesh[] = [];
  /** Who each drawn mesh is, for picking. */
  private shown = new Map<THREE.Object3D, number>();
  private far: THREE.InstancedMesh;
  private cars = new Map<string, { meshes: THREE.InstancedMesh[]; cap: number; n: number }>();
  private farCars: THREE.InstancedMesh;
  private carOf = new Map<THREE.InstancedMesh, number[]>();
  private m = new THREE.Matrix4();
  private m2 = new THREE.Matrix4();
  private v = new THREE.Vector3();
  private col = new THREE.Color();
  private near: { d: number; s: Seen }[] = [];
  private seenFree: Seen[] = [];
  /** Person singled out in the panel, drawn as themselves whatever the distance. */
  selected = -1;
  /** Milliseconds a frame may spend making the bodies of people who have come near. */
  budget = 6;

  constructor(
    private materials: Materials,
    readonly life: Life,
    private partsOf: (model: string) => Parts[],
    farCar: { geo: THREE.BufferGeometry; mat: THREE.Material },
  ) {
    // A figure of a few blocks: legs, body and head, coloured by what the person wears.
    const legs = new THREE.BoxGeometry(0.3, 0.84, 0.2).translate(0, 0.42, 0);
    const body = new THREE.BoxGeometry(0.42, 0.62, 0.24).translate(0, 1.15, 0);
    const head = new THREE.BoxGeometry(0.2, 0.24, 0.22).translate(0, 1.6, 0);
    const parts: [THREE.BoxGeometry, number[]][] = [[legs, [0.32, 0.33, 0.38]], [body, [1, 1, 1]], [head, [1.9, 1.45, 1.15]]];
    const geo = new THREE.BufferGeometry();
    const pos: number[] = [];
    const nor: number[] = [];
    const colr: number[] = [];
    const idx: number[] = [];
    for (const [g, c] of parts) {
      const base = pos.length / 3;
      pos.push(...(g.getAttribute('position').array as Float32Array));
      nor.push(...(g.getAttribute('normal').array as Float32Array));
      for (let i = 0; i < g.getAttribute('position').count; i++) colr.push(...c);
      idx.push(...Array.from(g.index!.array, (i) => i + base));
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
    geo.setIndex(idx);
    this.far = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), FAR_MAX);
    this.far.count = 0;
    this.far.frustumCulled = false;
    this.farCars = new THREE.InstancedMesh(farCar.geo, farCar.mat, 8000);
    this.farCars.count = 0;
    this.farCars.frustumCulled = false;
    this.group.add(this.far, this.farCars);
  }

  /** What someone looks like in the clothes they have on. */
  private lookOf(id: number, dress: number): Look {
    const P = this.life.pop.people[id];
    if (dress === 1 && P.uniform) return P.uniform;
    if (dress === 2) {
      const { hat: _h, tucked: _t, rolled: _r, ...rest } = P.look;
      return { ...rest, top: P.sex === 'm' ? (id % 2 ? 'tank-black' : 'tee-grey') : 'tank-pink', bottom: P.sex === 'm' ? 'shorts-black' : 'leggings', shoes: 'runner' };
    }
    return P.look;
  }
  private body(id: number, dress: number, pose: string, bag: boolean): Body {
    const key = `${id}|${dress}|${pose}|${bag ? 1 : 0}`;
    let b = this.bodies.get(key);
    if (b) {
      b.used = performance.now();
      return b;
    }
    const look = this.lookOf(id, dress);
    const moving = pose === 'walk' || pose === 'jog';
    const P = this.life.pop.people[id];
    const pick = (list: PoseId[]): PoseId => list[(id * 7 + 3) % list.length];
    const poseId: PoseId = moving ? 'stand' : pose === 'sit' ? 'sit' : pose === 'talk' ? (P.age < 13 ? 'stand' : pick(TALKS)) : pose === 'garden' ? 'hold' : pose === 'drive' ? 'drive' : pose === 'ride' ? 'ride' : P.age > 74 ? 'stand' : pick(STANDS);
    const carry: Person['carry'] = bag && (moving || pose === 'stand') ? ['shopping'] : [];
    const make = (p: PoseId) => {
      const mb = new MeshBuilder();
      buildPerson(mb, { ...look, label: '', pose: p, carry });
      return mb.build().parts.filter((q) => q.indices.length);
    };
    const parts = make(poseId);
    const keys = moving ? [make('walk'), make('stride')] : [];
    const morph = keys.length === 2 && keys.every((k) => k.length === parts.length && k.every((q, i) => q.positions.length === parts[i].positions.length));
    const geo = new THREE.BufferGeometry();
    const n = parts.reduce((a, q) => a + q.positions.length, 0);
    const pos = new Float32Array(n);
    const nor = new Float32Array(n);
    const uv = new Float32Array((n / 3) * 2);
    const idx: number[] = [];
    let [o, start] = [0, 0];
    const mats: THREE.Material[] = [];
    parts.forEach((q, i) => {
      pos.set(q.positions, o);
      nor.set(q.normals, o);
      uv.set(q.uvs, (o / 3) * 2);
      for (const k of q.indices) idx.push(k + o / 3);
      geo.addGroup(start, q.indices.length, i);
      start += q.indices.length;
      o += q.positions.length;
      mats.push(this.materials.material(q.material, q.layer));
    });
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    if (morph) {
      geo.morphAttributes.position = keys.map((k) => new THREE.BufferAttribute(Float32Array.from(k.flatMap((q) => Array.from(q.positions))), 3));
      geo.morphAttributes.normal = keys.map((k) => new THREE.BufferAttribute(Float32Array.from(k.flatMap((q) => Array.from(q.normals))), 3));
    }
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    b = { geo, mats, morph, back: -geo.boundingBox!.min.z, top: geo.boundingBox!.max.y, used: performance.now() };
    this.bodies.set(key, b);
    if (this.bodies.size > 420) {
      // The longest unused go.
      const old = [...this.bodies.entries()].sort((x, y) => x[1].used - y[1].used).slice(0, 60);
      for (const [k, ob] of old) {
        ob.geo.dispose();
        this.bodies.delete(k);
      }
    }
    return b;
  }
  private has(id: number, dress: number, pose: string, bag: boolean): boolean {
    return this.bodies.has(`${id}|${dress}|${pose}|${bag ? 1 : 0}`);
  }
  private meshAt(i: number): THREE.Mesh {
    let mesh = this.pool[i];
    if (!mesh) {
      mesh = this.pool[i] = new THREE.Mesh();
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
    }
    mesh.visible = true;
    return mesh;
  }

  /** Puts everyone where they are now, as seen from `eye`. */
  update(eye: THREE.Vector3): void {
    const life = this.life;
    const [ex, ey, ez] = [eye.x, eye.y, eye.z];
    const near = this.near;
    near.length = 0;
    let free = 0;
    this.far.count = 0;
    const r = FAR + Math.max(0, ey * 0.3);
    // Further off the figures thin out; from high up only the nearest are drawn at all.
    life.each(ex, ez, Math.min(r, 900), (s) => {
      const d = Math.hypot(s.x - ex, s.h - ey, s.y - ez);
      if (d > r) return;
      if (d < NEAR || s.id === this.selected) {
        const c = this.seenFree[free] ?? (this.seenFree[free] = { ...s });
        Object.assign(c, s);
        free++;
        near.push({ d: s.id === this.selected ? 0 : d, s: c });
        return;
      }
      this.farFigure(s);
    });
    near.sort((a, b) => a.d - b.d);
    let used = 0;
    const t0 = performance.now();
    this.shown.clear();
    for (const { s } of near) {
      if (used >= NEAR_MAX) {
        this.farFigure(s);
        continue;
      }
      const bag = s.bag;
      // A few new bodies are made each frame; the rest stand in as figures until theirs is ready.
      if (!this.has(s.id, s.dress, s.pose, bag) && performance.now() - t0 > this.budget) {
        this.farFigure(s);
        continue;
      }
      const b = this.body(s.id, s.dress, s.pose, bag);
      const mesh = this.meshAt(used++);
      mesh.geometry = b.geo;
      mesh.material = b.mats;
      if (b.morph) {
        mesh.updateMorphTargets();
        const w = Math.sin((s.phase / (s.pose === 'jog' ? 2.2 : 1.45)) * Math.PI * 2);
        mesh.morphTargetInfluences![0] = Math.max(0, w);
        mesh.morphTargetInfluences![1] = Math.max(0, -w);
      } else mesh.morphTargetInfluences = undefined;
      this.m.makeRotationY(-s.yaw).setPosition(s.x, s.h, s.y);
      mesh.matrix.copy(this.m);
      mesh.matrixWorldNeedsUpdate = true;
      this.shown.set(mesh, s.id);
    }
    this.far.instanceMatrix.needsUpdate = true;
    if (this.far.instanceColor) this.far.instanceColor.needsUpdate = true;
    this.updateCars(ex, ey, ez, used, t0);
  }
  private farFigure(s: Seen): void {
    if (this.far.count >= FAR_MAX) return;
    const P = this.life.pop.people[s.id];
    const look = this.lookOf(s.id, s.dress);
    const k = look.height / 1.72;
    this.m.makeRotationY(-s.yaw).scale(this.v.set(k * (look.girth ?? 1), k * (s.pose === 'sit' ? 0.78 : 1), k * (look.girth ?? 1))).setPosition(s.x, s.h, s.y);
    this.far.setMatrixAt(this.far.count, this.m);
    this.far.setColorAt(this.far.count, this.col.setHex(TOP_COLOUR.get(look.top) ?? 0x888888, THREE.SRGBColorSpace));
    this.far.count++;
    void P;
  }

  /** The cars, buses and trains gone through in a frame; kept from frame to frame. */
  private frameCars: { model: string; x: number; h: number; y: number; yaw: number; tint: number; people: number[]; phase: number }[] = [];
  private updateCars(ex: number, ey: number, ez: number, used: number, t0: number): void {
    for (const c of this.cars.values()) c.n = 0;
    this.farCars.count = 0;
    this.carOf.clear();
    const life = this.life;
    // The cars and buses on the streets, and the trains on the line.
    const bodies = this.frameCars;
    bodies.length = 0;
    for (const car of life.traffic.cars.values()) bodies.push(car);
    life.transit.eachUnit(ex, ez, CAR_FAR, (u, v) => bodies.push({ model: u.model, x: u.x, h: u.h, y: u.y, yaw: u.yaw, tint: v.tint, people: [], phase: PARKED }));
    for (const car of bodies) {
      const d = Math.hypot(car.x - ex, car.h - ey, car.y - ez);
      if (d > CAR_FAR) continue;
      this.m.makeRotationY(-car.yaw).setPosition(car.x, car.h, car.y);
      if (d > CAR_NEAR) {
        const r = CAR_SIZE.get(car.model)!;
        if (this.farCars.count >= 8000) continue;
        this.m2.copy(this.m).scale(this.v.set(r.len - 0.16, r.hgt, r.wid - 0.3));
        this.farCars.setMatrixAt(this.farCars.count, this.m2);
        this.farCars.setColorAt(this.farCars.count, this.col.setHex(car.tint, THREE.SRGBColorSpace));
        this.farCars.count++;
        continue;
      }
      let slot = this.cars.get(car.model);
      if (!slot || slot.n >= slot.cap) {
        const cap = slot ? slot.cap * 2 : 16;
        const parts = this.partsOf(car.model);
        const meshes = parts.map((p) => {
          const mesh = new THREE.InstancedMesh(p.geo, p.mat, cap);
          mesh.frustumCulled = false;
          mesh.renderOrder = p.layer;
          mesh.userData.tinted = p.tinted;
          this.group.add(mesh);
          return mesh;
        });
        if (slot) {
          for (let k = 0; k < slot.meshes.length; k++) {
            for (let i = 0; i < slot.n; i++) {
              slot.meshes[k].getMatrixAt(i, this.m2);
              meshes[k].setMatrixAt(i, this.m2);
              if (meshes[k].userData.tinted) {
                slot.meshes[k].getColorAt(i, this.col);
                meshes[k].setColorAt(i, this.col);
              }
            }
            this.group.remove(slot.meshes[k]);
            slot.meshes[k].dispose();
          }
        }
        slot = { meshes, cap, n: slot?.n ?? 0 };
        this.cars.set(car.model, slot);
      }
      for (const mesh of slot.meshes) {
        mesh.setMatrixAt(slot.n, this.m);
        if (mesh.userData.tinted) mesh.setColorAt(slot.n, this.col.setHex(car.tint, THREE.SRGBColorSpace));
        const list = this.carOf.get(mesh) ?? [];
        list[slot.n] = car.people[0] ?? -1;
        this.carOf.set(mesh, list);
      }
      slot.n++;
      // The driver, and whoever sits beside, seen through the glass from near by.
      if (car.phase !== PARKED && car.people.length && d < 90 && used < NEAR_MAX + 40) {
        const seat = driverSeat(car.model);
        if (!seat) continue;
        car.people.slice(0, 2).forEach((pid, k) => {
          if (k && life.pop.people[pid].age < 12) return;
          const pose = k ? 'ride' : 'drive';
          if (!this.has(pid, 0, pose, false) && performance.now() - t0 > this.budget + 2) return;
          const b = this.body(pid, this.life.pop.people[pid].uniform && !k ? 0 : 0, pose, false);
          const mesh = this.meshAt(used++);
          mesh.geometry = b.geo;
          mesh.material = b.mats;
          mesh.morphTargetInfluences = undefined;
          // Sat down into the seat: the feet go under the dashboard, the head stays under the roof.
          const roof = CAR_SIZE.get(car.model)!.hgt;
          this.m2.makeRotationY(Math.PI / 2).setPosition(seat[0] - b.back + 0.04, Math.min(seat[1], roof - 0.12 - b.top), k ? -seat[2] : seat[2]);
          mesh.matrix.multiplyMatrices(this.m, this.m2);
          mesh.matrixWorldNeedsUpdate = true;
          this.shown.set(mesh, pid);
        });
      }
    }
    for (const c of this.cars.values())
      for (const mesh of c.meshes) {
        mesh.count = c.n;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    this.farCars.instanceMatrix.needsUpdate = true;
    if (this.farCars.instanceColor) this.farCars.instanceColor.needsUpdate = true;
    for (let i = used; i < this.pool.length; i++) this.pool[i].visible = false;
  }

  /** Who is under a ray from the camera: a person, or the driver of a car; -1 for nobody. */
  pick(ray: THREE.Raycaster): number {
    const hits = ray.intersectObjects([...this.shown.keys(), ...this.carOf.keys()], false);
    for (const h of hits) {
      const who = this.shown.get(h.object);
      if (who !== undefined) return who;
      const list = this.carOf.get(h.object as THREE.InstancedMesh);
      if (list && h.instanceId !== undefined && list[h.instanceId] >= 0) return list[h.instanceId];
    }
    return -1;
  }

  dispose(): void {
    for (const b of this.bodies.values()) b.geo.dispose();
    this.bodies.clear();
    for (const c of this.cars.values()) for (const m of c.meshes) m.dispose();
    this.far.geometry.dispose();
    this.far.dispose();
    this.farCars.dispose();
  }
}
