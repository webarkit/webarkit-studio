// The core's meshData value (#220): readMeshData() refuses what is not one triangle mesh of finite numbers, with a
// message naming the field, and never throws; on success it gives new arrays, clamps colours and computes missing
// normals as Three.js's computeVertexNormals does (area-weighted), so both engines draw the same normals.
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { MAX_MESH_INDICES, MAX_MESH_JSON_LENGTH, MAX_MESH_VERTICES, meshDataFromJson, meshNormals, readMeshData, type MeshData } from '../../src/core/mesh-data';

const TRIANGLE = [0, 0, 0, 10, 0, 0, 0, 10, 0];
/** #215's fan (tests/unit/conformance/custom-geometry.test.ts): three triangles of unequal area sharing vertex 0. */
const FAN_POSITIONS = [0, 0, 0, 10, 0, 0, 0, 10, 0, -2, 0, 2, 0, -3, 3];
const FAN_INDICES = [0, 1, 2, 0, 2, 3, 0, 3, 4];

const problem = (value: unknown): string => {
  const r = readMeshData(value);
  if ('data' in r) throw new Error(`accepted: ${JSON.stringify(r.data)}`);
  return r.problem;
};
const data = (value: unknown) => {
  const r = readMeshData(value);
  if ('problem' in r) throw new Error(`refused: ${r.problem}`);
  return r.data;
};
const threeNormals = (positions: number[], indices?: number[]) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (indices) g.setIndex(indices);
  g.computeVertexNormals();
  return Array.from(g.getAttribute('normal').array);
};
const closeTo = (actual: number[], expected: number[], epsilon = 1e-6) => {
  expect(actual.length).toBe(expected.length);
  actual.forEach((v, i) => expect(Math.abs(v - expected[i]), `component ${i}: ${v} vs ${expected[i]}`).toBeLessThan(epsilon));
};

describe('readMeshData: what it refuses, naming the field', () => {
  it('refuses a value that is not an object, or an array', () => {
    expect(problem(null)).toBe('must be an object, not null');
    expect(problem([1])).toBe('must be an object, not an array');
    expect(problem('10')).toBe('must be an object, not text');
    expect(problem(10)).toBe('must be an object, not a number');
    expect(problem(undefined)).toBe('must be an object, not undefined');
  });

  it('refuses missing positions, and positions only inherited (Object.hasOwn), and a __proto__ key', () => {
    expect(problem({})).toBe('positions: missing');
    expect(problem(Object.create({ positions: TRIANGLE }))).toBe('positions: missing');
    expect(problem(JSON.parse(`{"__proto__": {"positions": ${JSON.stringify(TRIANGLE)}}}`))).toBe('positions: missing');
  });

  it('ignores a __proto__ key beside valid fields, and unknown fields', () => {
    const d = data(JSON.parse(`{"positions": ${JSON.stringify(TRIANGLE)}, "__proto__": {"indices": [9, 9, 9]}, "name": "x"}`));
    expect(d.indices).toBeUndefined();
    expect(Object.keys(d).sort()).toEqual(['normals', 'positions']);
  });

  it('refuses a field that is not an array', () => {
    expect(problem({ positions: '0,0,0,10,0,0,0,10,0' })).toBe('positions: must be an array, not text');
    expect(problem({ positions: TRIANGLE, indices: null })).toBe('indices: must be an array, not null');
    expect(problem({ positions: TRIANGLE, normals: { length: 9 } })).toBe('normals: must be an array, not an object');
    expect(problem({ positions: TRIANGLE, uvs: 6 })).toBe('uvs: must be an array, not a number');
    expect(problem({ positions: TRIANGLE, colors: 'red' })).toBe('colors: must be an array, not text');
  });

  it('refuses a typed array, naming it (plain arrays only), without reading its own constructor', () => {
    expect(problem({ positions: new Float32Array(TRIANGLE) })).toBe('positions: must be a plain array, not a Float32Array');
    expect(problem({ positions: TRIANGLE, indices: new Uint16Array([0, 1, 2]) })).toBe('indices: must be a plain array, not a Uint16Array');
    expect(problem({ positions: TRIANGLE, colors: new Int8Array(9) })).toBe('colors: must be a plain array, not an Int8Array');
    expect(problem({ positions: TRIANGLE, uvs: new DataView(new ArrayBuffer(8)) })).toBe('uvs: must be a plain array, not a DataView');
    // A constructor that throws, or lies, is never read: the name is the array's own kind.
    const hostile = new Float64Array(TRIANGLE);
    Object.defineProperty(hostile, 'constructor', {
      get() {
        throw new Error('read');
      },
    });
    Object.defineProperty(hostile, Symbol.toStringTag, { value: 'Array' });
    expect(problem({ positions: hostile })).toBe('positions: must be a plain array, not a Float64Array');
  });

  it('refuses an element that is not a finite number, without calling Number() or String() on it', () => {
    const at = (i: number, v: unknown) => TRIANGLE.map((x, j) => (j === i ? v : x));
    expect(problem({ positions: at(0, { toString: 1 }) })).toBe('positions[0]: an object is not a finite number');
    expect(problem({ positions: at(3, '10') })).toBe('positions[3]: "10" is not a finite number');
    expect(problem({ positions: at(4, [1]) })).toBe('positions[4]: an array is not a finite number');
    expect(problem({ positions: at(5, null) })).toBe('positions[5]: null is not a finite number');
    expect(problem({ positions: at(6, Number.NaN) })).toBe('positions[6]: NaN is not a finite number');
    expect(problem({ positions: at(7, Infinity) })).toBe('positions[7]: Infinity is not a finite number');
    expect(problem({ positions: at(8, true) })).toBe('positions[8]: true is not a finite number');
    expect(problem({ positions: new Array(9) })).toBe('positions[0]: undefined is not a finite number'); // holes
    expect(problem({ positions: TRIANGLE, uvs: [0, 0, 1, 0, '1', 1] })).toBe('uvs[4]: "1" is not a finite number');
    expect(problem({ positions: TRIANGLE, colors: [1, 0, 0, 0, 1, 0, 0, 0, -Infinity] })).toBe('colors[8]: -Infinity is not a finite number');
    expect(problem({ positions: TRIANGLE, normals: [0, 0, 1, 0, 0, 1, 0, 0, Number.NaN] })).toBe('normals[8]: NaN is not a finite number');
  });

  it('refuses a position, normal or uv outside the 32-bit float range (#220: the attributes are Float32Array), naming it', () => {
    const at = (i: number, v: number) => TRIANGLE.map((x, j) => (j === i ? v : x));
    expect(problem({ positions: at(4, 1e39) })).toBe('positions[4]: 1e+39 is outside the 32-bit float range');
    expect(problem({ positions: at(0, -1e39) })).toBe('positions[0]: -1e+39 is outside the 32-bit float range');
    expect(problem({ positions: TRIANGLE, normals: [0, 0, 1, 0, 0, 1, 0, 0, 3.5e38] })).toBe('normals[8]: 3.5e+38 is outside the 32-bit float range');
    expect(problem({ positions: TRIANGLE, uvs: [0, 0, 1, 0, 1e39, 1] })).toBe('uvs[4]: 1e+39 is outside the 32-bit float range');
    // The largest float32, and a value too small for one, are accepted as they are (the double is kept).
    const max = 3.4028234663852886e38;
    expect(data({ positions: at(1, max) }).positions[1]).toBe(max);
    expect(data({ positions: at(1, 1e-50) }).positions[1]).toBe(1e-50);
    // Colours are clamped, and indices keep their own rules.
    expect(data({ positions: TRIANGLE, colors: [1e39, 0, 0, 0, 1, 0, 0, 0, 1] }).colors).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    expect(problem({ positions: TRIANGLE, indices: [0, 1, 1e39] })).toBe('indices[2]: 1e+39 is out of range (3 vertices)');
  });

  it('refuses positions whose length is not 3n with n ≥ 3', () => {
    expect(problem({ positions: [0, 0, 0, 10, 0, 0, 0, 10, 0, 1] })).toBe('positions: length 10 is not a multiple of 3');
    expect(problem({ positions: [0, 0, 0, 10, 0, 0] })).toBe('positions: 2 vertices, at least 3 are needed');
    expect(problem({ positions: [] })).toBe('positions: 0 vertices, at least 3 are needed');
  });

  it('refuses unindexed data whose vertices do not form whole triangles', () => {
    expect(problem({ positions: [...TRIANGLE, 5, 5, 5] })).toBe('positions: 4 vertices without indices do not form whole triangles');
  });

  it('refuses normals, uvs and colours of the wrong length', () => {
    expect(problem({ positions: TRIANGLE, normals: [0, 0, 1, 0, 0, 1] })).toBe('normals: length 6, expected 9 (3 per vertex)');
    expect(problem({ positions: TRIANGLE, uvs: [0, 0, 1, 0, 0] })).toBe('uvs: length 5, expected 6 (2 per vertex)');
    expect(problem({ positions: TRIANGLE, colors: [1, 0, 0, 1, 0, 1, 0, 1, 0, 0] })).toBe('colors: length 10, expected 9 (RGB) or 12 (RGBA)');
  });

  it('refuses an index count that is not 3k with k ≥ 1, and an index that is negative, not an integer or past the last vertex', () => {
    expect(problem({ positions: TRIANGLE, indices: [0, 1, 2, 0] })).toBe('indices: length 4 is not a multiple of 3');
    expect(problem({ positions: TRIANGLE, indices: [] })).toBe('indices: empty, at least one triangle is needed');
    expect(problem({ positions: TRIANGLE, indices: [0, 1, 2, 0, 7, 1] })).toBe('indices[4]: 7 is out of range (3 vertices)');
    expect(problem({ positions: TRIANGLE, indices: [0, 1, 3] })).toBe('indices[2]: 3 is out of range (3 vertices)');
    expect(problem({ positions: TRIANGLE, indices: [-1, 1, 2] })).toBe('indices[0]: -1 is out of range (3 vertices)');
    expect(problem({ positions: TRIANGLE, indices: [0, 1.5, 2] })).toBe('indices[1]: 1.5 is not an integer');
    expect(problem({ positions: TRIANGLE, indices: [0, '1', 2] })).toBe('indices[1]: "1" is not a finite number');
  });

  it('accepts -0 as an index, written as 0', () => {
    const d = data({ positions: TRIANGLE, indices: [-0, 1, 2] });
    expect(Object.is(d.indices![0], 0)).toBe(true);
  });

  it('refuses more than the cap, before reading the elements', () => {
    expect(MAX_MESH_VERTICES).toBe(100000);
    expect(MAX_MESH_INDICES).toBe(300000);
    // Holes everywhere: refused for the size, not for its first element.
    expect(problem({ positions: new Array(3 * MAX_MESH_VERTICES + 3) })).toBe('positions: length 300003 is more than the cap of 100000 vertices');
    expect(problem({ positions: TRIANGLE, indices: new Array(MAX_MESH_INDICES + 3) })).toBe('indices: length 300003 is more than the cap of 300000');
    // At the cap: accepted.
    const positions = new Array(3 * MAX_MESH_VERTICES).fill(0).map((_, i) => i % 7);
    const indices = new Array(MAX_MESH_INDICES).fill(0).map((_, i) => i % MAX_MESH_VERTICES);
    const d = data({ positions, indices });
    expect([d.positions.length, d.indices!.length]).toEqual([3 * MAX_MESH_VERTICES, MAX_MESH_INDICES]);
  });

  it('never throws, whatever it is given', () => {
    const hostile = [
      Symbol('x'),
      () => 1,
      10n,
      { positions: [10n, 0, 0, 0, 0, 0, 0, 0, 0] },
      { positions: [Symbol('y'), 0, 0, 0, 0, 0, 0, 0, 0] },
      { positions: [Object.create(null), 0, 0, 0, 0, 0, 0, 0, 0] },
    ];
    for (const v of hostile) expect(() => readMeshData(v)).not.toThrow();
    // What a script may output: a revoked proxy (Array.isArray throws on it), a throwing getter, a throwing array proxy.
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const throwingArray = new Proxy([...TRIANGLE], { get: (_t, k) => (k === 'length' ? 9 : (() => { throw new Error('trap'); })()) });
    for (const v of [revoked.proxy, { get positions() { throw new Error('getter'); } }, { positions: throwingArray }]) {
      expect(problem(v)).toBe('could not be read');
    }
    expect(problem({ positions: [Object.create(null), 0, 0, 0, 0, 0, 0, 0, 0] })).toBe('positions[0]: an object is not a finite number');
  });
});

describe('readMeshData: what it gives', () => {
  it('new arrays, never the ones it was given', () => {
    const given: MeshData = { positions: [...TRIANGLE], indices: [0, 1, 2], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1], uvs: [0, 0, 1, 0, 0, 1], colors: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
    const d = data(given);
    for (const key of ['positions', 'indices', 'normals', 'uvs', 'colors'] as const) {
      expect(d[key], key).toEqual(given[key]);
      expect(d[key], key).not.toBe(given[key]);
    }
  });

  it('says whether the normals were given (#220): script.lite keeps only those in its copy', () => {
    const given = readMeshData({ positions: TRIANGLE, normals: [1, 0, 0, 1, 0, 0, 1, 0, 0] });
    const computed = readMeshData({ positions: TRIANGLE });
    const undef = readMeshData({ positions: TRIANGLE, normals: undefined });
    expect('data' in given && given.normalsGiven).toBe(true);
    expect('data' in computed && computed.normalsGiven).toBe(false);
    expect('data' in undef && undef.normalsGiven).toBe(false);
  });

  it('keeps given normals as they are', () => {
    const normals = [0, 1, 0, 0, 2, 0, 1, 0, 0];
    expect(data({ positions: TRIANGLE, normals }).normals).toEqual(normals);
  });

  it('clamps colours to 0..1, RGB and RGBA', () => {
    expect(data({ positions: TRIANGLE, colors: [1.5, -0.5, 0.25, 0, 2, 1, -1, 0, 0.5] }).colors).toEqual([1, 0, 0.25, 0, 1, 1, 0, 0, 0.5]);
    expect(data({ positions: TRIANGLE, colors: [1, 0, 0, 1.2, 0, 1, 0, -3, 0, 0, 1, 0.5] }).colors).toEqual([1, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0.5]);
  });

  it('computes missing normals: the same as Three.js computeVertexNormals on #215 fan (area-weighted), within 1e-6', () => {
    closeTo(data({ positions: FAN_POSITIONS, indices: FAN_INDICES }).normals, threeNormals(FAN_POSITIONS, FAN_INDICES));
    closeTo(meshNormals(FAN_POSITIONS, FAN_INDICES), threeNormals(FAN_POSITIONS, FAN_INDICES));
  });

  it('gives unindexed data flat normals per face, as Three.js does', () => {
    // Two triangles with no shared vertex, facing +Z and +X.
    const positions = [...TRIANGLE, 0, 0, 0, 0, 10, 0, 0, 0, 10];
    const normals = data({ positions }).normals;
    closeTo(normals, [0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0]);
    closeTo(normals, threeNormals(positions));
  });

  it('gives a vertex whose faces are all degenerate the marker up (0, 0, 1), never NaN', () => {
    const line = [0, 0, 0, 5, 0, 0, 10, 0, 0];
    expect(data({ positions: line }).normals).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    // Vertex 3 belongs to no triangle.
    expect(data({ positions: [...TRIANGLE, 1, 1, 1], indices: [0, 1, 2] }).normals.slice(9)).toEqual([0, 0, 1]);
    // Huge finite positions overflow the cross product. readMeshData refuses them now (outside the 32-bit float range),
    // so meshNormals is given them directly.
    const huge = meshNormals([0, 0, 0, 1e200, 0, 0, 0, 1e200, 0]);
    expect(huge.every(Number.isFinite)).toBe(true);
  });
});

describe('meshDataFromJson', () => {
  it('reads a JSON text', () => {
    const r = meshDataFromJson(JSON.stringify({ positions: TRIANGLE, indices: [0, 1, 2] }));
    expect('data' in r && r.data.indices).toEqual([0, 1, 2]);
  });

  it('refuses invalid JSON, and what is not text, with a message, never a throw', () => {
    const p = (v: unknown) => {
      const r = meshDataFromJson(v);
      return 'problem' in r ? r.problem : 'accepted';
    };
    expect(p('{"positions": [0, 0,')).toBe('not valid JSON');
    expect(p('')).toBe('not valid JSON');
    expect(p(10)).toBe('must be text, not a number');
    expect(p(null)).toBe('must be text, not null');
    expect(p('[1]')).toBe('must be an object, not an array');
    expect(p('{"positions": "x"}')).toBe('positions: must be an array, not text');
    // JSON reads 1e39 as a double: refused as outside the 32-bit float range, as when given directly (#220).
    expect(p('{"positions": [0, 0, 0, 10, 0, 0, 0, 1e39, 0]}')).toBe('positions[7]: 1e+39 is outside the 32-bit float range');
    expect(p('{"positions": [0, 0, 0, 10, 0, 0, 0, 10, 0], "uvs": [0, 0, 1, 0, 0, -1e39]}')).toBe('uvs[5]: -1e+39 is outside the 32-bit float range');
  });

  it('refuses a text over 16 MiB (counted in characters) without parsing it', () => {
    const spy = vi.spyOn(JSON, 'parse');
    try {
      const r = meshDataFromJson(' '.repeat(MAX_MESH_JSON_LENGTH + 1));
      expect(r).toEqual({ problem: `text of ${MAX_MESH_JSON_LENGTH + 1} characters is more than the cap of 16 MiB (${MAX_MESH_JSON_LENGTH} characters)` });
      expect(spy).not.toHaveBeenCalled();
      // At the cap it is parsed (and here refused as JSON, being blanks only).
      expect(meshDataFromJson(' '.repeat(MAX_MESH_JSON_LENGTH))).toEqual({ problem: 'not valid JSON' });
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
    expect(MAX_MESH_JSON_LENGTH).toBe(16 * 1024 * 1024);
  });
});
