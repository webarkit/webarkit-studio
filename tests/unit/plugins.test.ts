import { describe, expect, it, vi } from 'vitest';
import { CORE_NODES } from '../../src/nodes/catalog';
import { PLUGIN_API_VERSION, PluginValidationError, RESERVED_NAMESPACES, compareVersions, validatePlugin } from '../../src/core/plugins';
import type { AssetAction, PluginSocketType, StudioPlugin } from '../../src/plugin-api';

/** A valid plugin with one node on a socket of its own; `patch` breaks one thing. */
function plugin(patch: Partial<StudioPlugin> = {}): StudioPlugin {
  return {
    id: 'acme',
    version: '0.1.0',
    apiVersion: PLUGIN_API_VERSION,
    nodes: [
      {
        type: 'acme.tracker',
        label: 'Acme Tracker',
        category: 'tracking',
        provider: 'Acme',
        description: 'A test tracker.',
        inputs: { video: { type: 'video', label: 'Video' }, marker: { type: 'acme.marker', label: 'Marker' } },
        outputs: { markers: { type: 'trackingResult', label: 'Markers' } },
        params: {},
      },
    ],
    factories: { 'acme.tracker': () => ({}) },
    sockets: [{ id: 'acme.marker', label: 'Acme marker', color: '#123456' }],
    ...patch,
  };
}

const problemsOf = (p: StudioPlugin, installed: string[] = []) => {
  try {
    validatePlugin(p, { installed });
    return [];
  } catch (err) {
    expect(err).toBeInstanceOf(PluginValidationError);
    return (err as PluginValidationError).problems;
  }
};

describe('validatePlugin', () => {
  it('accepts a plugin whose nodes and sockets are prefixed with its id', () => {
    expect(problemsOf(plugin())).toEqual([]);
  });

  it('accepts ports on the vector2 and quaternion core sockets (#65)', () => {
    const [node] = plugin().nodes;
    const p = plugin({
      nodes: [{ ...node, inputs: { ...node.inputs, uv: { type: 'vector2', label: 'UV' } }, outputs: { ...node.outputs, rotation: { type: 'quaternion', label: 'Rotation' } } }],
    });
    expect(problemsOf(p)).toEqual([]);
  });

  it('names the plugin in the error message', () => {
    expect(() => validatePlugin(plugin({ version: 'one' }), { installed: [] })).toThrow(/plugin "acme"/);
  });

  it('rejects an id that is not a plain identifier', () => {
    expect(problemsOf(plugin({ id: 'acme.x' }))).toContainEqual(expect.stringMatching(/id "acme\.x"/));
  });

  it('rejects the reserved built-in namespaces', () => {
    for (const ns of ['source', 'tracking', 'three', 'math', 'webarkit']) {
      expect(RESERVED_NAMESPACES).toContain(ns);
      expect(problemsOf(plugin({ id: ns, nodes: [], factories: {}, sockets: [] }))).toContainEqual(expect.stringMatching(/reserved/));
    }
  });

  it('reserves every namespace of the core nodes', () => {
    for (const ns of new Set(CORE_NODES.map((d) => d.type.split('.')[0]))) expect(RESERVED_NAMESPACES).toContain(ns);
  });

  it('refuses a plugin named logic, action, page or ui', () => {
    for (const ns of ['logic', 'action', 'page', 'ui']) {
      expect(problemsOf(plugin({ id: ns, nodes: [], factories: {}, sockets: [] }))).toContainEqual(expect.stringMatching(/reserved/));
    }
  });

  it('refuses a plugin named helper (#216)', () => {
    expect(RESERVED_NAMESPACES).toContain('helper');
    expect(problemsOf(plugin({ id: 'helper', nodes: [], factories: {}, sockets: [] }))).toContainEqual(expect.stringMatching(/reserved/));
  });

  it('reports malformed node types and socket ids instead of crashing', () => {
    const p = plugin({ sockets: [{ id: 7 as unknown as PluginSocketType, label: 'M', color: '#fff' }] });
    p.nodes[0] = { ...p.nodes[0], type: undefined as unknown as string };
    const problems = problemsOf(p);
    expect(problems).toContainEqual(expect.stringMatching(/socket "7" must start with "acme\."/));
    expect(problems).toContainEqual(expect.stringMatching(/node type "undefined" must start with "acme\."/));
  });

  it('rejects a second plugin with the same id', () => {
    expect(problemsOf(plugin(), ['acme'])).toContainEqual(expect.stringMatching(/already loaded/));
  });

  it('rejects another plugin API version', () => {
    expect(problemsOf(plugin({ apiVersion: PLUGIN_API_VERSION + 1 }))).toContainEqual(expect.stringMatching(/API version/));
  });

  it('rejects a version that is not x.y.z', () => {
    expect(problemsOf(plugin({ version: 'latest' }))).toContainEqual(expect.stringMatching(/version "latest"/));
  });

  it('rejects node types without the id prefix', () => {
    const p = plugin();
    p.nodes[0] = { ...p.nodes[0], type: 'scene.tracker' };
    p.factories = { 'scene.tracker': () => ({}) };
    expect(problemsOf(p)).toContainEqual(expect.stringMatching(/node type "scene\.tracker" must start with "acme\."/));
  });

  it('requires one factory per node, and no factory without a node', () => {
    expect(problemsOf(plugin({ factories: {} }))).toContainEqual(expect.stringMatching(/no factory for "acme\.tracker"/));
    expect(problemsOf(plugin({ factories: { 'acme.tracker': () => ({}), 'acme.other': () => ({}) } }))).toContainEqual(
      expect.stringMatching(/factory "acme\.other" has no node definition/),
    );
  });

  it('rejects socket ids without the id prefix', () => {
    expect(problemsOf(plugin({ sockets: [{ id: 'marker' as PluginSocketType, label: 'M', color: '#fff' }] }))).toContainEqual(
      expect.stringMatching(/socket "marker" must start with "acme\."/),
    );
  });

  it('rejects ports on unknown socket types', () => {
    expect(problemsOf(plugin({ sockets: [] }))).toContainEqual(expect.stringMatching(/acme\.tracker: input "marker" has unknown socket type "acme\.marker"/));
  });

  it("checks an input's overrides (#133): params of its own node, and on inputs only", () => {
    const [node] = plugin().nodes;
    const withParam = { ...node, params: { gain: { kind: 'number' as const, label: 'Gain', default: 1 } } };
    const ok = plugin({ nodes: [{ ...withParam, inputs: { ...node.inputs, level: { type: 'number', label: 'Level', optional: true, overrides: ['gain'] } } }] });
    expect(problemsOf(ok)).toEqual([]);
    const unknown = plugin({ nodes: [{ ...withParam, inputs: { ...node.inputs, level: { type: 'number', label: 'Level', optional: true, overrides: ['__proto__'] } } }] });
    expect(problemsOf(unknown)).toContainEqual(expect.stringMatching(/acme\.tracker: input "level" overrides "__proto__", which is not one of its params/));
    const onOutput = plugin({ nodes: [{ ...withParam, outputs: { ...node.outputs, level: { type: 'number', label: 'Level', overrides: ['gain'] } } }] });
    expect(problemsOf(onOutput)).toContainEqual(expect.stringMatching(/acme\.tracker: output "level" has overrides/));
  });
});

describe('simulatedTrackers (#217)', () => {
  it('accepts a plugin without the field', () => {
    expect(problemsOf(plugin())).toEqual([]);
  });

  it('accepts an entry for one of its own node types', () => {
    expect(problemsOf(plugin({ simulatedTrackers: { 'acme.tracker': () => ({}) } }))).toEqual([]);
  });

  it('refuses a key that is not one of its node types, naming it', () => {
    const p = plugin({ simulatedTrackers: { 'acme.other': () => ({}) } });
    expect(problemsOf(p)).toContainEqual('simulated tracker "acme.other" has no node definition');
    expect(() => validatePlugin(p, { installed: [] })).toThrow(/acme\.other/);
  });

  it('refuses a value that is not a function, naming the type', () => {
    const p = plugin({ simulatedTrackers: { 'acme.tracker': 42 as never } });
    expect(problemsOf(p)).toContainEqual('simulated tracker for "acme.tracker" is not a function');
  });

  it.each([['a string', 'x'], ['an array', []], ['a number', 3], ['null', null]])('refuses %s with one problem and no per-key ones', (_label, value) => {
    const problems = problemsOf(plugin({ simulatedTrackers: value as never }));
    expect(problems.filter((p) => p.includes('simulated'))).toEqual(['simulatedTrackers must be an object']);
  });

  it('checks a non-enumerable entry too', () => {
    const sim: Record<string, unknown> = {};
    Object.defineProperty(sim, 'acme.tracker', { value: 42, enumerable: false });
    expect(problemsOf(plugin({ simulatedTrackers: sim as never }))).toContainEqual('simulated tracker for "acme.tracker" is not a function');
    const hidden: Record<string, unknown> = {};
    Object.defineProperty(hidden, 'acme.nothing', { value: () => ({}), enumerable: false });
    expect(problemsOf(plugin({ simulatedTrackers: hidden as never }))).toContainEqual('simulated tracker "acme.nothing" has no node definition');
  });

  it('refuses an accessor entry as not a function, without calling it', () => {
    const spy = vi.fn(() => () => ({}));
    const sim: Record<string, unknown> = {};
    Object.defineProperty(sim, 'acme.tracker', { get: spy, enumerable: true });
    expect(problemsOf(plugin({ simulatedTrackers: sim as never }))).toContainEqual('simulated tracker for "acme.tracker" is not a function');
    expect(spy).not.toHaveBeenCalled();
  });

  it('sees an own "__proto__" key', () => {
    const simulatedTrackers = JSON.parse('{"__proto__": 1}') as never;
    expect(problemsOf(plugin({ simulatedTrackers }))).toContainEqual('simulated tracker "__proto__" has no node definition');
  });
});

describe('compareVersions', () => {
  it('compares x.y.z numerically', () => {
    expect(compareVersions('0.10.0', '0.9.1')).toBeGreaterThan(0);
    expect(compareVersions('1.2.3', '1.2.3')).toBe(0);
    expect(compareVersions('0.1.0', '0.2.0')).toBeLessThan(0);
  });

  it('ignores a pre-release or build suffix', () => {
    expect(compareVersions('0.2.0-beta.1', '0.2.0')).toBe(0);
  });
});

describe('asset actions (#221)', () => {
  const action = (patch: Record<string, unknown> = {}) =>
    ({
      label: 'Make a marker…',
      kind: 'acmeMarker',
      extensions: ['jpg', 'png'],
      params: {
        dpi: { kind: 'number', label: 'dpi', default: 150, min: 1 },
        level: { kind: 'select', label: 'Level', default: '2', options: { Few: '0', Default: '2' } },
      },
      prepare: async () => ({}),
      run: async () => ({ files: {} }),
      ...patch,
    }) as unknown as AssetAction;
  const withActions = (assetActions: unknown) =>
    problemsOf(plugin({ assetKinds: [{ id: 'acmeMarker', label: 'Acme marker', extensions: ['mk1', 'mk2'] }], assetActions: assetActions as AssetAction[] }));

  it('accepts an action, with or without params and prepare', () => {
    expect(withActions([action()])).toEqual([]);
    expect(withActions([action({ params: undefined, prepare: undefined })])).toEqual([]);
    expect(withActions(undefined)).toEqual([]);
  });

  it('accepts a number with a min, a max and a step its default is on', () => {
    expect(withActions([action({ params: { size: { kind: 'number', label: 'Size', default: 0.7, min: 0.1, max: 1, step: 0.1 } } })])).toEqual([]);
  });

  it('may offer extensions of ordinary files: they filter its picker and claim nothing', () => {
    expect(withActions([action({ extensions: ['glb', 'mk1'] })])).toEqual([]);
  });

  it.each<[string, unknown, RegExp]>([
    ['a value that is not an array', {}, /assetActions must be an array/],
    ['an entry that is not an object', [null], /asset action 1 must be an object/],
    ['no label', [action({ label: ' ' })], /asset action 1 has no label/],
    ['a kind the plugin does not declare', [action({ kind: 'nope' })], /asset action "Make a marker…": "nope" is not one of the plugin's asset kinds/],
    ['a built-in kind', [action({ kind: 'model' })], /"model" is not one of the plugin's asset kinds/],
    ['no extension', [action({ extensions: [] })], /needs at least one extension/],
    ['an extension with a dot', [action({ extensions: ['.jpg'] })], /extension "\.jpg" must be lower-case letters and digits, without the dot/],
    ['an extension twice', [action({ extensions: ['jpg', 'jpg'] })], /extension "jpg" is listed twice/],
    ['no run', [action({ run: undefined })], /run must be a function/],
    ['a prepare that is not a function', [action({ prepare: {} })], /prepare must be a function/],
    ['params that are not an object', [action({ params: [] })], /params must be an object/],
    ['a param of another kind', [action({ params: { name: { kind: 'string', label: 'Name', default: '' } } })], /param "name" must be a number or a select/],
    ['a number whose default is not one', [action({ params: { dpi: { kind: 'number', label: 'dpi', default: '150' } } })], /param "dpi": the default must be a number/],
    ['a number whose default is out of its range', [action({ params: { dpi: { kind: 'number', label: 'dpi', default: 0, min: 1 } } })], /param "dpi": the default 0 is outside its range/],
    ['a min that is not a number', [action({ params: { dpi: { kind: 'number', label: 'dpi', default: 150, min: '1' } } })], /param "dpi": min must be a finite number/],
    ['a max that is not finite', [action({ params: { dpi: { kind: 'number', label: 'dpi', default: 150, max: Infinity } } })], /param "dpi": max must be a finite number/],
    ['a step that is not a number', [action({ params: { dpi: { kind: 'number', label: 'dpi', default: 150, step: 'any' } } })], /param "dpi": step must be a finite number/],
    ['a min above the max', [action({ params: { dpi: { kind: 'number', label: 'dpi', default: 150, min: 200, max: 100 } } })], /param "dpi": its min 200 is above its max 100/],
    ['a step of 0', [action({ params: { dpi: { kind: 'number', label: 'dpi', default: 150, step: 0 } } })], /param "dpi": step must be above 0/],
    ['a step below 0', [action({ params: { dpi: { kind: 'number', label: 'dpi', default: 150, step: -1 } } })], /param "dpi": step must be above 0/],
    ['a number whose default is off its step', [action({ params: { dpi: { kind: 'number', label: 'dpi', default: 150, min: 1, step: 100 } } })], /param "dpi": the default 150 is not on its step/],
    ['a select with an option that is no text', [action({ params: { level: { kind: 'select', label: 'Level', default: 2, options: { Few: 2 } } } })], /param "level": its options must be text/],
    ['a param with no label', [action({ params: { dpi: { kind: 'number', default: 1 } } })], /param "dpi" has no label/],
    ['a select whose default is no option', [action({ params: { level: { kind: 'select', label: 'Level', default: '9', options: { Few: '0' } } } })], /param "level": the default "9" is not one of its options/],
  ])('refuses %s', (_name, value, problem) => {
    expect(withActions(value)).toContainEqual(expect.stringMatching(problem));
  });
});
