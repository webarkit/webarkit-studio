/**
 * SceneHandle.bounds(object) (#216) on both real adapters: the box of every descendant mesh (the object itself
 * included, lines left out) in the object's parent's frame, compared with the core's own maths (geometryBounds and the
 * studio's matrices, no engine) within 1e-4 mm, and the two engines with each other. Runs in Node, as
 * tests/unit/conformance/bounds.test.ts does: a WebGLRenderer that draws nothing, Babylon's NullEngine, a minimal
 * document.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three';
import { Mesh as BabylonMesh } from '@babylonjs/core/Meshes/mesh';
import { createThreeAdapter } from '../../../src/runtime/renderers/three-adapter';
import { createBabylonAdapter } from '../../../src/runtime/renderers/babylon-adapter';
import { Y_UP_TO_Z_UP, type RendererAdapter, type SceneHandle, type SceneObject } from '../../../src/runtime/renderers/adapter';
import { geometryBounds, type Bounds, type GeometrySpec } from '../../../src/core/geometry';
import { boxInFrame, type Box } from '../../../src/core/bounds';
import { invertMatrix, transformMatrix } from '../../../src/core/math';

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
const ENGINE_NAMES = Object.keys(ENGINES) as Engine[];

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

const toBounds = (b: Box | null): Bounds => {
  expect(b).not.toBeNull();
  return { min: b!.min, max: b!.max };
};
const LINES = {
  segments: [
    [
      [-500, -500, -500],
      [500, 500, 500],
    ],
    [
      [0, 0, 0],
      [900, 0, 0],
    ],
  ] as [Vec3, Vec3][],
  color: '#ff0000',
};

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

describe('SceneHandle.bounds (#216): the box in the parent frame, on both adapters', () => {
  test.each(SHAPES.map((spec) => [spec.shape, spec] as const))('a mesh under a turned group: its local box through its own matrix, both engines agree: %s', (_, spec) => {
    const want = through(OWN, geometryBounds(spec));
    const boxes = {} as Record<Engine, Bounds>;
    for (const engine of ENGINE_NAMES) boxes[engine] = withScene(engine, (scene) => toBounds(scene.bounds(turnedMesh(scene, spec).mesh)));
    expectBox(boxes.three, want, 'Three.js / corners');
    expectBox(boxes.babylon, want, 'Babylon.js / corners');
    expectBox(boxes.three, boxes.babylon, 'Three.js / Babylon.js');
  });

  test.each(SHAPES.map((spec) => [spec.shape, spec] as const))('control: the world box seen from the turned parent is larger by more than 1 mm: %s', (_, spec) => {
    const want = through(OWN, geometryBounds(spec));
    const seen = through(invertMatrix(PARENT)!, through(WORLD, geometryBounds(spec)));
    const grow = size(seen).map((s, k) => s - size(want)[k]);
    expect(Math.max(...grow), `${show(seen)} / ${show(want)}`).toBeGreaterThan(1);
  });

  test.each(ENGINE_NAMES)("%s: a turned group of two meshes is the descendants' box, not the group's own box through its matrix", (engine) => {
    const a: GeometrySpec = SHAPES[0];
    const b: GeometrySpec = SHAPES[5];
    const offset = transformMatrix({ position: [60, 10, -15], rotation: [10, 0, 70], scale: 0.5 });
    const groupMatrix = transformMatrix({ position: [5, -10, 20], rotation: [30, 40, 0], scale: 1 });
    withScene(engine, (scene) => {
      const outer = scene.createGroup();
      scene.addRoot(outer);
      const group = scene.createGroup();
      scene.addChild(outer, group);
      scene.setMatrix(group, new Float32Array(groupMatrix));
      const first = scene.createMesh(scene.createGeometry(a));
      const second = scene.createMesh(scene.createGeometry(b));
      scene.addChild(group, first);
      scene.addChild(group, second);
      scene.setMatrix(first, new Float32Array(OWN));
      scene.setMatrix(second, new Float32Array(offset));
      const got = toBounds(scene.bounds(group));
      const want = union(through(multiply(groupMatrix, OWN), geometryBounds(a)), through(multiply(groupMatrix, offset), geometryBounds(b)));
      expectBox(got, want, `${engine} group`);
      const groupOwn = through(groupMatrix, union(through(OWN, geometryBounds(a)), through(offset, geometryBounds(b))));
      const grow = size(groupOwn).map((s, k) => s - size(got)[k]);
      expect(Math.max(...grow), `${show(groupOwn)} / ${show(got)}`).toBeGreaterThan(1);
    });
  });

  test.each(ENGINE_NAMES)('%s: an empty group has no box', (engine) => {
    withScene(engine, (scene) => {
      const group = scene.createGroup();
      scene.addRoot(group);
      expect(scene.bounds(group)).toBeNull();
    });
  });

  test.each(ENGINE_NAMES)('%s: lines are left out, as the object itself and as a descendant', (engine) => {
    withScene(engine, (scene) => {
      const { group, mesh } = turnedMesh(scene, SHAPES[0]);
      const alone = toBounds(scene.bounds(group));
      const lines = scene.createLines(LINES);
      scene.addChild(group, lines);
      expectBox(toBounds(scene.bounds(group)), alone, `${engine} with lines`);
      expectBox(toBounds(scene.bounds(group)), through(WORLD, geometryBounds(SHAPES[0])), `${engine} mesh only (the group is a root: its parent frame is the world)`);
      expect(scene.bounds(lines)).toBeNull();
      expectBox(toBounds(scene.bounds(mesh)), through(OWN, geometryBounds(SHAPES[0])), `${engine} mesh`);
    });
  });

  test.each(ENGINE_NAMES)('%s: a mesh with no vertices is skipped, the box is the other mesh', (engine) => {
    withScene(engine, (scene) => {
      const { group, mesh } = turnedMesh(scene, SHAPES[0]);
      // An engine mesh with no geometry data, wrapped as the adapters' own objects are.
      const native = engine === 'three' ? new THREE.Mesh() : new BabylonMesh('empty', (mesh.native as BabylonMesh).getScene());
      scene.addChild(group, { scene, native } as SceneObject);
      expectBox(toBounds(scene.bounds(group)), through(WORLD, geometryBounds(SHAPES[0])), `${engine} with an empty mesh`);
      expect(scene.bounds({ scene, native } as SceneObject)).toBeNull();
    });
  });

  test.each(ENGINE_NAMES)('%s: after setGeometry, the new box, with no refresh call', (engine) => {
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
      expectBox(toBounds(scene.bounds(mesh)), through(OWN, geometryBounds(small)), `${engine} before`);
      scene.setGeometry(geometry, big);
      expectBox(toBounds(scene.bounds(mesh)), through(OWN, geometryBounds(big)), `${engine} after`);
    });
  });

  test.each(ENGINE_NAMES)('%s: a root object has the world as its parent frame', (engine) => {
    withScene(engine, (scene) => {
      const mesh = scene.createMesh(scene.createGeometry(SHAPES[0]));
      scene.addRoot(mesh);
      scene.setMatrix(mesh, new Float32Array(OWN));
      const want = boxInFrame(null, [{ ...geometryBounds(SHAPES[0]), world: OWN }]);
      expectBox(toBounds(scene.bounds(mesh)), toBounds(want), `${engine} root mesh`);
    });
  });
});

/**
 * A glTF 2.0 JSON document with its buffer a data: URI (as bounds.test.ts): one square of half side `half` in glTF's XZ
 * plane, used by two nodes, the second translated by `offset` (glTF Y-up).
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

/**
 * A glTF 2.0 JSON document (buffer a data: URI) with one mesh node: a square of half side `half` in glTF's XZ plane with
 * a fifth vertex at its centre, fanned into four triangles, and one position morph target per entry of `deltas`, each
 * moving the centre vertex (index 4) by that delta and leaving the corners. A `null` entry is a target with no POSITION:
 * it moves only the normals, by zero (a NORMAL accessor of zeros). The mesh's weights are all 0. Every POSITION accessor
 * has its true min / max, as glTF requires.
 */
function morphGltf(half: number, deltas: (Vec3 | null)[]): object {
  const positions = new Float32Array([-half, 0, half, half, 0, half, half, 0, -half, -half, 0, -half, 0, 0, 0]);
  const normals = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
  const indices = new Uint16Array([4, 0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0]);
  const targets = deltas.map((d) => new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...(d ?? [0, 0, 0])]));
  const bytes = Buffer.concat([positions, normals, indices, ...targets].map((a) => Buffer.from(a.buffer)));
  const VEC3_BYTES = 5 * 12;
  return {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [
      {
        primitives: [
          { attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0, targets: deltas.map((d, i) => (d ? { POSITION: 3 + i } : { NORMAL: 3 + i })) },
        ],
        weights: deltas.map(() => 0),
      },
    ],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 } }],
    buffers: [{ byteLength: bytes.length, uri: `data:application/octet-stream;base64,${bytes.toString('base64')}` }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: VEC3_BYTES },
      { buffer: 0, byteOffset: VEC3_BYTES, byteLength: VEC3_BYTES },
      { buffer: 0, byteOffset: 2 * VEC3_BYTES, byteLength: 24 },
      ...deltas.map((_, i) => ({ buffer: 0, byteOffset: 2 * VEC3_BYTES + 24 + i * VEC3_BYTES, byteLength: VEC3_BYTES })),
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 5, type: 'VEC3', min: [-half, 0, -half], max: [half, 0, half] },
      { bufferView: 1, componentType: 5126, count: 5, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, count: 12, type: 'SCALAR' },
      ...deltas.map((d, i) =>
        d
          ? { bufferView: 3 + i, componentType: 5126, count: 5, type: 'VEC3', min: d.map((c) => Math.min(0, c)), max: d.map((c) => Math.max(0, c)) }
          : { bufferView: 3 + i, componentType: 5126, count: 5, type: 'VEC3' },
      ),
    ],
  };
}

describe('SceneHandle.bounds (#216): a glTF model with position morph targets counts them at full weight', () => {
  // Three.js's FileLoader reports progress with a ProgressEvent, which Node does not have.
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
  const modelBox = (engine: Engine, deltas: (Vec3 | null)[]) =>
    withSceneAsync(engine, async (scene) => {
      const group = scene.createGroup();
      scene.addRoot(group);
      scene.setMatrix(group, new Float32Array(PARENT));
      const data = new TextEncoder().encode(JSON.stringify(morphGltf(HALF, deltas))).buffer as ArrayBuffer;
      const model = await scene.loadModel({ data, url: 'memory://morph.gltf', binary: false });
      scene.addChild(group, model);
      scene.setMatrix(model, new Float32Array(OWN));
      return toBounds(scene.bounds(model));
    });
  const toParent = multiply(OWN, [...Y_UP_TO_Z_UP]);
  // Three.js's computeBoundingBox with relative targets: per target, the box widened by min + delta.min and
  // max + delta.max, on the box as it stands. The centre vertex is not an extreme in X, so a union of the targets'
  // absolute positions gives less (X up to 30 or 60), and the min side never moves (a symmetric widening moves it).
  // A target with no POSITION widens nothing. Three.js's GLTFLoader gives it the base position attribute itself, which
  // computeBoundingBox would read as relative deltas (the box doubled); Babylon.js's loader leaves it no positions.
  const CASES: Array<[string, (Vec3 | null)[], Bounds]> = [
    ['one target, +30 in X on the centre vertex', [[30, 0, 0]], { min: [-HALF, 0, -HALF], max: [HALF + 30, 0, HALF] }],
    ['two targets, +30 in X each, accumulated', [[30, 0, 0], [30, 0, 0]], { min: [-HALF, 0, -HALF], max: [HALF + 60, 0, HALF] }],
    ['two targets, +30 in X then one with no POSITION, which widens nothing', [[30, 0, 0], null], { min: [-HALF, 0, -HALF], max: [HALF + 30, 0, HALF] }],
  ];

  test.each(ENGINE_NAMES.flatMap((engine) => CASES.map(([name, deltas, local]) => [engine, name, deltas, local] as const)))(
    '%s: %s, weights 0, within 1e-4 mm',
    async (engine, name, deltas, local) => {
      expectBox(await modelBox(engine, deltas), through(toParent, local), `${engine} ${name}`);
    },
  );

  test.each(CASES)('Three.js and Babylon.js agree: %s', async (name, deltas) => {
    expectBox(await modelBox('three', deltas), await modelBox('babylon', deltas), `Three.js / Babylon.js ${name}`);
  });
});

describe('SceneHandle.bounds (#216): a glTF model through loadModel', () => {
  // Three.js's FileLoader reports progress with a ProgressEvent, which Node does not have.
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
  const square: Bounds = { min: [-HALF, 0, -HALF], max: [HALF, 0, HALF] };
  const shifted: Bounds = { min: [-HALF + OFFSET[0], OFFSET[1], -HALF + OFFSET[2]], max: [HALF + OFFSET[0], OFFSET[1], HALF + OFFSET[2]] };
  // The two squares stood up to marker space, through the model's own matrix: the box in the group's frame.
  const toParent = multiply(OWN, [...Y_UP_TO_Z_UP]);
  const want = union(through(toParent, square), through(toParent, shifted));

  const modelBox = (engine: Engine) =>
    withSceneAsync(engine, async (scene) => {
      const group = scene.createGroup();
      scene.addRoot(group);
      scene.setMatrix(group, new Float32Array(PARENT));
      const model = await scene.loadModel(spec());
      scene.addChild(group, model);
      scene.setMatrix(model, new Float32Array(OWN));
      return toBounds(scene.bounds(model));
    });

  test.each(ENGINE_NAMES)('%s: the two squares through upright and own matrices, within 1e-4 mm', async (engine) => {
    expectBox(await modelBox(engine), want, `${engine} model`);
  });

  test('Three.js and Babylon.js agree', async () => {
    expectBox(await modelBox('three'), await modelBox('babylon'), 'Three.js / Babylon.js');
  });
});

/**
 * A glTF 2.0 JSON document (buffer a data: URI) with one skinned mesh: a square of half side `half` in glTF's XZ plane,
 * every vertex bound with weight 1 to one joint. The skin has no inverseBindMatrices (identity): in the bind pose the
 * joint is at the origin and the square is where its positions put it. The joint node is translated by `pose`, so the
 * pose at load moves the whole square by `pose` (glTF Y-up).
 */
function skinnedGltf(half: number, pose: Vec3): object {
  const positions = new Float32Array([-half, 0, half, half, 0, half, half, 0, -half, -half, 0, -half]);
  const normals = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
  const weights = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
  const joints = new Uint16Array(16); // joint 0 for every vertex
  const indices = new Uint16Array([0, 1, 2, 0, 2, 3, 0, 0]); // two padding indices: 4-byte aligned, not read
  const bytes = Buffer.concat([positions, normals, weights, joints, indices].map((a) => Buffer.from(a.buffer)));
  return {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [{ mesh: 0, skin: 0 }, { translation: pose }],
    skins: [{ joints: [1] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, WEIGHTS_0: 2, JOINTS_0: 3 }, indices: 4, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 } }],
    buffers: [{ byteLength: bytes.length, uri: `data:application/octet-stream;base64,${bytes.toString('base64')}` }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 48 },
      { buffer: 0, byteOffset: 48, byteLength: 48 },
      { buffer: 0, byteOffset: 96, byteLength: 64 },
      { buffer: 0, byteOffset: 160, byteLength: 32 },
      { buffer: 0, byteOffset: 192, byteLength: 12 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-half, 0, -half], max: [half, 0, half] },
      { bufferView: 1, componentType: 5126, count: 4, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: 4, type: 'VEC4' },
      { bufferView: 3, componentType: 5123, count: 4, type: 'VEC4' },
      { bufferView: 4, componentType: 5123, count: 6, type: 'SCALAR' },
    ],
  };
}

describe('SceneHandle.bounds (#216): a skinned glTF model gives its bind-pose box', () => {
  // Three.js's FileLoader reports progress with a ProgressEvent, which Node does not have.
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
  // The joint is 50 mm up at load: the posed square is 50 mm above the bind-pose one.
  const POSE: Vec3 = [0, 50, 0];
  const modelBox = (engine: Engine) =>
    withSceneAsync(engine, async (scene) => {
      const group = scene.createGroup();
      scene.addRoot(group);
      scene.setMatrix(group, new Float32Array(PARENT));
      const data = new TextEncoder().encode(JSON.stringify(skinnedGltf(HALF, POSE))).buffer as ArrayBuffer;
      const model = await scene.loadModel({ data, url: 'memory://skinned.gltf', binary: false });
      scene.addChild(group, model);
      scene.setMatrix(model, new Float32Array(OWN));
      return toBounds(scene.bounds(model));
    });
  const toParent = multiply(OWN, [...Y_UP_TO_Z_UP]);
  const bindPose: Bounds = { min: [-HALF, 0, -HALF], max: [HALF, 0, HALF] };

  test.each(ENGINE_NAMES)('%s: the bind-pose square, not the pose at load, within 1e-4 mm', async (engine) => {
    expectBox(await modelBox(engine), through(toParent, bindPose), `${engine} skinned`);
  });

  test('Three.js and Babylon.js agree', async () => {
    expectBox(await modelBox('three'), await modelBox('babylon'), 'Three.js / Babylon.js skinned');
  });
});
