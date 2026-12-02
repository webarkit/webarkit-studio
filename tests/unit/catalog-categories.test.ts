import { describe, expect, it } from 'vitest';
import { MATH_SUBCATEGORIES, NODE_CATALOG } from '../../src/nodes/catalog';

// The plugins are loaded (tests/setup/plugins.ts), so this is the whole catalog the studio shows.
const defs = Object.values(NODE_CATALOG);
const inCategory = (category: string) => defs.filter((d) => d.category === category);

// The issue's table (#197): each subgroup with its labels. Inside a subgroup the palette keeps catalog order, so the
// labels are compared as sets.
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
const UI_TYPES = ['page.event', 'ui.button', 'ui.toggle', 'ui.slider', 'ui.colorPicker', 'ui.select'];
const SCRIPT_TYPES = ['script.lite', 'three.script', 'three.renderScript'];

describe('catalog categories (#197)', () => {
  it('MATH_SUBCATEGORIES lists the issue\'s five subgroups, in its order (#197)', () => {
    expect(MATH_SUBCATEGORIES).toEqual(MATH_TABLE.map(([label]) => label));
  });

  it('every math node has a subcategory of MATH_SUBCATEGORIES, with the issue\'s counts and labels (#197)', () => {
    const math = inCategory('math');
    expect(math).toHaveLength(45);
    for (const def of math) expect(MATH_SUBCATEGORIES, def.type).toContain(def.subcategory);
    for (const [label, labels] of MATH_TABLE) {
      const members = math.filter((d) => d.subcategory === label).map((d) => d.label);
      expect(members, label).toHaveLength(labels.length);
      expect([...members].sort(), label).toEqual([...labels].sort());
    }
    expect(MATH_TABLE.map(([, labels]) => labels.length)).toEqual([3, 15, 10, 11, 6]);
  });

  it('the script group holds exactly the nodes that run code, and the three.js ones keep their engine (#197)', () => {
    const runsCode = defs.filter((d) => d.runsCode);
    for (const def of runsCode) expect(def.category, def.type).toBe('script');
    expect(inCategory('script').map((d) => d.type).sort()).toEqual([...SCRIPT_TYPES].sort());
    expect(NODE_CATALOG['three.script'].engine).toBe('three');
    expect(NODE_CATALOG['three.renderScript'].engine).toBe('three');
  });

  it('the ui group holds exactly page.event and the five ui.* nodes (#197)', () => {
    expect(inCategory('ui').map((d) => d.type).sort()).toEqual([...UI_TYPES].sort());
  });

  it('source, logic, scene and output hold none of the nine moved nodes (#197)', () => {
    const moved = new Set([...UI_TYPES, ...SCRIPT_TYPES]);
    for (const category of ['source', 'logic', 'scene', 'output']) {
      expect(inCategory(category).filter((d) => moved.has(d.type)).map((d) => d.type), category).toEqual([]);
    }
  });

  it('no node outside math has a subcategory: the core sets it only there (#197)', () => {
    // Control: the field exists on math nodes, so the check below can tell a missing field from an absent one.
    expect(inCategory('math').every((d) => d.subcategory !== undefined)).toBe(true);
    expect(defs.filter((d) => d.category !== 'math' && d.subcategory !== undefined).map((d) => d.type)).toEqual([]);
  });
});
