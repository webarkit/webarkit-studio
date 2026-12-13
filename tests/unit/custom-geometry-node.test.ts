// geometry.custom (#220), on a fake SceneHandle: a meshData input wins over the json param; an invalid value is reported
// on the node and the last good shape kept; every valid change rebuilds the geometry in place and gives a new value, so
// scene.mesh rests again; nothing a hostile value does throws out of the node.
import { describe, expect, it } from 'vitest';
import { customGeometry } from '../../src/runtime/nodes/custom-geometry';
import { NODE_CATALOG } from '../../src/nodes/catalog';
import { NODE_REGISTRY } from '../../src/runtime/registry';
import { resolveParams, type ParamValue } from '../../src/core/graph';
import { EMPTY_CUSTOM, type CustomSpec, type GeometrySpec } from '../../src/core/geometry';
import { meshDataFromJson } from '../../src/core/mesh-data';
import type { GeometryObject, SceneHandle } from '../../src/runtime/renderers/adapter';
import type { FrameInfo, GeometryValue, RuntimeContext } from '../../src/runtime/types';

const frame = { time: 0, delta: 16, frame: 1 } as FrameInfo;
const TRIANGLE = { positions: [0, 0, 0, 10, 0, 0, 0, 10, 0] };
const TALL = { positions: [0, 0, 0, 10, 0, 0, 0, 0, 30] };

function fakeScene() {
  const created: GeometrySpec[] = [];
  const set: GeometrySpec[] = [];
  const handle = { scene: null, native: 'geometry', kind: 'geometry' } as unknown as GeometryObject;
  const scene = {
    createGeometry: (spec: GeometrySpec) => (created.push(spec), handle),
    setGeometry: (h: GeometryObject, spec: GeometrySpec) => {
      expect(h).toBe(handle);
      set.push(spec);
    },
  } as unknown as SceneHandle;
  return { scene, created, set, handle };
}

function make(params: Record<string, ParamValue> = {}) {
  const reports: string[] = [];
  const logs: string[] = [];
  const ctx = { nodeId: 'c', report: (t: string) => void reports.push(t), log: (t: string) => void logs.push(t) } as unknown as RuntimeContext;
  const p = { ...resolveParams(NODE_CATALOG['geometry.custom'], params) };
  return { node: customGeometry(p, ctx), p, reports, logs };
}

const geometryOf = (out: unknown) => (out as { geometry: GeometryValue }).geometry;
const positionsOf = (v: GeometryValue) => (v.spec as CustomSpec).positions;

describe('geometry.custom (#220): catalog and registry', () => {
  it('is registered, with a scene input, a meshData input that sets the json param aside, and a live json param', () => {
    expect(NODE_REGISTRY['geometry.custom']).toBe(customGeometry);
    const def = NODE_CATALOG['geometry.custom'];
    expect(def).toMatchObject({ label: 'Custom Geometry', category: 'geometry', provider: 'core' });
    expect(def.inputs.scene).toMatchObject({ type: 'scene' });
    expect(def.inputs.scene.optional).toBeFalsy();
    expect(def.inputs.meshData).toMatchObject({ type: 'meshData', optional: true, overrides: ['json'] });
    expect(def.outputs).toEqual({ geometry: { type: 'geometry', label: 'Geometry' } });
    expect(def.params.json).toMatchObject({ kind: 'string', label: 'JSON', live: true });
  });

  it('its default json is one line, a valid shape, facing +Z (its normals are the marker’s up)', () => {
    const json = NODE_CATALOG['geometry.custom'].params.json.default as string;
    expect(json).not.toContain('\n');
    const read = meshDataFromJson(json);
    expect('data' in read).toBe(true);
    if (!('data' in read)) return;
    for (let i = 0; i < read.data.normals.length; i += 3) expect(read.data.normals.slice(i, i + 3)).toEqual([0, 0, 1]);
  });
});

describe('geometry.custom (#220): the runtime node', () => {
  it('draws the default json, and reports the vertices and triangles it drew', () => {
    const { scene, created } = fakeScene();
    const { node, reports } = make();
    const value = geometryOf(node.init!({ scene }));
    const read = meshDataFromJson(NODE_CATALOG['geometry.custom'].params.json.default);
    if (!('data' in read)) throw new Error('default json');
    expect(created).toHaveLength(1);
    expect(value.spec).toBe(created[0]);
    expect(positionsOf(value)).toEqual(read.data.positions);
    const n = read.data.positions.length / 3;
    const m = (read.data.indices?.length ?? n) / 3;
    expect(reports.at(-1)).toBe(`${n} vertices, ${m} triangles`);
    expect(value.bounds.min[2]).toBe(0);
  });

  it('a valid input overrides the json param', () => {
    const { scene } = fakeScene();
    const { node, reports } = make();
    const value = geometryOf(node.init!({ scene, meshData: TALL }));
    expect(positionsOf(value)).toEqual(TALL.positions);
    expect(value.bounds.max[2]).toBe(30);
    expect(reports.at(-1)).toBe('3 vertices, 1 triangles');
  });

  it('an invalid input at init falls back to the json param, and says so', () => {
    const { scene } = fakeScene();
    const { node, reports, logs } = make({ json: JSON.stringify(TALL) });
    const value = geometryOf(node.init!({ scene, meshData: { positions: [0, 0, 0, 1] } }));
    expect(positionsOf(value)).toEqual(TALL.positions);
    expect(reports.at(-1)).toBe('✗ input "meshData": positions: length 4 is not a multiple of 3; drawing the json param (3 vertices, 1 triangles)');
    expect(logs).toHaveLength(1);
  });

  it('with no valid data, outputs an empty geometry (EMPTY_CUSTOM) and reports the problem', () => {
    const { scene, created } = fakeScene();
    const { node, reports, logs } = make({ json: 'not json' });
    const value = geometryOf(node.init!({ scene }));
    expect(value.spec).toBe(EMPTY_CUSTOM);
    expect(created).toEqual([EMPTY_CUSTOM]);
    expect(value.bounds).toEqual({ min: [0, 0, 0], max: [0, 0, 0] });
    expect(reports.at(-1)).toBe('✗ param "json": not valid JSON; nothing drawn');
    expect(logs).toEqual(['✗ c: param "json": not valid JSON; nothing drawn']);
  });

  it('a later invalid input hands back to the json param (inputs override params), and a json change then rebuilds', () => {
    const { scene, set } = fakeScene();
    const { node, p, reports } = make({ json: JSON.stringify(TRIANGLE) });
    node.init!({ scene, meshData: TALL });
    const back = geometryOf(node.update!({ scene, meshData: { positions: 'x' } }, frame));
    expect(set).toHaveLength(1);
    expect(positionsOf(back)).toEqual(TRIANGLE.positions);
    expect(reports.at(-1)).toBe('✗ input "meshData": positions: must be an array, not text; drawing the json param (3 vertices, 1 triangles)');
    p.json = JSON.stringify(TALL);
    const next = geometryOf(node.onParamChange!('json', p.json));
    expect(set).toHaveLength(2);
    expect(positionsOf(next)).toEqual(TALL.positions);
  });

  it('a later invalid input with an invalid json too keeps the last good geometry, and logs the problem once', () => {
    const { scene, set } = fakeScene();
    const { node, reports, logs } = make({ json: 'not json' });
    const first = geometryOf(node.init!({ scene, meshData: TALL }));
    expect(node.update!({ scene, meshData: { positions: 'x' } }, frame)).toBeUndefined();
    expect(set).toEqual([]);
    expect(reports.at(-1)).toBe('✗ input "meshData": positions: must be an array, not text; param "json": not valid JSON; keeping the last shape');
    // A new object with the same problem: the same report, not logged again.
    node.update!({ scene, meshData: { positions: 'x' } }, frame);
    expect(logs).toHaveLength(1);
    // Back to valid, then the same problem again: still logged once (each distinct problem once).
    node.update!({ scene, meshData: TALL }, frame);
    node.update!({ scene, meshData: { positions: 'x' } }, frame);
    expect(reports.at(-1)).toMatch(/^✗ input "meshData": positions: must be an array/);
    expect(logs).toHaveLength(1);
    expect(first.spec).toEqual(expect.objectContaining({ positions: TALL.positions }));
  });

  it('a valid input change rebuilds the geometry in place and gives a new value; the same reference does nothing', () => {
    const { scene, set } = fakeScene();
    const { node, reports } = make();
    const input = { ...TRIANGLE };
    const first = geometryOf(node.init!({ scene, meshData: input }));
    expect(node.update!({ scene, meshData: input }, frame)).toBeUndefined();
    expect(set).toEqual([]);
    const next = geometryOf(node.update!({ scene, meshData: TALL }, frame));
    expect(set).toHaveLength(1);
    expect(next).not.toBe(first);
    expect(next.handle).toBe(first.handle);
    expect(next.spec).toBe(set[0]);
    expect(next.bounds.max[2]).toBe(30);
    expect(reports.at(-1)).toBe('3 vertices, 1 triangles');
  });

  it('a live json change calls setGeometry and gives a new value; an invalid one keeps the last shape', () => {
    const { scene, set } = fakeScene();
    const { node, p, reports } = make();
    const first = geometryOf(node.init!({ scene }));
    p.json = JSON.stringify(TALL);
    const next = geometryOf(node.onParamChange!('json', p.json));
    expect(set).toHaveLength(1);
    expect(next).not.toBe(first);
    expect(positionsOf(next)).toEqual(TALL.positions);
    p.json = '{"positions": [0, 0,';
    expect(node.onParamChange!('json', p.json)).toBeUndefined();
    expect(set).toHaveLength(1);
    expect(reports.at(-1)).toBe('✗ param "json": not valid JSON; keeping the last shape');
  });

  it('a live json change while a valid input is wired changes nothing: the input wins', () => {
    const { scene, set } = fakeScene();
    const { node, p } = make();
    node.init!({ scene, meshData: TALL });
    p.json = JSON.stringify(TRIANGLE);
    expect(node.onParamChange!('json', p.json)).toBeUndefined();
    expect(set).toEqual([]);
  });

  it('from empty, the first valid value rebuilds the geometry', () => {
    const { scene, set } = fakeScene();
    const { node, reports } = make({ json: '' });
    node.init!({ scene });
    const next = geometryOf(node.update!({ scene, meshData: TRIANGLE }, frame));
    expect(set).toHaveLength(1);
    expect(positionsOf(next)).toEqual(TRIANGLE.positions);
    expect(reports.at(-1)).toBe('3 vertices, 1 triangles');
  });

  it('an input that has no value any more lets the json param apply again; the json drawn already is not rebuilt', () => {
    const { scene, set } = fakeScene();
    const { node, reports } = make({ json: JSON.stringify(TRIANGLE) });
    node.init!({ scene, meshData: TALL });
    const back = geometryOf(node.update!({ scene }, frame));
    expect(set).toHaveLength(1);
    expect(positionsOf(back)).toEqual(TRIANGLE.positions);
    expect(reports.at(-1)).toBe('3 vertices, 1 triangles');
    // Drawn from the json already: an invalid input, then none again, rebuilds nothing.
    node.update!({ scene, meshData: { positions: [] } }, frame);
    expect(node.update!({ scene }, frame)).toBeUndefined();
    expect(set).toHaveLength(1);
    expect(reports.at(-1)).toBe('3 vertices, 1 triangles');
  });

  it("a live json edit while the wired input is invalid keeps the input's problem in the report, until the input is valid or gone", () => {
    const { scene } = fakeScene();
    const { node, p, reports } = make({ json: JSON.stringify(TRIANGLE) });
    // At init, then after a valid input: both ways in to an invalid input are kept.
    for (const start of ['init', 'update'] as const) {
      if (start === 'init') node.init!({ scene, meshData: { positions: [] } });
      else {
        p.json = JSON.stringify(TRIANGLE);
        node.onParamChange!('json', p.json);
        node.update!({ scene, meshData: TALL }, frame);
        node.update!({ scene, meshData: { positions: [1] } }, frame);
      }
      expect(reports.at(-1)).toMatch(/^✗ input "meshData": .*; drawing the json param/);
      p.json = JSON.stringify(TALL);
      expect(node.onParamChange!('json', p.json)).toBeDefined();
      expect(reports.at(-1), `after a json edit (${start})`).toMatch(/^✗ input "meshData": .*; drawing the json param/);
      p.json = '{';
      expect(node.onParamChange!('json', p.json)).toBeUndefined();
      expect(reports.at(-1), `after an invalid json edit (${start})`).toMatch(/^✗ input "meshData": .*; param "json": /);
    }
    // Unwired: the param alone, with no input problem left.
    node.update!({ scene }, frame);
    p.json = JSON.stringify(TRIANGLE);
    node.onParamChange!('json', p.json);
    expect(reports.at(-1)).toBe('3 vertices, 1 triangles');
  });

  it('a scene that refuses a valid input at init falls back to the json param before the empty geometry', () => {
    const { scene, created } = fakeScene();
    const refusing = {
      ...scene,
      createGeometry: (spec: GeometrySpec) => {
        if ((spec as CustomSpec).positions.length === 9) throw new Error('refused');
        return scene.createGeometry(spec);
      },
    } as unknown as SceneHandle;
    const { node, p, reports } = make();
    const value = geometryOf(node.init!({ scene: refusing, meshData: TALL }));
    expect(created).toHaveLength(1);
    expect(positionsOf(value)).toHaveLength(12);
    expect(reports.at(-1)).toBe('✗ input "meshData": refused; drawing the json param (4 vertices, 2 triangles)');
    // The json is what is drawn now: a json change rebuilds.
    p.json = JSON.stringify(TRIANGLE);
    expect(geometryOf(node.onParamChange!('json', p.json))).toBeDefined();
  });

  it('a scene that refuses a later valid input hands back to the json param, as at init, and a json edit then rebuilds', () => {
    const { scene, set } = fakeScene();
    // The scene accepts every shape but TALL (the only one with a z of 30).
    const refusing = {
      ...scene,
      setGeometry: (h: GeometryObject, spec: GeometrySpec) => {
        if ((spec as CustomSpec).positions.includes(30)) throw new Error('refused');
        scene.setGeometry(h, spec);
      },
    } as unknown as SceneHandle;
    const { node, p, reports } = make();
    node.init!({ scene: refusing, meshData: TRIANGLE });
    expect(reports.at(-1)).toBe('3 vertices, 1 triangles');
    // The replacement is refused: the json param (the default square) applies, as init does in the same case.
    const fallback = geometryOf(node.update!({ scene: refusing, meshData: TALL }, frame));
    expect(positionsOf(fallback)).toEqual([-20, -20, 0, 20, -20, 0, 20, 20, 0, -20, 20, 0]);
    expect(reports.at(-1)).toBe('✗ input "meshData": refused; drawing the json param (4 vertices, 2 triangles)');
    // The input is no longer in force: a json edit rebuilds, and the input's problem stays in the report.
    p.json = JSON.stringify(TRIANGLE);
    const edited = geometryOf(node.onParamChange!('json', p.json));
    expect(positionsOf(edited)).toEqual(TRIANGLE.positions);
    expect(edited).not.toBe(fallback);
    expect(set).toHaveLength(2);
    expect(reports.at(-1)).toBe('✗ input "meshData": refused; drawing the json param (3 vertices, 1 triangles)');
  });

  it('a scene that refuses the data is reported, never thrown: the empty geometry at init, the last one later', () => {
    const { scene, created, set } = fakeScene();
    const refusing = {
      ...scene,
      createGeometry: (spec: GeometrySpec) => {
        if ((spec as CustomSpec).positions.length) throw new Error('refused');
        return scene.createGeometry(spec);
      },
      setGeometry: () => {
        throw new Error('refused again');
      },
    } as unknown as SceneHandle;
    const { node, p, reports } = make();
    const first = geometryOf(node.init!({ scene: refusing }));
    expect(first.spec).toBe(EMPTY_CUSTOM);
    expect(created).toEqual([EMPTY_CUSTOM]);
    expect(reports.at(-1)).toBe('✗ refused; nothing drawn');
    // The input is refused, then the json param it hands back to, as at init.
    expect(node.update!({ scene: refusing, meshData: TALL }, frame)).toBeUndefined();
    expect(reports.at(-1)).toBe('✗ input "meshData": refused again; param "json": refused again; nothing drawn');
    p.json = JSON.stringify(TALL);
    expect(() => node.onParamChange!('json', p.json)).not.toThrow();
    expect(set).toEqual([]);
  });

  it('dispose drops the geometry: later changes do nothing', () => {
    const { scene, set } = fakeScene();
    const { node, p } = make();
    node.init!({ scene });
    node.dispose!();
    expect(node.update!({ scene, meshData: TALL }, frame)).toBeUndefined();
    p.json = JSON.stringify(TALL);
    expect(node.onParamChange!('json', p.json)).toBeUndefined();
    expect(set).toEqual([]);
  });

  it('never throws on hostile values: they are reported', () => {
    const revoked = Proxy.revocable({}, {});
    revoked.revoke();
    const hostile: unknown[] = [
      { positions: { toString: 1 } },
      { positions: [{ toString: () => 1 }, 0, 0, 0, 0, 0, 0, 0, 0] },
      revoked.proxy,
      { get positions() { throw new Error('boom'); } },
      Object.create(null),
      '__proto__',
    ];
    for (const value of hostile) {
      const { scene } = fakeScene();
      const { node, reports } = make({ json: '{"positions":{"toString":1}}' });
      expect(() => node.init!({ scene, meshData: value })).not.toThrow();
      expect(reports.at(-1)).toMatch(/^✗ /);
    }
    for (const json of ['{"positions":{"toString":1}}', '"__proto__"', '{"__proto__": {"positions": [0,0,0,1,0,0,0,1,0]}}', 'x'.repeat(16 * 1024 * 1024 + 1), 12]) {
      const { scene } = fakeScene();
      const { node, reports } = make({ json });
      expect(() => node.init!({ scene })).not.toThrow();
      expect(reports.at(-1)).toMatch(/^✗ param "json": /);
    }
  });
});
