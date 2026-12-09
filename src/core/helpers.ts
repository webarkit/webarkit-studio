/**
 * Scene helpers (#216): the line segments of the axes, the grid, the marker outline and a
 * bounds box, on plain numbers with no engine types. A renderer adapter draws a `LineSpec`
 * as 1 px lines. Marker space: millimetres, the marker on the XY plane, +Z out of the marker.
 * Every function returns new arrays and never changes its arguments; a value that is not
 * finite (or not above 0 where a size is meant) gives the default, never a throw.
 */

import type { Box } from './bounds';
import type { Vec3 } from './math';

export type { Box } from './bounds';

/** A line segment: two points in marker space (mm). */
export type Segment = [Vec3, Vec3];

/** What a renderer draws: segments and one `#rrggbb` colour. */
export interface LineSpec {
  segments: Segment[];
  color: string;
}

/** Defaults of the helper nodes (lengths in mm, colours `#rrggbb`). */
export const HELPER_DEFAULTS = {
  axesLength: 100,
  gridSize: 400,
  gridStep: 20,
  /** The most grid lines in one direction: a smaller step is raised to stay under it. */
  gridMaxLines: 401,
  outline: '#ff00ff',
  bounds: '#00ffff',
  grid: '#202020',
  axes: { x: '#ff0000', y: '#00ff00', z: '#0000ff' },
} as const;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

const positive = (n: unknown, fallback: number): number =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : fallback;

const isVec3 = (p: unknown): p is Vec3 =>
  Array.isArray(p) && p.length === 3 && p.every((c) => typeof c === 'number' && Number.isFinite(c));

/**
 * A line spec from a value of the `lines` socket: segments with a non-finite coordinate or
 * a wrong shape are dropped, a colour that is not `#rrggbb` becomes `fallbackColor`.
 * Always a new spec, with new arrays.
 */
export function normalizeLines(spec: unknown, fallbackColor: string): LineSpec {
  const obj = typeof spec === 'object' && spec !== null ? (spec as Record<string, unknown>) : {};
  const rawSegments = Object.hasOwn(obj, 'segments') ? obj.segments : undefined;
  const rawColor = Object.hasOwn(obj, 'color') ? obj.color : undefined;
  const segments: Segment[] = [];
  if (Array.isArray(rawSegments)) {
    for (const s of rawSegments as unknown[]) {
      if (Array.isArray(s) && s.length === 2 && isVec3(s[0]) && isVec3(s[1])) {
        segments.push([[...s[0]], [...s[1]]]);
      }
    }
  }
  const color = typeof rawColor === 'string' && HEX_COLOR.test(rawColor) ? rawColor : fallbackColor;
  return { segments, color };
}

/** The three axes from the origin, each `length` mm long (not finite or not above 0: 100). */
export function axesSegments(length: number): { x: Segment; y: Segment; z: Segment } {
  const l = positive(length, HELPER_DEFAULTS.axesLength);
  return {
    x: [[0, 0, 0], [l, 0, 0]],
    y: [[0, 0, 0], [0, l, 0]],
    z: [[0, 0, 0], [0, 0, l]],
  };
}

/**
 * A grid on the marker plane (z = 0), centred on the origin, `size` mm across with a line
 * every `step` mm, from -size/2. The lines in X come first, then those in Y. A size that
 * is not a multiple of the step ends at the last multiple at or before +size/2, on both
 * axes. At most `HELPER_DEFAULTS.gridMaxLines` lines a direction: a smaller step is
 * replaced by `size / (gridMaxLines - 1)`. Returns the step used. Not finite or not above
 * 0: the default size and step.
 */
export function gridSegments(size: number, step: number): { segments: Segment[]; step: number } {
  const s = positive(size, HELPER_DEFAULTS.gridSize);
  let st = positive(step, HELPER_DEFAULTS.gridStep);
  let lines = Math.floor(s / st + 1e-9) + 1;
  if (lines > HELPER_DEFAULTS.gridMaxLines) {
    lines = HELPER_DEFAULTS.gridMaxLines;
    st = s / (lines - 1);
  }
  const half = s / 2;
  const last = -half + (lines - 1) * st;
  const segments: Segment[] = [];
  for (let i = 0; i < lines; i++) {
    const y = -half + i * st;
    segments.push([[-half, y, 0], [last, y, 0]]);
  }
  for (let i = 0; i < lines; i++) {
    const x = -half + i * st;
    segments.push([[x, -half, 0], [x, last, 0]]);
  }
  return { segments, step: st };
}

/**
 * The four edges of a `widthMM` × `heightMM` rectangle on the marker plane, closed: each
 * edge starts where the last ended. Centred on the origin, or from the origin to
 * (width, height). `null` when a size is not finite or not above 0.
 */
export function outlineSegments(widthMM: number, heightMM: number, center: boolean): Segment[] | null {
  if (!(Number.isFinite(widthMM) && widthMM > 0 && Number.isFinite(heightMM) && heightMM > 0)) return null;
  const [x0, y0] = center ? [-widthMM / 2, -heightMM / 2] : [0, 0];
  const [x1, y1] = [x0 + widthMM, y0 + heightMM];
  const corners: Vec3[] = [[x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0]];
  return corners.map((c, i): Segment => [[...c], [...corners[(i + 1) % 4]]]);
}

/** The 12 edges of a box, each parallel to an axis. A box with a non-finite coordinate gives none. */
export function boxSegments(box: Box): Segment[] {
  const { min, max } = box;
  if (!isVec3(min) || !isVec3(max)) return [];
  const corner = (i: number): Vec3 => [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]];
  const segments: Segment[] = [];
  // Corner i has bit 0 = x, bit 1 = y, bit 2 = z: an edge joins two corners that differ in one bit.
  for (let i = 0; i < 8; i++) {
    for (const bit of [1, 2, 4]) {
      if (!(i & bit)) segments.push([corner(i), corner(i | bit)]);
    }
  }
  return segments;
}
