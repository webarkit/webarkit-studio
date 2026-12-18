// Compatible sockets while wiring (#222).
import { expect, test, type Page } from '@playwright/test';
import { openStudio } from './helpers';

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
      if (await pseudo(page).count()) await page.mouse.click(700, 600);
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
