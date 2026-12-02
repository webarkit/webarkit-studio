import { describe, expect, it } from 'vitest';
import * as palette from '../../src/app/palette';
import { groupOpenByDefault, readGroupState, searchVisibility, writeGroupState } from '../../src/app/palette';
import { NODE_CATALOG, type NodeCategory, type NodeDefinition } from '../../src/nodes/catalog';
import { CATEGORY_ORDER } from '../../src/editor/node-search';

describe('palette group state (#180)', () => {
  it('reads nothing usable as an empty state', () => {
    for (const raw of [null, '{', '[]', 'null', '5', '"math"', '[true]']) expect(readGroupState(raw).size).toBe(0);
  });

  it('keeps only own keys with a boolean value, __proto__ included as a plain name', () => {
    const state = readGroupState('{"math":true,"color":"yes","logic":false,"__proto__":false}');
    expect(state.get('math')).toBe(true);
    expect(state.has('color')).toBe(false);
    expect(state.get('logic')).toBe(false);
    expect(state.get('__proto__')).toBe(false);
    expect(state.size).toBe(3);
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).math).toBeUndefined();
  });

  it('opens every group but math by default', () => {
    expect(groupOpenByDefault('math')).toBe(false);
    expect(groupOpenByDefault('color')).toBe(true);
    expect(groupOpenByDefault('macros')).toBe(true);
  });

  it('round-trips what it writes', () => {
    const state = readGroupState(writeGroupState(new Map([['math', true], ['scene', false]])));
    expect([...state]).toEqual([['math', true], ['scene', false]]);
  });

  it('writes only the keys it is told to keep', () => {
    const state = new Map([['math', true], ['__proto__', false], ['acme', true]]);
    expect(JSON.parse(writeGroupState(state, new Set(['math', 'color'])))).toEqual({ math: true });
  });

  it('writes a __proto__ key as data', () => {
    const state = readGroupState(writeGroupState(new Map([['__proto__', true]])));
    expect(state.get('__proto__')).toBe(true);
  });
});

interface Group {
  category: NodeCategory;
  loose: NodeDefinition[];
  subgroups: { label: string; key: string; defs: NodeDefinition[] }[];
}
/** Read inside each test: before #197 the export does not exist, and the tests above must still run. */
const paletteGroups = (defs: NodeDefinition[]): Group[] => {
  const fn = (palette as unknown as { paletteGroups?: (defs: NodeDefinition[]) => Group[] }).paletteGroups;
  expect(fn, 'paletteGroups is exported from src/app/palette.ts').toBeTypeOf('function');
  return fn!(defs);
};
const core = Object.values(NODE_CATALOG);
const groupOf = (groups: Group[], category: NodeCategory) => groups.find((g) => g.category === category);
/** A plugin's node, with no subcategory. */
const pluginNode = (category: NodeCategory): NodeDefinition => ({
  type: `acme.${category}Thing`,
  label: `Acme ${category}`,
  category,
  provider: 'Acme',
  description: 'A plugin node.',
  inputs: {},
  outputs: {},
  params: {},
});
const MATH_TABLE: [string, string[]][] = [
  ['Values and time', ['Number', 'Time', 'Expression']],
  [
    'Arithmetic',
    ['Add', 'Subtract', 'Multiply', 'Divide', 'Negate', 'Absolute', 'Minimum', 'Maximum', 'Modulo', 'Round', 'Floor', 'Ceiling', 'Clamp', 'Lerp', 'Remap'],
  ],
  [
    'Powers and trigonometry',
    ['Sine', 'Cosine', 'Tangent', 'Atan2', 'Power', 'Square Root', 'Logarithm', 'Exponential', 'Degrees to Radians', 'Radians to Degrees'],
  ],
  ['Vectors', ['Vector3', 'Split Vector3', 'Vector2', 'Split Vector2', 'Add Vector3', 'Scale Vector3', 'Length', 'Normalize', 'Dot Product', 'Cross Product', 'Distance']],
  ['Matrices', ['Matrix4', 'Decompose Matrix4', 'Matrix from Pose', 'Multiply Matrices', 'Invert Matrix', 'Transform Point']],
];

describe('palette groups and subgroups (#197)', () => {
  it('gives the addable nodes by group, in CATEGORY_ORDER, with no empty group and no macro (#197)', () => {
    const groups = paletteGroups(core);
    const categories = groups.map((g) => g.category);
    expect(categories).toEqual(CATEGORY_ORDER.filter((c) => c !== 'macro' && core.some((d) => d.category === c)));
    expect(categories).toContain('ui');
    expect(categories).toContain('script');
    const listed = groups.flatMap((g) => [...g.loose, ...g.subgroups.flatMap((s) => s.defs)]).map((d) => d.type);
    expect(listed.sort()).toEqual(core.filter((d) => d.type !== 'macro').map((d) => d.type).sort());
  });

  it("math has no loose node and the issue's five subgroups, in its order, keyed math/<label> (#197)", () => {
    const math = groupOf(paletteGroups(core), 'math')!;
    expect(math.loose).toEqual([]);
    expect(math.subgroups.map((s) => s.label)).toEqual(MATH_TABLE.map(([label]) => label));
    expect(math.subgroups.map((s) => s.key)).toEqual(MATH_TABLE.map(([label]) => `math/${label}`));
    for (const [i, [label, labels]] of MATH_TABLE.entries()) {
      // Inside a subgroup the nodes keep catalog order: compared as sets.
      expect(math.subgroups[i].defs.map((d) => d.label).sort(), label).toEqual([...labels].sort());
    }
  });

  it('a plugin node in scene with no subcategory is loose, after the core ones, and scene has no subgroups (#197)', () => {
    const acme = pluginNode('scene');
    const scene = groupOf(paletteGroups([...core, acme]), 'scene')!;
    expect(scene.subgroups).toEqual([]);
    expect(scene.loose.at(-1)).toBe(acme);
    expect(scene.loose.slice(0, -1).map((d) => d.type)).toEqual(core.filter((d) => d.category === 'scene').map((d) => d.type));
  });

  it("a plugin node in math with no subcategory is math's only loose node (#197)", () => {
    const acme = pluginNode('math');
    const math = groupOf(paletteGroups([...core, acme]), 'math')!;
    expect(math.loose).toEqual([acme]);
    expect(math.subgroups).toHaveLength(5);
  });
});

describe('palette state of a subgroup (#197)', () => {
  // Pins: readGroupState() already reads these as #197 needs, and must keep doing so.
  it('reads a v0.4.1 state as it is (#197)', () => {
    expect([...readGroupState('{"math":true,"color":false}')]).toEqual([['math', true], ['color', false]]);
  });

  it('ignores a subgroup key whose value is not a boolean (#197)', () => {
    expect(readGroupState('{"math/Arithmetic":"yes"}').size).toBe(0);
  });
});

describe('palette subgroups: the review focus (#197)', () => {
  it('a plugin node with a subcategory in a category the core has none in makes a subgroup of its own (#197)', () => {
    const acme = { ...pluginNode('scene'), subcategory: 'Acme tools' };
    const scene = groupOf(paletteGroups([...core, acme]), 'scene')!;
    expect(scene.subgroups).toEqual([{ label: 'Acme tools', key: 'scene/Acme tools', defs: [acme] }]);
    // The core's scene nodes stay loose, and the subgroup's state is its own key, beside the group's.
    expect(scene.loose.map((d) => d.type)).toEqual(core.filter((d) => d.category === 'scene').map((d) => d.type));
    expect(groupOpenByDefault('scene/Acme tools')).toBe(false);
    expect(groupOpenByDefault('scene')).toBe(true);
    const keep = new Set(['scene', 'scene/Acme tools']);
    const state = readGroupState(writeGroupState(new Map([['scene', true], ['scene/Acme tools', true], ['scene/Gone', false]]), keep));
    expect([...state]).toEqual([['scene', true], ['scene/Acme tools', true]]);
  });

  it('a plugin subgroup in math follows the core ones (#197)', () => {
    const acme = { ...pluginNode('math'), subcategory: 'Acme' };
    const math = groupOf(paletteGroups([acme, ...core]), 'math')!;
    expect(math.subgroups.map((s) => s.label)).toEqual([...MATH_TABLE.map(([label]) => label), 'Acme']);
  });

  it('plugin subgroups in a category with no core subgroups keep their order of first appearance, not the alphabet (#197)', () => {
    const zeta = { ...pluginNode('scene'), type: 'acme.zeta', subcategory: 'Zeta' };
    const alpha = { ...pluginNode('scene'), type: 'acme.alpha', subcategory: 'Alpha' };
    const zeta2 = { ...pluginNode('scene'), type: 'acme.zeta2', subcategory: 'Zeta' };
    const scene = groupOf(paletteGroups([...core, zeta, alpha, zeta2]), 'scene')!;
    expect(scene.subgroups.map((s) => s.label)).toEqual(['Zeta', 'Alpha']);
    expect(scene.subgroups[0].defs).toEqual([zeta, zeta2]);
  });

  it('a subcategory of "__proto__" or "constructor" is a normal subgroup, and no prototype is touched (#197)', () => {
    const proto = { ...pluginNode('ui'), type: 'acme.proto', subcategory: '__proto__' };
    const ctor = { ...pluginNode('ui'), type: 'acme.ctor', subcategory: 'constructor' };
    const ui = groupOf(paletteGroups([...core, proto, ctor]), 'ui')!;
    expect(ui.subgroups).toEqual([
      { label: '__proto__', key: 'ui/__proto__', defs: [proto] },
      { label: 'constructor', key: 'ui/constructor', defs: [ctor] },
    ]);
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
    const visible = searchVisibility([ui as Parameters<typeof searchVisibility>[0][number]], new Set(['acme.proto']));
    expect(visible.get('ui/__proto__')).toBe(true);
    expect(visible.get('ui/constructor')).toBe(false);
  });

  it('a search that matches only loose nodes of a group with subgroups shows the group and hides every subgroup (#197)', () => {
    const acme = pluginNode('math');
    const groups = paletteGroups([...core, acme]) as Parameters<typeof searchVisibility>[0];
    const visible = searchVisibility(groups, new Set([acme.type]));
    expect(visible.get('math')).toBe(true);
    for (const sub of groupOf(groups, 'math')!.subgroups) expect(visible.get(sub.key), sub.key).toBe(false);
    // Control: a match inside a subgroup shows it and its group, and nothing else.
    const lerp = searchVisibility(groups, new Set(['math.lerp']));
    expect(lerp.get('math')).toBe(true);
    expect(lerp.get('math/Arithmetic')).toBe(true);
    expect(lerp.get('math/Vectors')).toBe(false);
    expect(lerp.get('scene')).toBe(false);
  });
});
