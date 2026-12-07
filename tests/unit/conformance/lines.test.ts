/**
 * Renderer conformance, lines (#215, Phase 5, for geometry.lines / a grid helper): what each engine does with the
 * same list of segments. Node: Three.js LineSegments(BufferGeometry, LineBasicMaterial); Babylon.js
 * CreateLineSystem in a right-handed NullEngine scene (as the adapter, babylon-adapter.ts:90). What the lines look
 * like (width, colour on screen) is checked in the browser; this file pins the stored values and the update rules.
 */
import { afterEach, describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Vector3, Color3 } from '@babylonjs/core/Maths/math';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { CreateLineSystem, CreateLines } from '@babylonjs/core/Meshes/Builders/linesBuilder';
import type { LinesMesh } from '@babylonjs/core/Meshes/linesMesh';

/** Segments in marker space (mm): one per axis, from the origin. */
const SEGMENTS: number[][][] = [
  [[0, 0, 0], [30, 0, 0]],
  [[0, 0, 0], [0, 20, 0]],
  [[0, 0, 0], [0, 0, 10]],
];
const FLAT = SEGMENTS.flat(2);
const TOL = 1e-4; // #129: geometry 1e-4 mm

let engine: NullEngine | null = null;
afterEach(() => {
  engine?.dispose();
  engine = null;
});
function newScene(): Scene {
  engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true;
  return scene;
}
const toVectors = (segments: number[][][]) => segments.map((s) => s.map(([x, y, z]) => new Vector3(x, y, z)));
function threeSegments(segments: number[][][]): THREE.LineSegments {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(segments.flat(2), 3));
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial());
}
function expectClose(actual: ArrayLike<number>, expected: ArrayLike<number>) {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) expect(Math.abs(actual[i] - expected[i])).toBeLessThanOrEqual(TOL);
}

describe('lines conformance', () => {
  test("three: the position attribute holds each segment's two ends, in order", () => {
    const line = threeSegments(SEGMENTS);
    const pos = line.geometry.getAttribute('position');
    expect(pos.count).toBe(6);
    expect(pos.itemSize).toBe(3);
    expectClose(pos.array, FLAT);
    expect(line.geometry.getIndex()).toBeNull();
  });

  test('babylon: getVerticesData(PositionKind) holds the same 18 numbers as the input and as Three.js', () => {
    // Stored data is kept as given whatever the handedness: handedness acts at render time, and is checked by the
    // pixel cases (Task 5, e2e "conformance: lines").
    const scene = newScene();
    const mesh = CreateLineSystem('l', { lines: toVectors(SEGMENTS), updatable: true }, scene);
    expectClose(mesh.getVerticesData(VertexBuffer.PositionKind)!, FLAT);
    expectClose(
      mesh.getVerticesData(VertexBuffer.PositionKind)!,
      threeSegments(SEGMENTS).geometry.getAttribute('position').array,
    );
  });

  test('babylon: CreateLineSystem draws segments, not a strip: indices are one pair per line; CreateLines strings the points', () => {
    const scene = newScene();
    const system = CreateLineSystem('l', { lines: toVectors(SEGMENTS), updatable: true }, scene);
    expect(Array.from(system.getIndices()!)).toEqual([0, 1, 2, 3, 4, 5]);
    // The same six points as one polyline: five segments, each point joined to the next.
    const strip = CreateLines('s', { points: toVectors(SEGMENTS).flat() }, scene);
    expect(Array.from(strip.getIndices()!)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4, 5]);
  });

  test('babylon: an update through instance keeps the mesh when the point count is the same', () => {
    const scene = newScene();
    const mesh = CreateLineSystem('l', { lines: toVectors(SEGMENTS), updatable: true }, scene);
    const moved = SEGMENTS.map((s) => s.map(([x, y, z]) => [x * 2, y * 2, z * 2]));
    const again = CreateLineSystem('l', { lines: toVectors(moved), updatable: true, instance: mesh }, scene);
    expect(again).toBe(mesh);
    expectClose(mesh.getVerticesData(VertexBuffer.PositionKind)!, moved.flat(2));
    expect(Array.from(mesh.getIndices()!)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(mesh.getBoundingInfo().boundingBox.maximum.x).toBeCloseTo(60, 4);
  });

  test('babylon: a different point count needs a new LinesMesh: instance leaves the vertex count and the indices as they were', () => {
    const scene = newScene();
    const mesh = CreateLineSystem('l', { lines: toVectors(SEGMENTS), updatable: true }, scene);
    const more = [...SEGMENTS, [[0, 0, 0], [5, 5, 5]]];
    const again = CreateLineSystem('l', { lines: toVectors(more), updatable: true, instance: mesh }, scene);
    expect(again).toBe(mesh);
    expect(mesh.getTotalVertices()).toBe(6); // not 8: the extra segment is dropped, silently
    expect(Array.from(mesh.getIndices()!)).toEqual([0, 1, 2, 3, 4, 5]);
    // A new mesh is what draws the longer list.
    const fresh = CreateLineSystem('l2', { lines: toVectors(more), updatable: true }, scene);
    expect(fresh.getTotalVertices()).toBe(8);
    expect(Array.from(fresh.getIndices()!)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  test("colour: Three.js LineBasicMaterial.color.set('#8040c0') is converted to linear; Babylon.js LinesMesh.color is a Color3 used as given", () => {
    const scene = newScene();
    const m = new THREE.LineBasicMaterial();
    m.color.set('#8040c0');
    const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const srgb = [0x80 / 255, 0x40 / 255, 0xc0 / 255];
    expectClose([m.color.r, m.color.g, m.color.b], srgb.map(lin));
    const mesh = CreateLineSystem('l', { lines: toVectors(SEGMENTS) }, scene);
    mesh.color = Color3.FromHexString('#8040c0');
    expectClose([mesh.color.r, mesh.color.g, mesh.color.b], srgb);
    // The two source assertions below pin the GLSL path (WebGL) of @babylonjs/core 9.30.0, not the WGSL shader: a
    // version pin, as fog.test.ts's shader reads are.
    // The shader writes `color` to gl_FragColor with no conversion (so the stored value is what is output).
    const shader = readFileSync('node_modules/@babylonjs/core/Shaders/color.fragment.js', 'utf8');
    expect(shader).toContain('gl_FragColor=color;');
    expect(shader).not.toMatch(/pow|toLinear|toGamma|srgb/i);
    // And the LinesMesh hands the Color3 to the shader as is (alpha from the mesh).
    const linesMesh = readFileSync('node_modules/@babylonjs/core/Meshes/linesMesh.pure.js', 'utf8');
    expect(linesMesh).toContain('this._color4.set(r, g, b, this.alpha)');
  });

  test('a colour change leaves the geometry and the vertex buffer untouched on both', () => {
    const scene = newScene();
    const three = threeSegments(SEGMENTS);
    const attr = three.geometry.getAttribute('position');
    const arrayBefore = attr.array;
    (three.material as THREE.LineBasicMaterial).color.set('#ff0000');
    expect(three.geometry.getAttribute('position')).toBe(attr);
    expect(attr.array).toBe(arrayBefore);
    expectClose(attr.array, FLAT);

    const mesh: LinesMesh = CreateLineSystem('l', { lines: toVectors(SEGMENTS), updatable: true }, scene);
    const bufferBefore = mesh.getVertexBuffer(VertexBuffer.PositionKind)!;
    const dataBefore = Array.from(mesh.getVerticesData(VertexBuffer.PositionKind)!);
    mesh.color = new Color3(1, 0, 0);
    expect(mesh.getVertexBuffer(VertexBuffer.PositionKind)).toBe(bufferBefore);
    expectClose(mesh.getVerticesData(VertexBuffer.PositionKind)!, dataBefore);
  });
});
