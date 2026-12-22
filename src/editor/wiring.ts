/**
 * Which sockets a wire picked at one socket can reach (#222). Pure: the editor highlights from it, and the drop menu
 * (`compatible-nodes.ts`) follows the same `socketsCompatible` rule, which a test pins. The rule is about one wire: those
 * of the whole graph (a longer cycle, one parent #136, one engine #138) stay `validateGraph()`'s, at Run.
 */
import { socketsCompatible, type SocketType } from '../core/sockets';

export interface WireEnd {
  nodeId: string;
  key: string;
  side: 'input' | 'output';
  type: SocketType;
}

export type WireState = 'from' | 'target' | 'away';

export interface WireCandidate extends WireEnd {
  /** Whether the input takes several wires. */
  multiple?: boolean;
}

export interface WireLink {
  id?: string;
  source: string;
  target: string;
  targetInput: string;
}

/**
 * Can a wire join these two ends? Either order: one is an output, one an input, of different nodes, types agreeing. An
 * input that has its one wire is no exception: the drop replaces it (`wireReplaces`).
 */
export function canWire(a: WireEnd, b: WireEnd): boolean {
  if (a.side === b.side || a.nodeId === b.nodeId) return false;
  const [output, input] = a.side === 'output' ? [a, b] : [b, a];
  return socketsCompatible(output.type, input.type);
}

/**
 * A socket's key: the side is part of it, since a node may have an input and an output of one name. Ids and port names
 * are free strings, so a joined text could collide; a JSON array cannot (as `portKey` in `core/graph.ts`).
 */
export function wireKey(end: Pick<WireEnd, 'nodeId' | 'side' | 'key'>): string {
  return JSON.stringify([end.nodeId, end.side, end.key]);
}

/** The state of every candidate (all sockets of all nodes, both sides) while a wire is picked at `from`. */
export function wireStates(from: WireEnd, candidates: readonly WireCandidate[]): Map<string, WireState> {
  const states = new Map<string, WireState>();
  const fromKey = wireKey(from);
  for (const c of candidates) {
    const key = wireKey(c);
    states.set(key, key === fromKey ? 'from' : canWire(from, c) ? 'target' : 'away');
  }
  return states;
}

/** Does dropping on this candidate replace a wire? A single input another wire feeds; `dragged` is the wire in hand. */
export function wireReplaces(candidate: WireCandidate, links: readonly WireLink[], dragged?: string): boolean {
  if (candidate.side !== 'input' || candidate.multiple) return false;
  return links.some(
    (l) => l.target === candidate.nodeId && l.targetInput === candidate.key && (dragged === undefined || l.id !== dragged),
  );
}
