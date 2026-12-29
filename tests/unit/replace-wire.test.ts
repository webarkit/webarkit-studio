// A wire dropped on an input that has one (#222; Qodo on #238): rete's real editor, the plugin's order of calls.
import { describe, expect, it } from 'vitest';
import { Removals, StudioNodeEditor, wireMaker } from '../../src/editor/replace-wire';
import { StudioConnection, StudioNode } from '../../src/editor/studio-node';

const BOUND = 50;

/** Time, Absolute and Round, each able to feed Negate's one-wire x; Time → Negate, then an unrelated wire, the last. */
async function setUp() {
  const editor = new StudioNodeEditor();
  const removals = new Removals<string>(BOUND);
  let hold: Promise<void> | null = null;
  editor.addPipe(async (context) => {
    if (context.type === 'connectionremove' && hold) await hold;
    if (context.type === 'connectioncreate') {
      const { target, targetInput } = context.data;
      if (editor.getConnections().some((c) => c.target === target && c.targetInput === targetInput)) return;
    }
    if (context.type === 'connectionremoved') removals.landed(context.data.id, `removal of ${context.data.id}`);
    return context;
  });
  const add = async (type: string) => {
    const node = new StudioNode(type);
    await editor.addNode(node);
    return node;
  };
  const [time, abs, round, negate, sink] = [await add('math.time'), await add('math.abs'), await add('math.round'), await add('math.negate'), await add('math.negate')];
  const wired = async (from: StudioNode, key: string, to: StudioNode) => {
    const c = new StudioConnection(from, key, to, 'x');
    await editor.addConnection(c);
    return c;
  };
  const old = await wired(time, 'seconds', negate);
  await wired(time, 'seconds', sink);

  const log: string[] = [];
  let queue: Promise<void> = Promise.resolve();
  const serial = (step: () => Promise<void>) => (queue = queue.then(step).catch((e: unknown) => void log.push(`error ${String(e)}`)));
  const steps: string[][] = [];
  const makeWire = wireMaker<string>({
    editor,
    removals,
    serial,
    separate: () => {},
    oneStep: async (actions, started) => {
      steps.push(started);
      await actions();
    },
  });
  const names = new Map([[time.id, 'time'], [abs.id, 'abs'], [round.id, 'round'], [negate.id, 'negate'], [sink.id, 'sink']]);
  return {
    editor, removals, serial, log, steps, old,
    nodes: { time, abs, round, negate, sink },
    wires: () => editor.getConnections().map((c) => `${names.get(c.source)}->${names.get(c.target)}`).sort(),
    /** As the plugin drops a wire: it starts each removal without awaiting it, then makes the wire, all in one go. */
    drop(from: StudioNode) {
      for (const c of editor.getConnections().filter((w) => w.target === negate.id)) void editor.removeConnection(c.id);
      return makeWire({ nodeId: from.id, key: 'value' }, { nodeId: negate.id, key: 'x' });
    },
    /** Removals wait until the returned function is called. */
    holdRemovals() {
      let release!: () => void;
      hold = new Promise<void>((resolve) => (release = resolve));
      return () => {
        hold = null;
        release();
      };
    },
  };
}

/** Whether `promise` ends within `ms`. */
const ends = (promise: Promise<unknown>, ms = 500) =>
  Promise.race([promise.then(() => true), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms))]);

describe('a wire dropped on an input that has one', () => {
  it('replaces its wire, and the step starts with the removal (control)', async () => {
    const t = await setUp();
    expect(await ends(t.drop(t.nodes.abs))).toBe(true);
    expect(t.wires()).toEqual(['abs->negate', 'time->sink']);
    expect(t.steps).toEqual([[`removal of ${t.old.id}`]]);
    expect(t.removals.pending).toBe(0);
  });

  it('keeps its place in the queue: what is asked after the drop runs after the replacement', async () => {
    const t = await setUp();
    const release = t.holdRemovals();
    const dropped = t.drop(t.nodes.abs);
    let seen: string[] = [];
    const next = t.serial(async () => void (seen = t.wires()));
    release();
    await Promise.all([dropped, next]);
    expect(seen).toEqual(['abs->negate', 'time->sink']);
  });

  it('two drops before the removal lands: both end, the first one wins, and no other wire is lost', async () => {
    const t = await setUp();
    const release = t.holdRemovals();
    const first = t.drop(t.nodes.abs);
    const second = t.drop(t.nodes.round);
    release();
    expect(await Promise.all([ends(first), ends(second)])).toEqual([true, true]);
    expect(t.wires()).toEqual(['abs->negate', 'time->sink']);
    expect(t.removals.pending).toBe(0);
    expect(t.log).toEqual([]);
  });

  it('a removal that never lands: the step ends after the bound, with the old wire kept, and later edits run', async () => {
    const t = await setUp();
    t.holdRemovals();
    const started = Date.now();
    expect(await ends(t.drop(t.nodes.abs))).toBe(true);
    expect(Date.now() - started).toBeGreaterThanOrEqual(BOUND - 5);
    expect(t.wires()).toEqual(['time->negate', 'time->sink']);
    expect(t.removals.pending).toBe(0);
    let ran = false;
    expect(await ends(t.serial(async () => void (ran = true)))).toBe(true);
    expect(ran).toBe(true);
  });
});

describe('a wire removed twice at once', () => {
  it('is removed once, and the last wire of the graph stays', async () => {
    const t = await setUp();
    const results = await Promise.all([t.editor.removeConnection(t.old.id), t.editor.removeConnection(t.old.id)]);
    expect(t.wires()).toEqual(['time->sink']);
    expect(results).toEqual([true, false]);
  });

  it('can be added again and removed again, as by an undo and a redo', async () => {
    const t = await setUp();
    await t.editor.removeConnection(t.old.id);
    await t.editor.addConnection(t.old);
    expect(await t.editor.removeConnection(t.old.id)).toBe(true);
    expect(t.wires()).toEqual(['time->sink']);
  });
});
