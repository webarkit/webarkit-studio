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

  test("the picked socket's node deleted ends the highlight", async ({ page }) => {
    await openGraph(page, HIGHLIGHT);
    const title = await titleOf(page, 'Time');
    await page.mouse.click(title.x, title.y);
    await expect(page.locator('.studio-node.selected')).toHaveCount(1);
    await pick(page, await centre(socket(page, 'Time', 'output', 'seconds')));
    await page.keyboard.press('Delete');
    await expect(titled(page, 'Time')).toHaveCount(0);
    await expect(marked(page)).toHaveCount(0);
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

test.describe('the highlight with a finger (#222)', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1280, height: 720 } });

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
