/**
 * The node ports a dropped wire can connect to (#193): from a picked socket, every port of the other side that
 * `socketsCompatible` accepts, in the palette's order. Pure: the editor builds its menu from it.
 */
import { effectiveDefinition } from '../core/script';
import { socketsCompatible, type SocketType } from '../core/sockets';
import type { NodeDefinition, PortSpec } from '../nodes/catalog';
import { groupByCategory } from './node-search';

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

/** The addable nodes in the palette's order: per category, the loose ones, then the subgroups (#197). */
const paletteOrder = (defs: NodeDefinition[]) => groupByCategory(defs).flatMap((g) => [...g.loose, ...g.subgroups.flatMap((s) => s.defs)]);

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
  for (const base of paletteOrder(Object.values(catalog))) {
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
