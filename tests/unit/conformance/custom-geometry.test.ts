/**
 * Renderer conformance, custom geometry (#129, for geometry.custom in Phase 5): what each engine does with the
 * same positions, indices and vertex colours. Node: Three.js BufferGeometry; Babylon.js VertexData on a Mesh of a
 * NullEngine scene. Which side shows is checked in the browser (tests/e2e/conformance.spec.ts, "facing").
 *
 * #215 (Phase 5, for geometry.custom from a meshData value, #220) adds what each engine computes for normals (a fan of
 * triangles of unequal area sharing a vertex, and an unindexed pair) and what RGBA vertex colours need on each. #220
 * splits the Babylon.js adapter's conversion of Three.js data into babylonVertexDataFrom (babylon-adapter.ts), which
 * takes a BufferGeometry: the last describe runs custom data through it (babylon-vertex-data.test.ts checks the core
 * shapes still give what they gave before the split).
 */
import { afterEach, describe, expect, test } from 'vitest';
import * as THREE from 'three';
import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { PrepareDefinesForAttributes } from '@babylonjs/core/Materials/materialHelper.functions';
import { Constants } from '@babylonjs/core/Engines/constants';
import { babylonVertexDataFrom } from '../../../src/runtime/renderers/babylon-adapter';

/** One triangle in the XY plane, counter-clockwise seen from +Z, as a marker-space custom shape would be. */
const POSITIONS = [0, 0, 0, 10, 0, 0, 0, 10, 0];
const RGB = [1, 0, 0, 0, 1, 0, 0, 0, 1];

let engine: NullEngine | null = null;
afterEach(() => {
  engine?.dispose();
  engine = null;
});
function babylonMesh(data: VertexData): Mesh {
  engine = new NullEngine();
  const scene = new Scene(engine);
  scene.useRightHandedSystem = true; // as the adapter (babylon-adapter.ts:328)
  const mesh = new Mesh('custom', scene);
  data.applyToMesh(mesh);
  return mesh;
}

describe('custom geometry conformance', () => {
  test('unindexed: Three.js keeps no index and draws the vertices in order; Babylon.js keeps no index and is not marked unindexed', () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(POSITIONS, 3));
    expect(g.getIndex()).toBeNull();
    expect(g.getAttribute('position').count).toBe(3);

    const data = new VertexData();
    data.positions = POSITIONS;
    const mesh = babylonMesh(data);
    expect(mesh.getTotalVertices()).toBe(3);
    // No indices given: Babylon reports none, and draws the vertices in order only once the mesh says so.
    expect(mesh.getTotalIndices()).toBe(0);
    expect(mesh.isUnIndexed).toBe(false);
  });

  test('indices 0..n−1 generated for an unindexed geometry give the same triangle on both', () => {
    const indices = [0, 1, 2];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(POSITIONS, 3));
    g.setIndex(indices);
    const data = new VertexData();
    data.positions = POSITIONS;
    data.indices = indices;
    const mesh = babylonMesh(data);
    expect(Array.from(mesh.getIndices()!)).toEqual(Array.from(g.getIndex()!.array));
  });

  test('vertex colours: Three.js keeps RGB (itemSize 3); Babylon.js holds RGBA, stride 4, and must be given four', () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('color', new THREE.Float32BufferAttribute(RGB, 3));
    expect(g.getAttribute('color').itemSize).toBe(3);

    const data = new VertexData();
    data.positions = POSITIONS;
    data.indices = [0, 1, 2];
    data.colors = RGB.flatMap((v, i) => (i % 3 === 2 ? [v, 1] : [v])); // padded with alpha 1
    const mesh = babylonMesh(data);
    const buffer = mesh.getVertexBuffer(VertexBuffer.ColorKind)!;
    expect(buffer.getSize()).toBe(4);
    expect(Array.from(mesh.getVerticesData(VertexBuffer.ColorKind)!)).toEqual([1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1]);
  });

  test('vertex colours given as RGB to Babylon.js: it infers stride 3 from the count, and keeps them as given', () => {
    // The issue expected Babylon to hold RGBA always; at 9.30.0 the stride follows the data's length.
    const data = new VertexData();
    data.positions = POSITIONS;
    data.indices = [0, 1, 2];
    data.colors = RGB; // 9 values for 3 vertices
    const mesh = babylonMesh(data);
    expect(mesh.getVertexBuffer(VertexBuffer.ColorKind)!.getSize()).toBe(3);
    expect(Array.from(mesh.getVerticesData(VertexBuffer.ColorKind)!)).toEqual(RGB);
  });
});

/**
 * A fan of three triangles sharing vertex 0 at the origin, counter-clockwise seen from outside (Three.js's winding),
 * of unequal areas (50, 14.142, 5.196 mm²) and different face normals: +Z, (1, 0, 1)/√2 and (1, 1, 1)/√3.
 */
const FAN_POSITIONS = [0, 0, 0, 10, 0, 0, 0, 10, 0, -2, 0, 2, 0, -3, 3];
const FAN_INDICES = [0, 1, 2, 0, 2, 3, 0, 3, 4];
/** Each triangle's last two corners swapped, as the Babylon.js adapter gives Three.js's triangles (babylonVertexData). */
const reversed = (indices: number[]) => indices.map((_, i) => indices[i - (i % 3) + [0, 2, 1][i % 3]]);
const unit = (v: number[]) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
const negated = (v: number[]) => v.map((x) => -x);
/** The shared vertex's normal weighted by area: the sum of the unnormalized face normals (0,0,100)+(20,0,20)+(6,6,6). */
const AREA_WEIGHTED = unit([26, 6, 126]); // (0.20187, 0.04659, 0.97830)
/** The shared vertex's normal unweighted: the sum of the three unit face normals. */
const UNWEIGHTED = unit([Math.SQRT1_2 + 1 / Math.sqrt(3), 1 / Math.sqrt(3), 1 + Math.SQRT1_2 + 1 / Math.sqrt(3)]); // (0.47863, 0.21514, 0.85125)
const close = (actual: ArrayLike<number>, expected: number[]) =>
  expected.forEach((x, i) => expect(actual[i], `component ${i}`).toBeCloseTo(x, 4)); // |Δ| < 5e-5 per component of a unit normal

describe('custom geometry conformance, normals and colours (#215)', () => {
  test("normals: Three.js weights by area, Babylon.js does not (20.04° apart on this fan); on the adapter's reversed indices Babylon.js points outward without useRightHandedSystem and inward with it, as mesh.createNormals does in the studio's scene", () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(FAN_POSITIONS, 3));
    g.setIndex(FAN_INDICES);
    g.computeVertexNormals();
    const three = Array.from(g.getAttribute('normal').array).slice(0, 3);
    close(three, AREA_WEIGHTED);

    // Babylon.js normalizes each face normal before summing them (mesh.vertexData.js, ComputeNormals): no weighting.
    const plain: number[] = [];
    VertexData.ComputeNormals(FAN_POSITIONS, reversed(FAN_INDICES), plain);
    close(plain.slice(0, 3), UNWEIGHTED);
    // useRightHandedSystem: true multiplies every face normal by −1: on the clockwise triangles the adapter gives
    // Babylon.js, the normals then point into the shape, against Three.js's.
    const rightHanded: number[] = [];
    VertexData.ComputeNormals(FAN_POSITIONS, reversed(FAN_INDICES), rightHanded, { useRightHandedSystem: true });
    close(rightHanded.slice(0, 3), negated(UNWEIGHTED));
    // Babylon.js's own recompute on a mesh passes the scene's flag (abstractMesh.pure.js, createNormals).
    const data = new VertexData();
    data.positions = FAN_POSITIONS;
    data.indices = reversed(FAN_INDICES);
    const mesh = babylonMesh(data);
    mesh.createNormals(false);
    close(Array.from(mesh.getVerticesData(VertexBuffer.NormalKind)!).slice(0, 3), negated(UNWEIGHTED));

    // The angle between the two engines' normals (Babylon.js's outward one), measured: 20.044°. Within 0.01°: the
    // Float32 normal of Three.js moves it by about 1e-5°.
    const angle = (Math.acos(three.reduce((a, x, i) => a + x * plain[i], 0)) * 180) / Math.PI;
    expect(Math.abs(angle - 20.044)).toBeLessThan(0.01);
  });

  test("normals, unindexed: both give each vertex its face's normal; Babylon.js's, on the adapter's 0..n−1 indices reversed with useRightHandedSystem, is negated", () => {
    // Two triangles with no shared index: +Z, then (1, 0, 1)/√2, both counter-clockwise seen from outside.
    const positions = [...POSITIONS, 0, 0, 0, 0, 10, 0, -10, 0, 10];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.computeVertexNormals();
    const flat = [0, 0, 1, 0, 0, 1, 0, 0, 1, ...[0, 1, 2].flatMap(() => unit([1, 0, 1]))];
    close(Array.from(g.getAttribute('normal').array), flat);

    const plain: number[] = [];
    VertexData.ComputeNormals(positions, reversed([0, 1, 2, 3, 4, 5]), plain);
    close(plain, flat);
    const rightHanded: number[] = [];
    VertexData.ComputeNormals(positions, reversed([0, 1, 2, 3, 4, 5]), rightHanded, { useRightHandedSystem: true });
    close(rightHanded, negated(flat));
  });

  test('colours RGBA: Three.js keeps itemSize 4, with vertexColors and transparent off by default; Babylon.js keeps stride 4 but hasVertexAlpha stays false, so VERTEXALPHA and blending are off until it is set', () => {
    const RGBA = [1, 0, 0, 0.5, 0, 1, 0, 0.5, 0, 0, 1, 0.5];
    const g = new THREE.BufferGeometry();
    g.setAttribute('color', new THREE.Float32BufferAttribute(RGBA, 4));
    expect(g.getAttribute('color').itemSize).toBe(4);
    // Three.js reads the alpha only with material.vertexColors (vertexAlphas, WebGLPrograms.js) and blends it only with
    // material.transparent; a MeshStandardMaterial has both off.
    const material = new THREE.MeshStandardMaterial();
    expect(material.vertexColors).toBe(false);
    expect(material.transparent).toBe(false);

    const data = new VertexData();
    data.positions = POSITIONS;
    data.indices = [0, 1, 2];
    data.colors = RGBA;
    const mesh = babylonMesh(data);
    expect(mesh.getVertexBuffer(VertexBuffer.ColorKind)!.getSize()).toBe(4);
    const pbr = new PBRMaterial('m', mesh.getScene());
    // An alpha mode and no transparencyMode, so needAlphaBlendingForMesh reaches mesh.hasVertexAlpha (material.pure.js).
    // The adapter's scene.material sets a transparencyMode: the next test shows what that changes.
    pbr.alphaMode = Constants.ALPHA_LAYER_ACCUMULATE;
    const defines = (): Record<string, unknown> => {
      const d: Record<string, unknown> = { _areAttributesDirty: true, _needNormals: true, _needUVs: false };
      PrepareDefinesForAttributes(mesh, d, true, false);
      return d;
    };
    // The alpha is in the buffer, but applying the data does not mark the mesh: the shader drops it, nothing blends.
    expect(mesh.hasVertexAlpha).toBe(false);
    expect(defines().VERTEXALPHA).toBe(false);
    expect(pbr.needAlphaBlendingForMesh(mesh)).toBe(false);
    mesh.hasVertexAlpha = true;
    expect(defines().VERTEXALPHA).toBe(true);
    expect(pbr.needAlphaBlendingForMesh(mesh)).toBe(true);
  });

  test("colours RGBA with a transparency mode: Babylon.js's PBRMATERIAL_OPAQUE, as the adapter sets at opacity 1, does not blend even with hasVertexAlpha; PBRMATERIAL_ALPHABLEND does", () => {
    const data = new VertexData();
    data.positions = POSITIONS;
    data.indices = [0, 1, 2];
    data.colors = [1, 0, 0, 0.5, 0, 1, 0, 0.5, 0, 0, 1, 0.5];
    const mesh = babylonMesh(data);
    mesh.hasVertexAlpha = true;
    const pbr = new PBRMaterial('m', mesh.getScene());
    // With a transparency mode set, needAlphaBlendingForMesh returns it before it reads mesh.hasVertexAlpha
    // (material.pure.js, needAlphaBlendingForMesh). The adapter's material sets one (babylon-adapter.ts, writeMaterial).
    pbr.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE;
    expect(pbr.needAlphaBlendingForMesh(mesh)).toBe(false);
    pbr.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    expect(pbr.needAlphaBlendingForMesh(mesh)).toBe(true);
  });
});

/**
 * The reuse precondition of #220 (Task 2, plan test 9): custom data goes through the same conversion as the core shapes,
 * babylonVertexDataFrom (babylon-adapter.ts), from a Three.js BufferGeometry holding it. Positions, normals, uvs and
 * colours reach Babylon.js as given (colours with their own stride, RGB not padded); each triangle's last two corners
 * are swapped, as for the shapes; an unindexed geometry gets 0..n−1, swapped the same way. No uvs and no colours: none.
 */
interface CustomCase {
  name: string;
  positions: number[];
  normals: number[];
  indices?: number[];
  uvs?: number[];
  colors?: { values: number[]; itemSize: 3 | 4 };
}
const PRECONDITION_CASES: CustomCase[] = [
  {
    name: "#215's fan, indexed, RGB colours",
    positions: FAN_POSITIONS,
    normals: [0.2, 0.05, 0.98, 0, 0, 1, 0.3, 0.3, 0.9, 0.7, 0, 0.7, 0.57, 0.57, 0.57],
    indices: FAN_INDICES,
    colors: { values: [1, 0, 0, 0, 1, 0, 0, 0, 1, 0.5, 0.25, 0.75, 1, 1, 1], itemSize: 3 },
  },
  {
    name: 'an unindexed triangle, RGBA colours',
    positions: POSITIONS,
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
    colors: { values: [1, 0, 0, 0.5, 0, 1, 0, 0.25, 0, 0, 1, 1], itemSize: 4 },
  },
  {
    name: 'a quad with uvs, indexed',
    positions: [0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
    indices: [0, 1, 2, 0, 2, 3],
    uvs: [0, 0, 1, 0, 1, 1, 0, 1],
  },
  {
    name: 'two unindexed triangles, no uvs and no colours',
    positions: [...POSITIONS, 0, 0, 0, 0, 10, 0, -10, 0, 10],
    normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, ...[0, 1, 2].flatMap(() => unit([1, 0, 1]))],
  },
];
const float32 = (values: number[]) => Array.from(new Float32Array(values));

describe('custom geometry through the adapter\'s conversion, babylonVertexDataFrom (#220, the reuse precondition)', () => {
  test.each(PRECONDITION_CASES)('$name: the data as given, each triangle reversed', (c) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(c.positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(c.normals, 3));
    if (c.uvs) g.setAttribute('uv', new THREE.Float32BufferAttribute(c.uvs, 2));
    if (c.colors) g.setAttribute('color', new THREE.Float32BufferAttribute(c.colors.values, c.colors.itemSize));
    if (c.indices) g.setIndex(c.indices);

    const data = babylonVertexDataFrom(g);
    expect(Array.from(data.positions!)).toEqual(float32(c.positions));
    expect(Array.from(data.normals!)).toEqual(float32(c.normals));
    if (c.uvs) expect(Array.from(data.uvs!)).toEqual(float32(c.uvs));
    else expect(data.uvs ?? null).toBeNull();
    if (c.colors) expect(Array.from(data.colors!)).toEqual(float32(c.colors.values));
    else expect(data.colors ?? null).toBeNull();
    const n = c.positions.length / 3;
    expect(Array.from(data.indices!)).toEqual(reversed(c.indices ?? Array.from({ length: n }, (_, i) => i)));

    // Applied to a mesh, the colours keep their stride: RGB stays 3, RGBA 4.
    const mesh = babylonMesh(data);
    if (c.colors) expect(mesh.getVertexBuffer(VertexBuffer.ColorKind)!.getSize()).toBe(c.colors.itemSize);
    else expect(mesh.isVerticesDataPresent(VertexBuffer.ColorKind)).toBe(false);
  });
});
