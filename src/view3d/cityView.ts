import * as THREE from 'three';
import { FarBatch } from './farBatch';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { clamp, mix, smoothstep } from '../core/vec2';
import { City } from '../gen/city';
import { MODELS } from '../assets/mesh/registry';
import { ModelData } from '../assets/mesh/builder';
import { RoadModel, buildRoadModel } from '../place/roadModel';
import { RailModel, buildRailModel } from '../place/railModel';
import { landCover } from '../place/landCover';
import { OpenSpace, placeOpenSpace } from '../place/openSpace';
import { SITE_CELL } from '../place/site';
import { StreetFurniture, placeStreetFurniture } from '../place/streetFurniture';
import { CAR_SIZE } from '../assets/mesh/vehicles';
import { Vehicle, Vehicles, placeVehicles } from '../place/vehicles';
import { WATER_Y } from '../place/waterfront';
import { bedTexture, groundMaterial, waterMaterial } from './ground';
import { LifeView, Parts } from './lifeView';
import { Materials, keepForClicks } from './materials';
import { Life } from '../sim/life';

/** A catalogue model standing somewhere in the city. */
interface Instance {
  model: string;
  x: number;
  y: number;
  h: number;
  yaw: number;
  slopeX?: number;
  slopeZ?: number;
  scale?: number;
  /** Scale along the model's own x axis. */
  stretch?: number;
  /** Colour of the body paint, for the cars. */
  tint?: number;
}

type Shape = { geo: THREE.BufferGeometry; material: string; layer: number };

/** A model's parts as GPU-ready buffers, without their textures: far smaller to keep than the number arrays they are built in. */
function shapesOf(data: ModelData): Shape[] {
  return data.parts.map((p) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(p.normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(p.uvs, 2));
    geo.setIndex(p.indices);
    return { geo, material: p.material, layer: p.layer };
  });
}

/** Device pixels up the screen that draw distances are worked out for: a 1080p screen at twice the density. */
const SCREEN_PX = 2160;

/** Total area of a mesh's triangles. */
function areaOf(geo: THREE.BufferGeometry): number {
  const pos = geo.getAttribute('position');
  const idx = geo.index!;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  let sum = 0;
  for (let i = 0; i < idx.count; i += 3) {
    a.fromBufferAttribute(pos, idx.getX(i));
    b.fromBufferAttribute(pos, idx.getX(i + 1)).sub(a);
    c.fromBufferAttribute(pos, idx.getX(i + 2)).sub(a);
    sum += b.cross(c).length() / 2;
  }
  return sum;
}

/** The tiles' shapes; the tiles are left empty. */
function takeShapes(tiles: ModelData[]): Shape[][] {
  return tiles.map((t) => {
    const shapes = shapesOf(t);
    t.parts.length = 0;
    return shapes;
  });
}

/**
 * 3D view of the generated city: terrain graded to the roads and tracks, water, the road models
 * (streets with their junctions, freeways on viaducts, ramps), the equipment along them and the railway.
 * Map (x, y) becomes world (x, z); height is world y.
 */
export class CityView {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(50, 1, 2, 12000);
  private controls: OrbitControls;
  private content = new THREE.Group();
  /** Where a part of the city is put to be handed to the GPU. */
  private staging = new THREE.Group();
  /** While the city is being put on the GPU, frames are not drawn: each would take as long as a whole city's. */
  private loading = false;
  private running = false;
  /** Seconds since the view started, for the waves. */
  private time = { value: 0 };
  private clock = new THREE.Clock();
  private materials: Materials;
  /** Last road model, for inspection from the console and tests. */
  roads: RoadModel | null = null;
  /** Signals, signs and lights standing along the roads. */
  furniture: StreetFurniture | null = null;
  vehicles: Vehicles | null = null;
  private farCar: { geo: THREE.BufferGeometry; mat: THREE.Material } | null = null;
  /** Geometry of the small things by model: kept from one city to the next, as the models do not change. */
  /** Models made while working out which textures a city needs, kept until their meshes are made. */
  private built = new Map<string, Shape[]>();
  /** The textures of each model. */
  private modelTextures = new Map<string, string[]>();
  private cityToken = 0;
  /** Surface area of each model. */
  private areas = new Map<string, number>();
  /** What is drawn only as far off as it covers a pixel: the mesh, the centre of what it holds and how far from that it is drawn. */
  private culled: { o: THREE.Object3D; c: THREE.Vector3; r: number }[] | null = null;
  private nearGeos = new Map<string, { geo: THREE.BufferGeometry; mat: THREE.Material; layer: number; tinted: boolean }[]>();
  /** Tracks, level crossings and stations along the railway. */
  rail: RailModel | null = null;
  /** Parks, the waterfront and fences as placed. */
  open: OpenSpace | null = null;
  /** Everyone who lives in the city, and how they are drawn. */
  life: Life | null = null;
  lifeView: LifeView | null = null;
  /** How many seconds of the city's day pass in a second; 0 holds it still. */
  speed = 30;
  /** Person the camera keeps in view, or -1. */
  follow = -1;
  /** Where each parked car of the city is drawn: the instanced meshes and their slots, so it can be hidden while it is out. */
  private carSlots = new Map<number, { mesh: THREE.InstancedMesh; i: number; m: THREE.Matrix4 }[]>();
  private zero = new THREE.Matrix4().makeScale(0, 0, 0);
  private carIndex = new Map<object, number>();
  /** Called with the person clicked on (-1: none) and the building, if a home was. */
  onPick: ((person: number, building: number) => void) | null = null;
  private ray = new THREE.Raycaster();
  private downAt: [number, number] | null = null;

  /** Called when the browser takes the GPU away from the page: nothing can be drawn after it. */
  onLost: (() => void) | null = null;
  /** Told what the city's making has got to: 'roads', 'open', 'furniture', 'rail', 'vehicles', 'upload', 'life'. */
  onPhase: ((phase: string) => void) | null = null;
  private lost = false;

  /** `quality` scales the road textures (1 = full resolution). `light` draws without antialiasing at one pixel per CSS pixel, for GPUs that cannot hold more. */
  constructor(private canvas: HTMLCanvasElement, quality = 0.25, private withLife = true, private startHour = 8, light = false) {
    this.materials = new Materials(quality, true);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !light, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(light ? 1 : Math.min(2, window.devicePixelRatio || 1));
    canvas.addEventListener('webglcontextlost', () => {
      this.lost = true;
      this.stop();
      this.onLost?.();
    });
    this.scene.background = new THREE.Color(0xbcd7ee);
    this.scene.fog = new THREE.Fog(0xbcd7ee, 2500, 9000);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f7a, 1.1));
    const sun = new THREE.DirectionalLight(0xfff2dd, 1.6);
    sun.position.set(-0.6, 1, -0.35);
    this.scene.add(sun, this.content, this.staging);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.enableDamping = true;
    window.addEventListener('resize', () => this.resize());
    canvas.addEventListener('pointerdown', (e) => (this.downAt = [e.clientX, e.clientY]));
    canvas.addEventListener('pointerup', (e) => {
      if (!this.downAt || Math.hypot(e.clientX - this.downAt[0], e.clientY - this.downAt[1]) > 4 || e.button !== 0) return;
      this.click(e.clientX, e.clientY);
    });
  }

  /** One mesh per material of a tile; roads neither cast nor take shadows. */
  private meshesOf(shapes: Shape[], shadows = true): THREE.Group {
    const g = new THREE.Group();
    for (const { geo, material, layer } of shapes) {
      const mesh = new THREE.Mesh(geo, this.materials.material(material, layer));
      keepForClicks(geo);
      mesh.name = material;
      mesh.renderOrder = layer;
      mesh.castShadow = shadows && layer === 0;
      mesh.receiveShadow = shadows;
      g.add(mesh);
    }
    return g;
  }

  /** Geometry of a catalogue model, one per material, made once into `geos`. */
  private partsOf(id: string, geos: Map<string, Parts[]> = this.nearGeos): Parts[] {
    let parts = geos.get(id);
    if (!parts) {
      const spec = MODELS.find((s) => s.id === id);
      if (!spec) throw new Error(`no model ${id}`);
      const shapes = this.built.get(id) ?? shapesOf(spec.build());
      this.built.delete(id);
      parts = shapes.map(({ geo, material, layer }) => ({ geo, mat: this.materials.material(material, layer), layer, tinted: material.startsWith('vehicle/paint') }));
      geos.set(id, parts);
    }
    if (!this.areas.has(id)) this.areas.set(id, parts.reduce((a, p) => a + areaOf(p.geo), 0));
    return parts;
  }

  /**
   * How far off a model is drawn, in steps of a power of two: until a quarter of its surface (what a body shows on average) covers less than a pixel.
   * Beyond that it is lost in the pixel anyway, and drawing it costs as much as up close.
   */
  private reach(id: string, scale = 1): number {
    const px = SCREEN_PX / 2 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const d = 0.5 * Math.sqrt(this.areas.get(id)!) * scale * px;
    const step = 250 * 2 ** Math.max(0, Math.ceil(Math.log2(d / 250)));
    return step >= this.camera.far ? Infinity : step;
  }

  /** Hides what is too far off to cover a pixel. */
  private cull(): void {
    if (!this.culled) {
      this.content.updateMatrixWorld(true);
      const list: { o: THREE.Object3D; c: THREE.Vector3; r: number }[] = [];
      this.content.traverse((o) => {
        const reach = o.userData.reach as number | undefined;
        if (reach === undefined || reach === Infinity) return;
        const m = o as THREE.InstancedMesh | THREE.BatchedMesh;
        if (!m.boundingSphere) m.computeBoundingSphere();
        const ball = m.boundingSphere;
        if (!ball) return;
        const b = ball.clone().applyMatrix4(o.matrixWorld);
        list.push({ o, c: b.center, r: b.radius + reach });
      });
      this.culled = list;
    }
    const cam = this.camera.position;
    for (const { o, c, r } of this.culled) o.visible = c.distanceToSquared(cam) < r * r;
  }

  /** One instanced mesh per model, material and 800 m tile, so that what is out of view is skipped. `slot` hears where each item went. */
  private buildFurniture(items: Instance[], TILE = 800, geos = new Map<string, Parts[]>(), slot?: (it: Instance, mesh: THREE.InstancedMesh, i: number) => void): THREE.Group {
    const groups = new Map<string, Instance[]>();
    for (const it of items) {
      const k = `${it.model}|${Math.floor(it.x / TILE)}|${Math.floor(it.y / TILE)}`;
      const g = groups.get(k);
      if (g) g.push(it);
      else groups.set(k, [it]);
    }
    const out = new THREE.Group();
    const tint = new THREE.Color();
    const m = new THREE.Matrix4();
    const size = new THREE.Vector3();
    const place = (it: Instance): THREE.Matrix4 => {
      m.makeRotationY(-it.yaw);
      if (it.scale || it.stretch) m.scale(size.set((it.scale ?? 1) * (it.stretch ?? 1), it.scale ?? 1, it.scale ?? 1));
      // Things that follow a grade are sheared, so that posts stay upright.
      m.elements[1] = (it.slopeX ?? 0) * (it.stretch ?? 1);
      m.elements[9] = it.slopeZ ?? 0;
      m.setPosition(it.x, it.h, it.y);
      return m;
    };
    if (!slot && geos !== this.nearGeos && this.renderer.extensions.has('WEBGL_multi_draw')) {
      // Everything of one texture is drawn at once, whatever its model, with the shape of each model held once.
      const batches = new Map<string, { p: Parts; it: Instance; id: string }[]>();
      for (const [k, list] of groups) {
        const id = k.slice(0, k.indexOf('|'));
        for (const p of this.partsOf(id, geos)) {
          const key = `${p.mat.uuid}|${p.layer}`;
          let b = batches.get(key);
          if (!b) batches.set(key, (b = []));
          for (const it of list) b.push({ p, it, id });
        }
      }
      for (const list of batches.values()) {
        const shapes = new Map<THREE.BufferGeometry, number>();
        let [verts, index] = [0, 0];
        for (const { p } of list) {
          if (shapes.has(p.geo)) continue;
          shapes.set(p.geo, -1);
          verts += p.geo.getAttribute('position').count;
          index += p.geo.index!.count;
        }
        const { p: first } = list[0];
        const mesh = new FarBatch(list.length, verts, index, first.mat);
        for (const { p, it, id } of list) {
          let g = shapes.get(p.geo)!;
          if (g < 0) shapes.set(p.geo, (g = mesh.addGeometry(p.geo)));
          const i = mesh.place(g, place(it), this.reach(id, (it.scale ?? 1) * Math.sqrt(it.stretch ?? 1)));
          if (p.tinted && it.tint !== undefined) mesh.setColorAt(i, tint.setHex(it.tint, THREE.SRGBColorSpace));
        }
        mesh.computeBoundingSphere();
        keepForClicks(mesh.geometry);
        mesh.renderOrder = first.layer;
        mesh.name = list[0].id;
        out.add(mesh);
      }
      return out;
    }
    for (const [k, list] of groups) {
      const id = k.slice(0, k.indexOf('|'));
      const parts = this.partsOf(id, geos);
      const reach = this.reach(id, list.reduce((a, it) => Math.max(a, (it.scale ?? 1) * Math.sqrt(it.stretch ?? 1)), 0));
      for (const p of parts) {
        const mesh = new THREE.InstancedMesh(p.geo, p.mat, list.length);
        mesh.name = id;
        list.forEach((it, i) => {
          slot?.(it, mesh, i);
          mesh.setMatrixAt(i, place(it));
          if (p.tinted && it.tint !== undefined) mesh.setColorAt(i, tint.setHex(it.tint, THREE.SRGBColorSpace));
        });
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
        mesh.renderOrder = p.layer;
        mesh.userData.reach = reach;
        out.add(mesh);
      }
    }
    return out;
  }

  /** Small things in tiles of their own, drawn only for the tiles near the camera. */
  private buildNear(items: Instance[], TILE = 160, reach = 420): THREE.Group {
    const tiles = new Map<string, Instance[]>();
    for (const it of items) {
      const k = `${Math.floor(it.x / TILE)}|${Math.floor(it.y / TILE)}`;
      const g = tiles.get(k);
      if (g) g.push(it);
      else tiles.set(k, [it]);
    }
    const out = new THREE.Group();
    for (const list of tiles.values()) {
      const lod = new THREE.LOD();
      const c = list.reduce((a, it) => [a[0] + it.x / list.length, a[1] + it.h / list.length, a[2] + it.y / list.length], [0, 0, 0]);
      lod.position.set(c[0], c[1], c[2]);
      // The geometry of a model is made once and kept for the next city too, so no tile owns it.
      const near = this.buildFurniture(list, TILE, this.nearGeos);
      near.position.set(-c[0], -c[1], -c[2]);
      near.traverse((o) => (o.userData.sharedGeometry = true));
      lod.addLevel(near, 0);
      lod.addLevel(new THREE.Object3D(), reach);
      out.add(lod);
    }
    return out;
  }

  /** Cars in small tiles: the models up close, a tinted block for each further off, nothing beyond that. */
  private buildVehicles(items: Vehicle[]): THREE.Group {
    const TILE = 200;
    const tiles = new Map<string, Vehicle[]>();
    for (const it of items) {
      const k = `${Math.floor(it.x / TILE)}|${Math.floor(it.y / TILE)}`;
      const g = tiles.get(k);
      if (g) g.push(it);
      else tiles.set(k, [it]);
    }
    if (!this.farCar) {
      // A body and a cabin on it, white where the paint is and dark where the glass is.
      const body = new THREE.BoxGeometry(1, 0.42, 1).translate(0, 0.37, 0);
      const cabin = new THREE.BoxGeometry(0.52, 0.42, 0.9).translate(-0.06, 0.79, 0);
      const shade = (g: THREE.BufferGeometry, side: number): void => {
        const n = g.getAttribute('normal');
        const c = new Float32Array(n.count * 3);
        for (let i = 0; i < n.count; i++) c.fill(n.getY(i) > 0.5 ? 1 : side, i * 3, i * 3 + 3);
        g.setAttribute('color', new THREE.BufferAttribute(c, 3));
      };
      shade(body, 0.82);
      shade(cabin, 0.05);
      const geo = new THREE.BufferGeometry();
      for (const name of ['position', 'normal', 'color'] as const) {
        const [a, b] = [body.getAttribute(name), cabin.getAttribute(name)];
        const arr = new Float32Array(a.array.length + b.array.length);
        arr.set(a.array as Float32Array);
        arr.set(b.array as Float32Array, a.array.length);
        geo.setAttribute(name, new THREE.BufferAttribute(arr, 3));
      }
      geo.setIndex([...Array.from(body.index!.array), ...Array.from(cabin.index!.array, (i) => i + body.getAttribute('position').count)]);
      this.farCar = { geo, mat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.15 }) };
    }
    const out = new THREE.Group();
    const geos = new Map<string, { geo: THREE.BufferGeometry; mat: THREE.Material; layer: number; tinted: boolean }[]>();
    const m = new THREE.Matrix4();
    const size = new THREE.Vector3();
    const tint = new THREE.Color();
    for (const list of tiles.values()) {
      const lod = new THREE.LOD();
      const c = list.reduce((a, it) => [a[0] + it.x / list.length, a[1] + it.h / list.length, a[2] + it.y / list.length], [0, 0, 0]);
      lod.position.set(c[0], c[1], c[2]);
      const record = (it: Instance, mesh: THREE.InstancedMesh, i: number): void => {
        const v = this.carIndex.get(it);
        if (v === undefined) return;
        const slots = this.carSlots.get(v) ?? [];
        slots.push({ mesh, i, m: new THREE.Matrix4() });
        this.carSlots.set(v, slots);
      };
      const near = this.buildFurniture(list, TILE, geos, record);
      near.position.set(-c[0], -c[1], -c[2]);
      const far = new THREE.InstancedMesh(this.farCar.geo, this.farCar.mat, list.length);
      list.forEach((it, i) => {
        const r = CAR_SIZE.get(it.model)!;
        m.makeRotationY(-it.yaw);
        m.scale(size.set(r.len - 0.16, r.hgt, r.wid - 0.3));
        m.setPosition(it.x - c[0], it.h - c[1], it.y - c[2]);
        far.setMatrixAt(i, m);
        far.setColorAt(i, tint.setHex(it.tint, THREE.SRGBColorSpace));
        record(it, far, i);
      });
      far.instanceMatrix.needsUpdate = true;
      far.instanceColor!.needsUpdate = true;
      far.computeBoundingSphere();
      far.userData.sharedGeometry = true;
      lod.addLevel(near, 0);
      lod.addLevel(far, 260);
      lod.addLevel(new THREE.Object3D(), 1800);
      out.add(lod);
    }
    return out;
  }

  /** Starts making the textures of these models and tiles on other threads. */
  private prefetch(models: Iterable<string>, tiles: ModelData[] = []): Promise<void> {
    const ids = new Set<string>();
    for (const id of new Set(models)) {
      let list = this.modelTextures.get(id);
      if (!list) {
        const spec = MODELS.find((s) => s.id === id);
        if (!spec) continue;
        const shapes = shapesOf(spec.build());
        this.built.set(id, shapes);
        this.modelTextures.set(id, (list = shapes.map((p) => p.material)));
      }
      for (const t of list) ids.add(t);
    }
    for (const tile of tiles) for (const p of tile.parts) ids.add(p.material);
    return this.materials.prefetch(ids);
  }

  /** Builds the city; the textures are made on other threads meanwhile, and the meshes once they are all there. */
  async setCity(city: City): Promise<void> {
    const token = ++this.cityToken;
    this.loading = true;
    this.content.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        if (!o.userData.sharedGeometry) o.geometry.dispose();
        if (o instanceof THREE.InstancedMesh || o instanceof THREE.BatchedMesh) o.dispose();
        // Road materials are shared and cached; only the terrain and water own theirs.
        if (o.userData.ownMaterial) (o.material as THREE.Material).dispose();
        for (const tex of (o.userData.ownTextures as THREE.Texture[] | undefined) ?? []) tex.dispose();
      }
    });
    this.content.clear();
    this.lifeView?.dispose();
    this.life = this.lifeView = null;
    this.follow = -1;
    this.carSlots.clear();
    this.culled = null;
    this.built.clear();
    const s = city.config.size;
    const dt = city.districts.downtown.center;
    this.controls.target.set(dt.x, 0, dt.y);
    // Look at downtown from the sea side.
    this.camera.position.set(dt.x - city.terrain.inland.x * s * 0.5, s * 0.3, dt.y - city.terrain.inland.y * s * 0.5);
    this.controls.update();
    let last = performance.now();
    // Hands parts to the GPU once their textures are made, one at a time: the page's copies of what each holds go as it goes.
    const give = async (textures: Promise<unknown>, steps: (() => THREE.Object3D)[]): Promise<boolean> => {
      await textures;
      for (const step of steps) {
        if (token !== this.cityToken) return false;
        if (this.lost) break;
        this.upload(step());
        if (performance.now() - last < 50) continue;
        await new Promise((r) => setTimeout(r, 0));
        last = performance.now();
      }
      if (token !== this.cityToken) return false;
      // Without a GPU, what is built would never be handed over and let go: stop, and let go of it now.
      if (this.lost) return this.materials.release(), this.content.clear(), false;
      return true;
    };
    const ground = this.materials.prefetch(['ground/sand', 'ground/grass-mown', 'ground/grass-patchy', 'ground/grass-dry', 'ground/gravel-dirt', 'ground/dirt', 'concrete/road-smooth-cracked']);
    // The tiles are made into GPU-ready buffers as soon as each kind is placed, and handed to the GPU as soon as their textures are made;
    // the people come last, once the page's copies of the tiles are gone: all of it at once outgrows the memory a tab is allowed (an iPad's above all).
    this.onPhase?.('roads');
    const roads = (this.roads = buildRoadModel(city));
    const roadTex = this.prefetch([], roads.tiles);
    const roadTiles = takeShapes(roads.tiles);
    this.onPhase?.('open');
    const open = (this.open = placeOpenSpace(city, roads));
    const openTex = this.prefetch(open.items.map((it) => it.model), open.tiles);
    const openTiles = takeShapes(open.tiles);
    this.onPhase?.('furniture');
    const furniture = (this.furniture = placeStreetFurniture(city, roads));
    const furnitureTex = this.prefetch(furniture.items.map((it) => it.model), furniture.tiles);
    const furnitureTiles = takeShapes(furniture.tiles);
    this.onPhase?.('rail');
    const rail = (this.rail = buildRailModel(city, roads));
    const railTex = this.prefetch(rail.items.map((it) => it.model), rail.tiles);
    const railTiles = takeShapes(rail.tiles);
    this.onPhase?.('vehicles');
    const vehicles = (this.vehicles = placeVehicles(city, open.buildings, furniture));
    const vehicleTex = this.prefetch(vehicles.items.map((it) => it.model));
    this.onPhase?.('upload');
    const meshes = (tiles: Shape[][], shadows = true): (() => THREE.Object3D)[] => tiles.splice(0).map((tile) => () => this.meshesOf(tile, shadows));
    if (!(await give(Promise.all([ground, roadTex]), [() => this.buildTerrain(city, open), () => this.buildWater(city, open), ...meshes(roadTiles, false)]))) return;
    if (!(await give(furnitureTex, [() => this.buildFurniture(furniture.items), ...meshes(furnitureTiles)]))) return;
    if (!(await give(railTex, [...meshes(railTiles), () => this.buildFurniture(rail.items)]))) return;
    const openSteps = meshes(openTiles);
    openSteps.push(() => this.buildFurniture(open.items.filter((it) => it.kind !== 'prop')), () => this.buildNear(open.items.filter((it) => it.kind === 'prop')));
    if (!(await give(openTex, openSteps))) return;
    this.carIndex = new Map(vehicles.items.map((v, i) => [v, i]));
    if (!(await give(vehicleTex, [() => this.buildVehicles(vehicles.items)]))) return;
    this.materials.release();
    this.onPhase?.('life');
    const life = this.withLife ? new Life({ city, roads, open, furniture, vehicles, rail }, undefined, this.startHour) : null;
    this.built.clear();
    this.culled = null;
    if (life) {
      this.life = life;
      life.onCar = (veh, shown) => this.showCar(veh, shown);
      // Cars already out when the city starts are not at home.
      for (const car of life.traffic.cars.values()) this.showCar(car.veh, false);
      this.lifeView = new LifeView(this.materials, life, (id) => this.partsOf(id), this.farCar!);
      this.content.add(this.lifeView.group);
    }
    this.loading = false;
  }

  /** Puts a part of the city in the scene, its buffers and textures on the GPU at once without drawing anything. */
  private upload(o: THREE.Object3D): void {
    const ranges = new Map<THREE.BufferGeometry, number>();
    const culled: THREE.Object3D[] = [];
    o.traverse((m) => {
      if (m.frustumCulled) culled.push(m), (m.frustumCulled = false);
      if (m instanceof THREE.Mesh && !(m instanceof THREE.BatchedMesh) && !ranges.has(m.geometry)) ranges.set(m.geometry, m.geometry.drawRange.count), (m.geometry.drawRange.count = 0);
    });
    this.content.visible = false;
    this.staging.add(o);
    if (!this.lost) this.renderer.render(this.scene, this.camera);
    this.content.visible = true;
    this.content.add(o);
    for (const m of culled) m.frustumCulled = true;
    for (const [g, n] of ranges) g.drawRange.count = n;
  }

  private buildTerrain(city: City, open: OpenSpace): THREE.Mesh {
    const height = open.ground;
    const t = city.terrain;
    const n = t.n;
    const pos = new Float32Array(n * n * 3);
    const col = new Float32Array(n * n * 3);
    // How much of the ground at each vertex is sand, lawn, rough grass and open shore.
    const cover = new Float32Array(n * n * 4);
    const color = new THREE.Color();
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        pos[k * 3] = i * t.cell;
        pos[k * 3 + 1] = height[k];
        pos[k * 3 + 2] = j * t.cell;
        const hl = t.hill[k];
        let r = mix(0.8, 0.5, hl);
        let g = mix(0.79, 0.58, hl);
        let b = mix(0.72, 0.36, hl);
        // A port's yard is paved; sand lies where the shore was left a beach.
        const yard = open.shore.paved[k];
        r = mix(r, 0.56, yard);
        g = mix(g, 0.56, yard);
        b = mix(b, 0.55, yard);
        // The banks of the river are sand and silt where they were left as they are.
        const sand = Math.max(open.shore.sand[k], (1 - smoothstep(0, 8, t.riverBank[k])) * (1 - open.shore.banks[k]));
        r = mix(r, 0.85, sand);
        g = mix(g, 0.78, sand);
        b = mix(b, 0.58, sand);
        // Lawns, rough grass, bare earth and hard standing are laid over this from the map of what covers the ground.
        cover.set([open.isPark(i * t.cell, j * t.cell) ? 0 : sand, 0, hl * (1 - yard), clamp((t.riverBank[k] - t.seaDist[k]) / 40 + 0.5, 0, 1)], k * 4);
        color.setRGB(clamp(r, 0, 1), clamp(g, 0, 1), clamp(b, 0, 1), THREE.SRGBColorSpace);
        col[k * 3] = color.r;
        col[k * 3 + 1] = color.g;
        col[k * 3 + 2] = color.b;
      }
    }
    const index = new Uint32Array((n - 1) * (n - 1) * 6);
    let q = 0;
    for (let j = 0; j < n - 1; j++) {
      for (let i = 0; i < n - 1; i++) {
        const a = j * n + i;
        index.set([a, a + n, a + 1, a + 1, a + n, a + n + 1], q);
        q += 6;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('cover', new THREE.BufferAttribute(cover, 4));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.computeVertexNormals();
    keepForClicks(geo);
    const land = new THREE.DataTexture(landCover(city, open), open.site.n, open.site.n, THREE.RGBAFormat);
    land.magFilter = THREE.LinearFilter;
    land.minFilter = THREE.LinearMipmapLinearFilter;
    land.generateMipmaps = true;
    land.needsUpdate = true;
    const mesh = new THREE.Mesh(geo, groundMaterial(this.materials, WATER_Y, land, open.site.n * SITE_CELL));
    mesh.userData.ownMaterial = true;
    mesh.userData.ownTextures = [land];
    return mesh;
  }

  private buildWater(city: City, open: OpenSpace): THREE.Mesh {
    const s = city.config.size;
    const geo = new THREE.PlaneGeometry(s * 6, s * 6);
    geo.rotateX(-Math.PI / 2);
    const t = city.terrain;
    const bed = bedTexture(t.n, t.cell, open.ground, (k) => clamp((t.riverBank[k] - t.seaDist[k]) / 40 + 0.5, 0, 1), WATER_Y);
    const mesh = new THREE.Mesh(geo, waterMaterial(bed, t.n, (t.n - 1) * t.cell, WATER_Y, this.time));
    mesh.position.set(s / 2, WATER_Y, s / 2);
    mesh.userData.ownMaterial = true;
    mesh.userData.ownTextures = [bed];
    return mesh;
  }

  /** Puts the camera at a map position and height, looking at another (for reproducible screenshots). */
  /** Hides a parked car of the city while it is out, and shows it again when it is back. */
  private showCar(veh: number, shown: boolean): void {
    for (const s of this.carSlots.get(veh) ?? []) {
      if (!shown) s.mesh.getMatrixAt(s.i, s.m);
      s.mesh.setMatrixAt(s.i, shown ? s.m : this.zero);
      s.mesh.instanceMatrix.needsUpdate = true;
    }
  }
  /** Whoever or whatever home is under a point of the screen. */
  private click(cx: number, cy: number): void {
    if (!this.life || !this.lifeView || !this.open) return;
    const rect = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new THREE.Vector2(((cx - rect.left) / rect.width) * 2 - 1, -((cy - rect.top) / rect.height) * 2 + 1), this.camera);
    const who = this.lifeView.pick(this.ray);
    if (who >= 0) {
      this.onPick?.(who, -1);
      return;
    }
    // A building: the first thing the ray meets, and the footprint that holds it.
    const hit = this.ray.intersectObject(this.content, true).find((h) => h.object.visible);
    if (!hit) return this.onPick?.(-1, -1);
    const [x, y] = [hit.point.x, hit.point.z];
    const list = this.open.buildings.list;
    let best = -1;
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      const [dx, dy] = [x - b.x, y - b.y];
      const [u, v] = [dx * Math.cos(b.yaw) + dy * Math.sin(b.yaw), -dx * Math.sin(b.yaw) + dy * Math.cos(b.yaw)];
      if (Math.abs(u) < b.hx + 0.6 && Math.abs(v) < b.hz + 0.6 && this.life.pop.byBuilding.has(i)) best = i;
    }
    this.onPick?.(-1, best);
  }
  look(from: [number, number, number], to: [number, number, number]): void {
    this.camera.position.set(from[0], from[2], from[1]);
    this.controls.target.set(to[0], to[2], to[1]);
    this.controls.update();
  }

  private resize(): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  start(): void {
    if (this.running || this.lost) return;
    this.running = true;
    this.resize();
    this.renderer.setAnimationLoop(() => {
      if (this.loading || this.renderer.getContext().isContextLost()) return;
      const dt = Math.min(0.1, this.clock.getDelta());
      this.time.value += dt;
      if (this.life && this.lifeView) {
        if (this.speed > 0) this.life.step(dt * this.speed);
        if (this.follow >= 0) {
          // The camera keeps its distance and its angle, and moves with the person.
          const w = this.life.whereIs(this.follow);
          if (w) {
            const d = new THREE.Vector3(w.x, w.h + 1, w.y).sub(this.controls.target);
            this.controls.target.add(d);
            this.camera.position.add(d);
          }
        }
        this.lifeView.update(this.camera.position);
      }
      this.controls.update();
      this.cull();
      this.renderer.render(this.scene, this.camera);
    });
  }

  stop(): void {
    this.running = false;
    this.renderer.setAnimationLoop(null);
  }
}
