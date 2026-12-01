import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FarBatch } from '../src/view3d/farBatch';

/** Instances drawn for a camera at `at` looking at `to`. */
function drawn(batch: FarBatch, at: [number, number, number], to: [number, number, number]): number[] {
  const cam = new THREE.PerspectiveCamera(50, 1, 1, 12000);
  cam.position.set(...at);
  cam.lookAt(...to);
  cam.updateMatrixWorld();
  batch.onBeforeRender(null as never, null as never, cam, batch.geometry);
  const d = batch as unknown as { _multiDrawCount: number; _indirectTexture: THREE.DataTexture };
  return [...(d._indirectTexture.image.data as unknown as Uint32Array).slice(0, d._multiDrawCount)].sort();
}

describe('FarBatch', () => {
  const box = new THREE.BoxGeometry(2, 2, 2);
  const batch = new FarBatch(3, 24 * 3, 36 * 3, new THREE.MeshBasicMaterial());
  const g = batch.addGeometry(box);
  const at = (x: number, z: number) => new THREE.Matrix4().makeTranslation(x, 0, z);
  batch.place(g, at(0, -100), 500); // near, drawn to 500 m
  batch.place(g, at(0, -2000), 500); // ahead, but too far off
  batch.place(g, at(0, 100), Infinity); // behind the camera

  it('leaves out what is behind the camera or beyond its reach', () => {
    expect(drawn(batch, [0, 0, 0], [0, 0, -1])).toEqual([0]);
  });
  it('draws what has come within reach', () => {
    expect(drawn(batch, [0, 0, -1600], [0, 0, -3000])).toEqual([1]);
    expect(drawn(batch, [0, 0, 300], [0, 0, 0])).toEqual([0, 2]);
  });
  it('can be clicked on only where it is drawn', () => {
    const hits = (): number[] => {
      const out: THREE.Intersection[] = [];
      batch.raycast(new THREE.Raycaster(new THREE.Vector3(0, 0, -1000), new THREE.Vector3(0, 0, -1)), out);
      return [...new Set(out.map((h) => h.batchId!))];
    };
    drawn(batch, [0, 0, 0], [0, 0, -1]);
    expect(hits()).toEqual([]);
    drawn(batch, [0, 0, -1600], [0, 0, -3000]);
    expect(hits()).toEqual([1]);
  });
});
