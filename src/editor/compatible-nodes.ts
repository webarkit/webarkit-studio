/**
 * The node ports a dropped wire can connect to (#193): from a picked socket, every port of the other side that
 * `socketsCompatible` accepts, in the palette's order. Pure: the editor builds its menu from it.
 */
import { effectiveDefinition } from '../core/script';
import { socketsCompatible, type SocketType } from '../core/sockets';
import type { NodeDefinition, PortSpec } from '../nodes/catalog';
import { CATEGORY_ORDER, SUBCATEGORY_ORDER, addable } from './node-search';

export interface CompatibleEntry {
  type: string;
  /** The key of the port on the node. */
  port: string;
  /** "Node label · Port label". */
  label: string;
  /** The category, and the subgroup or the provider when there is one. */
  detail: string;
  /** The node's definition (a script node's default one). */
  def: NodeDefinition;
}

/** The palette's order of nodes: per category, the loose ones, then the subgroups (#197), then catalog order. */
function paletteOrder(defs: NodeDefinition[]): NodeDefinition[] {
  const ordered: NodeDefinition[] = [];
  for (const category of CATEGORY_ORDER) {
    const inGroup = defs.filter((d) => d.category === category);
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
    ordered.push(...loose, ...labels.flatMap((label) => byLabel.get(label)!));
  }
  return ordered;
}

function detailOf(def: NodeDefinition): string {
  if (typeof def.subcategory === 'string' && def.subcategory.trim() !== '') return `${def.category} · ${def.subcategory}`;
  if (def.provider !== 'core') return `${def.category} · ${def.provider}`;
  return def.category;
}

/**
 * `side` is the side of the picked socket: an output lists the inputs it can feed, an input lists the outputs that can
 * feed it. A script node is listed by the ports of its default script; `macro` is left out.
 */
export function compatibleEntries(
  socket: SocketType,
  side: 'output' | 'input',
  catalog: Record<string, NodeDefinition>,
): CompatibleEntry[] {
  const entries: CompatibleEntry[] = [];
  for (const base of paletteOrder(Object.values(catalog).filter(addable))) {
    const def = effectiveDefinition({ type: base.type, params: {} }, catalog) ?? base;
    const ports: Record<string, PortSpec> = side === 'output' ? def.inputs : def.outputs;
    for (const [port, spec] of Object.entries(ports)) {
      const fits = side === 'output' ? socketsCompatible(socket, spec.type) : socketsCompatible(spec.type, socket);
      if (!fits) continue;
      entries.push({ type: def.type, port, label: `${def.label} · ${spec.label}`, detail: detailOf(base), def });
    }
  }
  return entries;
}
