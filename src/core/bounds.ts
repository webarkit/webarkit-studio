import { invertMatrix, multiplyMatrices, type Vec3 } from './math';

/** An axis-aligned box in marker space (mm): `min` and `max` corners. */
export interface Box {
  min: Vec3;
  max: Vec3;
}

/** A mesh's local box and its world matrix (column-major). */
export interface MeshBox {
  min: Vec3;
  max: Vec3;
  world: ArrayLike<number>;
}

const finite = (values: ArrayLike<number>, count: number): boolean => {
  if (values.length < count) return false;
  for (let i = 0; i < count; i++) if (!Number.isFinite(values[i])) return false;
  return true;
};

/**
 * The loose box of `meshes` in the frame whose world matrix is `frameWorld` (null: the world frame): the union, over
 * the meshes, of the box of their eight local corners through `inverse(frameWorld) · world`. Corners, never vertices,
 * so it matches what both engines give for a box. Null for no meshes, a singular frame, or any non-finite value.
 */
export function boxInFrame(frameWorld: ArrayLike<number> | null, meshes: readonly MeshBox[]): Box | null {
  if (meshes.length === 0) return null;
  let inverse: number[] | null = null;
  if (frameWorld !== null) {
    if (!finite(frameWorld, 16)) return null;
    inverse = invertMatrix(frameWorld);
    if (inverse === null) return null;
  }
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const mesh of meshes) {
    if (!mesh || !finite(mesh.min, 3) || !finite(mesh.max, 3) || !finite(mesh.world, 16)) return null;
    const m = inverse ? multiplyMatrices(inverse, mesh.world) : Array.from(mesh.world);
    for (let i = 0; i < 8; i++) {
      const x = i & 1 ? mesh.max[0] : mesh.min[0];
      const y = i & 2 ? mesh.max[1] : mesh.min[1];
      const z = i & 4 ? mesh.max[2] : mesh.min[2];
      const p = [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
      for (let k = 0; k < 3; k++) {
        if (!Number.isFinite(p[k])) return null;
        if (p[k] < min[k]) min[k] = p[k];
        if (p[k] > max[k]) max[k] = p[k];
      }
    }
  }
  return { min, max };
}

/** Whether two boxes agree within `tol` on every side; two nulls agree, a null and a box do not. */
export function sameBox(a: Box | null, b: Box | null, tol = 1e-6): boolean {
  if (a === null || b === null) return a === b;
  for (let k = 0; k < 3; k++) {
    if (!(Math.abs(a.min[k] - b.min[k]) <= tol) || !(Math.abs(a.max[k] - b.max[k]) <= tol)) return false;
  }
  return true;
}
