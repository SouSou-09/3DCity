import * as THREE from 'three';

const frustum = new THREE.Frustum();
const view = new THREE.Matrix4();
const ball = new THREE.Sphere();
const eye = new THREE.Vector3();

/** The parts of `THREE.BatchedMesh` that pick what is drawn. */
interface Draws {
  _instanceInfo: { visible: boolean; active: boolean; geometryIndex: number }[];
  _geometryInfo: { start: number; count: number }[];
  _multiDrawStarts: Int32Array;
  _multiDrawCounts: Int32Array;
  _multiDrawCount: number;
  _indirectTexture: THREE.DataTexture;
}

/**
 * Everything of one material in one draw, with each model's shape held once however often it stands.
 * What is out of view, or too far off to cover a pixel, is left out of the draw.
 */
export class FarBatch extends THREE.BatchedMesh {
  /** Centre, radius and draw distance (from the centre) of each instance. */
  private balls: Float32Array;
  private last = new Float64Array(32);
  /** Whether each instance was in the last draw: only those can be clicked on. */
  private drawn: Uint8Array;

  constructor(instances: number, verts: number, index: number, mat: THREE.Material) {
    super(instances, verts, index, mat);
    this.perObjectFrustumCulled = false;
    this.sortObjects = false;
    this.balls = new Float32Array(instances * 5);
    this.drawn = new Uint8Array(instances);
  }

  /** Adds an instance of a shape, drawn as far off as `reach` from its edge. */
  place(shape: number, m: THREE.Matrix4, reach: number): number {
    const i = this.addInstance(shape);
    this.setMatrixAt(i, m);
    this.getBoundingSphereAt(shape, ball)!.applyMatrix4(m);
    this.balls.set([ball.center.x, ball.center.y, ball.center.z, ball.radius, Math.min(3e38, ball.radius + reach)], i * 5);
    return i;
  }

  override onBeforeRender(_r: THREE.WebGLRenderer, _s: THREE.Scene, camera: THREE.Camera, geometry: THREE.BufferGeometry): void {
    // The same camera as last time draws the same.
    const e = camera.matrixWorld.elements;
    const p = camera.projectionMatrix.elements;
    let same = true;
    for (let k = 0; k < 16; k++) {
      if (this.last[k] !== e[k] || this.last[16 + k] !== p[k]) same = false;
      this.last[k] = e[k];
      this.last[16 + k] = p[k];
    }
    if (same) return;
    view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(this.matrixWorld);
    frustum.setFromProjectionMatrix(view);
    eye.setFromMatrixPosition(camera.matrixWorld).applyMatrix4(view.copy(this.matrixWorld).invert());
    const d = this as unknown as Draws;
    const bytes = geometry.getIndex()!.array.BYTES_PER_ELEMENT;
    const indirect = d._indirectTexture.image.data as unknown as Uint32Array;
    const b = this.balls;
    let n = 0;
    this.drawn.fill(0);
    for (let i = 0; i < d._instanceInfo.length; i++) {
      const info = d._instanceInfo[i];
      if (!info.visible || !info.active) continue;
      const [x, y, z, far] = [b[i * 5], b[i * 5 + 1], b[i * 5 + 2], b[i * 5 + 4]];
      if ((x - eye.x) ** 2 + (y - eye.y) ** 2 + (z - eye.z) ** 2 > far * far) continue;
      ball.center.set(x, y, z);
      ball.radius = b[i * 5 + 3];
      if (!frustum.intersectsSphere(ball)) continue;
      const g = d._geometryInfo[info.geometryIndex];
      d._multiDrawStarts[n] = g.start * bytes;
      d._multiDrawCounts[n] = g.count;
      indirect[n] = i;
      this.drawn[i] = 1;
      n++;
    }
    d._indirectTexture.needsUpdate = true;
    d._multiDrawCount = n;
  }

  override raycast(raycaster: THREE.Raycaster, hits: THREE.Intersection[]): void {
    const info = (this as unknown as Draws)._instanceInfo;
    const hidden: number[] = [];
    for (let i = 0; i < info.length; i++) if (!this.drawn[i] && info[i].visible) (info[i].visible = false), hidden.push(i);
    try {
      super.raycast(raycaster, hits);
    } finally {
      for (const i of hidden) info[i].visible = true;
    }
  }
}
