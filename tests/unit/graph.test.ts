import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { GRAPH_VERSION, GraphValidationError, graphPlugins, resolveParams, topologicalOrder, validateGraph, type GraphDocument, type ParamValue } from '../../src/core/graph';
import { LOADED_PLUGINS } from '../../src/core/plugins';
import { NODE_CATALOG, type NodeDefinition } from '../../src/nodes/catalog';
import { effectiveDefinition } from '../../src/core/script';
import { CORE_SOCKET_TYPES, isSocketType, socketsCompatible } from '../../src/core/sockets';
import { graph, TEST_CATALOG } from '../helpers/fake-catalog';

const problems = (doc: unknown) => {
  try {
    validateGraph(doc, TEST_CATALOG);
    return [];
  } catch (err) {
    expect(err).toBeInstanceOf(GraphValidationError);
    return (err as GraphValidationError).problems;
  }
};

describe('validateGraph', () => {
  it('accepts a valid chain', () => {
    const doc = graph([['a', 'test.source'], ['b', 'test.pass']], [['a', 'value', 'b', 'value']]);
    expect(problems(doc)).toEqual([]);
  });

  it('rejects wrong format and version', () => {
    const doc = { ...graph([], []), format: 'other', version: 1 };
    expect(problems(doc)).toEqual(['format must be "webarkit-studio/graph"', 'unsupported version 1 (this studio reads version 6)']);
  });

  it('still accepts the format id of the WebAR-Studio prototype', () => {
    expect(problems({ ...graph([], []), format: 'webar-studio/graph' })).toEqual([]);
  });

  it('reports unknown node types and ports', () => {
    const doc = graph([['a', 'test.source'], ['x', 'nope.node'], ['b', 'test.pass']], [['a', 'missing', 'b', 'value']]);
    const p = problems(doc);
    expect(p).toContain('node x: unknown type "nope.node"');
    expect(p).toContain('edge e0: test.source has no output "missing"');
  });

  it('requires non-optional inputs', () => {
    const doc = graph([['b', 'test.pass']], []);
    expect(problems(doc)).toEqual(['node b (test.pass): required input "In" is not connected']);
  });

  it('allows a single connection on non-multiple inputs', () => {
    const doc = graph(
      [['a', 'test.source'], ['c', 'test.source'], ['b', 'test.pass']],
      [['a', 'value', 'b', 'value'], ['c', 'value', 'b', 'value']],
    );
    expect(problems(doc)).toContain('input b:value accepts a single connection');
  });

  it('allows several connections on multiple inputs', () => {
    const doc = graph(
      [['a', 'test.source'], ['c', 'test.source'], ['s', 'test.sink']],
      [['a', 'value', 's', 'values'], ['c', 'value', 's', 'values']],
    );
    expect(problems(doc)).toEqual([]);
  });

  it('checks vector3 and matrix4 param values: length and finite numbers', () => {
    const doc = graph([['t', 'test.transform']], []);
    expect(problems(doc)).toEqual([]); // defaults
    doc.nodes[0].params = { offset: [1, 2.5, -3], matrix: Array.from({ length: 16 }, (_, i) => i) };
    expect(problems(doc)).toEqual([]);
    doc.nodes[0].params = { offset: [1, 2], matrix: 'identity' };
    expect(problems(doc)).toEqual([
      'node t (test.transform): param "offset" must be 3 numbers',
      'node t (test.transform): param "matrix" must be 16 numbers',
    ]);
    doc.nodes[0].params = { offset: [1, Number.NaN, 3] };
    expect(problems(doc)).toEqual(['node t (test.transform): param "offset" must be 3 numbers']);
  });

  it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])('reports a type "%s" as unknown, not a throw', (type) => {
    const doc = graph([['x', type]], []);
    expect(problems(doc)).toEqual([`node x: unknown type "${type}"`]);
    expect(effectiveDefinition({ type }, TEST_CATALOG)).toBeUndefined();
  });

  it("checks a select param against its options' values", () => {
    const catalog = {
      ...TEST_CATALOG,
      'test.select': {
        ...TEST_CATALOG['test.source'],
        type: 'test.select',
        label: 'test.select',
        params: { kind: { kind: 'select' as const, label: 'Kind', default: 'a', options: { A: 'a', B: 'b' } } },
      },
    };
    const doc = graph([['s', 'test.select']], []);
    expect(() => validateGraph(doc, catalog)).not.toThrow(); // the default
    doc.nodes[0].params = { kind: 'b' };
    expect(() => validateGraph(doc, catalog)).not.toThrow();
    for (const bad of ['laser', 'A', '__proto__', 'toString', 1]) {
      doc.nodes[0].params = { kind: bad };
      let found: string[] = [];
      try {
        validateGraph(doc, catalog);
      } catch (err) {
        found = (err as GraphValidationError).problems;
      }
      expect(found).toEqual(['node s (test.select): param "kind" must be one of "a", "b"']);
    }
  });

  it("checks a plugin's select too: jsartoolkitNFT.controller's build", () => {
    const spec = NODE_CATALOG['jsartoolkitNFT.controller'].params.build;
    const values = spec.kind === 'select' ? Object.values(spec.options) : [];
    expect(values.length).toBeGreaterThan(1);
    const doc = graph([['c', 'jsartoolkitNFT.controller']], []);
    doc.plugins = [{ id: 'jsartoolkitNFT', version: LOADED_PLUGINS.jsartoolkitNFT }];
    const found = (build: ParamValue) => {
      doc.nodes[0].params = { build };
      try {
        validateGraph(doc, NODE_CATALOG, undefined, { unfinished: true });
        return [];
      } catch (err) {
        return (err as GraphValidationError).problems;
      }
    };
    for (const build of values) expect(found(build)).toEqual([]);
    expect(found('turbo')).toEqual([
      `node c (${NODE_CATALOG['jsartoolkitNFT.controller'].label}): param "build" must be one of ${values.map((v) => JSON.stringify(v)).join(', ')}`,
    ]);
  });

  it('refuses a scene.light of kind "laser" against the real catalog, naming the node and the param', () => {
    const doc = graph([['l', 'scene.light']], []);
    doc.nodes[0].params = { kind: 'laser' };
    let found: string[] = [];
    try {
      validateGraph(doc, NODE_CATALOG, undefined, { unfinished: true });
    } catch (err) {
      found = (err as GraphValidationError).problems;
    }
    expect(found.some((p) => p.startsWith('node l (Light): param "kind" must be one of'))).toBe(true);
  });

  it('detects cycles', () => {
    const doc = graph([['a', 'test.pass'], ['b', 'test.pass']], [['a', 'value', 'b', 'value'], ['b', 'value', 'a', 'value']]);
    expect(problems(doc)).toContain('graph contains a cycle');
  });

  it.each(readdirSync('public/graphs').filter((f) => f.endsWith('.json')))('demo graph %s is valid against the real catalog', (file) => {
    const doc = JSON.parse(readFileSync(`public/graphs/${file}`, 'utf8'));
    expect(doc.version).toBe(GRAPH_VERSION);
    expect(() => validateGraph(doc)).not.toThrow();
  });
});

describe('validateGraph: plugins (v5)', () => {
  const ACME = { ...TEST_CATALOG['test.source'], type: 'acme.source', provider: 'Acme' };
  const catalog = { ...TEST_CATALOG, 'acme.source': ACME };
  const withAcme = (plugins?: unknown) => ({ ...graph([['a', 'acme.source'], ['s', 'test.sink']], [['a', 'value', 's', 'values']]), plugins });
  const problemsWith = (doc: unknown, loaded: Record<string, string>) => {
    try {
      validateGraph(doc, catalog, loaded);
      return [];
    } catch (err) {
      return (err as GraphValidationError).problems;
    }
  };

  it('is version 6, and rejects version 4 documents', () => {
    expect(GRAPH_VERSION).toBe(6);
    expect(problems({ ...graph([], []), version: 4 })).toEqual(['unsupported version 4 (this studio reads version 6)']);
  });

  it('reports only the version of a document in another version, not what that version lacks', () => {
    // A v4 graph cannot list plugins: its plugin nodes are not errors of their own.
    expect(problemsWith({ ...withAcme(), version: 4 }, { acme: '0.1.0' })).toEqual(['unsupported version 4 (this studio reads version 6)']);
  });

  it('accepts a graph that lists the plugins of its nodes', () => {
    expect(problemsWith(withAcme([{ id: 'acme', version: '0.1.0' }]), { acme: '0.1.0' })).toEqual([]);
  });

  it('names a missing plugin and its version, instead of unknown node types or ports', () => {
    // Without the plugin, its nodes are not in the catalog either: no edge error for their ports.
    const doc = withAcme([{ id: 'acme', version: '0.2.0' }]);
    let problems: string[] = [];
    try {
      validateGraph(doc, TEST_CATALOG, {});
    } catch (err) {
      problems = (err as GraphValidationError).problems;
    }
    expect(problems).toEqual(['requires plugin acme ≥ 0.2.0, which is not loaded']);
  });

  it('reports a node without a type instead of crashing', () => {
    const doc = { ...graph([], []), nodes: [{ id: 'x', params: {} }] };
    expect(problems(doc)).toEqual(['node x: unknown type "undefined"']);
  });

  it('names a plugin older than the graph needs', () => {
    expect(problemsWith(withAcme([{ id: 'acme', version: '0.2.0' }]), { acme: '0.1.5' })).toEqual([
      'requires plugin acme ≥ 0.2.0, but version 0.1.5 is loaded',
    ]);
  });

  it('requires the plugins of its nodes to be listed', () => {
    expect(problemsWith(withAcme(), { acme: '0.1.0' })).toEqual([`node a: type "acme.source" is from plugin acme, which the graph's plugins do not list`]);
  });

  it('checks the shape of the plugins list', () => {
    expect(problemsWith(withAcme({ acme: '0.1.0' }), { acme: '0.1.0' })).toContain('plugins must be an array of { id, version }');
    expect(problemsWith(withAcme([{ id: 'acme', version: 'any' }]), { acme: '0.1.0' })).toContain('plugins: acme needs a version x.y.z');
    expect(problemsWith(withAcme([{ id: 'acme', version: '1.2.3abc' }]), { acme: '0.1.0' })).toContain('plugins: acme needs a version x.y.z');
  });

  it('graphPlugins lists the loaded plugins the nodes use, at the loaded version', () => {
    expect(graphPlugins(withAcme().nodes, { acme: '0.3.1', other: '1.0.0' })).toEqual([{ id: 'acme', version: '0.3.1' }]);
    expect(graphPlugins(graph([['s', 'test.source']], []).nodes, { acme: '0.3.1' })).toEqual([]);
  });
});

describe('topologicalOrder', () => {
  it('puts sources before consumers', () => {
    const doc = graph(
      [['sink', 'test.sink'], ['b', 'test.pass'], ['a', 'test.source']],
      [['a', 'value', 'b', 'value'], ['b', 'value', 'sink', 'values']],
    );
    expect(topologicalOrder(doc).map((n) => n.id)).toEqual(['a', 'b', 'sink']);
  });
});

describe('resolveParams', () => {
  it('fills defaults and keeps explicit values', () => {
    const def = NODE_CATALOG['scene.mesh'];
    const params = resolveParams(def, { spin: true });
    expect(params).toEqual({ color: '#ff0055', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], rest: true, spin: true, castShadow: false, receiveShadow: false });
  });

  it('copies array values, so a node changing one never changes the default or the document', () => {
    const def = TEST_CATALOG['test.transform'];
    const offset = [1, 2, 3];
    const params = resolveParams(def, { offset });
    (params.offset as number[])[0] = 99;
    (params.matrix as number[])[0] = 99;
    expect(offset).toEqual([1, 2, 3]);
    expect((def.params.matrix.default as number[])[0]).toBe(1);
  });
});

describe('validateGraph: geometry.custom json (#220)', () => {
  const TRIANGLE_JSON = JSON.stringify({ positions: [0, 0, 0, 10, 0, 0, 0, 10, 0] });
  // geometry.custom is in NODE_CATALOG (#220), but its required scene input would need a scene node in every case: the
  // rule is keyed on its type, so this stub without that input stands in, beside test.mesh, a meshData source.
  const catalog: Record<string, NodeDefinition> = {
    ...TEST_CATALOG,
    'test.mesh': { ...TEST_CATALOG['test.source'], type: 'test.mesh', params: {}, outputs: { shape: { type: 'meshData', label: 'Shape' } } },
    'geometry.custom': {
      type: 'geometry.custom',
      label: 'Custom Geometry',
      category: 'scene',
      provider: 'core',
      description: '',
      inputs: { meshData: { type: 'meshData', label: 'Mesh Data', optional: true } },
      outputs: { geometry: { type: 'geometry', label: 'Geometry' } },
      params: { json: { kind: 'string', label: 'JSON', default: TRIANGLE_JSON } },
    },
  };
  const found = (doc: GraphDocument, unfinished = false) => {
    try {
      validateGraph(doc, catalog, undefined, { unfinished });
      return [];
    } catch (err) {
      return (err as GraphValidationError).problems;
    }
  };
  const custom = (json?: ParamValue, wired = false) => {
    const doc = wired ? graph([['m', 'test.mesh'], ['c', 'geometry.custom']], [['m', 'shape', 'c', 'meshData']]) : graph([['c', 'geometry.custom']], []);
    if (json !== undefined) doc.nodes[doc.nodes.length - 1].params = { json };
    return doc;
  };

  it('refuses a malformed json when the meshData input is not wired, naming the node, the param and the problem', () => {
    expect(found(custom('{"positions": [0, 0, 0, 1]}'))).toEqual(['node c (Custom Geometry): param "json": positions: length 4 is not a multiple of 3']);
    expect(found(custom('{"positions": [0, 0,'))).toEqual([expect.stringMatching(/^node c \(Custom Geometry\): param "json": not valid JSON/)]);
    expect(found(custom(12))).toEqual(['node c (Custom Geometry): param "json": must be text, not a number']);
  });

  it('accepts a valid json, and reads the default when the param is absent', () => {
    expect(found(custom(TRIANGLE_JSON))).toEqual([]);
    expect(found(custom())).toEqual([]);
  });

  it('accepts a malformed json while the meshData input is wired: the input wins', () => {
    expect(found(custom('not json', true))).toEqual([]);
  });

  it('skips the check for an unfinished graph', () => {
    expect(found(custom('not json'), true)).toEqual([]);
  });

  it('with the real catalog: a fresh node (default json) on a scene validates; a malformed json is refused unwired, accepted wired', () => {
    const doc = (json?: string, wired = false): GraphDocument => {
      const d = graph(
        [['r', 'three.renderer'], ['s', 'scene.scene'], ['k', 'script.lite'], ['c', 'geometry.custom'], ['m', 'scene.mesh']],
        [
          ['r', 'renderer', 's', 'renderer'],
          ['s', 'scene', 'c', 'scene'],
          ['s', 'scene', 'm', 'scene'],
          ['c', 'geometry', 'm', 'geometry'],
          ...(wired ? [['k', 'shape', 'c', 'meshData'] as [string, string, string, string]] : []),
        ],
      );
      d.nodes[2].params = { script: '/*\nout shape meshData\n*/\n' };
      if (json !== undefined) d.nodes[3].params = { json };
      return d;
    };
    const real = (d: GraphDocument) => {
      try {
        validateGraph(d);
        return [];
      } catch (err) {
        return (err as GraphValidationError).problems;
      }
    };
    expect(real(doc())).toEqual([]);
    expect(real(doc('{"positions": [0, 0, 0, 1]}'))).toEqual(['node c (Custom Geometry): param "json": positions: length 4 is not a multiple of 3']);
    expect(real(doc('{"positions": [0, 0, 0, 1]}', true))).toEqual([]);
  });
});

describe('socketsCompatible', () => {
  it('has meshData (#220), which connects to meshData and to "any" only', () => {
    expect(isSocketType('meshData')).toBe(true);
    expect(CORE_SOCKET_TYPES.meshData).toMatchObject({ label: 'Mesh Data' });
    const others = Object.entries(CORE_SOCKET_TYPES).filter(([t]) => t !== 'meshData');
    expect(others.map(([, s]) => s.color)).not.toContain(CORE_SOCKET_TYPES.meshData.color);
    for (const [t] of others) {
      expect(socketsCompatible('meshData', t as keyof typeof CORE_SOCKET_TYPES), `meshData → ${t}`).toBe(t === 'any');
      expect(socketsCompatible(t as keyof typeof CORE_SOCKET_TYPES, 'meshData'), `${t} → meshData`).toBe(false);
    }
    expect(socketsCompatible('meshData', 'meshData')).toBe(true);
  });

  it('matches equal types and anything into "any"', () => {
    expect(socketsCompatible('pose', 'pose')).toBe(true);
    expect(socketsCompatible('pose', 'any')).toBe(true);
    expect(socketsCompatible('pose', 'markerInfo')).toBe(false);
    expect(socketsCompatible('any', 'pose')).toBe(false);
  });

  it('has vector2 and quaternion, which connect to themselves and to "any" only (#65)', () => {
    expect(CORE_SOCKET_TYPES.vector2).toMatchObject({ label: expect.stringMatching(/x, y/) });
    expect(CORE_SOCKET_TYPES.quaternion).toMatchObject({ label: expect.stringMatching(/x, y, z, w/) });
    for (const t of ['vector2', 'quaternion'] as const) {
      expect(isSocketType(t)).toBe(true);
      expect(socketsCompatible(t, t)).toBe(true);
      expect(socketsCompatible(t, 'any')).toBe(true);
    }
    expect(socketsCompatible('vector2', 'vector3')).toBe(false);
    expect(socketsCompatible('quaternion', 'color')).toBe(false);
  });
});

describe('catalog', () => {
  it('an input that overrides a param (same name) is optional and has the socket type of the param kind', () => {
    const socketOf = { number: 'number', vector3: 'vector3', color: 'color' } as Record<string, string>;
    for (const def of Object.values(NODE_CATALOG)) {
      for (const [key, input] of Object.entries(def.inputs)) {
        const param = def.params[key];
        if (!param) continue;
        expect([input.type, input.optional], `${def.type}.${key}`).toEqual([socketOf[param.kind], true]);
      }
    }
  });

  it('reserves the webarkit.* namespace', () => {
    expect(Object.keys(NODE_CATALOG).filter((t) => t.startsWith('webarkit.'))).toEqual([]);
  });

  it('every input/output uses a known socket type and every param default matches its kind', () => {
    for (const def of Object.values(NODE_CATALOG)) {
      for (const port of [...Object.values(def.inputs), ...Object.values(def.outputs)]) {
        expect(port.type, `${def.type}.${port.label}`).toBeTypeOf('string');
      }
      for (const [key, spec] of Object.entries(def.params)) {
        if (spec.kind === 'vector3' || spec.kind === 'matrix4') {
          expect(spec.default, `${def.type}.${key}`).toHaveLength(spec.kind === 'vector3' ? 3 : 16);
          continue;
        }
        const expected = spec.kind === 'number' ? 'number' : spec.kind === 'boolean' ? 'boolean' : 'string';
        expect(typeof spec.default, `${def.type}.${key}`).toBe(expected);
        if (spec.kind === 'select') expect(Object.values(spec.options), `${def.type}.${key}`).toContain(spec.default);
      }
    }
  });

  it('camera-free sources plug in where the camera does, and their files are exported', () => {
    for (const type of ['source.image', 'source.videoFile']) {
      const def = NODE_CATALOG[type];
      expect(def.outputs, type).toEqual(NODE_CATALOG['source.camera'].outputs);
      expect(def.params.url, type).toMatchObject({ kind: 'string', asset: 'file' });
    }
    expect(NODE_CATALOG['source.videoFile'].params.loop).toMatchObject({ kind: 'boolean', default: true, live: true });
  });
});

describe('one parent per scene object (#136)', () => {
  // Parents are known by their input's definition (a sceneObject input that takes several links), never by a node's or
  // a port's name: a plugin's container is a parent too. A single sceneObject input (a target) is not a parent.
  const node = (type: string, inputs: NodeDefinition['inputs'], outputs: NodeDefinition['outputs'] = {}): NodeDefinition => ({
    type,
    label: type,
    category: 'scene',
    provider: 'test',
    description: '',
    inputs,
    outputs,
    params: {},
  });
  const catalog: Record<string, NodeDefinition> = {
    'test.object': node('test.object', {}, { object: { type: 'sceneObject', label: 'Object' } }),
    'test.box': node('test.box', { contents: { type: 'sceneObject', label: 'Contents', multiple: true, optional: true } }, { object: { type: 'sceneObject', label: 'Box' } }),
    'test.view': node('test.view', { things: { type: 'sceneObject', label: 'Things', multiple: true, optional: true } }),
    'test.toggle': node('test.toggle', { target: { type: 'sceneObject', label: 'Target' } }),
  };
  const check = (doc: GraphDocument, unfinished = false) => () => validateGraph(doc, catalog, {}, { unfinished });

  it('one parent, and any number of single targets, is valid', () => {
    const doc = graph(
      [['o', 'test.object'], ['b', 'test.box'], ['v', 'test.view'], ['t1', 'test.toggle'], ['t2', 'test.toggle']],
      [['o', 'object', 'b', 'contents'], ['b', 'object', 'v', 'things'], ['o', 'object', 't1', 'target'], ['o', 'object', 't2', 'target']],
    );
    expect(check(doc)).not.toThrow();
  });

  it('an object wired into two parents is refused, naming the object and both parents', () => {
    const doc = graph([['o', 'test.object'], ['b', 'test.box'], ['v', 'test.view']], [['o', 'object', 'b', 'contents'], ['o', 'object', 'v', 'things']]);
    expect(check(doc)).toThrow(/node o \(test\.object\): its Object is wired into more than one parent \(b\.contents, v\.things\): an object has one parent/);
  });

  it('the same object wired twice into the same parent input is refused too', () => {
    const doc = graph([['o', 'test.object'], ['b', 'test.box']], [['o', 'object', 'b', 'contents'], ['o', 'object', 'b', 'contents']]);
    expect(check(doc)).toThrow(/node o \(test\.object\): its Object is wired into more than one parent \(b\.contents, b\.contents\)/);
  });

  it('a work in progress (an autosave, a file on Import) still opens; Run stays strict', () => {
    const doc = graph([['o', 'test.object'], ['b', 'test.box'], ['v', 'test.view']], [['o', 'object', 'b', 'contents'], ['o', 'object', 'v', 'things']]);
    expect(check(doc, true)).not.toThrow();
    expect(check(doc)).toThrow(GraphValidationError);
  });

  // Node ids are free strings and a port name may hold ':' (a script's header, a plugin): a key that joins them with ':'
  // makes node "a:b" port "object" and node "a" port "b:object" the same output (Qodo on #168), and the same for inputs.
  const colliding: Record<string, NodeDefinition> = {
    ...catalog,
    'test.odd': node('test.odd', { 'b:target': { type: 'sceneObject', label: 'Odd target', optional: true } }, { 'b:object': { type: 'sceneObject', label: 'Odd object' } }),
  };

  it('two outputs whose node and port join to the same text are two objects, each with its own parent', () => {
    const doc = graph(
      [['a:b', 'test.object'], ['a', 'test.odd'], ['p1', 'test.box'], ['p2', 'test.box']],
      [['a:b', 'object', 'p1', 'contents'], ['a', 'b:object', 'p2', 'contents']],
    );
    expect(() => validateGraph(doc, colliding, {})).not.toThrow();
  });

  it('two single inputs whose node and port join to the same text take one link each', () => {
    const doc = graph(
      [['o1', 'test.object'], ['o2', 'test.object'], ['a:b', 'test.toggle'], ['a', 'test.odd']],
      [['o1', 'object', 'a:b', 'target'], ['o2', 'object', 'a', 'b:target']],
    );
    expect(() => validateGraph(doc, colliding, {})).not.toThrow();
  });

  // Every demo graph holds: "demo graph … is valid against the real catalog" above runs the strict check on each.
});

describe('one fog per scene (#219)', () => {
  // The rule reads the core type scene.fog: no field on NodeDefinition (the plugin API exports it).
  const def = (type: string, label: string, inputs: NodeDefinition['inputs'], outputs: NodeDefinition['outputs'] = {}): NodeDefinition => ({
    type,
    label,
    category: 'scene',
    provider: 'test',
    description: '',
    inputs,
    outputs,
    params: {},
  });
  const catalog: Record<string, NodeDefinition> = {
    ...NODE_CATALOG,
    'test.scene': def('test.scene', 'Scene', {}, { scene: { type: 'scene', label: 'Scene' } }),
    'scene.fog': def('scene.fog', 'Fog', { scene: { type: 'scene', label: 'Scene' } }),
  };
  const check = (doc: GraphDocument, unfinished = false) => () => validateGraph(doc, catalog, {}, { unfinished });
  const problemsOf = (doc: GraphDocument): string[] => {
    try {
      check(doc)();
    } catch (err) {
      return (err as GraphValidationError).problems;
    }
    return [];
  };

  it('two fogs on one scene are refused, the message naming both', () => {
    const doc = graph([['s1', 'test.scene'], ['f1', 'scene.fog'], ['f2', 'scene.fog']], [['s1', 'scene', 'f1', 'scene'], ['s1', 'scene', 'f2', 'scene']]);
    expect(check(doc)).toThrow(/node f2 \(Fog\): its scene \(s1\.scene\) already has a fog \(f1\): one fog per scene/);
  });

  it('three fogs give one problem per extra fog', () => {
    const doc = graph(
      [['s1', 'test.scene'], ['f1', 'scene.fog'], ['f2', 'scene.fog'], ['f3', 'scene.fog']],
      [['s1', 'scene', 'f1', 'scene'], ['s1', 'scene', 'f2', 'scene'], ['s1', 'scene', 'f3', 'scene']],
    );
    expect(problemsOf(doc)).toEqual([
      'node f2 (Fog): its scene (s1.scene) already has a fog (f1): one fog per scene',
      'node f3 (Fog): its scene (s1.scene) already has a fog (f1): one fog per scene',
    ]);
  });

  it('one fog on each of two scenes is accepted', () => {
    const doc = graph([['s1', 'test.scene'], ['s2', 'test.scene'], ['f1', 'scene.fog'], ['f2', 'scene.fog']], [['s1', 'scene', 'f1', 'scene'], ['s2', 'scene', 'f2', 'scene']]);
    expect(check(doc)).not.toThrow();
  });

  it('a second fog inside a macro is refused under its flat id', () => {
    const doc: GraphDocument = {
      ...graph([['s1', 'test.scene'], ['f1', 'scene.fog'], ['m', 'macro']], [['s1', 'scene', 'f1', 'scene'], ['s1', 'scene', 'm', 'scene']]),
      macros: {
        haze: {
          name: 'Haze',
          nodes: [{ id: 'f', type: 'scene.fog', params: {} }],
          edges: [],
          inputs: { scene: { node: 'f', port: 'scene' } },
        },
      },
    };
    doc.nodes[2].params = { definition: 'haze' };
    expect(check(doc)).toThrow(/node m\/f \(Fog\): its scene \(s1\.scene\) already has a fog \(f1\): one fog per scene/);
  });

  it('a work in progress (an autosave, a file on Import) still opens; Run stays strict', () => {
    const doc = graph([['s1', 'test.scene'], ['f1', 'scene.fog'], ['f2', 'scene.fog']], [['s1', 'scene', 'f1', 'scene'], ['s1', 'scene', 'f2', 'scene']]);
    expect(check(doc, true)).not.toThrow();
    expect(check(doc)).toThrow(GraphValidationError);
  });

  it('a fog with no scene wired is not a second fog', () => {
    const doc = graph([['s1', 'test.scene'], ['f1', 'scene.fog'], ['f2', 'scene.fog']], [['s1', 'scene', 'f1', 'scene']]);
    // f2's required scene input is unconnected: that is the only problem.
    expect(problemsOf(doc)).toEqual(['node f2 (Fog): required input "Scene" is not connected']);
  });
});

describe('catalog and registry (#140)', () => {
  it('hold the same core types, but for macro, which is flattened before it runs and has no factory', async () => {
    const { NODE_REGISTRY } = await import('../../src/runtime/registry');
    const catalog = Object.keys(NODE_CATALOG).filter((t) => t !== 'macro').sort();
    expect(Object.keys(NODE_REGISTRY).sort()).toEqual(catalog);
    expect(Object.hasOwn(NODE_REGISTRY, 'macro')).toBe(false);
  });
});
