/**
 * The loose box of meshes in a parent's frame (#216, src/core/bounds.ts): plain maths on the core's boxes and
 * matrices, no engine. The matrices and local boxes are those of tests/unit/conformance/bounds.test.ts (#215).
 */
import { describe, expect, test } from 'vitest';
import { boxInFrame, sameBox, type Box, type MeshBox } from '../../src/core/bounds';
import { transformMatrix } from '../../src/core/math';

type Vec3 = [number, number, number];

/** The group: moved, turned 45 degrees about X then 30 about Z, scaled (1, 2, 1). */
const PARENT = transformMatrix({ position: [10, -20, 30], rotation: [45, 0, 30], scale: [1, 2, 1] });
/** A mesh's own matrix in the group. */
const OWN = transformMatrix({ position: [3, -4, 5], rotation: [0, 20, 0], scale: 1 });
const OFFSET = transformMatrix({ position: [60, 10, -15], rotation: [10, 0, 70], scale: 0.5 });
const GROUP = transformMatrix({ position: [5, -10, 20], rotation: [30, 40, 0], scale: 1 });

/** Local boxes: #215's box 30 x 20 x 10, and a capsule (radius 5, height 30) in place of its second shape. */
const BOX: Box = { min: [-15, -10, -5], max: [15, 10, 5] };
const CAPSULE: Box = { min: [-5, -5, -15], max: [5, 5, 15] };

// Independent helpers: a straightforward product, point transform and corner box.
function mul(a: readonly number[], b: readonly number[]): number[] {
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return out;
}
const apply = (m: readonly number[], p: readonly number[]): Vec3 => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
];
function through(m: readonly number[], b: Box): Box {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 8; i++) {
    const p = apply(m, [i & 1 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 4 ? b.max[2] : b.min[2]]);
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], p[k]);
      max[k] = Math.max(max[k], p[k]);
    }
  }
  return { min, max };
}
const union = (a: Box, b: Box): Box => ({
  min: [0, 1, 2].map((k) => Math.min(a.min[k], b.min[k])) as Vec3,
  max: [0, 1, 2].map((k) => Math.max(a.max[k], b.max[k])) as Vec3,
});
const size = (b: Box) => [0, 1, 2].map((k) => b.max[k] - b.min[k]);

function expectBox(got: Box | null, want: Box, tol = 1e-6) {
  expect(got).not.toBeNull();
  for (let k = 0; k < 3; k++) {
    expect(Math.abs(got!.min[k] - want.min[k])).toBeLessThanOrEqual(tol);
    expect(Math.abs(got!.max[k] - want.max[k])).toBeLessThanOrEqual(tol);
  }
}

describe('boxInFrame', () => {
  test('a mesh under PARENT, seen in PARENT, is its local box through its own matrix', () => {
    const mesh: MeshBox = { ...BOX, world: mul(PARENT, OWN) };
    const got = boxInFrame(PARENT, [mesh]);
    expectBox(got, through(OWN, BOX));
    // A hard number: the box's X extent through a turn about Y by 20 degrees is wider than 30 mm.
    expect(got!.max[0] - got!.min[0]).toBeGreaterThan(30);
  });

  test('a null frame is the world frame', () => {
    const world = mul(PARENT, OWN);
    expectBox(boxInFrame(null, [{ ...BOX, world }]), through(world, BOX));
  });

  test("#215's turned group: the descendants' box in the group's parent frame is tighter than the group's own box through the group's matrix", () => {
    const a: MeshBox = { ...BOX, world: mul(GROUP, OWN) };
    const b: MeshBox = { ...CAPSULE, world: mul(GROUP, OFFSET) };
    const got = boxInFrame(null, [a, b]);
    const descendants = union(through(mul(GROUP, OWN), BOX), through(mul(GROUP, OFFSET), CAPSULE));
    expectBox(got, descendants);
    // Through the parent frame of the group, the same meshes give the group's frame box: the descendants' box there is
    // seen from the parent, which is the box above. The group's own box turned by its matrix is looser.
    const groupBox = through(GROUP, union(through(OWN, BOX), through(OFFSET, CAPSULE)));
    const grow = size(groupBox).map((s, k) => s - size(got!)[k]);
    expect(Math.max(...grow)).toBeGreaterThan(1);
    for (let k = 0; k < 3; k++) {
      expect(groupBox.min[k]).toBeLessThanOrEqual(got!.min[k] + 1e-4);
      expect(groupBox.max[k]).toBeGreaterThanOrEqual(got!.max[k] - 1e-4);
    }
  });

  test('a group seen in its own frame is the union of its meshes through their own matrices', () => {
    const a: MeshBox = { ...BOX, world: mul(GROUP, OWN) };
    const b: MeshBox = { ...CAPSULE, world: mul(GROUP, OFFSET) };
    expectBox(boxInFrame(GROUP, [a, b]), union(through(OWN, BOX), through(OFFSET, CAPSULE)));
  });

  test('no meshes gives null', () => {
    expect(boxInFrame(null, [])).toBeNull();
    expect(boxInFrame(PARENT, [])).toBeNull();
  });

  test('a non-finite value gives null', () => {
    const world = mul(PARENT, OWN);
    world[3] = NaN;
    expect(boxInFrame(null, [{ ...BOX, world }])).toBeNull();
    expect(boxInFrame(null, [{ min: [NaN, 0, 0], max: [1, 1, 1], world: mul(PARENT, OWN) }])).toBeNull();
    expect(boxInFrame(null, [{ min: [0, 0, 0], max: [Infinity, 1, 1], world: mul(PARENT, OWN) }])).toBeNull();
    const frame = PARENT.slice();
    frame[0] = NaN;
    expect(boxInFrame(frame, [{ ...BOX, world: mul(PARENT, OWN) }])).toBeNull();
  });

  test('a singular frame gives null, and the result is a new object each call', () => {
    const flat = PARENT.slice();
    flat[0] = flat[1] = flat[2] = flat[3] = 0;
    flat[4] = flat[5] = flat[6] = flat[7] = 0;
    expect(boxInFrame(flat, [{ ...BOX, world: PARENT }])).toBeNull();
    const meshes: MeshBox[] = [{ ...BOX, world: OWN }];
    const first = boxInFrame(null, meshes)!;
    const second = boxInFrame(null, meshes)!;
    expect(first).not.toBe(second);
    expect(first.min).not.toBe(second.min);
    expect(first.min).not.toBe(BOX.min);
  });
});

describe('sameBox', () => {
  const base: Box = { min: [0, 0, 0], max: [10, 10, 10] };
  test('two nulls are the same, a null and a box are not', () => {
    expect(sameBox(null, null)).toBe(true);
    expect(sameBox(null, base)).toBe(false);
    expect(sameBox(base, null)).toBe(false);
  });
  test('a 1e-7 move is the same, a 1e-5 move is not', () => {
    expect(sameBox(base, { min: [1e-7, 0, 0], max: [10, 10, 10] })).toBe(true);
    expect(sameBox(base, { min: [0, 0, 0], max: [10, 10, 10 + 1e-7] })).toBe(true);
    expect(sameBox(base, { min: [1e-5, 0, 0], max: [10, 10, 10] })).toBe(false);
    expect(sameBox(base, { min: [0, 0, 0], max: [10, 10 - 1e-5, 10] })).toBe(false);
  });
  test('a tolerance can be given', () => {
    expect(sameBox(base, { min: [1e-5, 0, 0], max: [10, 10, 10] }, 1e-3)).toBe(true);
  });
});
