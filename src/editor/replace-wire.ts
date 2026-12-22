/**
 * The wire a drop makes, in place of the one its input has (#222). The plugin starts to remove the old wire without
 * awaiting it (rete-connection-plugin 2.0.5, `syncConnections`), and the new one would be refused while the old one is
 * still listed: so the new one waits for that removal, and never removes the old wire a second time.
 */
import { NodeEditor } from 'rete';
import { StudioConnection, type Schemes } from './studio-node';

/**
 * Rete's editor, but a wire already being removed is not removed again: rete 2.0.6 looks the wire up, awaits its pipes,
 * then splices at `indexOf`, which is -1 for the second of two removals, so that one took the last wire of the graph.
 */
export class StudioNodeEditor extends NodeEditor<Schemes> {
  private readonly removing = new Set<string>();

  override async removeConnection(id: string) {
    if (this.removing.has(id)) return false;
    this.removing.add(id);
    try {
      return await super.removeConnection(id);
    } finally {
      this.removing.delete(id);
    }
  }
}

/** The removals that drops wait for, by the wire's id. `R`: what a removal leaves, its undo record. */
export class Removals<R> {
  /** A list for each wire: two drops on one input before its wire is gone both wait for it. */
  private readonly waiting = new Map<string, Set<(removal: R | undefined) => void>>();

  /** `bound`: how long a wait lasts at most, in ms. */
  constructor(private readonly bound = 1000) {}

  /**
   * Expects these wires to go, from now on. The function returned waits until all have, or until the bound, counted
   * from its call, and gives their records. Nothing is left waiting after it.
   */
  expect(ids: string[]): () => Promise<R[]> {
    const records: R[] = [];
    const stop: Array<() => void> = [];
    const all = Promise.all(
      ids.map((id) => new Promise<void>((resolve) => {
        const landed = (removal: R | undefined) => {
          if (removal !== undefined) records.push(removal);
          resolve();
        };
        const list = this.waiting.get(id) ?? new Set();
        this.waiting.set(id, list.add(landed));
        stop.push(() => {
          list.delete(landed);
          if (!list.size && this.waiting.get(id) === list) this.waiting.delete(id);
        });
      })),
    );
    return async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([all, new Promise<void>((resolve) => (timer = setTimeout(resolve, this.bound)))]);
      clearTimeout(timer);
      for (const s of stop) s();
      return [...records];
    };
  }

  /** The wire is gone: settles every wait for it. */
  landed(id: string, removal: R | undefined) {
    const list = this.waiting.get(id);
    this.waiting.delete(id);
    for (const landed of list ?? []) landed(removal);
  }

  /** How many wires are waited for. */
  get pending() {
    return this.waiting.size;
  }
}

type End = { nodeId: string; key: string };

export interface WireMakerParts<R> {
  editor: NodeEditor<Schemes>;
  removals: Removals<R>;
  /** The editor's queue: one step at a time. */
  serial: (step: () => Promise<void>) => Promise<void>;
  /** Runs `actions` as one undo step, begun by the records `started`. */
  oneStep: (actions: () => Promise<void>, started: R[]) => Promise<void>;
  /** Ends the undo step before. */
  separate: () => void;
}

/**
 * The function that adds the wire the user dropped on a socket, from an output to an input.
 *
 * It takes its place in `serial` at the drop, so an undo asked after the drop runs after the replacement. The step waits
 * for the removal from inside `serial`: no deadlock, since the plugin calls `removeConnection` directly, outside it. A
 * removal that never lands only delays the queue by the bound: the step then goes on, the editor's check finds the input
 * taken and refuses the wire, which is no edit.
 *
 * Of two drops on one input before its wire is gone, the first wins: the second finds the input taken by the first
 * one's wire, and is refused by the same check, as for any taken input.
 */
export function wireMaker<R>({ editor, removals, serial, oneStep, separate }: WireMakerParts<R>) {
  return function makeWire(out: End, inp: End): Promise<void> {
    const source = editor.getNode(out.nodeId);
    const target = editor.getNode(inp.nodeId);
    if (!source || !target) return Promise.resolve();
    const old = target.inputs[inp.key]?.multipleConnections
      ? []
      : editor.getConnections().filter((c) => c.target === inp.nodeId && c.targetInput === inp.key);
    // Before the removal is recorded: it starts the undo step that the new wire ends.
    separate();
    const removed = removals.expect(old.map((c) => c.id));
    return serial(async () => {
      const started = await removed();
      // An undo or a load may have come first: the same nodes, with their ports, or nothing.
      if (editor.getNode(source.id) !== source || editor.getNode(target.id) !== target) return;
      if (!Object.hasOwn(source.outputs, out.key) || !Object.hasOwn(target.inputs, inp.key)) return;
      const wire = new StudioConnection(source, out.key, target, inp.key);
      await oneStep(async () => void (await editor.addConnection(wire)), started);
    });
  };
}
