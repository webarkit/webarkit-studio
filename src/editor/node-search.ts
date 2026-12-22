/**
 * Catalog search for the palette and the context menu: every word of the
 * query must match a node (label, type, category, provider or description);
 * matches in the label rank above matches in the type, the category or
 * provider, then the description. Among label matches, the word covering
 * more of a shorter label wins ("cam" → Camera before Camera Params).
 *
 * Also the groups and the order of the nodes, one for the palette and the
 * menu of a dropped wire (#213).
 */
import { MATH_SUBCATEGORIES, type NodeCategory, type NodeDefinition } from '../nodes/catalog';

export const CATEGORY_ORDER: NodeCategory[] = [
  'source',
  'tracking',
  'filter',
  'renderer',
  'scene',
  'geometry',
  'output',
  'math',
  'color',
  'ui',
  'logic',
  'action',
  'script',
  'debug',
  'macro',
];

/**
 * The order of the subgroups inside a category's palette group (#197). A subgroup named nowhere here (a plugin's own)
 * follows, in the order its first node appears. Read with `Object.hasOwn`, keyed by category.
 */
export const SUBCATEGORY_ORDER: Partial<Record<NodeCategory, readonly string[]>> = { math: MATH_SUBCATEGORIES };

/**
 * The node types one can add on their own, from the palette or the context menu: not `macro`, which needs a definition
 * (#140: a macro is made from a selection).
 */
export const addable = (def: NodeDefinition) => def.type !== 'macro';

/** A subgroup of a group (#197): the nodes of one `subcategory` label, in catalog order. */
export interface NodeSubgroup {
  label: string;
  /** Its key in the palette's stored state: `<category>/<label>`. */
  key: string;
  defs: NodeDefinition[];
}

/** A group: the addable nodes of one category, the loose ones (no `subcategory`) first, then its subgroups. */
export interface NodeGroup {
  category: NodeCategory;
  loose: NodeDefinition[];
  subgroups: NodeSubgroup[];
}

/**
 * The nodes as the palette groups them, and as the drop menu orders them (#213): in `CATEGORY_ORDER`, with only the
 * addable nodes and no empty group. A blank `subcategory` is none: the node is loose. Subgroups come in
 * `SUBCATEGORY_ORDER`, then the others (a plugin's own) in the order their first node appears. Labels come from
 * definitions: they are kept in a `Map`, never as object keys, so `__proto__` is a label like any other.
 */
export function groupByCategory(defs: NodeDefinition[]): NodeGroup[] {
  const groups: NodeGroup[] = [];
  for (const category of CATEGORY_ORDER) {
    const inGroup = defs.filter((d) => d.category === category && addable(d));
    if (!inGroup.length) continue;
    const loose: NodeDefinition[] = [];
    const byLabel = new Map<string, NodeDefinition[]>();
    for (const def of inGroup) {
      const label = def.subcategory;
      if (typeof label !== 'string' || label.trim() === '') {
        loose.push(def);
        continue;
      }
      const members = byLabel.get(label);
      if (members) members.push(def);
      else byLabel.set(label, [def]);
    }
    const order = (Object.hasOwn(SUBCATEGORY_ORDER, category) ? SUBCATEGORY_ORDER[category] : undefined) ?? [];
    const labels = [...order.filter((label) => byLabel.has(label)), ...[...byLabel.keys()].filter((label) => !order.includes(label))];
    groups.push({ category, loose, subgroups: labels.map((label) => ({ label, key: `${category}/${label}`, defs: byLabel.get(label)! })) });
  }
  return groups;
}

/** Lower-case words, split on punctuation and camelCase ("ARControllerNFT" → ar, controller, nft). */
export const words = (text: string) =>
  text
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[\s.\-_/()]+/)
    .filter(Boolean);

/** Score of one query word against a node; 0 = no match. */
function scoreWord(word: string, def: NodeDefinition): number {
  const label = def.label.toLowerCase();
  const type = def.type.toLowerCase();
  if (words(def.label).some((w) => w.startsWith(word))) return 100 + (10 * word.length) / label.length;
  if (words(def.type).some((w) => w.startsWith(word))) return 60;
  if (label.includes(word)) return 50;
  if (def.category.startsWith(word) || def.provider.toLowerCase().startsWith(word)) return 40;
  if (type.includes(word)) return 30;
  if (def.description.toLowerCase().includes(word)) return 10;
  return 0;
}

const byCategory = (a: NodeDefinition, b: NodeDefinition) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category);

/** Nodes matching `query`, best first; ties (and an empty query) keep the category, then the catalog order. */
export function searchNodes(query: string, defs: NodeDefinition[]): NodeDefinition[] {
  const terms = words(query);
  const ordered = [...defs].sort(byCategory);
  if (!terms.length) return ordered;
  const scored: Array<{ def: NodeDefinition; score: number }> = [];
  for (const def of ordered) {
    let score = 0;
    for (const term of terms) {
      const s = scoreWord(term, def);
      if (!s) {
        score = 0;
        break;
      }
      score += s;
    }
    if (score) scored.push({ def, score });
  }
  // Array.prototype.sort is stable: equal scores keep the category order.
  return scored.sort((a, b) => b.score - a.score).map((s) => s.def);
}
