// Compatible sockets while wiring (#222).
import { expect, test, type Page } from '@playwright/test';
import { openStudio } from './helpers';
import { touchDown, touchMoveTo, touchTap, touchUp } from './touch';

type Doc = { nodes: Array<{ id: string; type: string }>; edges: Array<{ id: string; from: { node: string; port: string }; to: { node: string; port: string } }> };

/** Time → Negate (wired), and an Absolute with nothing wired, below. */
const GRAPH = {
  format: 'webarkit-studio/graph',
  version: 6,
  name: 'wire-highlight',
  nodes: [
    { id: 't', type: 'math.time', params: {}, position: { x: 0, y: 0 } },
    { id: 'n1', type: 'math.negate', params: {}, position: { x: 360, y: 0 } },
    { id: 'a1', type: 'math.abs', params: {}, position: { x: 0, y: 300 } },
  ],
  edges: [{ id: 'e1', from: { node: 't', port: 'seconds' }, to: { node: 'n1', port: 'x' } }],
};

/** The same, and Absolute → Round: a second wired input, for a wire detached from the first. */
const TWO_WIRED = {
  ...GRAPH,
  nodes: [...GRAPH.nodes, { id: 'r1', type: 'math.round', params: {}, position: { x: 360, y: 300 } }],
  edges: [...GRAPH.edges, { id: 'e2', from: { node: 'a1', port: 'value' }, to: { node: 'r1', port: 'x' } }],
};

const nodes = (page: Page) => page.locator('.studio-node');
const titled = (page: Page, title: string) => page.locator(`.studio-node:has(.title span:text-is("${title}"))`);
const socket = (page: Page, title: string, side: 'input' | 'output', key: string) => titled(page, title).locator(`.socket[data-side=${side}][data-key=${key}]`);
const pseudo = (page: Page) => page.locator('svg.connection path.pseudo');
const saved = (page: Page): Promise<Doc> => page.evaluate(() => JSON.parse(localStorage.getItem('webarkit-studio:autosave')!));
/** The saved wires, as "node.port->node.port". */
const wires = async (page: Page) => (await saved(page)).edges.map((e) => `${e.from.node}.${e.from.port}->${e.to.node}.${e.to.port}`).sort();

async function openGraph(page: Page, graph = GRAPH) {
  await openStudio(page);
  await page.setInputFiles('#file-import', { name: 'graph.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(graph)) });
  await expect(nodes(page)).toHaveCount(graph.nodes.length);
  await expect(titled(page, 'Absolute')).toHaveCount(1);
  await expect.poll(() => wires(page)).toEqual(graph.edges.map((e) => `${e.from.node}.${e.from.port}->${e.to.node}.${e.to.port}`).sort());
}

async function centre(locator: ReturnType<typeof socket>) {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
}

/** A click on one socket, then on the other: the same two steps as two taps. */
async function clickClick(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.click(from.x, from.y);
  await expect(pseudo(page)).toHaveCount(1);
  await page.mouse.click(to.x, to.y);
}

test.describe('a wire onto an input that takes one (#222)', () => {
  for (const [how, wire] of [['a drag', drag], ['two clicks', clickClick]] as const) {
    test(`${how} onto a free input makes the wire (control)`, async ({ page }) => {
      await openGraph(page);
      await wire(page, await centre(socket(page, 'Time', 'output', 'seconds')), await centre(socket(page, 'Absolute', 'input', 'x')));
      await expect.poll(() => wires(page)).toEqual(['t.seconds->a1.x', 't.seconds->n1.x']);
      await expect(pseudo(page)).toHaveCount(0);
    });

    test(`${how} onto a wired input replaces its wire, and one undo brings the old one back`, async ({ page }) => {
      await openGraph(page);
      const out = await titled(page, 'Absolute').locator('.socket[data-side=output]').getAttribute('data-key');
      await wire(page, await centre(socket(page, 'Absolute', 'output', out!)), await centre(socket(page, 'Negate', 'input', 'x')));
      await expect.poll(() => wires(page)).toEqual([`a1.${out}->n1.x`]);
      await expect(pseudo(page)).toHaveCount(0);
      await page.keyboard.press('Control+z');
      await expect.poll(() => wires(page)).toEqual(['t.seconds->n1.x']);
      await page.keyboard.press('Control+Shift+z');
      await expect.poll(() => wires(page)).toEqual([`a1.${out}->n1.x`]);
    });
  }

  test('the replaced wire and the new one are one undo step on a slow device too', async ({ page }) => {
    await openGraph(page);
    // A second passes between any two reads of the clock: more than the history's grouping (200 ms) allows.
    await page.evaluate(() => {
      const now = Date.now;
      let late = 0;
      Date.now = () => now() + (late += 1000);
    });
    await drag(page, await centre(socket(page, 'Absolute', 'output', 'value')), await centre(socket(page, 'Negate', 'input', 'x')));
    await expect.poll(() => wires(page)).toEqual(['a1.value->n1.x']);
    await page.keyboard.press('Control+z');
    await expect.poll(() => wires(page)).toEqual(['t.seconds->n1.x']);
    await page.keyboard.press('Control+Shift+z');
    await expect.poll(() => wires(page)).toEqual(['a1.value->n1.x']);
  });

  test('an undo pressed right after the drop undoes the replacement, whole, and not the edit before it', async ({ page }) => {
    await openGraph(page, TWO_WIRED);
    // The edit before: Time → Absolute.
    await drag(page, await centre(socket(page, 'Time', 'output', 'seconds')), await centre(socket(page, 'Absolute', 'input', 'x')));
    const before = ['a1.value->r1.x', 't.seconds->a1.x', 't.seconds->n1.x'];
    await expect.poll(() => wires(page)).toEqual(before);
    const from = await centre(socket(page, 'Absolute', 'output', 'value'));
    const to = await centre(socket(page, 'Negate', 'input', 'x'));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await expect(pseudo(page)).toHaveCount(1);
    // The release and Ctrl+Z in one task of the page, as real events are a task apart: the key comes a few microtasks
    // after the plugin took the drop (the wire in hand is gone), while the old wire's removal is still under way.
    const dropped = await page.evaluate(async ({ x, y }) => {
      const init = { bubbles: true, cancelable: true, composed: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, clientX: x, clientY: y };
      document.elementFromPoint(x, y)!.dispatchEvent(new PointerEvent('pointerup', init));
      const inHand = () => document.querySelector('svg.connection path.pseudo') !== null;
      for (let i = 0; i < 1000 && inHand(); i++) await Promise.resolve();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
      return !inHand();
    }, to);
    expect(dropped).toBe(true);
    await page.mouse.up();
    // Redo too: the wires alone are also right before anything has run.
    await expect.poll(async () => ({ wires: await wires(page), redo: await page.locator('#btn-redo').isEnabled() })).toEqual({ wires: before, redo: true });
    await page.keyboard.press('Control+Shift+z');
    await expect.poll(() => wires(page)).toEqual(['a1.value->n1.x', 'a1.value->r1.x', 't.seconds->a1.x']);
  });

  test('a wire detached from an input and dropped on a free one moves there', async ({ page }) => {
    await openGraph(page);
    await drag(page, await centre(socket(page, 'Negate', 'input', 'x')), await centre(socket(page, 'Absolute', 'input', 'x')));
    await expect.poll(() => wires(page)).toEqual(['t.seconds->a1.x']);
    await expect(pseudo(page)).toHaveCount(0);
  });

  test("a wire detached from an input and dropped on another wired input replaces that one's wire", async ({ page }) => {
    await openGraph(page, TWO_WIRED);
    await drag(page, await centre(socket(page, 'Negate', 'input', 'x')), await centre(socket(page, 'Round', 'input', 'x')));
    await expect.poll(() => wires(page)).toEqual(['t.seconds->r1.x']);
    await expect(pseudo(page)).toHaveCount(0);
    // The detach is a step of its own, as it is when the wire is dropped on the canvas.
    await page.keyboard.press('Control+z');
    await expect.poll(() => wires(page)).toEqual(['a1.value->r1.x']);
    await page.keyboard.press('Control+z');
    await expect.poll(() => wires(page)).toEqual(['a1.value->r1.x', 't.seconds->n1.x']);
  });

  test('a wire detached from an input and dropped back on it leaves the graph as it was', async ({ page }) => {
    await openGraph(page, TWO_WIRED);
    const input = await centre(socket(page, 'Negate', 'input', 'x'));
    await page.mouse.move(input.x, input.y);
    await page.mouse.down();
    await page.mouse.move(input.x - 60, input.y + 60, { steps: 5 });
    // The detach landed: the poll after the drop cannot pass on the graph as it was before it.
    await expect.poll(() => wires(page)).toEqual(['a1.value->r1.x']);
    await page.mouse.move(input.x, input.y, { steps: 5 });
    await page.mouse.up();
    // The plugin takes the release on the wire's own input as a click that detached it: the wire still follows the
    // pointer, and a press on the input puts it back.
    await expect(pseudo(page)).toHaveCount(1);
    await page.mouse.click(input.x, input.y);
    await expect.poll(() => wires(page)).toEqual(['a1.value->r1.x', 't.seconds->n1.x']);
    await expect(pseudo(page)).toHaveCount(0);
  });
});

test.describe('a wire from a node to itself (#222)', () => {
  // Absolute's input is free: the refusal is the rule's, not the taken input's.
  for (const [how, wire] of [['a drag', drag], ['two clicks', clickClick]] as const) {
    test(`${how} from an output to its own free input makes no wire`, async ({ page }) => {
      await openGraph(page);
      const before = await saved(page);
      await wire(page, await centre(socket(page, 'Absolute', 'output', 'value')), await centre(socket(page, 'Absolute', 'input', 'x')));
      // A wire may still follow the pointer: cancel it, then the graph must be the one it was.
      await page.keyboard.press('Escape');
      await expect(pseudo(page)).toHaveCount(0);
      expect(await wires(page)).toEqual(['t.seconds->n1.x']);
      expect(await saved(page)).toEqual(before);
    });
  }

  test('a saved graph with a wire from a node to itself is refused on import: the document check, not the editor, holds that (pin)', async ({ page }) => {
    // A self-wire is a cycle: the loader refuses it, even for unfinished work, before the editor's pipe sees a wire.
    await openStudio(page);
    const before = await nodes(page).count();
    const self = { ...GRAPH, edges: [...GRAPH.edges, { id: 'self', from: { node: 'a1', port: 'value' }, to: { node: 'a1', port: 'x' } }] };
    await page.setInputFiles('#file-import', { name: 'graph.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(self)) });
    await expect(page.locator('#log')).toContainText('graph contains a cycle', { timeout: 20_000 });
    await expect(nodes(page)).toHaveCount(before);
  });
});

/** TWO_WIRED, and a Scale Vector3 with nothing wired: an input a number cannot reach, next to one it can. */
const HIGHLIGHT = { ...TWO_WIRED, nodes: [...TWO_WIRED.nodes, { id: 's1', type: 'math.scaleVector3', params: {}, position: { x: 720, y: 0 } }] };
const marked = (page: Page) => page.locator('[data-wire]');

/** Every socket's state, by "node.side.port"; null for a socket that has none. */
const states = (page: Page) =>
  page.locator('.socket').evaluateAll((els) =>
    Object.fromEntries(
      (els as HTMLElement[]).map((el) => [
        `${el.closest<HTMLElement>('.studio-node')!.dataset.nodeId}.${el.dataset.side}.${el.dataset.key}`,
        el.dataset.wire ?? null,
      ]),
    ),
  );

/** Presses on a socket and moves off it, the button still down, until the highlight shows. */
async function pick(page: Page, at: { x: number; y: number }) {
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 30, at.y + 45, { steps: 3 });
  await expect(pseudo(page)).toHaveCount(1);
  await expect(marked(page)).not.toHaveCount(0);
}

/** The middle of a node's title: on the node, on no socket, so a drop there opens no menu. */
async function titleOf(page: Page, title: string) {
  return centre(titled(page, title).locator('.title span'));
}

/** What Time's `seconds` reaches in HIGHLIGHT. */
const FROM_TIME = {
  't.output.seconds': 'from',
  't.output.delta': 'away',
  'n1.input.x': 'target',
  'n1.output.value': 'away',
  'a1.input.x': 'target',
  'a1.output.value': 'away',
  'r1.input.x': 'target',
  'r1.output.value': 'away',
  's1.input.vector': 'away',
  's1.input.factor': 'target',
  's1.output.vector': 'away',
};

test.describe('compatible sockets stand out while a wire is picked (#222)', () => {
  test('from a number output: the inputs it can reach, the others, and its own socket', async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    await expect(marked(page)).toHaveCount(0);
    await pick(page, await centre(socket(page, 'Time', 'output', 'seconds')));
    expect(await states(page)).toEqual(FROM_TIME);
  });

  test("a wired input is a target, and its title says that the drop replaces its wire; a free one's does not", async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    const wired = socket(page, 'Round', 'input', 'x');
    await expect(wired).toHaveAttribute('title', 'Number');
    await pick(page, await centre(socket(page, 'Time', 'output', 'seconds')));
    await expect(wired).toHaveAttribute('data-wire', 'target');
    await expect(wired).toHaveAttribute('title', 'Number — the drop replaces its wire');
    await expect(socket(page, 'Absolute', 'input', 'x')).toHaveAttribute('title', 'Number');
    const title = await titleOf(page, 'Time');
    await page.mouse.move(title.x, title.y);
    await page.mouse.up();
    await expect(wired).toHaveAttribute('title', 'Number');
  });

  test('a drop on an input makes the wire and ends the highlight', async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    await pick(page, await centre(socket(page, 'Time', 'output', 'seconds')));
    const to = await centre(socket(page, 'Absolute', 'input', 'x'));
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => wires(page)).toContain('t.seconds->a1.x');
    await expect(marked(page)).toHaveCount(0);
  });

  test('a drop on the empty canvas opens the menu and ends the highlight', async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    await pick(page, await centre(socket(page, 'Time', 'output', 'seconds')));
    const editor = (await page.locator('#editor').boundingBox())!;
    await page.mouse.move(editor.x + 12, editor.y + editor.height - 12, { steps: 5 });
    await page.mouse.up();
    await expect(page.locator('.context-menu')).toBeVisible(); // the point was on the empty canvas
    await expect(marked(page)).toHaveCount(0);
  });

  test('undo and redo, by keys or by the toolbar, end the highlight and leave the wire in hand', async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    const from = await centre(socket(page, 'Time', 'output', 'seconds'));
    await drag(page, from, await centre(socket(page, 'Absolute', 'input', 'x')));
    await expect.poll(() => wires(page)).toContain('t.seconds->a1.x');
    // Enter on the focused button: a click of the mouse would drop the wire.
    const button = (id: string) => async () => {
      await page.locator(id).focus();
      await page.keyboard.press('Enter');
    };
    const steps: Array<[string, () => Promise<void>, boolean]> = [
      ['Ctrl+Z', () => page.keyboard.press('Control+z'), false],
      ['Ctrl+Shift+Z', () => page.keyboard.press('Control+Shift+z'), true],
      ['the Undo button', button('#btn-undo'), false],
      ['the Redo button', button('#btn-redo'), true],
    ];
    for (const [how, step, wired] of steps) {
      await pick(page, from);
      await step();
      await expect(marked(page), how).toHaveCount(0);
      await expect.poll(async () => (await wires(page)).includes('t.seconds->a1.x'), how).toBe(wired);
      await expect(marked(page), `${how}, done`).toHaveCount(0);
      await expect(pseudo(page), how).toHaveCount(1);
      const title = await titleOf(page, 'Time');
      await page.mouse.move(title.x, title.y);
      await page.mouse.up();
      await expect(pseudo(page), how).toHaveCount(0);
    }
  });

  test('a wire detached from an input: highlighted from its output, and its own input is a target that replaces nothing', async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    await pick(page, await centre(socket(page, 'Negate', 'input', 'x')));
    await expect.poll(() => wires(page)).toEqual(['a1.value->r1.x']);
    expect(await states(page)).toEqual(FROM_TIME);
    await expect(socket(page, 'Negate', 'input', 'x')).toHaveAttribute('title', 'Number');
    await expect(socket(page, 'Round', 'input', 'x')).toHaveAttribute('title', 'Number — the drop replaces its wire');
  });

  test("the larger dot moves nothing: its centre, the label, the node and the wires' ends", async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    const measure = () =>
      page.evaluate(() => {
        const inputs = [...document.querySelectorAll<HTMLElement>('.port.input')].map((port) => {
          const dot = port.querySelector<HTMLElement>('.socket')!;
          const label = port.querySelector<HTMLElement>('.port-label')!;
          return { x: dot.offsetLeft + dot.offsetWidth / 2, y: dot.offsetTop + dot.offsetHeight / 2, label: label.offsetLeft, labelTop: label.offsetTop };
        });
        const sizes = [...document.querySelectorAll<HTMLElement>('.studio-node')].map((n) => [n.offsetWidth, n.offsetHeight]);
        const paths = [...document.querySelectorAll('svg.connection path:not(.pseudo)')].map((p) => p.getAttribute('d'));
        return { inputs, sizes, paths };
      });
    const target = socket(page, 'Absolute', 'input', 'x');
    const before = await measure();
    const at = await centre(target);
    await expect(target).toHaveCSS('width', '16px');
    await pick(page, await centre(socket(page, 'Time', 'output', 'seconds')));
    await expect(target).toHaveCSS('width', '20px');
    expect(await measure()).toEqual(before);
    const during = await centre(target);
    expect(Math.hypot(during.x - at.x, during.y - at.y)).toBeLessThan(0.1);
    // The hover's scale still applies to the larger dot.
    await page.mouse.move(at.x, at.y, { steps: 5 });
    await expect(target).toHaveCSS('transform', 'matrix(1.25, 0, 0, 1.25, 0, 0)');
  });

  test('a param edited and every node redrawn while a wire is picked keep the highlight (pin)', async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    const speed = titled(page, 'Time').locator('.param input[type=number]');
    await speed.focus(); // a press on a socket leaves the focus there
    await pick(page, await centre(socket(page, 'Time', 'output', 'seconds')));
    await page.keyboard.press('ArrowUp');
    await expect.poll(async () => (await saved(page)).nodes.find((n) => n.id === 't')).toMatchObject({ params: { speed: 1.1 } });
    expect(await states(page)).toEqual(FROM_TIME);
    await speed.blur();
    await page.keyboard.press('Control+a');
    await expect(page.locator('.studio-node.selected')).toHaveCount(HIGHLIGHT.nodes.length);
    expect(await states(page)).toEqual(FROM_TIME);
  });

  test("the picked socket's node deleted ends the highlight and the wire: the release on the canvas opens no menu", async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    const title = await titleOf(page, 'Time');
    await page.mouse.click(title.x, title.y);
    await expect(page.locator('.studio-node.selected')).toHaveCount(1);
    await pick(page, await centre(socket(page, 'Time', 'output', 'seconds')));
    await page.keyboard.press('Delete');
    await expect(titled(page, 'Time')).toHaveCount(0);
    await nothingInHand(page, ['a1.value->r1.x'], 'after Delete');
    const empty = await emptyPoint(page);
    await page.mouse.move(empty.x, empty.y, { steps: 5 });
    await page.mouse.up();
    await nothingInHand(page, ['a1.value->r1.x'], 'after the release');
  });

  test("the picked socket's node deleted after an undo, which ended the highlight only, ends the wire", async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    const from = await centre(socket(page, 'Time', 'output', 'seconds'));
    await drag(page, from, await centre(socket(page, 'Absolute', 'input', 'x')));
    await expect.poll(() => wires(page)).toContain('t.seconds->a1.x');
    const title = await titleOf(page, 'Time');
    await page.mouse.click(title.x, title.y);
    await expect(selected(page)).toHaveCount(1);
    await pick(page, from);
    await page.keyboard.press('Control+z');
    await expect.poll(() => wires(page)).not.toContain('t.seconds->a1.x');
    await expect(pseudo(page)).toHaveCount(1);
    await page.keyboard.press('Delete');
    await expect(titled(page, 'Time')).toHaveCount(0);
    await nothingInHand(page, ['a1.value->r1.x'], 'after Delete');
    await page.mouse.up();
  });

  test('a wire detached from an input outlives the node it was detached from (pin)', async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    const title = await titleOf(page, 'Negate');
    await page.mouse.click(title.x, title.y);
    await expect(selected(page)).toHaveCount(1);
    await pick(page, await centre(socket(page, 'Negate', 'input', 'x')));
    await page.keyboard.press('Delete');
    await expect(titled(page, 'Negate')).toHaveCount(0);
    await expect(pseudo(page)).toHaveCount(1);
    await expect(socket(page, 'Absolute', 'input', 'x')).toHaveAttribute('data-wire', 'target');
    const to = await centre(socket(page, 'Absolute', 'input', 'x'));
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await page.mouse.up();
    await expect.poll(() => wires(page)).toEqual(['a1.value->r1.x', 't.seconds->a1.x']);
  });

  test('a graph loaded while a wire is in hand ends it, even with the same node ids and ports', async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    const picked = await centre(socket(page, 'Time', 'output', 'seconds'));
    await page.mouse.click(picked.x, picked.y);
    await expect(pseudo(page)).toHaveCount(1);
    await expect(marked(page)).not.toHaveCount(0);
    // HIGHLIGHT without Scale Vector3: the count tells that the load landed.
    await page.setInputFiles('#file-import', { name: 'graph.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(TWO_WIRED)) });
    await expect(nodes(page)).toHaveCount(TWO_WIRED.nodes.length);
    await expect.poll(async () => (await saved(page)).nodes.length).toBe(TWO_WIRED.nodes.length);
    const before = ['a1.value->r1.x', 't.seconds->n1.x'];
    await nothingInHand(page, before, 'after the load');
    const to = await centre(socket(page, 'Absolute', 'input', 'x'));
    await page.mouse.click(to.x, to.y);
    // The click picks a wire of its own from that free input: Escape ends it, and no wire was made.
    await page.keyboard.press('Escape');
    await nothingInHand(page, before, 'after the click on an input');
    await drag(page, await centre(socket(page, 'Time', 'output', 'seconds')), await centre(socket(page, 'Absolute', 'input', 'x')));
    await expect.poll(() => wires(page)).toEqual(['a1.value->r1.x', 't.seconds->a1.x', 't.seconds->n1.x']);
  });

  test('a node deleted while a wire is picked comes back from an undo without its highlight', async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    const title = await titleOf(page, 'Scale Vector3');
    await page.mouse.click(title.x, title.y);
    await expect(page.locator('.studio-node.selected')).toHaveCount(1);
    await pick(page, await centre(socket(page, 'Time', 'output', 'seconds')));
    await page.keyboard.press('Delete');
    await expect(titled(page, 'Scale Vector3')).toHaveCount(0);
    await expect(marked(page)).not.toHaveCount(0); // the others keep theirs
    await page.keyboard.press('Control+z');
    await expect(titled(page, 'Scale Vector3')).toHaveCount(1);
    await expect(marked(page)).toHaveCount(0);
  });
});

const menu = (page: Page) => page.locator('.context-menu');
const selected = (page: Page) => page.locator('.studio-node.selected');

/** A point on the empty canvas: in the editor's bottom left corner, under every node. */
async function emptyPoint(page: Page) {
  const editor = (await page.locator('#editor').boundingBox())!;
  return { x: editor.x + 12, y: editor.y + editor.height - 12 };
}

/**
 * Every node selected, after a click on the empty canvas: the last release a drop menu could open at is there, so a
 * cancelled wire that opened one would show it.
 */
async function selectAll(page: Page) {
  const empty = await emptyPoint(page);
  await page.mouse.click(empty.x, empty.y);
  await page.keyboard.press('Control+a');
  await expect(selected(page)).toHaveCount(HIGHLIGHT.nodes.length);
}

/** No wire in hand, no highlight, no menu, and the graph's wires are these. */
async function nothingInHand(page: Page, expected: string[], when: string) {
  await expect(pseudo(page), when).toHaveCount(0);
  await expect(marked(page), when).toHaveCount(0);
  await expect(menu(page), when).toHaveCount(0);
  expect(await wires(page), when).toEqual(expected);
}

test.describe('Escape cancels the wire in hand (#222)', () => {
  const BEFORE = ['a1.value->r1.x', 't.seconds->n1.x'];
  const seconds = (page: Page) => centre(socket(page, 'Time', 'output', 'seconds'));
  const absolute = (page: Page) => centre(socket(page, 'Absolute', 'input', 'x'));

  for (const [where, releaseAt] of [['a compatible input', absolute], ['the empty canvas', emptyPoint]] as const) {
    test(`during a drag: no wire, no menu, the selection kept; the release on ${where} does nothing, and the next wire works`, async ({ page }) => {
      await openGraph(page, HIGHLIGHT);
      await selectAll(page);
      const before = await saved(page);
      await pick(page, await seconds(page));
      await page.keyboard.press('Escape');
      await nothingInHand(page, BEFORE, 'after Escape');
      await expect(selected(page)).toHaveCount(HIGHLIGHT.nodes.length);
      const at = await releaseAt(page);
      await page.mouse.move(at.x, at.y, { steps: 5 });
      await nothingInHand(page, BEFORE, 'moved, the button still down');
      await page.mouse.up();
      // The pointer moves on: a wire picked by the release would follow it.
      await page.mouse.move(at.x + 30, at.y - 30, { steps: 3 });
      await nothingInHand(page, BEFORE, 'after the release');
      await expect(selected(page)).toHaveCount(HIGHLIGHT.nodes.length);
      expect(await saved(page)).toEqual(before);
      // A fresh wire: dropped on the canvas it opens its menu, dropped on an input it is made.
      await drag(page, await seconds(page), await emptyPoint(page));
      await expect(menu(page)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(menu(page)).toHaveCount(0);
      await drag(page, await seconds(page), await absolute(page));
      await expect.poll(() => wires(page)).toEqual(['a1.value->r1.x', 't.seconds->a1.x', 't.seconds->n1.x']);
    });
  }

  test('between two clicks: no button is down, and the second click makes no wire', async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    await selectAll(page);
    const from = await seconds(page);
    await page.mouse.click(from.x, from.y);
    await page.mouse.move(from.x + 30, from.y + 45, { steps: 3 });
    await expect(pseudo(page)).toHaveCount(1);
    // Held down, the key repeats: the first press is for the wire, and the others must not unselect.
    await page.keyboard.down('Escape');
    await page.keyboard.down('Escape');
    await page.keyboard.up('Escape');
    await nothingInHand(page, BEFORE, 'after Escape');
    await expect(selected(page)).toHaveCount(HIGHLIGHT.nodes.length);
    const empty = await emptyPoint(page);
    await page.mouse.click(empty.x, empty.y);
    await nothingInHand(page, BEFORE, 'after a click on the canvas');
    await clickClick(page, from, await absolute(page));
    await expect.poll(() => wires(page)).toEqual(['a1.value->r1.x', 't.seconds->a1.x', 't.seconds->n1.x']);
  });

  test('with the focus in a field, of a node or outside the editor', async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    for (const field of [page.locator('#graph-name'), titled(page, 'Time').locator('.param input[type=number]')]) {
      await field.focus();
      await pick(page, await seconds(page));
      await expect(field).toBeFocused(); // the press on the socket left it there
      await page.keyboard.press('Escape');
      await nothingInHand(page, BEFORE, 'after Escape');
      await page.mouse.up();
      await nothingInHand(page, BEFORE, 'after the release');
    }
  });

  test('in the script dialog it closes the dialog only; the next one, outside it, cancels the wire', async ({ page }) => {
    const script = { id: 'script', type: 'script.lite', params: {}, position: { x: 720, y: 300 } };
    await openGraph(page, { ...HIGHLIGHT, nodes: [...HIGHLIGHT.nodes, script] } as unknown as typeof GRAPH);
    const from = await seconds(page);
    await page.mouse.click(from.x, from.y);
    await expect(pseudo(page)).toHaveCount(1);
    // By the keyboard: a click on the button would drop the wire.
    await page.locator('.script-edit').focus();
    await page.keyboard.press('Enter');
    const dialog = page.locator('#script-panel');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('textarea')).toBeFocused();
    await expect(pseudo(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(pseudo(page)).toHaveCount(1);
    await expect(socket(page, 'Absolute', 'input', 'x')).toHaveAttribute('data-wire', 'target');
    await page.keyboard.press('Escape');
    await nothingInHand(page, BEFORE, 'after the second Escape');
  });

  test('held down in the script dialog it closes the dialog, and its repeats leave the wire; a fresh press cancels it', async ({ page }) => {
    const script = { id: 'script', type: 'script.lite', params: {}, position: { x: 720, y: 300 } };
    await openGraph(page, { ...HIGHLIGHT, nodes: [...HIGHLIGHT.nodes, script] } as unknown as typeof GRAPH);
    const from = await seconds(page);
    await page.mouse.click(from.x, from.y);
    await page.locator('.script-edit').focus();
    await page.keyboard.press('Enter');
    const dialog = page.locator('#script-panel');
    await expect(dialog.locator('textarea')).toBeFocused();
    await expect(pseudo(page)).toHaveCount(1);
    await page.evaluate(() => {
      const seen: string[] = [];
      (window as unknown as { escapes: string[] }).escapes = seen;
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') seen.push(`${e.repeat ? 'repeat' : 'press'} ${(e.target as Element).closest('dialog') ? 'inside' : 'outside'}`);
      }, true);
    });
    // A key already down repeats: Playwright sets `repeat` on these.
    await page.keyboard.down('Escape');
    await expect(dialog).toBeHidden();
    await page.keyboard.down('Escape');
    await page.keyboard.down('Escape');
    await page.keyboard.up('Escape');
    expect(await page.evaluate(() => (window as unknown as { escapes: string[] }).escapes)).toEqual(['press inside', 'repeat outside', 'repeat outside']);
    await expect(pseudo(page)).toHaveCount(1);
    await expect(socket(page, 'Absolute', 'input', 'x')).toHaveAttribute('data-wire', 'target');
    await page.keyboard.press('Escape');
    await nothingInHand(page, BEFORE, 'after the fresh press');
  });

  test('after an undo, which ended the highlight but not the wire', async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    await drag(page, await seconds(page), await absolute(page));
    await expect.poll(() => wires(page)).toContain('t.seconds->a1.x');
    await selectAll(page);
    await pick(page, await seconds(page));
    await page.keyboard.press('Control+z');
    await expect.poll(() => wires(page)).toEqual(BEFORE);
    await expect(marked(page)).toHaveCount(0);
    await expect(pseudo(page)).toHaveCount(1);
    await page.keyboard.press('Escape');
    await nothingInHand(page, BEFORE, 'after Escape');
    await expect(selected(page)).toHaveCount(HIGHLIGHT.nodes.length);
    await page.mouse.up();
    await nothingInHand(page, BEFORE, 'after the release');
  });

  test('a wire detached from an input is deleted, and one undo brings it back', async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    await selectAll(page);
    await pick(page, await centre(socket(page, 'Negate', 'input', 'x')));
    await expect.poll(() => wires(page)).toEqual(['a1.value->r1.x']);
    await page.keyboard.press('Escape');
    await nothingInHand(page, ['a1.value->r1.x'], 'after Escape');
    await page.mouse.up();
    await nothingInHand(page, ['a1.value->r1.x'], 'after the release');
    await page.keyboard.press('Control+z');
    await expect.poll(() => wires(page)).toEqual(BEFORE);
  });

  test('with no wire in hand it unselects, also after a wire was made (pin)', async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    await selectAll(page);
    await page.keyboard.press('Escape');
    await expect(selected(page)).toHaveCount(0);
    await drag(page, await seconds(page), await absolute(page));
    await expect.poll(() => wires(page)).toContain('t.seconds->a1.x');
    await selectAll(page);
    await page.keyboard.press('Escape');
    await expect(selected(page)).toHaveCount(0);
  });

  test("with a dropped wire's menu open it closes the menu only: the selection stays (pin)", async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    await selectAll(page);
    await drag(page, await seconds(page), await emptyPoint(page));
    await expect(menu(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await nothingInHand(page, BEFORE, 'after Escape');
    await expect(selected(page)).toHaveCount(HIGHLIGHT.nodes.length);
  });
});

test.describe('the touch area of a socket while a wire is picked (#222)', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1280, height: 720 } });

  test('stays 36 × 24 px around the larger dot (pin)', async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    const target = socket(page, 'Absolute', 'input', 'x');
    /** Whether a point this many graph px from the dot's centre hits the socket. */
    const hits = () =>
      target.evaluate((el: HTMLElement) => {
        const r = el.getBoundingClientRect();
        const k = r.width / el.offsetWidth;
        const hit = (dx: number, dy: number) => document.elementFromPoint(r.left + r.width / 2 + dx * k, r.top + r.height / 2 + dy * k) === el;
        // 11 on the right, past the larger dot (10): an optional port's label, drawn over the area, starts at 14.
        return { left: hit(-16, 0), right: hit(11, 0), top: hit(0, -11), bottom: hit(0, 11), outside: hit(-20, 0) };
      });
    const around = { left: true, right: true, top: true, bottom: true, outside: false };
    expect(await hits()).toEqual(around);
    await pick(page, await centre(socket(page, 'Time', 'output', 'seconds')));
    await expect(target).toHaveCSS('width', '20px');
    expect(await hits()).toEqual(around);
  });
});

/** The pointer events the page gets, to tell a finger from a mouse before checking what it did. */
async function recordPointers(page: Page) {
  await page.evaluate(() => {
    const log: string[] = [];
    (window as unknown as { __pointers: string[] }).__pointers = log;
    window.addEventListener('pointerdown', (e) => log.push((e as PointerEvent).pointerType), true);
  });
}

/** A finger, and only a finger: a coarse pointer, and every pointerdown the page got is a touch. */
async function onlyTouch(page: Page) {
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
  const seen = await page.evaluate(() => (window as unknown as { __pointers: string[] }).__pointers);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every((type) => type === 'touch'), `pointerdown types: ${seen.join(', ')}`).toBe(true);
  expect(seen).not.toContain('mouse');
}

test.describe('the highlight with a finger (#222)', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1280, height: 720 } });

  async function start(page: Page) {
    await openGraph(page, HIGHLIGHT);
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    await recordPointers(page);
  }

  /** A tap on the output: the wire follows, and the highlight shows, with no button down. */
  async function tapSeconds(page: Page) {
    await touchTap(page, await centre(socket(page, 'Time', 'output', 'seconds')));
    await expect(pseudo(page)).toHaveCount(1);
    await expect(marked(page)).not.toHaveCount(0);
  }

  test('a tap on an output highlights the inputs it reaches; a tap on a wired input replaces its wire', async ({ page }) => {
    await start(page);
    await tapSeconds(page);
    expect(await states(page)).toEqual(FROM_TIME);
    await touchTap(page, await centre(socket(page, 'Round', 'input', 'x')));
    await expect.poll(() => wires(page)).toEqual(['t.seconds->n1.x', 't.seconds->r1.x']);
    await expect(pseudo(page)).toHaveCount(0);
    await expect(marked(page)).toHaveCount(0);
    await onlyTouch(page);
  });

  test('a tap on an output, then on a free input, makes the wire and ends the highlight', async ({ page }) => {
    await start(page);
    await tapSeconds(page);
    await touchTap(page, await centre(socket(page, 'Absolute', 'input', 'x')));
    await expect.poll(() => wires(page)).toContain('t.seconds->a1.x');
    await expect(pseudo(page)).toHaveCount(0);
    await expect(marked(page)).toHaveCount(0);
    await onlyTouch(page);
  });

  test('a finger drag: the highlight is on while the finger is down, and ends when it lifts', async ({ page }) => {
    await start(page);
    const from = await centre(socket(page, 'Time', 'output', 'seconds'));
    const to = await centre(socket(page, 'Absolute', 'input', 'x'));
    const finger = await touchDown(page, from);
    await touchMoveTo(finger, { x: from.x + 30, y: from.y + 45 }, 3);
    await expect(pseudo(page)).toHaveCount(1);
    await expect.poll(() => states(page)).toEqual(FROM_TIME);
    await touchMoveTo(finger, to, 8);
    expect(await states(page)).toEqual(FROM_TIME);
    await touchUp(finger);
    await expect.poll(() => wires(page)).toContain('t.seconds->a1.x');
    await expect(pseudo(page)).toHaveCount(0);
    await expect(marked(page)).toHaveCount(0);
    await onlyTouch(page);
  });

  test('a tap on an output, then on the empty canvas, ends the highlight', async ({ page }) => {
    await start(page);
    await tapSeconds(page);
    await touchTap(page, await emptyPoint(page));
    await expect(marked(page)).toHaveCount(0);
    await expect(pseudo(page)).toHaveCount(0);
    expect(await wires(page)).toEqual(['a1.value->r1.x', 't.seconds->n1.x']);
    await onlyTouch(page);
  });
});

/**
 * Time, a macro (a number input `factor`, a vector input `vector` and a number output `out`, over Scale Vector3 and
 * Negate), a Negate and an Absolute outside. Inside the macro: the same Negate and Scale Vector3.
 */
const WITH_MACRO = {
  format: 'webarkit-studio/graph',
  version: 6,
  name: 'wire-highlight-macro',
  nodes: [
    { id: 't', type: 'math.time', params: {}, position: { x: 0, y: 0 } },
    { id: 'm1', type: 'macro', params: { definition: 'def1' }, position: { x: 360, y: 0 } },
    { id: 'o1', type: 'math.negate', params: {}, position: { x: 720, y: 0 } },
    { id: 'a1', type: 'math.abs', params: {}, position: { x: 720, y: 300 } },
    { id: 'v1', type: 'math.scaleVector3', params: {}, position: { x: 720, y: 600 } },
  ],
  edges: [],
  macros: {
    def1: {
      name: 'Folded',
      nodes: [
        { id: 'n1', type: 'math.negate', params: {}, position: { x: 0, y: 0 } },
        { id: 's1', type: 'math.scaleVector3', params: {}, position: { x: 400, y: 0 } },
      ],
      edges: [],
      inputs: { factor: { node: 's1', port: 'factor' }, vector: { node: 's1', port: 'vector' } },
      outputs: { out: { node: 'n1', port: 'value' } },
      params: {},
    },
  },
};

/** What the sockets in view say, for the keys named: a socket that is not among them is not checked. */
async function statesOf(page: Page, keys: string[]) {
  const all = await states(page);
  return Object.fromEntries(keys.map((key) => [key, all[key] ?? 'missing']));
}

test.describe('the highlight in a macro (#222)', () => {
  test("a number output outside marks the macro's number input a target, and its other input away", async ({ page }) => {
    await openGraph(page, WITH_MACRO as unknown as typeof GRAPH);
    await pick(page, await centre(socket(page, 'Time', 'output', 'seconds')));
    expect(await statesOf(page, ['t.output.seconds', 'm1.input.factor', 'm1.input.vector', 'm1.output.out', 'o1.input.x', 'a1.input.x'])).toEqual({
      't.output.seconds': 'from',
      'm1.input.factor': 'target',
      'm1.input.vector': 'away',
      'm1.output.out': 'away',
      'o1.input.x': 'target',
      'a1.input.x': 'target',
    });
  });

  test("the macro node's own output marks its own inputs away, and the number inputs outside a target", async ({ page }) => {
    await openGraph(page, WITH_MACRO as unknown as typeof GRAPH);
    await pick(page, await centre(socket(page, 'Folded', 'output', 'out')));
    expect(await statesOf(page, ['m1.output.out', 'm1.input.factor', 'm1.input.vector', 'o1.input.x', 'a1.input.x', 'v1.input.vector', 't.output.seconds'])).toEqual({
      'm1.output.out': 'from',
      'm1.input.factor': 'away',
      'm1.input.vector': 'away',
      'o1.input.x': 'target',
      'a1.input.x': 'target',
      'v1.input.vector': 'away', // outside, and not a number
      't.output.seconds': 'away',
    });
  });

  test("a drop on the macro's number input makes the wire", async ({ page }) => {
    await openGraph(page, WITH_MACRO as unknown as typeof GRAPH);
    await drag(page, await centre(socket(page, 'Time', 'output', 'seconds')), await centre(socket(page, 'Folded', 'input', 'factor')));
    await expect.poll(() => wires(page)).toEqual(['t.seconds->m1.factor']);
    await expect(marked(page)).toHaveCount(0);
  });

  test('Enter and Leave by the keyboard end the wire in hand', async ({ page }) => {
    await openGraph(page, WITH_MACRO as unknown as typeof GRAPH);
    const picked = await centre(socket(page, 'Time', 'output', 'seconds'));
    await page.mouse.click(picked.x, picked.y);
    await expect(pseudo(page)).toHaveCount(1);
    // The Menu key with the focus in the node: no pointer event, where a right-click's release would drop the wire.
    await titled(page, 'Folded').locator('.title button').focus();
    await page.keyboard.press('ContextMenu');
    await expect(menu(page).locator('.item.active')).toHaveText(/Enter macro/);
    await expect(pseudo(page)).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect(page.locator('#macro-path')).toBeVisible();
    await expect(nodes(page)).toHaveCount(2);
    await nothingInHand(page, [], 'after Enter');

    const inner = await centre(socket(page, 'Negate', 'output', 'value'));
    await page.mouse.click(inner.x, inner.y);
    await expect(pseudo(page)).toHaveCount(1);
    await page.locator('#btn-leave-macro').focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#macro-path')).toBeHidden();
    await expect(nodes(page)).toHaveCount(WITH_MACRO.nodes.length);
    await nothingInHand(page, [], 'after Leave');
  });

  test('inside the macro a pick highlights the inner sockets the same way', async ({ page }) => {
    await openGraph(page, WITH_MACRO as unknown as typeof GRAPH);
    await titled(page, 'Folded').locator('.title').click({ button: 'right' });
    await page.locator('.context-menu .item', { hasText: 'Enter macro' }).click();
    await expect(page.locator('#macro-path')).toBeVisible();
    await expect(nodes(page)).toHaveCount(2);
    await pick(page, await centre(socket(page, 'Negate', 'output', 'value')));
    expect(await states(page)).toEqual({
      'n1.input.x': 'away', // its own node
      'n1.output.value': 'from',
      's1.input.vector': 'away', // not a number
      's1.input.factor': 'target',
      's1.output.vector': 'away', // an output
    });
    await page.mouse.up();
    await expect(marked(page)).toHaveCount(0);
  });
});

/** Time, an Absolute and a Scale Vector3, close enough for the fit at load to draw them on a 390 px screen. */
const NARROW = {
  ...GRAPH,
  name: 'wire-highlight-narrow',
  nodes: [
    { id: 't', type: 'math.time', params: {}, position: { x: 0, y: 0 } },
    { id: 'a1', type: 'math.abs', params: {}, position: { x: 0, y: 160 } },
    { id: 's1', type: 'math.scaleVector3', params: {}, position: { x: 0, y: 320 } },
  ],
  edges: [],
};

test.describe('the highlight at the narrow size (#222)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('on the Graph tab a tap on an output highlights the inputs it reaches, and a tap on one makes the wire', async ({ page }) => {
    await openGraph(page, NARROW);
    await expect(page.locator('nav.tabs [role=tab][data-tab=graph]')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#editor')).toBeVisible();
    await recordPointers(page);
    await touchTap(page, await centre(socket(page, 'Time', 'output', 'seconds')));
    await expect(pseudo(page)).toHaveCount(1);
    await expect(marked(page)).not.toHaveCount(0);
    expect(await states(page)).toEqual({
      't.output.seconds': 'from',
      't.output.delta': 'away',
      'a1.input.x': 'target',
      'a1.output.value': 'away',
      's1.input.vector': 'away',
      's1.input.factor': 'target',
      's1.output.vector': 'away',
    });
    // The studio's own fit (at load) put every target in the editor: no scroll of ours brought it there.
    const view = (await page.locator('#editor').boundingBox())!;
    for (const target of [socket(page, 'Absolute', 'input', 'x'), socket(page, 'Scale Vector3', 'input', 'factor')]) {
      const b = (await target.boundingBox())!;
      expect(b.x >= view.x && b.y >= view.y && b.x + b.width <= view.x + view.width && b.y + b.height <= view.y + view.height, 'the target is in view').toBe(true);
    }
    await touchTap(page, await centre(socket(page, 'Absolute', 'input', 'x')));
    await expect.poll(() => wires(page)).toEqual(['t.seconds->a1.x']);
    await expect(pseudo(page)).toHaveCount(0);
    await expect(marked(page)).toHaveCount(0);
    await onlyTouch(page);
  });
});

test.describe('the look of a socket while a wire is picked (#222)', () => {
  /** The colour of `--text`, as the browser computes it. */
  const textColour = (page: Page) =>
    page.evaluate(() => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--text)';
      document.body.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    });
  const look = (locator: ReturnType<typeof socket>) =>
    locator.evaluate((el) => {
      const s = getComputedStyle(el);
      return { boxShadow: s.boxShadow, opacity: Number(s.opacity), transitionDuration: s.transitionDuration };
    });
  const NO_RING = 'none';

  async function picked(page: Page) {
    await openGraph(page, HIGHLIGHT);
    await pick(page, await centre(socket(page, 'Time', 'output', 'seconds')));
    // The three sockets read below, in the states they are read for: what each state looks like is the point here.
    expect(await statesOf(page, ['a1.input.x', 'n1.output.value', 't.output.seconds'])).toEqual({
      'a1.input.x': 'target',
      'n1.output.value': 'away',
      't.output.seconds': 'from',
    });
  }

  test('a target has a 3 px ring in the text colour, an away socket fades with no ring, the picked one is whole', async ({ page }) => {
    await picked(page);
    const ring = `${await textColour(page)} 0px 0px 0px 3px`;
    expect((await look(socket(page, 'Absolute', 'input', 'x'))).boxShadow).toBe(ring);
    const away = await look(socket(page, 'Negate', 'output', 'value'));
    expect(away.opacity).toBeLessThan(1);
    expect(away.boxShadow).toBe(NO_RING);
    const from = await look(socket(page, 'Time', 'output', 'seconds'));
    expect(from.opacity).toBe(1);
    expect(from.boxShadow).toBe(NO_RING);
  });

  // No rule sets a transition today: the check guards against one being added.
  test('with reduced motion nothing animates, and the ring and the fade are still there (pin)', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await picked(page);
    const ring = `${await textColour(page)} 0px 0px 0px 3px`;
    const target = await look(socket(page, 'Absolute', 'input', 'x'));
    const away = await look(socket(page, 'Negate', 'output', 'value'));
    expect(target.transitionDuration).toBe('0s');
    expect(away.transitionDuration).toBe('0s');
    expect(target.boxShadow).toBe(ring);
    expect(away.opacity).toBeLessThan(1);
  });

  test('control: the same socket without its data-wire attribute has no ring', async ({ page }) => {
    await picked(page);
    const target = socket(page, 'Absolute', 'input', 'x');
    await target.evaluate((el) => el.removeAttribute('data-wire'));
    expect((await look(target)).boxShadow).toBe(NO_RING);
  });
});
