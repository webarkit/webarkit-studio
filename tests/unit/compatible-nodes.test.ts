import { describe, expect, it } from 'vitest';
import { NODE_CATALOG, MATH_SUBCATEGORIES, type NodeDefinition } from '../../src/nodes/catalog';
import { effectiveDefinition } from '../../src/core/script';
import { CORE_SOCKET_TYPES, socketsCompatible, type SocketType } from '../../src/core/sockets';
import { canWire } from '../../src/editor/wiring';
import { CATEGORY_ORDER, SUBCATEGORY_ORDER, addable } from '../../src/editor/node-search';
import { compatibleEntries } from '../../src/editor/compatible-nodes';
import { paletteGroups } from '../../src/app/palette';

const defOf = (type: string) => effectiveDefinition({ type, params: {} }, NODE_CATALOG)!;
const labelsOf = (type: string, entries: ReturnType<typeof compatibleEntries>) => entries.filter((e) => e.type === type).map((e) => e.label);

describe('compatibleEntries', () => {
  it('lists the number inputs of Lerp and of the default script, labelled "Label · Port"', () => {
    const entries = compatibleEntries('number', 'output', NODE_CATALOG);
    const lerp = Object.values(NODE_CATALOG['math.lerp'].inputs).map((p) => `Lerp · ${p.label}`);
    expect(lerp).toEqual(['Lerp · A', 'Lerp · B', 'Lerp · T']);
    expect(labelsOf('math.lerp', entries)).toEqual(lerp);
    const script = defOf('script.lite');
    const wanted = Object.values(script.inputs)
      .filter((p) => p.type === 'number' || p.type === 'any')
      .map((p) => `Script · ${p.label}`);
    expect(wanted.length).toBeGreaterThanOrEqual(2);
    expect(labelsOf('script.lite', entries)).toEqual(wanted);
    expect(entries.find((e) => e.type === 'script.lite')!.port).toBe(Object.keys(script.inputs)[0]);
  });

  it('lists input ports for an output, never an output port, and no macro', () => {
    const entries = compatibleEntries('number', 'output', NODE_CATALOG);
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      const def = defOf(e.type);
      expect(Object.hasOwn(def.inputs, e.port), e.label).toBe(true);
      expect(socketsCompatible('number', def.inputs[e.port].type), e.label).toBe(true);
      expect(e.type).not.toBe('macro');
    }
  });

  it('lists only vector3 output ports for a vector3 input', () => {
    const entries = compatibleEntries('vector3', 'input', NODE_CATALOG);
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      expect(Object.hasOwn(defOf(e.type).outputs, e.port), e.label).toBe(true);
      expect(defOf(e.type).outputs[e.port].type, e.label).toBe('vector3');
    }
  });

  it('offers three.script its scene input for a scene output, and only scene or any ports', () => {
    const entries = compatibleEntries('scene', 'output', NODE_CATALOG);
    expect(entries.some((e) => e.type === 'three.script' && e.port === 'scene')).toBe(true);
    for (const e of entries) expect(['scene', 'any']).toContain(defOf(e.type).inputs[e.port].type);
  });

  it('gives one entry per output port of every addable type for the any input', () => {
    const expected = Object.values(NODE_CATALOG)
      .filter(addable)
      .reduce((n, d) => n + Object.keys(defOf(d.type).outputs).length, 0);
    expect(expected).toBeGreaterThan(0);
    const entries = compatibleEntries('any', 'input', NODE_CATALOG);
    expect(entries).toHaveLength(expected);
    expect(entries.some((e) => e.type === 'macro')).toBe(false);
  });

  it('matches a plugin socket type only to itself and to any inputs', () => {
    const port = (type: 'test.thing' | 'number' | 'any', label: string) => ({ type, label });
    const node = (type: string, inputs: NodeDefinition['inputs'], outputs: NodeDefinition['outputs']): NodeDefinition => ({
      type,
      label: type,
      category: 'debug',
      provider: 'test',
      description: '',
      inputs,
      outputs,
      params: {},
    });
    const catalog: Record<string, NodeDefinition> = {
      'test.sink': node('test.sink', { thing: port('test.thing', 'Thing'), num: port('number', 'Num'), any: port('any', 'Any') }, {}),
      'test.source': node('test.source', {}, { thing: port('test.thing', 'Thing'), num: port('number', 'Num') }),
    };
    const fromThing = compatibleEntries('test.thing', 'output', catalog);
    expect(fromThing.map((e) => e.port)).toEqual(['thing', 'any']);
    const intoThing = compatibleEntries('test.thing', 'input', catalog);
    expect(intoThing.map((e) => `${e.type}/${e.port}`)).toEqual(['test.source/thing']);
    const fromNumber = compatibleEntries('number', 'output', catalog);
    expect(fromNumber.map((e) => e.port)).toEqual(['num', 'any']);
  });

  it('follows the palette order: categories, then loose nodes before subgroups, in catalog order', () => {
    const entries = compatibleEntries('number', 'output', NODE_CATALOG);
    const cats = entries.map((e) => CATEGORY_ORDER.indexOf(NODE_CATALOG[e.type].category));
    expect(cats).toEqual([...cats].sort((a, b) => a - b));
    const math = entries.filter((e) => NODE_CATALOG[e.type].category === 'math');
    const rank = (e: (typeof math)[number]) => {
      const sub = NODE_CATALOG[e.type].subcategory;
      return sub === undefined ? -1 : MATH_SUBCATEGORIES.indexOf(sub as (typeof MATH_SUBCATEGORIES)[number]);
    };
    const ranks = math.map(rank);
    expect(new Set(ranks).size).toBeGreaterThan(1);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    // Catalog order inside one subgroup, then port order inside one node.
    const lerp = math.filter((e) => e.type === 'math.lerp').map((e) => e.port);
    expect(lerp).toEqual(Object.keys(NODE_CATALOG['math.lerp'].inputs));
  });

  const synth = (type: string, category: NodeDefinition['category'], subcategory?: string): NodeDefinition => ({
    type,
    label: type,
    category,
    provider: 'core',
    description: '',
    inputs: { n: { type: 'number', label: 'N' } },
    outputs: {},
    params: {},
    ...(subcategory ? { subcategory } : {}),
  });

  it('leaves out a macro node, which needs a definition', () => {
    const catalog = { macro: synth('macro', 'macro'), 'x.node': synth('x.node', 'debug') };
    expect(compatibleEntries('number', 'output', catalog).map((e) => e.type)).toEqual(['x.node']);
  });

  it('orders categories as CATEGORY_ORDER, whatever the catalog order', () => {
    const [first, second] = ['scene', 'debug'] as const;
    expect(CATEGORY_ORDER.indexOf(first)).toBeLessThan(CATEGORY_ORDER.indexOf(second));
    const catalog = { b: synth('b', second), a: synth('a', first) };
    expect(compatibleEntries('number', 'output', catalog).map((e) => e.type)).toEqual(['a', 'b']);
  });

  it('puts a loose node first, then unlisted subgroups in the order their first node appears', () => {
    expect(Object.hasOwn(SUBCATEGORY_ORDER, 'scene')).toBe(false);
    const catalog = {
      z1: synth('z1', 'scene', 'Zeta'),
      a1: synth('a1', 'scene', 'Alpha'),
      loose: synth('loose', 'scene'),
      z2: synth('z2', 'scene', 'Zeta'),
    };
    expect(compatibleEntries('number', 'output', catalog).map((e) => e.type)).toEqual(['loose', 'z1', 'z2', 'a1']);
  });

  it('writes detail as the category and subgroup, the category and a plugin provider, or the category', () => {
    const entries = compatibleEntries('number', 'output', NODE_CATALOG);
    expect(entries.find((e) => e.type === 'math.lerp')!.detail).toBe('math · Arithmetic');
    const loose = entries.find((e) => !NODE_CATALOG[e.type].subcategory && NODE_CATALOG[e.type].provider === 'core')!;
    expect(loose.detail).toBe(NODE_CATALOG[loose.type].category);
    const catalog: Record<string, NodeDefinition> = {
      'p.node': {
        type: 'p.node',
        label: 'P',
        category: 'tracking',
        provider: 'plug',
        description: '',
        inputs: { n: { type: 'number', label: 'N' } },
        outputs: {},
        params: {},
      },
    };
    expect(compatibleEntries('number', 'output', catalog)[0].detail).toBe('tracking · plug');
  });

  // The drop menu follows the palette (#213). An `any` input lists the nodes with an output: compared on those, chosen by
  // their definitions, not by the menu, so a node the menu loses fails too.
  it("lists the nodes in the palette's order, plugin subgroups and blank labels included", () => {
    const acme = (name: string, category: NodeDefinition['category'], subcategory?: string): NodeDefinition => ({
      ...synth(`acme.${name}`, category),
      provider: 'Acme',
      outputs: { v: { type: 'number', label: 'V' } },
      ...(subcategory === undefined ? {} : { subcategory }),
    });
    // Two labels, out of alphabetical order, or a sort would change nothing; a blank label before a loose node.
    const plugin = [
      acme('zeta', 'math', 'Zeta'),
      acme('blank', 'math', ' '),
      acme('alpha', 'math', 'Alpha'),
      acme('loose', 'math'),
      acme('zeta2', 'math', 'Zeta'),
      acme('sceneZeta', 'scene', 'Zeta'),
      acme('sceneAlpha', 'scene', 'Alpha'),
    ];
    const catalog: Record<string, NodeDefinition> = { ...NODE_CATALOG, ...Object.fromEntries(plugin.map((d) => [d.type, d])) };
    const hasOutput = (d: NodeDefinition) => Object.keys(effectiveDefinition({ type: d.type, params: {} }, catalog)!.outputs).length > 0;
    const palette = paletteGroups(Object.values(catalog))
      .flatMap((g) => [...g.loose, ...g.subgroups.flatMap((s) => s.defs)])
      .filter(hasOutput)
      .map((d) => d.type);
    const menu = [...new Set(compatibleEntries('any', 'input', catalog).map((e) => e.type))];
    for (const d of plugin) expect(palette).toContain(d.type);
    expect(menu).toEqual(palette);
  });

  // Decision 4 (#222): the drop menu and the highlight are one rule. The expectation is built here, on its own.
  it('agrees with canWire and socketsCompatible for every port of every addable node and every socket type', () => {
    const types = [...Object.keys(CORE_SOCKET_TYPES), 'test.thing'] as SocketType[];
    let checked = 0;
    for (const base of Object.values(NODE_CATALOG).filter(addable)) {
      const def = defOf(base.type);
      for (const picked of types) {
        const fromOut = compatibleEntries(picked, 'output', NODE_CATALOG).filter((e) => e.type === base.type).map((e) => e.port);
        const fromIn = compatibleEntries(picked, 'input', NODE_CATALOG).filter((e) => e.type === base.type).map((e) => e.port);
        // Two expectations: canWire on plain ends (other nodes), and the plain rule written out again.
        const asOutput = { nodeId: 'x', key: 'o', side: 'output', type: picked } as const;
        const asInput = { nodeId: 'x', key: 'i', side: 'input', type: picked } as const;
        const wantIn = Object.entries(def.inputs)
          .filter(([key, p]) => canWire(asOutput, { nodeId: 'y', key, side: 'input', type: p.type }))
          .map(([key]) => key);
        const wantOut = Object.entries(def.outputs)
          .filter(([key, p]) => canWire({ nodeId: 'y', key, side: 'output', type: p.type }, asInput))
          .map(([key]) => key);
        expect(wantIn, 'canWire vs the plain rule').toEqual(Object.entries(def.inputs).filter(([, p]) => p.type === 'any' || p.type === picked).map(([k]) => k));
        expect(wantOut, 'canWire vs the plain rule').toEqual(Object.entries(def.outputs).filter(([, p]) => picked === 'any' || p.type === picked).map(([k]) => k));
        expect(fromOut, `${base.type} inputs for ${picked}`).toEqual(wantIn);
        expect(fromIn, `${base.type} outputs for ${picked}`).toEqual(wantOut);
        checked += Object.keys(def.inputs).length + Object.keys(def.outputs).length;
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });
});
