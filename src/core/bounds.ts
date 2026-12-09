import type { Vec3 } from './math';

/** An axis-aligned box in marker space (mm): `min` and `max` corners. */
export interface Box {
  min: Vec3;
  max: Vec3;
}
