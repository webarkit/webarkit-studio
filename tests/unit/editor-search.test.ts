import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { MATH_SUBCATEGORIES, NODE_CATALOG, type NodeDefinition } from '../../src/nodes/catalog';
import { CATEGORY_ORDER, SUBCATEGORY_ORDER, groupByCategory, searchNodes } from '../../src/editor/node-search';

const defs = Object.values(NODE_CATALOG);
const types = (query: string) => searchNodes(query, defs).map((d) => d.type);

describe('node search', () => {
  it('orders every category of the catalog: the palette only shows those it lists', () => {
    for (const def of defs) expect(CATEGORY_ORDER).toContain(def.category);
  });

  it('has a color group right after math, with every color.* node, and none left in math (#104)', () => {
    expect(CATEGORY_ORDER.indexOf('color')).toBe(CATEGORY_ORDER.indexOf('math') + 1);
    const colour = defs.filter((d) => d.type.startsWith('color.'));
    expect(colour.length).toBeGreaterThanOrEqual(7);
    for (const def of colour) expect(def.category, def.type).toBe('color');
    expect(defs.filter((d) => d.category === 'color').every((d) => d.type.startsWith('color.'))).toBe(true);
    // In the palette's order: the math nodes, then the colour nodes.
    const all = types('  ');
    const lastMath = all.map((t) => NODE_CATALOG[t].category).lastIndexOf('math');
    expect(all.slice(lastMath + 1, lastMath + 1 + colour.length).every((t) => t.startsWith('color.'))).toBe(true);
  });

  it('every category has its colour in the studio: palette, node header and Properties share the cat-<category> class (#104)', () => {
    const css = readFileSync('src/app/studio.css', 'utf8');
    for (const category of CATEGORY_ORDER) {
      expect(css, category).toContain(`--cat-${category}:`);
      expect(css, category).toContain(`.cat-${category} { --c: var(--cat-${category}); }`);
    }
  });

  it('lists every node, grouped by category, for an empty query', () => {
    const all = types('  ');
    expect(all).toHaveLength(defs.length);
    expect(all[0]).toBe('source.camera');
    expect(all.at(-1)).toBe('macro'); // the last category (#140)
  });

  it('ranks label prefixes first', () => {
    const result = types('cam');
    expect(result[0]).toBe('source.camera');
    expect(result).toContain('jsartoolkitNFT.cameraParams');
    expect(result).toContain('scene.arCamera');
  });

  it('matches the provider, case-insensitively', () => {
    const result = searchNodes('jsartoolkitnft', defs);
    expect(result.length).toBeGreaterThan(0);
    expect(result.every((d) => d.provider === 'JsartoolkitNFT')).toBe(true);
  });

  it('matches the type namespace', () => {
    // A description may mention "three" (scene.fog's does); the namespace and label matches rank above it.
    const all = defs.map((d) => d.type).filter((t) => t.startsWith('three.')).sort();
    expect(all.length).toBeGreaterThanOrEqual(3);
    const result = types('three');
    expect(result.slice(0, all.length).sort()).toEqual(all);
    for (const t of all) expect(result, t).toContain(t);
  });

  it('requires every word to match: category plus label', () => {
    expect(types('scene light')[0]).toBe('scene.light');
    expect(types('debug stats')).toEqual(['debug.stats']);
  });

  it('splits camelCase labels and types into words', () => {
    expect(types('controller')[0]).toBe('jsartoolkitNFT.controller');
    expect(types('params')[0]).toBe('jsartoolkitNFT.cameraParams');
    expect(types('euro')[0]).toBe('filter.oneEuro');
  });

  it('splits the query on punctuation like the catalog words', () => {
    expect(types('one-euro')[0]).toBe('filter.oneEuro');
  });

  it('falls back to the description', () => {
    expect(types('getUserMedia')).toEqual(['source.camera']);
  });

  it('returns nothing when a word matches nothing', () => {
    expect(types('zzz')).toEqual([]);
    expect(types('camera zzz')).toEqual([]);
  });

  it('orders the categories with ui before logic and script after action (#197)', () => {
    expect(CATEGORY_ORDER).toEqual(['source', 'tracking', 'filter', 'renderer', 'scene', 'geometry', 'output', 'math', 'color', 'ui', 'logic', 'action', 'script', 'debug', 'macro']);
    // Each category once, and every category the catalog uses (NodeCategory has no runtime list of its own).
    expect(new Set(CATEGORY_ORDER).size).toBe(CATEGORY_ORDER.length);
    expect([...new Set(defs.map((d) => d.category))].sort()).toEqual([...CATEGORY_ORDER].sort());
  });

  it('groups a node whose subcategory is blank with the loose ones (#213)', () => {
    const node = (type: string, subcategory?: string): NodeDefinition => ({
      type,
      label: type,
      category: 'scene',
      provider: 'Acme',
      description: '',
      inputs: {},
      outputs: {},
      params: {},
      ...(subcategory === undefined ? {} : { subcategory }),
    });
    const [tools, empty, blank, loose] = [node('acme.tools', 'Tools'), node('acme.empty', ''), node('acme.blank', ' '), node('acme.loose')];
    expect(groupByCategory([tools, empty, blank, loose])).toEqual([
      { category: 'scene', loose: [empty, blank, loose], subgroups: [{ label: 'Tools', key: 'scene/Tools', defs: [tools] }] },
    ]);
  });

  it('orders the math subgroups as MATH_SUBCATEGORIES (#197)', () => {
    expect(MATH_SUBCATEGORIES).toEqual(['Values and time', 'Arithmetic', 'Powers and trigonometry', 'Vectors', 'Matrices']);
    expect(SUBCATEGORY_ORDER.math).toEqual(MATH_SUBCATEGORIES);
  });
});
