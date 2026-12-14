/**
 * The meshData value (#220): plain data, no engine. One triangle mesh in the marker's frame, in millimetres, as a
 * script's output or the JSON param of geometry.custom gives it.
 *
 * readMeshData() is the one reader: the node, script.lite's outputs, validateGraph() and the source export all call it,
 * and the renderer adapters only ever see a GeometrySpec built from its result (src/core/geometry.ts, customSpec()).
 * It reads fields with Object.hasOwn, checks every element is a finite number without ever calling Number() or
 * String() on it, and gives new arrays: colours clamped to 0–1, normals computed where none are given.
 */

/** Plain data, no engine (#220): one triangle mesh in the marker's frame, millimetres. */
export interface MeshData {
  /** Required: x, y, z per vertex; length 3n, n ≥ 3. Without indices, n is a multiple of 3 (whole triangles). */
  positions: number[];
  /** Triangles: length 3k, k ≥ 1; integers, 0 ≤ i < n. */
  indices?: number[];
  /** Length 3n, used as given. Absent: computed by the core (meshNormals). */
  normals?: number[];
  /** Length 2n. */
  uvs?: number[];
  /** Length 3n (RGB) or 4n (RGBA), linear 0–1, unlike the studio's other colours (sRGB); values outside are clamped. */
  colors?: number[];
}

/** What readMeshData() gives: normals always present. */
export type ReadMeshData = MeshData & { normals: number[] };
/** `normalsGiven`: the value carried its own normals (false when the core computed them). */
export type MeshDataResult = { data: ReadMeshData; normalsGiven: boolean } | { problem: string };

/** At most this many vertices: the cap keeps a JSON param or a script from stalling the page. Raising it is no format change. */
export const MAX_MESH_VERTICES = 100000;
/** At most this many indices (100 000 triangles). */
export const MAX_MESH_INDICES = 300000;
/**
 * The longest JSON text meshDataFromJson() parses: 16 MiB, counted in characters (UTF-16 code units, a string's length).
 * A longer text is refused before JSON.parse runs, so a huge param never stalls the page.
 */
export const MAX_MESH_JSON_LENGTH = 16 * 1024 * 1024;

/** A short name for a value in a message, never through String() or JSON.stringify() of an object (which may throw). */
function describe(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'an array';
  switch (typeof v) {
    case 'string':
      return 'text';
    case 'number':
      return 'a number';
    case 'boolean':
      return 'a boolean';
    case 'undefined':
      return 'undefined';
    case 'object':
      return 'an object';
    case 'function':
      return 'a function';
    default:
      return `a ${typeof v}`;
  }
}

/**
 * The intrinsic getter of a typed array's kind (%TypedArray%.prototype[Symbol.toStringTag]): it reads the array's own
 * internal slot, so a `constructor` or a Symbol.toStringTag the value itself defines is never called; undefined for a
 * DataView, the one other view.
 */
const typedArrayKind = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Int8Array.prototype), Symbol.toStringTag)!.get!;

/** A view (typed array or DataView) by its kind, for the message refusing it: fields are plain arrays only. */
function viewName(v: ArrayBufferView): string {
  const kind = (typedArrayKind.call(v) as string | undefined) ?? 'DataView';
  return `${kind.startsWith('I') ? 'an' : 'a'} ${kind}`; // an Int8Array, a Uint8Array
}

/** An element in a message: a number or a boolean as written, text quoted (shortened), anything else by its kind. */
function element(v: unknown): string {
  if (typeof v === 'number' || typeof v === 'boolean') return `${v}`;
  if (typeof v === 'string') return JSON.stringify(v.length > 20 ? `${v.slice(0, 20)}…` : v);
  return describe(v);
}

/**
 * Reads one array field: absent (or undefined) gives undefined; otherwise a new array of finite numbers, or a problem.
 * `max` is checked before any element is read, so an oversized array is refused without being walked. With `float32`,
 * an element that is finite as a double but not as a 32-bit float is refused too: the adapters and the export hold the
 * field in a Float32Array, where it would be ±Infinity while the bounds use the double (#220). The number accepted is
 * kept as given.
 */
function numbers(
  source: object,
  key: string,
  max: number,
  tooLong: (length: number) => string,
  float32 = false,
): { values?: number[]; problem?: string } {
  if (!Object.hasOwn(source, key)) return {};
  const value: unknown = (source as Record<string, unknown>)[key];
  if (value === undefined) return {};
  // A typed array is named (ArrayBuffer.isView reads no property of the value): plain arrays only.
  if (ArrayBuffer.isView(value)) return { problem: `${key}: must be a plain array, not ${viewName(value)}` };
  if (!Array.isArray(value)) return { problem: `${key}: must be an array, not ${describe(value)}` };
  if (value.length > max) return { problem: `${key}: ${tooLong(value.length)}` };
  const out = new Array<number>(value.length);
  // An indexed loop: holes read as undefined and are refused (every() would skip them).
  for (let i = 0; i < value.length; i++) {
    const v: unknown = value[i];
    if (typeof v !== 'number' || !Number.isFinite(v)) return { problem: `${key}[${i}]: ${element(v)} is not a finite number` };
    if (float32 && !Number.isFinite(Math.fround(v))) return { problem: `${key}[${i}]: ${v} is outside the 32-bit float range` };
    out[i] = v;
  }
  return { values: out };
}

/**
 * Reads any value into a MeshData, or gives a short message naming the field. Never throws: a script's output may be a
 * revoked proxy, or hold a getter or a proxy that throws, and that reads as a fixed message (the error itself is never
 * stringified, which could throw again).
 */
export function readMeshData(value: unknown): MeshDataResult {
  try {
    return read(value);
  } catch {
    return { problem: 'could not be read' };
  }
}

function read(value: unknown): MeshDataResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { problem: `must be an object, not ${describe(value)}` };
  if (!Object.hasOwn(value, 'positions')) return { problem: 'positions: missing' };

  const p = numbers(value, 'positions', 3 * MAX_MESH_VERTICES, (l) => `length ${l} is more than the cap of ${MAX_MESH_VERTICES} vertices`, true);
  if (p.problem) return { problem: p.problem };
  // `positions: undefined` is as good as missing.
  if (!p.values) return { problem: 'positions: missing' };
  const positions = p.values;
  if (positions.length % 3 !== 0) return { problem: `positions: length ${positions.length} is not a multiple of 3` };
  const n = positions.length / 3;
  if (n < 3) return { problem: `positions: ${n} vertices, at least 3 are needed` };

  const ix = numbers(value, 'indices', MAX_MESH_INDICES, (l) => `length ${l} is more than the cap of ${MAX_MESH_INDICES}`);
  if (ix.problem) return { problem: ix.problem };
  const indices = ix.values;
  if (indices) {
    if (indices.length === 0) return { problem: 'indices: empty, at least one triangle is needed' };
    if (indices.length % 3 !== 0) return { problem: `indices: length ${indices.length} is not a multiple of 3` };
    for (let i = 0; i < indices.length; i++) {
      const v = indices[i];
      if (!Number.isInteger(v)) return { problem: `indices[${i}]: ${v} is not an integer` };
      if (v < 0 || v >= n) return { problem: `indices[${i}]: ${v} is out of range (${n} vertices)` };
      if (v === 0) indices[i] = 0; // -0 is written as 0
    }
  } else if (n % 3 !== 0) {
    return { problem: `positions: ${n} vertices without indices do not form whole triangles` };
  }

  const nm = numbers(value, 'normals', 3 * n, (l) => `length ${l}, expected ${3 * n} (3 per vertex)`, true);
  if (nm.problem) return { problem: nm.problem };
  if (nm.values && nm.values.length !== 3 * n) return { problem: `normals: length ${nm.values.length}, expected ${3 * n} (3 per vertex)` };

  const uv = numbers(value, 'uvs', 2 * n, (l) => `length ${l}, expected ${2 * n} (2 per vertex)`, true);
  if (uv.problem) return { problem: uv.problem };
  if (uv.values && uv.values.length !== 2 * n) return { problem: `uvs: length ${uv.values.length}, expected ${2 * n} (2 per vertex)` };

  const colorLength = (l: number) => `length ${l}, expected ${3 * n} (RGB) or ${4 * n} (RGBA)`;
  const c = numbers(value, 'colors', 4 * n, colorLength);
  if (c.problem) return { problem: c.problem };
  if (c.values && c.values.length !== 3 * n && c.values.length !== 4 * n) return { problem: `colors: ${colorLength(c.values.length)}` };

  const data: ReadMeshData = { positions, normals: nm.values ?? meshNormals(positions, indices) };
  if (indices) data.indices = indices;
  if (uv.values) data.uvs = uv.values;
  if (c.values) data.colors = c.values.map((v) => Math.min(1, Math.max(0, v)));
  return { data, normalsGiven: nm.values !== undefined };
}

/** Reads a JSON text (geometry.custom's `json` param) into a MeshData, or gives a message. Never throws. */
export function meshDataFromJson(text: unknown): MeshDataResult {
  if (typeof text !== 'string') return { problem: `must be text, not ${describe(text)}` };
  if (text.length > MAX_MESH_JSON_LENGTH) {
    return { problem: `text of ${text.length} characters is more than the cap of 16 MiB (${MAX_MESH_JSON_LENGTH} characters)` };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // A fixed message: the engine's own text is long and differs between engines and versions.
    return { problem: 'not valid JSON' };
  }
  return readMeshData(value);
}

/**
 * Vertex normals, as Three.js's BufferGeometry.computeVertexNormals() gives them: each face's cross product
 * (C − B) × (A − B), unnormalized and so weighted by the face's area, summed at its corners, then normalized. Without
 * indices each vertex belongs to one face: flat normals. A vertex whose faces are all degenerate (or that belongs to none,
 * or whose sum overflows) gets (0, 0, 1), the marker's up, never NaN. Never Babylon.js's ComputeNormals, which does not
 * weight by area (#215).
 */
export function meshNormals(positions: readonly number[], indices?: readonly number[]): number[] {
  const sum = new Array<number>(positions.length).fill(0);
  const corners = indices ? indices.length : positions.length / 3;
  for (let t = 0; t + 2 < corners; t += 3) {
    const a = indices ? indices[t] : t;
    const b = indices ? indices[t + 1] : t + 1;
    const c = indices ? indices[t + 2] : t + 2;
    const bx = positions[3 * b], by = positions[3 * b + 1], bz = positions[3 * b + 2];
    const cbx = positions[3 * c] - bx, cby = positions[3 * c + 1] - by, cbz = positions[3 * c + 2] - bz;
    const abx = positions[3 * a] - bx, aby = positions[3 * a + 1] - by, abz = positions[3 * a + 2] - bz;
    const nx = cby * abz - cbz * aby;
    const ny = cbz * abx - cbx * abz;
    const nz = cbx * aby - cby * abx;
    for (const v of [a, b, c]) {
      sum[3 * v] += nx;
      sum[3 * v + 1] += ny;
      sum[3 * v + 2] += nz;
    }
  }
  const out = new Array<number>(positions.length);
  for (let v = 0; v < positions.length; v += 3) {
    const l = Math.hypot(sum[v], sum[v + 1], sum[v + 2]);
    if (l > 0 && Number.isFinite(l)) {
      out[v] = sum[v] / l;
      out[v + 1] = sum[v + 1] / l;
      out[v + 2] = sum[v + 2] / l;
    } else {
      out[v] = 0;
      out[v + 1] = 0;
      out[v + 2] = 1;
    }
  }
  return out;
}
