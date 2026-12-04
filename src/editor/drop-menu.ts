/**
 * Pure helpers of the context menu's search and of a dropped wire's menu (#193), apart from the editor so that Node
 * tests can reach them.
 */
import type { NodeDefinition } from '../nodes/catalog';
import type { MenuItem } from './context-menu';
import { searchNodes, words } from './node-search';

/**
 * The items matching `query`: the node search ranks the items' node types, and a type with several entries (a dropped
 * wire's menu, one per port) keeps them together, in their order. `defs` are the definitions the types are looked up in.
 *
 * Then, for the items that carry a `port` (a dropped wire's entries, "Node · Port"), those not listed yet whose label
 * has every query word at the start of one of its words, in the menu's order: so a port's name finds it ("height" →
 * Script · height). The label rule is the node search's (`words()`); no match inside a word ("a" would match most).
 */
export function searchMenuItems(query: string, items: MenuItem[], defs: NodeDefinition[]): MenuItem[] {
  const byType = new Map<string, MenuItem[]>();
  for (const item of items) {
    const type = item.type ?? item.key;
    const same = byType.get(type);
    if (same) same.push(item);
    else byType.set(type, [item]);
  }
  const ranked = searchNodes(query, defs.filter((d) => byType.has(d.type))).flatMap((d) => byType.get(d.type)!);
  const terms = words(query);
  if (!terms.length) return ranked;
  const listed = new Set(ranked);
  const byLabel = items.filter((item) => {
    if (item.port === undefined || listed.has(item)) return false;
    const label = words(item.label);
    return terms.every((term) => label.some((w) => w.startsWith(term)));
  });
  return [...ranked, ...byLabel];
}

/**
 * Whether a dropped wire's menu, opened by a pointer of this type, focuses its list rather than its search field: any
 * pointer but a mouse (a finger, a pen, an unknown one) would raise the on-screen keyboard over the list.
 */
export const focusesList = (pointerType: string) => pointerType !== 'mouse';
