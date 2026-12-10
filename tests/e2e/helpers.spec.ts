// #216: the scene helpers draw in the studio's preview, and in an exported app only with "Show in exported apps" on.
// The still-photo demo (its marker is always found) carries a Marker Outline in #ff00ff; the AR view is read from a
// screenshot, counting the pixels of that magenta hue. The studio case is the control: it shows the count can be high.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { exportApp, loadDemo, openStudio, run, serveDir } from './helpers';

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

/**
 * How many pixels of the AR view's area are magenta, how many are cyan (the Helpers demo's bounds, #00ffff), and how
 * many are the knot's red (#ff0055 lit: red well above green, blue clearly below red, so magenta is not counted): the
 * knot shows the view is drawing the tracked scene.
 */
async function pixels(page: Page): Promise<{ magenta: number; cyan: number; knot: number }> {
  const png = (await page.locator('.ar-view').screenshot()).toString('base64');
  return page.evaluate(async (png) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    let magenta = 0;
    let cyan = 0;
    let knot = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      // A 1 px line is resampled by the canvas scaling into faint, dashed pixels, so "magenta" is the hue (red and
      // blue high and alike, green well below both), not the exact value; the knot's #ff0055 is excluded by it.
      // "Cyan" is the same rule on green and blue; the demo's blue box (#0088ff) has green well below blue.
      if (r > 120 && b > 120 && b > 0.7 * r && r > 0.7 * b && g < 0.5 * Math.min(r, b)) magenta++;
      else if (g > 120 && b > 120 && b > 0.7 * g && g > 0.7 * b && r < 0.5 * Math.min(g, b)) cyan++;
      else if (r > 100 && g < r * 0.4 && b < r * 0.7) knot++;
    }
    return { magenta, cyan, knot };
  }, png);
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
