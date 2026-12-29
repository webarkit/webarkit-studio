// #216: the scene helpers draw in the studio's preview, and in an exported app only with "Show in exported apps" on.
// The still-photo demo (its marker is always found) carries a Marker Outline in #ff00ff; the AR view is read from a
// screenshot, counting the pixels of that magenta hue. The studio case is the control: it shows the count can be high.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { exportApp, loadDemo, openStudio, run, serveDir } from './helpers';
import { pixels } from './pixels';

const NEXT = { timeout: 30_000 };
const POLL = { timeout: 60_000, intervals: [500, 1000, 2000] };

/** pinball-image with a Marker Outline (Center on, as the anchor's) in magenta, wired into the anchor. */
function outlineGraph(inExport: boolean) {
  const doc = JSON.parse(readFileSync('public/graphs/pinball-image.json', 'utf8'));
  doc.name = `${doc.name} (helpers, inExport ${inExport})`;
  doc.nodes.push({
    id: 'outline',
    type: 'helper.markerOutline',
    params: { center: true, color: '#ff00ff', inExport },
    position: { x: 1280, y: 0 },
  });
  const edge = (id: string, from: [string, string], to: [string, string]) =>
    doc.edges.push({ id, from: { node: from[0], port: from[1] }, to: { node: to[0], port: to[1] } });
  edge('h1', ['select_pinball', 'markerInfo'], ['outline', 'markerInfo']);
  edge('h2', ['scene', 'scene'], ['outline', 'scene']);
  edge('h3', ['outline', 'object'], ['anchor_pinball', 'children']);
  return doc;
}

async function openGraph(page: Page, doc: { nodes: unknown[] }) {
  await openStudio(page);
  await page.setInputFiles('#file-import', {
    name: 'graph.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(doc)),
  });
  await expect(page.locator('.studio-node')).toHaveCount(doc.nodes.length);
}

/** The magenta count: polled until over 100 when the helper must show, read once when it must not. */
async function settled(app: Page, expectOn: boolean) {
  if (expectOn) await expect.poll(async () => (await pixels(app)).magenta, POLL).toBeGreaterThan(100);
  return (await pixels(app)).magenta;
}

/** Exports the open graph, serves it, starts it and returns the pixels once the knot is drawn (the app runs). */
async function exportedPixels(page: Page, browser: Browser, expectOn: boolean) {
  const { dir } = await exportApp(page);
  const server = await serveDir(dir);
  try {
    const app = await browser.newPage({ viewport: { width: 640, height: 480 } });
    try {
      const errors: string[] = [];
      app.on('pageerror', (e) => errors.push(e.message));
      await app.goto(server.url);
      await app.click('#start');
      await expect(app.locator('.ar-view canvas')).toHaveCount(1, NEXT);
      // The app shows no status: the knot on screen is the positive signal that the marker is found and a frame is drawn.
      await expect.poll(async () => (await pixels(app)).knot, POLL).toBeGreaterThan(500);
      let magenta = await settled(app, expectOn);
      if (!expectOn) {
        // A settle for a negative check: a zero read straight after the knot appears could be too early.
        await app.waitForTimeout(1000);
        magenta = Math.max(magenta, (await pixels(app)).magenta);
      }
      await expect(app.locator('#error')).toBeHidden();
      expect(errors).toEqual([]);
      return magenta;
    } finally {
      await app.close();
    }
  } finally {
    await server.close();
  }
}

test('the studio preview draws the marker outline (#216)', async ({ page }) => {
  test.setTimeout(120_000);
  await openGraph(page, outlineGraph(false));
  await run(page);
  await expect(page.locator('#log')).not.toContainText('✗');
  await expect(page.locator('.ar-view canvas')).toHaveCount(1, NEXT);
  await expect.poll(async () => (await pixels(page)).magenta, POLL).toBeGreaterThan(50);
});

test('an exported app does not draw a helper with Show in exported apps off (#216)', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await openGraph(page, outlineGraph(false));
  expect(await exportedPixels(page, browser, false)).toBe(0);
});

test('an exported app draws a helper with Show in exported apps on (#216)', async ({ page, browser }) => {
  test.setTimeout(180_000);
  await openGraph(page, outlineGraph(true));
  const magenta = await exportedPixels(page, browser, true);
  expect(magenta).toBeGreaterThan(100);
});

test('the Helpers demo runs and draws its magenta outline and its cyan bounds (#216)', async ({ page }) => {
  test.setTimeout(120_000);
  await loadDemo(page, 'pinball-helpers');
  await run(page);
  await expect(page.locator('#log')).not.toContainText('✗');
  await expect(page.locator('.ar-view canvas')).toHaveCount(1, NEXT);
  await expect.poll(async () => (await pixels(page)).magenta, POLL).toBeGreaterThan(50);
  await expect.poll(async () => (await pixels(page)).cyan, POLL).toBeGreaterThan(20);
});
