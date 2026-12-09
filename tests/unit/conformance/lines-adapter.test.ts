/**
 * Renderer conformance, createLines / setLines (#216, Phase 5): the two adapters draw a LineSpec as 1 px lines, with
 * what tests/unit/conformance/lines.test.ts pinned about the engines. Node: a WebGLRenderer that draws nothing,
 * Babylon's NullEngine, a minimal document (as bounds.test.ts); the stored values are read with the engines' own calls.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three';
import { Color3, Vector3 } from '@babylonjs/core/Maths/math';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { CreateLineSystem } from '@babylonjs/core/Meshes/Builders/linesBuilder';
import type { LinesMesh } from '@babylonjs/core/Meshes/linesMesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { createThreeAdapter } from '../../../src/runtime/renderers/three-adapter';
import { createBabylonAdapter } from '../../../src/runtime/renderers/babylon-adapter';
import type { RendererAdapter, SceneHandle } from '../../../src/runtime/renderers/adapter';
import type { LineSpec, Segment } from '../../../src/core/helpers';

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

const TOL = 1e-4;
const COLOR = '#8040c0';
const SEGMENTS: Segment[] = [
  [[0, 0, 0], [30, 0, 0]],
  [[0, 0, 0], [0, 20, 0]],
  [[0, 0, 0], [0, 0, 10]],
];
const MORE: Segment[] = [...SEGMENTS, [[1, 2, 3], [4, 5, 6]], [[-1, -2, -3], [7, 8, 9]]];
const spec = (segments: Segment[], color = COLOR): LineSpec => ({ segments, color });
const flat = (segments: Segment[]) => segments.flat(2);
function expectClose(actual: ArrayLike<number>, expected: ArrayLike<number>) {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) expect(Math.abs(actual[i] - expected[i])).toBeLessThanOrEqual(TOL);
}

type Engine = 'three' | 'babylon';
const ADAPTERS: Record<Engine, () => RendererAdapter> = {
  three: () => createThreeAdapter({ antialias: false }),
  babylon: () => createBabylonAdapter({ antialias: false }),
};
function setup(engine: Engine): { scene: SceneHandle; dispose(): void } {
  const adapter = ADAPTERS[engine]();
  const scene = adapter.createScene({ defaultLights: false });
  return { scene, dispose: () => adapter.dispose() };
}

// What the engines hold for a lines object, read through their own calls.
const threeLines = (o: { native: unknown }) => o.native as THREE.LineSegments;
const threePositions = (o: { native: unknown }) => threeLines(o).geometry.getAttribute('position');
const babylonMesh = (o: { native: unknown }) => (o.native as TransformNode).getChildren()[0] as LinesMesh;

describe.each(['three', 'babylon'] as Engine[])('createLines / setLines on %s', (engine) => {
  const positions = (o: { native: unknown }): ArrayLike<number> =>
    engine === 'three' ? threePositions(o).array : babylonMesh(o).getVerticesData(VertexBuffer.PositionKind)!;
  const vertexCount = (o: { native: unknown }) => (engine === 'three' ? threePositions(o).count : babylonMesh(o).getTotalVertices());

  test("the positions hold each segment's two ends, in order", () => {
    const { scene, dispose } = setup(engine);
    const lines = scene.createLines(spec(SEGMENTS));
    expectClose(positions(lines), flat(SEGMENTS));
    expect(vertexCount(lines)).toBe(6);
    if (engine === 'babylon') expect(Array.from(babylonMesh(lines).getIndices()!)).toEqual([0, 1, 2, 3, 4, 5]);
    dispose();
  });

  test('the colour is sRGB as given, and the lines are opaque and not fogged', () => {
    const { scene, dispose } = setup(engine);
    const lines = scene.createLines(spec(SEGMENTS));
    if (engine === 'three') {
      const material = threeLines(lines).material as THREE.LineBasicMaterial;
      expect(material.color.getHexString(THREE.SRGBColorSpace)).toBe('8040c0');
      expect(material.fog).toBe(false);
      expect(material.toneMapped).toBe(false);
    } else {
      const mesh = babylonMesh(lines);
      expect(mesh.color.equals(Color3.FromHexString(COLOR))).toBe(true);
      expect(mesh.applyFog).toBe(false);
      expect(mesh.useVertexAlpha).toBe(false);
    }
    dispose();
  });

  test('setLines with the same count rewrites the positions, and keeps the engine object', () => {
    const { scene, dispose } = setup(engine);
    const lines = scene.createLines(spec(SEGMENTS));
    const before = engine === 'three' ? threeLines(lines).geometry : babylonMesh(lines);
    const moved = SEGMENTS.map(([a, b]) => [a.map((x) => x * 2), b.map((x) => x * 2)]) as Segment[];
    scene.setLines(lines, spec(moved));
    expectClose(positions(lines), flat(moved));
    expect(engine === 'three' ? threeLines(lines).geometry : babylonMesh(lines)).toBe(before);
    dispose();
  });

  test('setLines from 3 to 5 segments: 10 vertices, the same handle and parent, the old mesh disposed', () => {
    const { scene, dispose } = setup(engine);
    const parent = scene.createGroup();
    const lines = scene.createLines(spec(SEGMENTS));
    scene.addChild(parent, lines);
    const nativeBefore = lines.native;
    const parentOf = () => (engine === 'three' ? (lines.native as THREE.Object3D).parent : (lines.native as TransformNode).parent);
    const parentBefore = parentOf();
    expect(parentBefore).toBe(parent.native);
    const oldMesh = engine === 'babylon' ? babylonMesh(lines) : null;
    const disposed = vi.fn();
    if (engine === 'three') threeLines(lines).geometry.addEventListener('dispose', disposed);

    scene.setLines(lines, spec(MORE));
    expect(lines.native).toBe(nativeBefore);
    expect(parentOf()).toBe(parentBefore);
    expect(vertexCount(lines)).toBe(10);
    expectClose(positions(lines), flat(MORE));
    if (engine === 'babylon') {
      expect((lines.native as TransformNode).getChildren().length).toBe(1);
      expect(babylonMesh(lines)).not.toBe(oldMesh);
      expect(oldMesh!.isDisposed()).toBe(true);
      expect(Array.from(babylonMesh(lines).getIndices()!)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    } else {
      expect(disposed).toHaveBeenCalledTimes(1);
    }
    // And back down.
    scene.setLines(lines, spec(SEGMENTS));
    expect(vertexCount(lines)).toBe(6);
    dispose();
  });

  test('setLines with only a new colour leaves the vertex buffer untouched', () => {
    const { scene, dispose } = setup(engine);
    const lines = scene.createLines(spec(SEGMENTS));
    const buffer = engine === 'three' ? threePositions(lines) : babylonMesh(lines).getVertexBuffer(VertexBuffer.PositionKind)!;
    const array = engine === 'three' ? threePositions(lines).array : null;
    scene.setLines(lines, spec(SEGMENTS, '#ff0000'));
    if (engine === 'three') {
      expect(threePositions(lines)).toBe(buffer);
      expect(threePositions(lines).array).toBe(array);
      expect((threeLines(lines).material as THREE.LineBasicMaterial).color.getHexString(THREE.SRGBColorSpace)).toBe('ff0000');
    } else {
      expect(babylonMesh(lines).getVertexBuffer(VertexBuffer.PositionKind)).toBe(buffer);
      expect(babylonMesh(lines).color.equals(Color3.FromHexString('#ff0000'))).toBe(true);
    }
    expectClose(positions(lines), flat(SEGMENTS));
    dispose();
  });

  test('setLines on an object that is not a lines object does nothing, and does not throw', () => {
    const { scene, dispose } = setup(engine);
    const group = scene.createGroup();
    expect(() => scene.setLines(group, spec(SEGMENTS))).not.toThrow();
    dispose();
  });

  test('release frees the geometry and the material', () => {
    const { scene, dispose } = setup(engine);
    const lines = scene.createLines(spec(SEGMENTS));
    if (engine === 'three') {
      const mesh = threeLines(lines);
      const geometry = vi.fn();
      const material = vi.fn();
      mesh.geometry.addEventListener('dispose', geometry);
      (mesh.material as THREE.Material).addEventListener('dispose', material);
      scene.release(lines);
      expect(geometry).toHaveBeenCalledTimes(1);
      expect(material).toHaveBeenCalledTimes(1);
    } else {
      const mesh = babylonMesh(lines);
      const node = lines.native as TransformNode;
      const material = mesh.material;
      expect(material).toBeTruthy();
      scene.release(lines);
      expect(mesh.isDisposed()).toBe(true);
      expect(node.isDisposed()).toBe(true);
      expect(mesh.geometry).toBeNull();
      expect(mesh.getScene().materials).not.toContain(material);
    }
    dispose();
  });

  test("the scene's teardown frees the lines' geometry and material once, also after a count change", () => {
    const { scene, dispose } = setup(engine);
    const lines = scene.createLines(spec(SEGMENTS));
    if (engine === 'three') {
      const geometry = vi.fn();
      const material = vi.fn();
      const watch = () => {
        threeLines(lines).geometry.addEventListener('dispose', geometry);
        (threeLines(lines).material as THREE.Material).addEventListener('dispose', material);
      };
      watch();
      scene.setLines(lines, spec(MORE));
      watch();
      dispose();
      // The first geometry went with the count change, the second and the material with the teardown.
      expect(geometry).toHaveBeenCalledTimes(2);
      expect(material).toHaveBeenCalledTimes(1);
    } else {
      const mesh = babylonMesh(lines);
      dispose();
      expect(mesh.isDisposed()).toBe(true);
    }
  });

  test('release, then the scene teardown, frees the lines once', () => {
    const { scene, dispose } = setup(engine);
    const lines = scene.createLines(spec(SEGMENTS));
    if (engine === 'three') {
      const geometry = vi.fn();
      const material = vi.fn();
      threeLines(lines).geometry.addEventListener('dispose', geometry);
      (threeLines(lines).material as THREE.Material).addEventListener('dispose', material);
      scene.release(lines);
      dispose();
      expect(geometry).toHaveBeenCalledTimes(1);
      expect(material).toHaveBeenCalledTimes(1);
    } else {
      scene.release(lines);
      expect(() => dispose()).not.toThrow();
    }
  });
});

describe('control', () => {
  test("CreateLineSystem's instance alone keeps 6 vertices when asked for 10: the test above can fail", () => {
    const { scene, dispose } = setup('babylon');
    const mesh = babylonMesh(scene.createLines(spec(SEGMENTS)));
    const vectors = MORE.map(([a, b]) => [new Vector3(...a), new Vector3(...b)]);
    const again = CreateLineSystem('l', { lines: vectors, updatable: true, instance: mesh }, mesh.getScene());
    expect(again).toBe(mesh);
    expect(mesh.getTotalVertices()).toBe(6);
    dispose();
  });
});
