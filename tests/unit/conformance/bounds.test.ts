/**
 * Renderer conformance, bounding boxes (#215, Phase 5, for #216's `bounds(object)` on SceneHandle, "the box in the
 * object's parent frame"): each of the core's seven shapes built by both real adapters (createGeometry, createMesh,
 * createGroup, addChild, setMatrix), turned in a group moved, turned 30° about Z and 45° about X and scaled (1, 2, 1),
 * and the box each engine gives for it read with the engine's own calls on the adapter objects' `.native`: Three.js's
 * Box3.setFromObject, Babylon.js's getHierarchyBoundingVectors, after the world matrices are up to date. The boxes are
 * also computed here, from the core's geometryBounds() and the studio's matrices, with no engine. Then: the precise
 * box, the parent frame, a live setGeometry, a group of two meshes, an empty group and a glTF model through loadModel.
 * Runs in Node, as tests/unit/conformance/geometry-shapes.test.ts does: a WebGLRenderer that draws nothing, Babylon's
 * NullEngine, a minimal document.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { BoundingBox } from '@babylonjs/core/Culling/boundingBox';
import { Matrix, Quaternion } from '@babylonjs/core/Maths/math.vector';
import { createThreeAdapter } from '../../../src/runtime/renderers/three-adapter';
import { createBabylonAdapter } from '../../../src/runtime/renderers/babylon-adapter';
import { Y_UP_TO_Z_UP, type RendererAdapter, type SceneHandle, type SceneObject } from '../../../src/runtime/renderers/adapter';
import { geometryBounds, type Bounds, type GeometrySpec } from '../../../src/core/geometry';
import { transformMatrix } from '../../../src/core/math';

const { FakeRenderer } = vi.hoisted(() => ({
  FakeRenderer: class {
    setSize() {}
    setPixelRatio() {}
    render() {}
    dispose() {}
  },
}));
vi.mock('three', async (importOriginal) => ({ ...(await importOriginal<typeof import('three')>()), WebGLRenderer: FakeRenderer }));
vi.mock('@babylonjs/core/Engines/engine', async () => {
  const { NullEngine } = await import('@babylonjs/core/Engines/nullEngine');
  return { Engine: class extends NullEngine {} };
});

const g = globalThis as Record<string, unknown>;
beforeEach(() => {
  g.document = { createElement: () => ({ style: {} }), addEventListener() {}, removeEventListener() {} };
  g.window = { devicePixelRatio: 1, addEventListener() {}, removeEventListener() {} };
});
afterEach(() => {
  delete g.document;
  delete g.window;
});

/** The report's tolerance on geometry and bounds (docs/proposals/scene-nodes-equivalence.md, "Tolerances"). */
const GEOMETRY = 1e-4;

type Engine = 'three' | 'babylon';
const ENGINES: Record<Engine, () => RendererAdapter> = {
  three: () => createThreeAdapter({ antialias: false }),
  babylon: () => createBabylonAdapter({ antialias: false }),
};

type Vec3 = [number, number, number];

/** The group: moved, turned 45° about X then 30° about Z, scaled (1, 2, 1). */
const PARENT = transformMatrix({ position: [10, -20, 30], rotation: [45, 0, 30], scale: [1, 2, 1] });
/** The mesh's own matrix in the group: moved and turned, so its parent-frame box is not its local box. */
const OWN = transformMatrix({ position: [3, -4, 5], rotation: [0, 20, 0], scale: 1 });

/** The core's seven shapes. */
const SHAPES: GeometrySpec[] = [
  { shape: 'box', width: 30, depth: 20, height: 10 },
  { shape: 'sphere', radius: 15, detail: 32 },
  { shape: 'cylinder', radiusTop: 5, radiusBottom: 10, height: 30, detail: 32 },
  { shape: 'plane', width: 30, depth: 20 },
  { shape: 'torus', radius: 20, tube: 5, detail: 48 },
  { shape: 'torusKnot', radius: 20, tube: 3, p: 2, q: 3, detail: 100 },
  { shape: 'capsule', radius: 5, height: 30, detail: 16 },
];
const SPHERE = SHAPES[1];
const TORUS = SHAPES[4];

/** Column-major 4×4 product a·b. */
function multiply(a: readonly number[], b: readonly number[]): number[] {
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return out;
}
const apply = (m: readonly number[], [x, y, z]: readonly number[]): Vec3 => [
  m[0] * x + m[4] * y + m[8] * z + m[12],
  m[1] * x + m[5] * y + m[9] * z + m[13],
  m[2] * x + m[6] * y + m[10] * z + m[14],
];
const corners = ({ min, max }: Bounds): Vec3[] =>
  [0, 1, 2, 3, 4, 5, 6, 7].map((i): Vec3 => [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]]);
function aabb(points: readonly (readonly number[])[]): Bounds {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of points)
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], p[k]);
      max[k] = Math.max(max[k], p[k]);
    }
  return { min, max };
}
/** The box of a box's eight corners through a matrix: what both engines' "conservative" boxes are. */
const through = (m: readonly number[], b: Bounds) => aabb(corners(b).map((p) => apply(m, p)));
const union = (...boxes: Bounds[]) => aabb(boxes.flatMap((b) => [b.min, b.max]));
const size = (b: Bounds) => [0, 1, 2].map((k) => b.max[k] - b.min[k]);
const show = (b: Bounds) => `[${b.min.map((v) => v.toFixed(4))}] – [${b.max.map((v) => v.toFixed(4))}]`;

const expectBox = (got: Bounds, want: Bounds, what: string, tolerance = GEOMETRY) => {
  for (let k = 0; k < 3; k++) {
    expect(Math.abs(got.min[k] - want.min[k]), `${what} min[${k}] ${got.min[k]} / ${want.min[k]}`).toBeLessThanOrEqual(tolerance);
    expect(Math.abs(got.max[k] - want.max[k]), `${what} max[${k}] ${got.max[k]} / ${want.max[k]}`).toBeLessThanOrEqual(tolerance);
  }
};

function withScene<T>(engine: Engine, run: (scene: SceneHandle) => T): T {
  const adapter = ENGINES[engine]();
  try {
    return run(adapter.createScene({ defaultLights: false }));
  } finally {
    adapter.dispose();
  }
}
async function withSceneAsync<T>(engine: Engine, run: (scene: SceneHandle) => Promise<T>): Promise<T> {
  const adapter = ENGINES[engine]();
  try {
    return await run(adapter.createScene({ defaultLights: false }));
  } finally {
    adapter.dispose();
  }
}

/** World matrices up to date: Three.js from the root, as WebGLRenderer.render does; Babylon.js down from the node's root. */
function updateWorld(engine: Engine, o: SceneObject) {
  if (engine === 'three') {
    let root = o.native as THREE.Object3D;
    while (root.parent) root = root.parent;
    root.updateMatrixWorld();
  } else {
    let root = o.native as TransformNode;
    while (root.parent) root = root.parent as TransformNode;
    root.computeWorldMatrix(true);
    for (const n of root.getDescendants(false)) (n as TransformNode).computeWorldMatrix?.(true);
  }
}

/** The engine's own world box of an object and its descendants. */
function worldBox(engine: Engine, o: SceneObject, precise = false): Bounds {
  updateWorld(engine, o);
  if (engine === 'three') {
    const b = new THREE.Box3().setFromObject(o.native as THREE.Object3D, precise);
    return { min: b.min.toArray(), max: b.max.toArray() };
  }
  const { min, max } = (o.native as TransformNode).getHierarchyBoundingVectors(true);
  return { min: min.asArray() as Vec3, max: max.asArray() as Vec3 };
}

/** The engine's own box of a mesh's local geometry box through the mesh's own (local) matrix. */
function parentFrameBox(engine: Engine, mesh: SceneObject): Bounds {
  if (engine === 'three') {
    const m = mesh.native as THREE.Mesh;
    m.updateMatrix();
    m.geometry.computeBoundingBox();
    const b = m.geometry.boundingBox!.clone().applyMatrix4(m.matrix);
    return { min: b.min.toArray(), max: b.max.toArray() };
  }
  const m = mesh.native as AbstractMesh;
  const local = Matrix.Compose(m.scaling, m.rotationQuaternion ?? Quaternion.FromEulerVector(m.rotation), m.position);
  const own = m.getBoundingInfo().boundingBox;
  const b = new BoundingBox(own.minimum, own.maximum, local);
  return { min: b.minimumWorld.asArray() as Vec3, max: b.maximumWorld.asArray() as Vec3 };
}

/** A mesh of `spec` with the OWN matrix, in a group with the PARENT matrix, at the root. */
function turnedMesh(scene: SceneHandle, spec: GeometrySpec) {
  const group = scene.createGroup();
  scene.addRoot(group);
  scene.setMatrix(group, new Float32Array(PARENT));
  const mesh = scene.createMesh(scene.createGeometry(spec));
  scene.addChild(group, mesh);
  scene.setMatrix(mesh, new Float32Array(OWN));
  return { group, mesh };
}

const WORLD = multiply(PARENT, OWN);
const label = (spec: GeometrySpec) => spec.shape;

describe("bounds conformance (#215): the engines' boxes of the core shapes, under a moved, turned and scaled group", () => {
  test.each(SHAPES.map((spec) => [label(spec), spec] as const))(
    'world box: Box3.setFromObject (precise false) and getHierarchyBoundingVectors agree within 1e-4 mm: %s',
    (_, spec) => {
      const boxes = {} as Record<Engine, Bounds>;
      for (const engine of Object.keys(ENGINES) as Engine[])
        boxes[engine] = withScene(engine, (scene) => worldBox(engine, turnedMesh(scene, spec).mesh));
      expectBox(boxes.three, boxes.babylon, 'Three.js / Babylon.js');
      // Both are the box of the eight corners of the local box through the world matrix.
      const want = through(WORLD, geometryBounds(spec));
      expectBox(boxes.three, want, 'Three.js / corners');
      expectBox(boxes.babylon, want, 'Babylon.js / corners');
    },
  );

  test('world box, precise: Box3.setFromObject(o, true) is tighter on a turned sphere and torus, by more than 1 mm on an axis', () => {
    // Measured (#215): smaller by 23.8, 26.6, 19.4 mm (sphere) and 28.9, 26.8, 10.0 mm (torus) on X, Y, Z.
    for (const spec of [SPHERE, TORUS]) {
      withScene('three', (scene) => {
        const { mesh } = turnedMesh(scene, spec);
        const loose = worldBox('three', mesh, false);
        const tight = worldBox('three', mesh, true);
        // The tight box is inside the loose one, and smaller by more than a millimetre on at least one axis.
        for (let k = 0; k < 3; k++) {
          expect(tight.min[k]).toBeGreaterThanOrEqual(loose.min[k] - GEOMETRY);
          expect(tight.max[k]).toBeLessThanOrEqual(loose.max[k] + GEOMETRY);
        }
        const shrink = size(loose).map((s, k) => s - size(tight)[k]);
        expect(Math.max(...shrink), `${spec.shape}: loose ${show(loose)}, precise ${show(tight)}`).toBeGreaterThan(1);
      });
    }
  });

  test('world box, precise: on a box, precise and loose agree within 1e-4 mm (its corners are vertices)', () => {
    withScene('three', (scene) => {
      const { mesh } = turnedMesh(scene, SHAPES[0]);
      expectBox(worldBox('three', mesh, true), worldBox('three', mesh, false), 'box precise / loose');
    });
  });

  test.each(SHAPES.map((spec) => [label(spec), spec] as const))(
    "parent frame: the box of the eight local corners through the object's own matrix is the same on both: %s",
    (_, spec) => {
      const want = through(OWN, geometryBounds(spec));
      const boxes = {} as Record<Engine, Bounds>;
      for (const engine of Object.keys(ENGINES) as Engine[])
        boxes[engine] = withScene(engine, (scene) => parentFrameBox(engine, turnedMesh(scene, spec).mesh));
      expectBox(boxes.three, want, 'Three.js / corners');
      expectBox(boxes.babylon, want, 'Babylon.js / corners');
      expectBox(boxes.three, boxes.babylon, 'Three.js / Babylon.js');
    },
  );

  test.each(SHAPES.map((spec) => [label(spec), spec] as const))(
    'parent frame: the world box seen from a turned parent is not the parent-frame box, it is larger by more than 1 mm: %s',
    (_, spec) => {
      const want = through(OWN, geometryBounds(spec));
      // THREE.Matrix4 is used here as plain maths, a 4 × 4 inverse applied alike to both engines' boxes, not an engine
      // call under test.
      const inverse = new THREE.Matrix4().fromArray(PARENT).invert().elements;
      for (const engine of Object.keys(ENGINES) as Engine[]) {
        withScene(engine, (scene) => {
          const seen = through(inverse, worldBox(engine, turnedMesh(scene, spec).mesh));
          // It contains the parent-frame box, and is larger on at least one axis.
          for (let k = 0; k < 3; k++) {
            expect(seen.min[k]).toBeLessThanOrEqual(want.min[k] + GEOMETRY);
            expect(seen.max[k]).toBeGreaterThanOrEqual(want.max[k] - GEOMETRY);
          }
          const grow = size(seen).map((s, k) => s - size(want)[k]);
          expect(Math.max(...grow), `${engine} ${spec.shape}: ${show(seen)} / ${show(want)}`).toBeGreaterThan(1);
        });
      }
    },
  );

  test.each(Object.keys(ENGINES) as Engine[])(
    'after setGeometry, %s reports the new world box with no refresh call (Babylon.js: no refreshBoundingInfo())',
    (engine) => {
      const small: GeometrySpec = { shape: 'sphere', radius: 10, detail: 16 };
      const big: GeometrySpec = { shape: 'box', width: 80, depth: 40, height: 20 };
      withScene(engine, (scene) => {
        const geometry = scene.createGeometry(small);
        const group = scene.createGroup();
        scene.addRoot(group);
        scene.setMatrix(group, new Float32Array(PARENT));
        const mesh = scene.createMesh(geometry);
        scene.addChild(group, mesh);
        scene.setMatrix(mesh, new Float32Array(OWN));
        expectBox(worldBox(engine, mesh), through(WORLD, geometryBounds(small)), `${engine} before`);
        scene.setGeometry(geometry, big);
        expectBox(worldBox(engine, mesh), through(WORLD, geometryBounds(big)), `${engine} after`);
        expectBox(parentFrameBox(engine, mesh), through(OWN, geometryBounds(big)), `${engine} parent frame after`);
      });
    },
  );

  test.each(Object.keys(ENGINES) as Engine[])('a group with two meshes: the %s hierarchy box includes both children', (engine) => {
    const a: GeometrySpec = SHAPES[0];
    const b: GeometrySpec = SHAPES[5];
    const offset = transformMatrix({ position: [60, 10, -15], rotation: [10, 0, 70], scale: 0.5 });
    withScene(engine, (scene) => {
      const group = scene.createGroup();
      scene.addRoot(group);
      scene.setMatrix(group, new Float32Array(PARENT));
      const first = scene.createMesh(scene.createGeometry(a));
      const second = scene.createMesh(scene.createGeometry(b));
      scene.addChild(group, first);
      scene.addChild(group, second);
      scene.setMatrix(first, new Float32Array(OWN));
      scene.setMatrix(second, new Float32Array(offset));
      const want = union(through(WORLD, geometryBounds(a)), through(multiply(PARENT, offset), geometryBounds(b)));
      expectBox(worldBox(engine, group), want, `${engine} group`);
    });
  });

  test("a turned group in its parent's frame: each descendant's local corners through the matrices down to the parent are tighter than the group's own box through the group's matrix, by more than 1 mm on an axis", () => {
    // Plain maths on the core's boxes, no engine: what bounds() must define for a group. The group (two meshes) is
    // turned in its parent; its own box, in its own frame, is the union of its meshes' boxes there.
    const a: GeometrySpec = SHAPES[0];
    const b: GeometrySpec = SHAPES[5];
    const offset = transformMatrix({ position: [60, 10, -15], rotation: [10, 0, 70], scale: 0.5 });
    const groupMatrix = transformMatrix({ position: [5, -10, 20], rotation: [30, 40, 0], scale: 1 });
    const descendants = union(through(multiply(groupMatrix, OWN), geometryBounds(a)), through(multiply(groupMatrix, offset), geometryBounds(b)));
    const groupBox = through(groupMatrix, union(through(OWN, geometryBounds(a)), through(offset, geometryBounds(b))));
    for (let k = 0; k < 3; k++) {
      expect(groupBox.min[k]).toBeLessThanOrEqual(descendants.min[k] + GEOMETRY);
      expect(groupBox.max[k]).toBeGreaterThanOrEqual(descendants.max[k] - GEOMETRY);
    }
    const grow = size(groupBox).map((s, k) => s - size(descendants)[k]);
    expect(Math.max(...grow), `${show(groupBox)} / ${show(descendants)}`).toBeGreaterThan(1);
  });

  test('an empty group: Three.js gives an empty box (min +Infinity, max -Infinity), Babylon.js ±Number.MAX_VALUE', () => {
    const three = withScene('three', (scene) => {
      const group = scene.createGroup();
      scene.addRoot(group);
      return worldBox('three', group);
    });
    expect(three).toEqual({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
    const babylon = withScene('babylon', (scene) => {
      const group = scene.createGroup();
      scene.addRoot(group);
      return worldBox('babylon', group);
    });
    expect(babylon).toEqual({ min: [Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE], max: [-Number.MAX_VALUE, -Number.MAX_VALUE, -Number.MAX_VALUE] });
  });
});

/**
 * A glTF 2.0 JSON document with its buffer a data: URI (tests/e2e/conformance.spec.ts, transparentSquareGltf, #153):
 * one square of half side `half` in glTF's XZ plane, used by two nodes, the second translated by `offset` (glTF Y-up).
 */
function twoNodeGltf(half: number, offset: Vec3): object {
  const positions = new Float32Array([-half, 0, half, half, 0, half, half, 0, -half, -half, 0, -half]);
  const normals = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
  const indices = new Uint16Array([0, 1, 2, 0, 2, 3, 0, 0]); // two padding indices: 4-byte aligned, not read
  const bytes = Buffer.concat([Buffer.from(positions.buffer), Buffer.from(normals.buffer), Buffer.from(indices.buffer)]);
  return {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [{ mesh: 0 }, { mesh: 0, translation: offset }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 } }],
    buffers: [{ byteLength: bytes.length, uri: `data:application/octet-stream;base64,${bytes.toString('base64')}` }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 48 },
      { buffer: 0, byteOffset: 48, byteLength: 48 },
      { buffer: 0, byteOffset: 96, byteLength: 12 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-half, 0, -half], max: [half, 0, half] },
      { bufferView: 1, componentType: 5126, count: 4, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, count: 6, type: 'SCALAR' },
    ],
  };
}

describe('bounds conformance (#215): a glTF model through loadModel, under its upright turn', () => {
  // Three.js's FileLoader, which reads the data: URI buffer with fetch, reports progress with a ProgressEvent, which
  // Node does not have (an unhandled ReferenceError and a load that never settles without it).
  const hadProgressEvent = 'ProgressEvent' in globalThis;
  beforeEach(() => {
    if (hadProgressEvent) return;
    g.ProgressEvent = class extends Event {
      lengthComputable: boolean;
      loaded: number;
      total: number;
      constructor(type: string, init: { lengthComputable?: boolean; loaded?: number; total?: number } = {}) {
        super(type);
        this.lengthComputable = init.lengthComputable ?? false;
        this.loaded = init.loaded ?? 0;
        this.total = init.total ?? 0;
      }
    };
  });
  afterEach(() => {
    if (!hadProgressEvent) delete g.ProgressEvent;
  });
  const HALF = 10;
  const OFFSET: Vec3 = [40, 15, -5];
  const spec = () => ({ data: new TextEncoder().encode(JSON.stringify(twoNodeGltf(HALF, OFFSET))).buffer as ArrayBuffer, url: 'memory://model.gltf', binary: false });
  // The two squares in glTF's frame, stood up to marker space, through the model's own matrix and the group's.
  const square: Bounds = { min: [-HALF, 0, -HALF], max: [HALF, 0, HALF] };
  const shifted: Bounds = { min: [-HALF + OFFSET[0], OFFSET[1], -HALF + OFFSET[2]], max: [HALF + OFFSET[0], OFFSET[1], HALF + OFFSET[2]] };
  const toWorld = multiply(WORLD, [...Y_UP_TO_Z_UP]);
  const want = union(through(toWorld, square), through(toWorld, shifted));

  // Each test loads its own models, so any one of them runs alone, filtered or shuffled.
  const modelBox = (engine: Engine) =>
    withSceneAsync(engine, async (scene) => {
      const group = scene.createGroup();
      scene.addRoot(group);
      scene.setMatrix(group, new Float32Array(PARENT));
      const model = await scene.loadModel(spec());
      scene.addChild(group, model);
      scene.setMatrix(model, new Float32Array(OWN));
      return worldBox(engine, model);
    });

  test.each(Object.keys(ENGINES) as Engine[])("%s: the model's hierarchy box is the two squares' corners through upright, own and group matrices, within 1e-4 mm", async (engine) => {
    expectBox(await modelBox(engine), want, `${engine} model`);
  });

  test('Three.js and Babylon.js give the same model box within 1e-4 mm', async () => {
    expectBox(await modelBox('three'), await modelBox('babylon'), 'Three.js / Babylon.js');
  });
});
