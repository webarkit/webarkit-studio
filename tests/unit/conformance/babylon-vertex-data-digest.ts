/**
 * The regression guard of #220 (Task 2): what babylonVertexData() gives for every core shape at its catalog defaults and
 * for the plane the shadow catcher builds, as a digest per array (its type, length and the SHA-256 of its bytes), so the
 * fixture (fixtures/babylon-vertex-data.json, recorded on dev before babylonVertexDataFrom was split out of it) is small
 * and still exact: a single bit of a single vertex changed changes the digest.
 */
import { createHash } from 'node:crypto';
import { CORE_NODES } from '../../../src/nodes/catalog';
import { GEOMETRY_TYPES, geometrySpec, type GeometrySpec } from '../../../src/core/geometry';
import { normalizeShadowCatcher } from '../../../src/core/light';
import type { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';

export interface ArrayDigest {
  type: string;
  length: number;
  sha256: string;
}
export type VertexDataDigest = Record<'positions' | 'normals' | 'uvs' | 'indices', ArrayDigest | null>;

/** Each case: its name and its spec. The core shapes at their catalog defaults, then the shadow catcher's plane. */
export function regressionSpecs(): Array<[string, GeometrySpec]> {
  const cases: Array<[string, GeometrySpec]> = [];
  for (const [type, shape] of Object.entries(GEOMETRY_TYPES)) {
    const definition = CORE_NODES.find((d) => d.type === type)!;
    const params = Object.fromEntries(Object.entries(definition.params ?? {}).map(([name, p]) => [name, (p as { default?: unknown }).default]));
    cases.push([type, geometrySpec(shape, params)]);
  }
  // The shadow catcher's plane at its defaults (babylon-adapter.ts, createShadowCatcher / setShadowCatcher).
  const catcher = normalizeShadowCatcher({} as never);
  cases.push(['scene.shadowCatcher plane', { shape: 'plane', width: catcher.width, depth: catcher.depth }]);
  return cases;
}

function digestOf(array: ArrayLike<number> | null | undefined): ArrayDigest | null {
  if (!array) return null;
  const view = ArrayBuffer.isView(array) ? (array as unknown as Uint8Array) : null;
  const bytes = view ? new Uint8Array(view.buffer, view.byteOffset, view.byteLength) : new Uint8Array(new Float64Array(Array.from(array)).buffer);
  return { type: (array as object).constructor.name, length: array.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

export function digestVertexData(data: VertexData): VertexDataDigest {
  return { positions: digestOf(data.positions), normals: digestOf(data.normals), uvs: digestOf(data.uvs), indices: digestOf(data.indices) };
}
