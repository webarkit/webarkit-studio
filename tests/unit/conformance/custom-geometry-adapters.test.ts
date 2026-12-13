/**
 * Custom geometry (#220) through both real adapters: a custom spec's vertex data reaches each engine as given (Three.js
 * its attributes, Babylon.js its vertex buffers, each triangle's last two corners swapped as for the core shapes), an
 * empty geometry is made and replaced live without a throw, and a change that drops the colours or the uvs drops them
 * from the engine too. Then the flags per mesh (#220): a mesh's colours switch vertex colours on, RGBA turns blending on,
 * on its own material and on a per-mesh copy of a shared createMaterial material, kept in step with the shared one and
 * disposed with the mesh (counted). Runs in Node, as geometry-release.test.ts does: a WebGLRenderer that draws nothing, Babylon's
 * NullEngine, a minimal document.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three';
import type { Geometry } from '@babylonjs/core/Meshes/geometry';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { createThreeAdapter, type ThreeGeometryState } from '../../../src/runtime/renderers/three-adapter';
import { createBabylonAdapter } from '../../../src/runtime/renderers/babylon-adapter';
import type { GeometryObject, MaterialObject, MaterialSetup, RendererAdapter, SceneHandle, SceneObject } from '../../../src/runtime/renderers/adapter';
import { EMPTY_CUSTOM, type CustomSpec } from '../../../src/core/geometry';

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

type Engine = 'three' | 'babylon';
const ADAPTERS: Record<Engine, () => RendererAdapter> = { three: () => createThreeAdapter({ antialias: false }), babylon: () => createBabylonAdapter({ antialias: false }) };

/** #215's fan: indexed, RGB colours, uvs. */
const FAN: CustomSpec = {
  shape: 'custom',
  positions: [0, 0, 0, 10, 0, 0, 0, 10, 0, -2, 0, 2, 0, -3, 3],
  indices: [0, 1, 2, 0, 2, 3, 0, 3, 4],
  normals: [0.25, 0.0625, 0.96875, 0, 0, 1, 0.5, 0.5, 0.5, 0.75, 0, 0.75, 0.5, 0.5, 0.5],
  uvs: [0, 0, 1, 0, 0, 1, 0.5, 0.5, 0.25, 0.75],
  colors: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0.5, 0.25, 0.75, 1, 1, 1],
};
/** An unindexed triangle with RGBA colours, no uvs. */
const RGBA_TRIANGLE: CustomSpec = {
  shape: 'custom',
  positions: [0, 0, 0, 10, 0, 0, 0, 10, 0],
  normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
  colors: [1, 0, 0, 0.5, 0, 1, 0, 0.25, 0, 0, 1, 1],
};
/** A plain quad: no uvs, no colours. */
const PLAIN_QUAD: CustomSpec = {
  shape: 'custom',
  positions: [0, 0, 0, 20, 0, 0, 20, 20, 0, 0, 20, 0],
  indices: [0, 1, 2, 0, 2, 3],
  normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
};

const reversed = (indices: number[]) => indices.map((_, i) => indices[i - (i % 3) + [0, 2, 1][i % 3]]);
const f32 = (values: number[]) => Array.from(new Float32Array(values));
const list = (a: ArrayLike<number> | null | undefined) => (a ? Array.from(a) : null);

/** What the engine holds for a geometry: as Three.js draws it, or as Babylon.js does (its indices as given to it). */
interface Held {
  positions: number[] | null;
  normals: number[] | null;
  uvs: number[] | null;
  colors: number[] | null;
  colorSize: number | null;
  indices: number[] | null;
}
function held(geometry: GeometryObject, engine: Engine): Held {
  if (engine === 'three') {
    const t = (geometry.native as ThreeGeometryState).geometry;
    const attr = (name: string) => t.getAttribute(name) as THREE.BufferAttribute | undefined;
    return {
      positions: list(attr('position')?.array),
      normals: list(attr('normal')?.array),
      uvs: list(attr('uv')?.array),
      colors: list(attr('color')?.array),
      colorSize: attr('color')?.itemSize ?? null,
      indices: list(t.getIndex()?.array),
    };
  }
  const b = geometry.native as Geometry;
  return {
    positions: list(b.getVerticesData(VertexBuffer.PositionKind)),
    normals: list(b.getVerticesData(VertexBuffer.NormalKind)),
    uvs: list(b.getVerticesData(VertexBuffer.UVKind)),
    colors: list(b.getVerticesData(VertexBuffer.ColorKind)),
    colorSize: b.getVertexBuffer(VertexBuffer.ColorKind)?.getSize() ?? null,
    indices: list(b.getIndices()),
  };
}
/** What each engine should hold for a spec: Three.js its data as given; Babylon.js each triangle reversed, 0..n−1 when unindexed. */
function expected(spec: CustomSpec, engine: Engine): Held {
  const n = spec.positions.length / 3;
  const colorSize = spec.colors ? (spec.colors.length === 4 * n ? 4 : 3) : null;
  const indices = engine === 'three' ? (spec.indices ?? null) : reversed(spec.indices ?? Array.from({ length: n }, (_, i) => i));
  return {
    positions: f32(spec.positions),
    normals: f32(spec.normals),
    uvs: spec.uvs ? f32(spec.uvs) : null,
    colors: spec.colors ? f32(spec.colors) : null,
    colorSize,
    indices: indices && (engine === 'babylon' || indices.length) ? indices : null,
  };
}
/** The vertex count a mesh draws. */
function meshVertices(mesh: SceneObject, engine: Engine): number {
  if (engine === 'three') return (mesh.native as THREE.Mesh).geometry.getAttribute('position')?.count ?? 0;
  return (mesh.native as Mesh).getTotalVertices();
}

describe.each(['three', 'babylon'] as const)('%s: custom geometry through the adapter (#220)', (engine) => {
  let adapter: RendererAdapter;
  let scene: SceneHandle;
  beforeEach(() => {
    adapter = ADAPTERS[engine]();
    scene = adapter.createScene({ defaultLights: false });
  });
  afterEach(() => adapter.dispose());

  test.each([
    ['indexed, RGB colours and uvs', FAN],
    ['unindexed, RGBA colours, no uvs', RGBA_TRIANGLE],
    ['indexed, no uvs and no colours', PLAIN_QUAD],
  ] as const)('createGeometry, %s: the engine holds the data as given', (_, spec) => {
    const geometry = scene.createGeometry(spec);
    expect(held(geometry, engine)).toEqual(expected(spec, engine));
    const mesh = scene.createMesh(geometry);
    scene.addRoot(mesh);
    expect(meshVertices(mesh, engine)).toBe(spec.positions.length / 3);
  });

  test('setGeometry: empty, then data, then empty again, then data with no colours or uvs: never a throw, nothing stale', () => {
    const geometry = scene.createGeometry(EMPTY_CUSTOM);
    const mesh = scene.createMesh(geometry);
    scene.addRoot(mesh);
    expect(meshVertices(mesh, engine)).toBe(0);
    expect(() => scene.bounds(mesh)).not.toThrow();

    scene.setGeometry(geometry, FAN);
    expect(held(geometry, engine)).toEqual(expected(FAN, engine));
    expect(meshVertices(mesh, engine)).toBe(5);

    scene.setGeometry(geometry, EMPTY_CUSTOM);
    expect(meshVertices(mesh, engine)).toBe(0);
    const empty = held(geometry, engine);
    expect(empty.positions ?? []).toEqual([]);
    expect(empty.colors, 'no colours left from the fan').toBeNull();
    expect(empty.uvs, 'no uvs left from the fan').toBeNull();

    scene.setGeometry(geometry, FAN);
    scene.setGeometry(geometry, PLAIN_QUAD);
    expect(held(geometry, engine)).toEqual(expected(PLAIN_QUAD, engine));
    expect(meshVertices(mesh, engine)).toBe(4);
  });

  test('a core shape after custom data gets its uvs back and no colours', () => {
    const geometry = scene.createGeometry(RGBA_TRIANGLE);
    scene.setGeometry(geometry, { shape: 'box', width: 10, depth: 10, height: 10 });
    const box = held(geometry, engine);
    expect(box.colors).toBeNull();
    expect(box.uvs?.length).toBe(48);
  });
});

/** A scene.material setup: opaque, lit, white unless given. */
const setup = (over: Partial<MaterialSetup> = {}): MaterialSetup => ({
  color: [1, 1, 1],
  metalness: 0,
  roughness: 1,
  emissive: [0, 0, 0],
  emissiveIntensity: 1,
  opacity: 1,
  side: 'front',
  unlit: false,
  map: null,
  ...over,
});

/** What a mesh draws with, read through the engine. */
interface Drawn {
  /** The engine material object the mesh draws with. */
  material: unknown;
  /** Vertex colours read: Three.js material.vertexColors; Babylon.js mesh.useVertexColors with a colour buffer. */
  vertexColors: boolean;
  /** Blended: Three.js material.transparent; Babylon.js material.needAlphaBlendingForMesh(mesh). */
  blended: boolean;
  /** The vertex alpha used: Three.js vertexColors on an RGBA attribute; Babylon.js mesh.hasVertexAlpha. */
  vertexAlpha: boolean;
  /** The base colour of what it draws with (linear), to see a shared material's change reach a copy. */
  color: [number, number, number];
}
function drawn(mesh: SceneObject, engine: Engine): Drawn {
  if (engine === 'three') {
    const m = mesh.native as THREE.Mesh;
    const material = m.material as THREE.MeshStandardMaterial;
    const color = m.geometry.getAttribute('color');
    return {
      material,
      vertexColors: material.vertexColors,
      blended: material.transparent,
      vertexAlpha: material.vertexColors && color?.itemSize === 4,
      color: [material.color.r, material.color.g, material.color.b],
    };
  }
  const m = mesh.native as AbstractMesh;
  const material = m.material as PBRMaterial;
  return {
    material,
    vertexColors: m.useVertexColors && m.isVerticesDataPresent(VertexBuffer.ColorKind),
    blended: material.needAlphaBlendingForMesh(m),
    vertexAlpha: m.hasVertexAlpha,
    color: [material.albedoColor.r, material.albedoColor.g, material.albedoColor.b],
  };
}
/** The engine material of a createMaterial material. */
const sharedNative = (m: MaterialObject, engine: Engine) => (engine === 'three' ? (m.native as { material: unknown }).material : m.native);

/**
 * The materials alive in the scene. Babylon.js: scene.materials. Three.js keeps no list: every material a mesh of the
 * test has drawn with is tracked (track() below), less those whose dispose event fired.
 */
function liveMaterials(engine: Engine, mesh: SceneObject, tracked: Set<THREE.Material>): number {
  if (engine === 'babylon') return (mesh.native as AbstractMesh).getScene().materials.length;
  return tracked.size;
}

describe.each(['three', 'babylon'] as const)('%s: vertex colours and alpha per mesh (#220)', (engine) => {
  let adapter: RendererAdapter;
  let scene: SceneHandle;
  /** Three.js materials the test's meshes drew with and not yet disposed (their dispose event). */
  const tracked = new Set<THREE.Material>();
  const track = (m: unknown) => {
    if (engine !== 'three' || !(m instanceof THREE.Material) || tracked.has(m)) return;
    tracked.add(m);
    m.addEventListener('dispose', () => tracked.delete(m));
  };
  beforeEach(() => {
    adapter = ADAPTERS[engine]();
    scene = adapter.createScene({ defaultLights: false });
    tracked.clear();
  });
  afterEach(() => adapter.dispose());
  const meshOf = (spec: Parameters<SceneHandle['createGeometry']>[0]) => {
    const mesh = scene.createMesh(scene.createGeometry(spec));
    scene.addRoot(mesh);
    track((mesh.native as THREE.Mesh).material);
    return mesh;
  };

  test("own material: RGB reads the colours and does not blend; RGBA blends; plain neither", () => {
    expect(drawn(meshOf(FAN), engine)).toMatchObject({ vertexColors: true, blended: false, vertexAlpha: false });
    expect(drawn(meshOf(RGBA_TRIANGLE), engine)).toMatchObject({ vertexColors: true, blended: true, vertexAlpha: true });
    expect(drawn(meshOf(PLAIN_QUAD), engine)).toMatchObject({ vertexColors: false, blended: false, vertexAlpha: false });
    expect(drawn(meshOf({ shape: 'box', width: 10, depth: 10, height: 10 }), engine)).toMatchObject({ vertexColors: false, blended: false, vertexAlpha: false });
  });

  test('own material: setGeometry from RGBA to plain turns the flags off; a setColor below 1 still blends, and one at 1 on RGBA does not stop it', () => {
    const geometry = scene.createGeometry(RGBA_TRIANGLE);
    const mesh = scene.createMesh(geometry);
    scene.addRoot(mesh);
    scene.setColor(mesh, [1, 1, 1, 1]);
    expect(drawn(mesh, engine), 'RGBA, setColor at alpha 1').toMatchObject({ vertexColors: true, blended: true, vertexAlpha: true });
    scene.setGeometry(geometry, PLAIN_QUAD);
    expect(drawn(mesh, engine), 'plain').toMatchObject({ vertexColors: false, blended: false, vertexAlpha: false });
    scene.setColor(mesh, [1, 1, 1, 0.5]);
    expect(drawn(mesh, engine), 'plain, setColor at alpha 0.5').toMatchObject({ blended: true });
    scene.setGeometry(geometry, FAN);
    expect(drawn(mesh, engine), 'RGB, alpha 0.5 kept').toMatchObject({ vertexColors: true, blended: true, vertexAlpha: false });
    scene.setColor(mesh, [1, 1, 1, 1]);
    expect(drawn(mesh, engine), 'RGB, alpha 1').toMatchObject({ vertexColors: true, blended: false });
  });

  test('a shared material: a box keeps the shared object; a coloured custom mesh draws with its own copy, with the flags and the shared colour', () => {
    const shared = scene.createMaterial(setup({ color: [1, 0.5, 0.25] }));
    const box = meshOf({ shape: 'box', width: 10, depth: 10, height: 10 });
    const rgb = meshOf(FAN);
    const rgba = meshOf(RGBA_TRIANGLE);
    for (const mesh of [box, rgb, rgba]) scene.setMeshMaterial(mesh, shared);
    const native = sharedNative(shared, engine);
    expect(drawn(box, engine).material, 'the box draws with the shared material itself').toBe(native);
    expect(drawn(box, engine)).toMatchObject({ vertexColors: false, blended: false });
    for (const [mesh, alpha] of [[rgb, false], [rgba, true]] as const) {
      const d = drawn(mesh, engine);
      expect(d.material, 'a copy, not the shared material').not.toBe(native);
      expect(d).toMatchObject({ vertexColors: true, blended: alpha, vertexAlpha: alpha, color: drawn(box, engine).color });
    }
    expect(drawn(rgb, engine).material, 'one copy per mesh').not.toBe(drawn(rgba, engine).material);
  });

  test.runIf(engine === 'babylon')("Babylon.js: an RGBA mesh's copy reads a map's alpha at opacity 1, as Three.js does; never the shared material, nor an RGB mesh's copy", () => {
    // Three.js multiplies a map's alpha in whatever the transparency; Babylon.js only with useAlphaFromAlbedoTexture.
    const shared = scene.createMaterial(setup());
    const rgb = meshOf(FAN);
    const rgba = meshOf(RGBA_TRIANGLE);
    scene.setMeshMaterial(rgb, shared);
    scene.setMeshMaterial(rgba, shared);
    const fromMap = (m: unknown) => (m as PBRMaterial).useAlphaFromAlbedoTexture;
    const check = (when: string) => {
      expect(fromMap(drawn(rgba, engine).material), `${when}: the RGBA copy`).toBe(true);
      expect(fromMap(drawn(rgb, engine).material), `${when}: the RGB copy`).toBe(false);
      expect(fromMap(sharedNative(shared, engine)), `${when}: the shared material`).toBe(false);
    };
    check('at setMeshMaterial');
    // writeMaterial resets the flag from the opacity on every setMaterial: the RGBA copy gets it back.
    scene.setMaterial(shared, setup({ color: [0.25, 0.5, 1] }));
    check('after a setMaterial');
  });

  test('a live setMaterial on the shared material reaches the copies, which keep their flags', () => {
    const shared = scene.createMaterial(setup());
    const box = meshOf({ shape: 'box', width: 10, depth: 10, height: 10 });
    const rgba = meshOf(RGBA_TRIANGLE);
    scene.setMeshMaterial(box, shared);
    scene.setMeshMaterial(rgba, shared);
    scene.setMaterial(shared, setup({ color: [0.25, 0.5, 1] }));
    expect(drawn(rgba, engine)).toMatchObject({ vertexColors: true, blended: true, vertexAlpha: true, color: drawn(box, engine).color });
    expect(drawn(box, engine)).toMatchObject({ blended: false });
    // Opacity below 1, then back: the copy blends throughout (its RGBA), the box only while below 1.
    scene.setMaterial(shared, setup({ opacity: 0.5 }));
    expect(drawn(box, engine).blended).toBe(true);
    expect(drawn(rgba, engine).blended).toBe(true);
    scene.setMaterial(shared, setup({ opacity: 1, unlit: true }));
    expect(drawn(box, engine).blended).toBe(false);
    expect(drawn(rgba, engine)).toMatchObject({ vertexColors: true, blended: true, vertexAlpha: true });
    expect(drawn(box, engine).material).toBe(sharedNative(shared, engine));
    expect(drawn(rgba, engine).material).not.toBe(sharedNative(shared, engine));
  });

  test('setGeometry from coloured to plain gives the shared material back and disposes the copy; back to coloured makes a new one', () => {
    const shared = scene.createMaterial(setup());
    const geometry = scene.createGeometry(RGBA_TRIANGLE);
    const mesh = scene.createMesh(geometry);
    scene.addRoot(mesh);
    track((mesh.native as THREE.Mesh).material);
    scene.setMeshMaterial(mesh, shared);
    track(drawn(mesh, engine).material);
    const before = liveMaterials(engine, mesh, tracked);
    const copy = drawn(mesh, engine).material;
    scene.setGeometry(geometry, PLAIN_QUAD);
    expect(drawn(mesh, engine).material).toBe(sharedNative(shared, engine));
    expect(drawn(mesh, engine)).toMatchObject({ vertexColors: false, blended: false, vertexAlpha: false });
    expect(liveMaterials(engine, mesh, tracked), 'the copy is disposed').toBe(before - 1);
    if (engine === 'babylon') expect((mesh.native as AbstractMesh).getScene().materials).not.toContain(copy);
    scene.setGeometry(geometry, FAN);
    track(drawn(mesh, engine).material);
    expect(drawn(mesh, engine).material).not.toBe(sharedNative(shared, engine));
    expect(drawn(mesh, engine)).toMatchObject({ vertexColors: true, blended: false });
  });

  test('counted: the copy goes with the mesh (released alone or under a group) and with setMeshMaterial(null); the shared material stays', () => {
    const shared = scene.createMaterial(setup());
    track(sharedNative(shared, engine));
    const anchor = meshOf({ shape: 'box', width: 10, depth: 10, height: 10 }); // keeps the scene's material list readable
    scene.setMeshMaterial(anchor, shared);
    const count = () => liveMaterials(engine, anchor, tracked);
    const start = count();

    // Released alone: its own material and its copy go.
    const alone = meshOf(RGBA_TRIANGLE);
    scene.setMeshMaterial(alone, shared);
    track(drawn(alone, engine).material);
    expect(count(), 'own material and copy').toBe(start + 2);
    scene.release(alone);
    expect(count(), 'after the release').toBe(start);

    // Under a released group.
    const group = scene.createGroup();
    scene.addRoot(group);
    const child = scene.createMesh(scene.createGeometry(FAN));
    track((child.native as THREE.Mesh).material);
    scene.addChild(group, child);
    scene.setMeshMaterial(child, shared);
    track(drawn(child, engine).material);
    expect(count()).toBe(start + 2);
    scene.release(group);
    expect(count(), 'after the group is released').toBe(start);

    // setMeshMaterial(null): the copy goes, the own material comes back.
    const back = meshOf(RGBA_TRIANGLE);
    const own = drawn(back, engine).material;
    scene.setMeshMaterial(back, shared);
    track(drawn(back, engine).material);
    expect(count()).toBe(start + 2);
    scene.setMeshMaterial(back, null);
    expect(count(), 'after setMeshMaterial(null)').toBe(start + 1);
    expect(drawn(back, engine).material).toBe(own);
    expect(drawn(back, engine)).toMatchObject({ vertexColors: true, blended: true, vertexAlpha: true });

    // The shared material is alive and still drawn by the anchor.
    expect(drawn(anchor, engine).material).toBe(sharedNative(shared, engine));
    if (engine === 'babylon') expect((anchor.native as AbstractMesh).getScene().materials).toContain(sharedNative(shared, engine));
    else expect(tracked.has(sharedNative(shared, engine) as THREE.Material)).toBe(true);
  });
});

describe('three: a change of the flags recompiles the material (#220)', () => {
  // Three.js reads vertexColors and transparent when it builds a program: without needsUpdate, a mesh whose geometry gains
  // colours live keeps drawing with the program it had, which ignores them (the version is what the renderer compares).
  test("setGeometry from plain to RGB, then to RGBA, then back to plain: the own material's version increases each time", () => {
    const adapter = ADAPTERS.three();
    const scene = adapter.createScene({ defaultLights: false });
    try {
      const geometry = scene.createGeometry(PLAIN_QUAD);
      const mesh = scene.createMesh(geometry);
      scene.addRoot(mesh);
      const material = (mesh.native as THREE.Mesh).material as THREE.MeshStandardMaterial;
      for (const [spec, flags] of [
        [FAN, { vertexColors: true, transparent: false }],
        [RGBA_TRIANGLE, { vertexColors: true, transparent: true }],
        [PLAIN_QUAD, { vertexColors: false, transparent: false }],
      ] as const) {
        const before = material.version;
        scene.setGeometry(geometry, spec);
        expect((mesh.native as THREE.Mesh).material, 'still the own material').toBe(material);
        expect(material).toMatchObject(flags);
        expect(material.version, `version after ${JSON.stringify(flags)}`).toBeGreaterThan(before);
      }
    } finally {
      adapter.dispose();
    }
  });

  // A colour animated every frame must not recompile the program every frame: on RGBA colours, setColor at alpha 1 and
  // the vertex flags agree on transparent, so neither flips it.
  test('setColor at alpha 1 on an RGBA custom mesh, twice with different RGB: the second leaves the version as it was', () => {
    const adapter = ADAPTERS.three();
    const scene = adapter.createScene({ defaultLights: false });
    try {
      const mesh = scene.createMesh(scene.createGeometry(RGBA_TRIANGLE));
      scene.addRoot(mesh);
      const material = (mesh.native as THREE.Mesh).material as THREE.MeshStandardMaterial;
      scene.setColor(mesh, [1, 0, 0, 1]);
      const before = material.version;
      scene.setColor(mesh, [0, 1, 0, 1]);
      expect(material.transparent).toBe(true);
      expect(material.version).toBe(before);
    } finally {
      adapter.dispose();
    }
  });

  test("setMaterial with a new colour on a shared material: an RGBA mesh's copy keeps its version", () => {
    const adapter = ADAPTERS.three();
    const scene = adapter.createScene({ defaultLights: false });
    try {
      const shared = scene.createMaterial(setup());
      const mesh = scene.createMesh(scene.createGeometry(RGBA_TRIANGLE));
      scene.addRoot(mesh);
      scene.setMeshMaterial(mesh, shared);
      scene.setMaterial(shared, setup({ color: [1, 0, 0] }));
      const copy = (mesh.native as THREE.Mesh).material as THREE.MeshStandardMaterial;
      const before = copy.version;
      scene.setMaterial(shared, setup({ color: [0, 1, 0] }));
      expect((mesh.native as THREE.Mesh).material).toBe(copy);
      expect(copy.transparent).toBe(true);
      expect(copy.version).toBe(before);
    } finally {
      adapter.dispose();
    }
  });
});
