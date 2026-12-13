/**
 * Projection matrices on plain numbers (#217), shared by the scene view and the renderer adapters, with no
 * engine types. Every function returns a new array and never changes its arguments.
 *
 * Convention: a 4 x 4 matrix of 16 numbers, column-major, OpenGL clip space (NDC z in [-1, 1]).
 *  - P[0] and P[5] are the x and y scales;
 *  - P[8] and P[9] hold the off-centre terms (not zero in a real tracker's matrix);
 *  - P[11] = -1 and P[15] = 0;
 *  - near and far live only in P[10] = -(f + n) / (f - n) and P[14] = -2fn / (f - n).
 * This is the tracker's convention (the jsartoolkitNFT projection, `tests/unit/conformance/ar-projection.ts`),
 * which both renderer adapters take as is.
 */

export interface PerspectiveOptions {
  /** Vertical field of view, in degrees. */
  fovY: number;
  /** Width over height. */
  aspect: number;
  near: number;
  far: number;
}

const DEFAULT_FOV_Y = 45;
const DEFAULT_ASPECT = 1;

/**
 * A copy of `projection` with the planes P[10] and P[14] replaced by those of `near` and `far`; the other 14
 * elements are unchanged. Invalid planes (either not finite, `near <= 0`, or `far <= near`) give an unchanged copy.
 */
export function withPlanes(projection: ArrayLike<number>, near: number, far: number): number[] {
  const out = Array.from({ length: 16 }, (_, i) => projection[i]);
  const terms = planeTerms(near, far);
  if (!terms) return out;
  out[10] = terms.p10;
  out[14] = terms.p14;
  return out;
}

/**
 * A near / far param as a plane: the number itself, or `NaN` (refused by `planeTerms`) for anything else. A graph's
 * JSON may hold any value there, and `Number()` throws on an object whose `toString` and `valueOf` are not callable.
 */
export const planeValue = (value: unknown): number => (typeof value === 'number' ? value : Number.NaN);

/** How a refused near / far is named: a number or a string as written, anything else by its type, never `String()`. */
export function planeText(value: unknown): string {
  if (typeof value === 'number' || typeof value === 'string') return String(value);
  if (value === null) return 'null';
  if (value === undefined) return 'nothing';
  if (Array.isArray(value)) return 'an array';
  if (typeof value === 'object') return 'an object';
  return `a ${typeof value}`;
}

/**
 * The one rule for a pair of planes: P[10] and P[14] for them, or `null` when the pair is not usable (either not
 * finite, `near <= 0`, `far <= near`, or a term that overflows to a non-finite number).
 */
export function planeTerms(near: number, far: number): { p10: number; p14: number } | null {
  if (!Number.isFinite(near) || !Number.isFinite(far) || near <= 0 || far <= near) return null;
  const p10 = -(far + near) / (far - near);
  const p14 = (-2 * far * near) / (far - near);
  return Number.isFinite(p10) && Number.isFinite(p14) ? { p10, p14 } : null;
}

/**
 * A centred perspective projection. An invalid `fovY` (not finite, <= 0 or >= 180) uses 45 degrees; an invalid
 * `aspect` (not finite or <= 0) uses 1. Invalid planes leave P[10] and P[14] at 0 (see `withPlanes`).
 */
export function perspective({ fovY, aspect, near, far }: PerspectiveOptions): number[] {
  const fov = Number.isFinite(fovY) && fovY > 0 && fovY < 180 ? fovY : DEFAULT_FOV_Y;
  const asp = Number.isFinite(aspect) && aspect > 0 ? aspect : DEFAULT_ASPECT;
  const f = 1 / Math.tan((fov * Math.PI) / 360);
  // prettier-ignore
  const p = [
    f / asp, 0, 0, 0,
    0, f, 0, 0,
    0, 0, 0, -1,
    0, 0, 0, 0,
  ];
  return withPlanes(p, near, far);
}

/**
 * The vertical field of view of `projection`, in degrees: `2 * atan(1 / P[5])`, from its y scale (the planes do
 * not touch it). `null` when there is no projection, or P[5] is missing, not finite or not > 0.
 */
export function fovY(projection: ArrayLike<number> | null | undefined): number | null {
  if (!projection || projection.length < 6) return null;
  const s = projection[5];
  if (!Number.isFinite(s) || s <= 0) return null;
  return (2 * Math.atan(1 / s) * 180) / Math.PI;
}
