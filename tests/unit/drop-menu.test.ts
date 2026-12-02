import { describe, expect, it } from 'vitest';
import { NODE_CATALOG } from '../../src/nodes/catalog';
import { compatibleEntries } from '../../src/editor/compatible-nodes';
import type { MenuItem } from '../../src/editor/context-menu';
import { focusesList, searchMenuItems } from '../../src/editor/drop-menu';
import { addable, searchNodes } from '../../src/editor/node-search';

const defs = Object.values(NODE_CATALOG);
const handler = () => undefined;

/** A dropped wire's entries from a number output (#193), as the editor builds them, for a few node types only. */
function dropEntries(types: string[]): MenuItem[] {
  return compatibleEntries('number', 'output', NODE_CATALOG)
    .filter((e) => types.includes(e.type))
    .map((e) => ({ label: e.label, key: `${e.type}\u0000${e.port}`, type: e.type, port: e.port, handler }));
}
const ITEMS = dropEntries(['math.min', 'math.clamp', 'math.lerp', 'script.lite']);
const labels = (items: MenuItem[]) => items.map((i) => i.label);
const keys = (items: MenuItem[]) => items.map((i) => i.key);

describe("searchMenuItems: a dropped wire's menu (#193)", () => {
  it('the premise: the small list holds the ports the cases below name', () => {
    expect(labels(ITEMS)).toEqual(
      expect.arrayContaining(['Minimum · A', 'Minimum · B', 'Clamp · Min', 'Lerp · A', 'Lerp · B', 'Lerp · T', 'Script · t', 'Script · height']),
    );
  });

  it('finds a port by its name: "height" lists Script · height, and not its sibling Script · t', () => {
    // No node matches "height": only the port's label does.
    expect(searchNodes('height', defs.filter((d) => ['math.min', 'math.clamp', 'math.lerp', 'script.lite'].includes(d.type)))).toEqual([]);
    expect(labels(searchMenuItems('height', ITEMS, defs))).toEqual(['Script · height']);
  });

  it("matches a port's label from the start of its words, never inside one", () => {
    expect(labels(searchMenuItems('heig', ITEMS, defs))).toEqual(['Script · height']);
    expect(labels(searchMenuItems('eight', ITEMS, defs))).toEqual([]);
  });

  it('a query that matches a node and a port lists each entry once, the ranked nodes first', () => {
    // "min" matches the Minimum node (its label), Clamp and Script (their descriptions), and the port Clamp · Min.
    const found = searchMenuItems('min', ITEMS, defs);
    expect(new Set(keys(found)).size).toBe(found.length);
    expect(labels(found).slice(0, 2)).toEqual(['Minimum · A', 'Minimum · B']);
    expect(labels(found).filter((l) => l === 'Clamp · Min')).toHaveLength(1);
    // The node ranking comes first, as before: the port matches only add entries it left out.
    const ranked = searchNodes('min', defs.filter((d) => ITEMS.some((i) => i.type === d.type))).flatMap((d) => ITEMS.filter((i) => i.type === d.type));
    expect(keys(found).slice(0, ranked.length)).toEqual(keys(ranked));
  });

  it('"lerp b" lists Lerp\'s entries together, once each', () => {
    const found = searchMenuItems('lerp b', ITEMS, defs);
    expect(labels(found)).toEqual(['Lerp · A', 'Lerp · B', 'Lerp · T']);
  });

  it('every query word must start a word of the label: "script t" finds Script · t, "height t" finds nothing', () => {
    expect(labels(searchMenuItems('script t', ITEMS, defs))).toContain('Script · t');
    expect(labels(searchMenuItems('height t', ITEMS, defs))).toEqual([]);
  });
});

describe('searchMenuItems: the right-click menu, entries with a type and no port', () => {
  it('ranks node types only: a word of a label is not searched', () => {
    // Labels no node search would find, so only a label search could list them.
    const items: MenuItem[] = ['math.lerp', 'script.lite', 'math.min'].map((type) => ({
      label: `${NODE_CATALOG[type].label} · height`,
      key: type,
      type,
      handler,
    }));
    expect(searchMenuItems('height', items, defs)).toEqual([]);
    expect(keys(searchMenuItems('lerp', items, defs))).toEqual(['math.lerp']);
  });

  it('built as the editor builds it, every query gives the node search, in its order', () => {
    const items: MenuItem[] = searchNodes('', defs.filter(addable)).map((def) => ({ label: def.label, key: def.type, type: def.type, handler }));
    for (const query of ['', 'a', 'lerp', 'height', 'min', 'color mix', 'three']) {
      expect(keys(searchMenuItems(query, items, defs))).toEqual(searchNodes(query, defs.filter(addable)).map((d) => d.type));
    }
  });
});

describe('focusesList: the pointer type of a wire drop (#193)', () => {
  it('a mouse focuses the search field', () => {
    expect(focusesList('mouse')).toBe(false);
  });
  it('a finger, a pen and an unknown pointer focus the list: they raise an on-screen keyboard', () => {
    expect(focusesList('touch')).toBe(true);
    expect(focusesList('pen')).toBe(true);
    expect(focusesList('')).toBe(true);
  });
});
