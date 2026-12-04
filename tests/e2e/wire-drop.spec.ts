// A wire dropped on the empty canvas (#193): a menu of the node types it can wire to, and a pick adds the node there,
// wired, as one undo step. A detached wire dropped on the canvas, and a wire dropped on a node's body, open no menu.
import { expect, test, type Page } from '@playwright/test';
import { NODE_CATALOG, type NodeDefinition } from '../../src/nodes/catalog';
import { NODES as NFT_NODES } from '../../plugins/jsartoolkit-nft/catalog';
import { effectiveDefinition } from '../../src/core/script';
import { openStudio } from './helpers';

type Doc = { nodes: Array<{ id: string; type: string; position: { x: number; y: number } }>; edges: Array<{ id: string; from: { node: string; port: string }; to: { node: string; port: string } }> };

/** Time → Negate (wired), and an Absolute with nothing on its input, below. */
const GRAPH = {
  format: 'webarkit-studio/graph',
  version: 6,
  name: 'wire-drop',
  nodes: [
    { id: 't', type: 'math.time', params: {}, position: { x: 0, y: 0 } },
    { id: 'n1', type: 'math.negate', params: {}, position: { x: 360, y: 0 } },
    { id: 'a1', type: 'math.abs', params: {}, position: { x: 360, y: 300 } },
  ],
  edges: [{ id: 'e1', from: { node: 't', port: 'seconds' }, to: { node: 'n1', port: 'x' } }],
};

/** The catalog the page has: the core's, and the jsartoolkitNFT plugin's nodes (`src/plugins/host.ts`). */
const CATALOG: Record<string, NodeDefinition> = { ...NODE_CATALOG, ...Object.fromEntries(NFT_NODES.map((d) => [d.type, d])) };
const ADDABLE = Object.values(CATALOG).filter((d) => d.type !== 'macro');

const nodes = (page: Page) => page.locator('.studio-node');
const titled = (page: Page, title: string) => page.locator(`.studio-node:has(.title span:text-is("${title}"))`);
const socket = (page: Page, title: string, side: 'input' | 'output', key: string) => titled(page, title).locator(`.socket[data-side=${side}][data-key=${key}]`);
const saved = (page: Page): Promise<Doc> => page.evaluate(() => JSON.parse(localStorage.getItem('webarkit-studio:autosave')!));
const menu = (page: Page) => page.locator('.context-menu');
const pseudo = (page: Page) => page.locator('svg.connection path.pseudo');

/** The menu's entries, label only (the `small` detail left out). */
const entryLabels = (page: Page) =>
  menu(page)
    .locator('.item')
    .evaluateAll((els) =>
      els.map((el) =>
        Array.from(el.childNodes)
          .filter((n) => n.nodeType === Node.TEXT_NODE)
          .map((n) => n.textContent)
          .join('')
          .trim(),
      ),
    );

async function openGraph(page: Page) {
  await openStudio(page);
  await page.setInputFiles('#file-import', { name: 'graph.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(GRAPH)) });
  await expect(nodes(page)).toHaveCount(3);
  await expect(titled(page, 'Absolute')).toHaveCount(1);
  await expect.poll(async () => (await saved(page))?.nodes?.length).toBe(3);
}

/** A point on the empty canvas: inside the editor, on no node, no wire and not on the minimap. */
async function emptyPoint(page: Page): Promise<{ x: number; y: number }> {
  const at = await page.evaluate(() => {
    const editor = document.querySelector('#editor')!.getBoundingClientRect();
    for (let fy = 0.9; fy > 0.1; fy -= 0.05) {
      for (let fx = 0.1; fx < 0.6; fx += 0.05) {
        const x = Math.round(editor.left + editor.width * fx);
        const y = Math.round(editor.top + editor.height * fy);
        const hits = document.elementsFromPoint(x, y);
        if (!hits.length || !document.querySelector('#editor')!.contains(hits[0])) continue;
        if (hits.some((el) => el.closest('.studio-node, .minimap, svg.connection, .context-menu'))) continue;
        // Away from every node, so a node's box measured later is not near it by chance.
        const near = [...document.querySelectorAll('.studio-node')].some((n) => {
          const r = n.getBoundingClientRect();
          return x > r.left - 40 && x < r.right + 40 && y > r.top - 40 && y < r.bottom + 40;
        });
        if (!near) return { x, y };
      }
    }
    return null;
  });
  expect(at, 'an empty point on the canvas').not.toBeNull();
  return at!;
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

/** The ports of the other side a wire from a `number` socket can reach, read from the catalog: "Label · Port". */
function expectedLabels(side: 'output' | 'input'): Set<string> {
  const labels = new Set<string>();
  for (const base of ADDABLE) {
    const def = effectiveDefinition({ type: base.type, params: {} }, CATALOG) ?? base;
    const ports = side === 'output' ? def.inputs : def.outputs;
    for (const spec of Object.values(ports)) {
      // From an output, an input of the same type or `any`; from an input of type number, a `number` output only.
      const fits = side === 'output' ? spec.type === 'number' || spec.type === 'any' : spec.type === 'number';
      if (fits) labels.add(`${def.label} · ${spec.label}`);
    }
  }
  return labels;
}

test.describe('a wire dropped on the canvas (#193)', () => {
  test('from a number output: a menu of compatible ports; Lerp · A adds a wired Lerp there; one undo removes both', async ({ page }) => {
    await openGraph(page);
    const before = await saved(page);
    const at = await emptyPoint(page);
    await drag(page, await centre(socket(page, 'Time', 'output', 'seconds')), at);
    await expect(menu(page)).toBeVisible();
    await expect(menu(page).locator('input[type=search]')).toBeFocused(); // a mouse: the search field, as the right-click menu
    const labels = await entryLabels(page);
    const expected = expectedLabels('output');
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) expect(expected.has(label), `"${label}" takes a number`).toBe(true);
    expect(new Set(labels)).toEqual(expected);
    expect(labels).toContain('Lerp · A');
    expect(labels).toContain('Lerp · B');

    await menu(page).locator('.item', { hasText: 'Lerp · A' }).first().click();
    await expect(menu(page)).toBeHidden();
    await expect(titled(page, 'Lerp')).toHaveCount(1);
    // From an output, the node's top-left corner is at the drop point.
    const box = (await titled(page, 'Lerp').boundingBox())!;
    expect(Math.abs(box.x - at.x)).toBeLessThan(12);
    expect(Math.abs(box.y - at.y)).toBeLessThan(12);
    await expect.poll(async () => (await saved(page)).edges.length).toBe(before.edges.length + 1);
    const after = await saved(page);
    const lerp = after.nodes.find((n) => n.type === 'math.lerp')!;
    expect(after.edges).toContainEqual(expect.objectContaining({ from: { node: 't', port: 'seconds' }, to: { node: lerp.id, port: 'a' } }));
    await expect(pseudo(page)).toHaveCount(0);

    await page.keyboard.press('Control+z');
    await expect(titled(page, 'Lerp')).toHaveCount(0);
    await expect.poll(async () => (await saved(page)).nodes.length).toBe(before.nodes.length);
    expect((await saved(page)).edges).toEqual(before.edges);
  });

  test('Escape closes the menu: nothing added, and the next right-click lists every node type', async ({ page }) => {
    await openGraph(page);
    const before = await saved(page);
    const at = await emptyPoint(page);
    await drag(page, await centre(socket(page, 'Time', 'output', 'seconds')), at);
    await expect(menu(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu(page)).toBeHidden();
    await expect(pseudo(page)).toHaveCount(0);
    await expect(nodes(page)).toHaveCount(3);
    expect((await saved(page)).edges).toEqual(before.edges);

    await page.mouse.click(at.x, at.y, { button: 'right' });
    await expect(menu(page)).toBeVisible();
    await expect(menu(page).locator('.item')).toHaveCount(ADDABLE.length);
  });

  test('a wire detached from an input and dropped on the canvas is removed, with no menu', async ({ page }) => {
    await openGraph(page);
    const at = await emptyPoint(page);
    await drag(page, await centre(socket(page, 'Negate', 'input', 'x')), at);
    // The detach landed: the wire is gone (the positive signal, before checking that no menu came).
    await expect.poll(async () => (await saved(page)).edges.length).toBe(0);
    await expect(pseudo(page)).toHaveCount(0);
    // Nothing must appear: give a menu that would open the time to do so before checking it did not.
    await page.waitForTimeout(300);
    await expect(menu(page)).toBeHidden();
    await expect(nodes(page)).toHaveCount(3);
  });

  test("a wire dropped on a node's body opens no menu", async ({ page }) => {
    await openGraph(page);
    const before = await saved(page);
    // The middle of Absolute's title bar: on the node, on no socket.
    const title = (await titled(page, 'Absolute').locator('.title span').boundingBox())!;
    await drag(page, await centre(socket(page, 'Time', 'output', 'seconds')), { x: title.x + title.width / 2, y: title.y + title.height / 2 });
    await expect(pseudo(page)).toHaveCount(0); // the drop landed
    // Nothing must appear: give a menu that would open the time to do so before checking it did not.
    await page.waitForTimeout(300);
    await expect(menu(page)).toBeHidden();
    await expect(nodes(page)).toHaveCount(3);
    expect((await saved(page)).edges).toEqual(before.edges);
  });

  test('from an empty input: the menu lists outputs only, and the pick wires the new output to it', async ({ page }) => {
    await openGraph(page);
    const at = await emptyPoint(page);
    await drag(page, await centre(socket(page, 'Absolute', 'input', 'x')), at);
    await expect(menu(page)).toBeVisible();
    const labels = await entryLabels(page);
    const expected = expectedLabels('input');
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) expect(expected.has(label), `"${label}" is a number output`).toBe(true);
    expect(new Set(labels)).toEqual(expected);
    expect(labels).not.toContain('Lerp · A'); // an input port

    await menu(page).locator('.item', { hasText: 'Time · Seconds' }).first().click();
    await expect(menu(page)).toBeHidden();
    await expect(titled(page, 'Time')).toHaveCount(2);
    const after = await saved(page);
    const time = after.nodes.find((n) => n.type === 'math.time' && n.id !== 't')!;
    expect(after.edges).toContainEqual(expect.objectContaining({ from: { node: time.id, port: 'seconds' }, to: { node: 'a1', port: 'x' } }));
    // From an input, the node's top-right corner is at the drop point.
    const right = (await titled(page, 'Time').last().boundingBox())!; // the node added last is drawn last
    expect(Math.abs(right.x + right.width - at.x)).toBeLessThan(12);
    expect(Math.abs(right.y - at.y)).toBeLessThan(12);
  });

  test("the search keeps a node's entries together, in port order", async ({ page }) => {
    await openGraph(page);
    const at = await emptyPoint(page);
    await drag(page, await centre(socket(page, 'Time', 'output', 'seconds')), at);
    await expect(menu(page).locator('input[type=search]')).toBeFocused();
    await page.keyboard.type('lerp');
    await expect(menu(page).locator('.item').first()).toContainText('Lerp · A');
    const labels = await entryLabels(page);
    const lerp = labels.filter((label) => label.startsWith('Lerp · '));
    expect(lerp).toEqual(['Lerp · A', 'Lerp · B', 'Lerp · T']);
    expect(labels.slice(0, 3)).toEqual(lerp); // the best match first, its entries next to each other
  });

  test("the search finds a port by its name: \"height\" lists Script · height, and a pick wires the new Script's height", async ({ page }) => {
    await openGraph(page);
    const before = await saved(page);
    const at = await emptyPoint(page);
    await drag(page, await centre(socket(page, 'Time', 'output', 'seconds')), at);
    await expect(menu(page).locator('input[type=search]')).toBeFocused();
    await page.keyboard.type('height');
    // "Script · height", not "three.js Script · height", which the search also finds.
    const entry = menu(page).locator('.item', { hasText: /^\s*Script · height/ });
    await expect(entry).toHaveCount(1);
    const labels = await entryLabels(page);
    expect(labels).toContain('three.js Script · height');
    expect(labels).not.toContain('Script · t'); // a port matched by its name comes alone, without its siblings

    await entry.click();
    await expect(menu(page)).toBeHidden();
    await expect.poll(async () => (await saved(page)).nodes.length).toBe(before.nodes.length + 1);
    const after = await saved(page);
    const script = after.nodes.find((n) => n.type === 'script.lite')!;
    expect(script, 'a Script node is added').toBeDefined();
    expect(after.edges).toContainEqual(expect.objectContaining({ from: { node: 't', port: 'seconds' }, to: { node: script.id, port: 'height' } }));
  });

  test('a click on an output, then a click on the empty canvas, opens the menu', async ({ page }) => {
    await openGraph(page);
    const at = await emptyPoint(page);
    const from = await centre(socket(page, 'Time', 'output', 'seconds'));
    await page.mouse.click(from.x, from.y);
    await expect(pseudo(page)).toHaveCount(1); // the wire follows the pointer
    await page.mouse.click(at.x, at.y);
    await expect(menu(page)).toBeVisible();
    expect(await entryLabels(page)).toContain('Lerp · A');
  });

  test('a right-click while a wire follows the pointer opens the full menu, not the drop menu', async ({ page }) => {
    await openGraph(page);
    const at = await emptyPoint(page);
    const from = await centre(socket(page, 'Time', 'output', 'seconds'));
    await page.mouse.click(from.x, from.y);
    await expect(pseudo(page)).toHaveCount(1); // the wire follows the pointer
    await page.mouse.click(at.x, at.y, { button: 'right' });
    await expect(pseudo(page)).toHaveCount(0); // the right button dropped the wire
    await expect(menu(page)).toBeVisible();
    await expect(menu(page).locator('.item')).toHaveCount(ADDABLE.length);
  });
});
