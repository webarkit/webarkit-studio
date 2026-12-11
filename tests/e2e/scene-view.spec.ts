// #217: the studio's Scene view. The bar above the stage switches the preview between AR (camera and tracker) and
// Scene (an orbit camera around the chosen marker, with a simulated tracker): no camera, the frame on #3a3d42, a
// marker menu, a Found switch and Reset view. Gestures on the stage orbit and zoom. What is drawn is read from
// screenshots of the scene frame; the Helpers demo's magenta outline gives a box to follow.
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { cameraCalls, withoutCamera } from './camera';
import { loadDemo, nodeStatus, openStudio, pickDemo, run } from './helpers';
import { pixels } from './pixels';
import { touchDrag, touchPinch, touchTap, type Point } from './touch';

const NEXT = { timeout: 30_000 };
const POLL = { timeout: 60_000, intervals: [500, 1000, 2000] };
const FRAME = '.ar-view.scene';

/** Switches the preview to Scene view: the bar must be there first (no long wait: it is part of the page). */
async function toScene(page: Page) {
  await expect(page.locator('#scene-bar')).toBeVisible();
  await page.click('#view-scene');
  await expect(page.locator('#view-scene')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#view-ar')).toHaveAttribute('aria-checked', 'false');
}

/** A demo in Scene view, running, with its scene frame shown. */
async function sceneDemo(page: Page, demo: string) {
  await loadDemo(page, demo);
  await toScene(page);
  await run(page);
  await expect(page.locator(FRAME)).toHaveCount(1, NEXT);
}

/** A demo with its Three.js renderer swapped for Babylon.js's: the other nodes are engine-free (pinball-babylon). */
function babylonCopy(demo: string) {
  const doc = JSON.parse(readFileSync(`public/graphs/${demo}.json`, 'utf8'));
  doc.name = `${doc.name} (Babylon.js)`;
  for (const node of doc.nodes) if (node.type === 'three.renderer') Object.assign(node, { type: 'babylon.renderer', params: {} });
  expect(doc.nodes.some((n: { type: string }) => n.type.startsWith('three.')), 'no three.* node is left').toBe(false);
  return doc;
}

async function importGraph(page: Page, doc: { nodes: unknown[] }) {
  // The node count alone is not proof: a copy can have as many nodes as the graph already shown. The studio counts
  // the documents it has shown (body[data-loads]), so wait for this one.
  const before = await page.evaluate(() => Number(document.body.dataset.loads ?? 0));
  await page.setInputFiles('#file-import', { name: 'graph.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc)) });
  await expect.poll(() => page.evaluate(() => Number(document.body.dataset.loads ?? 0))).toBeGreaterThan(before);
  await expect(page.locator('.studio-node')).toHaveCount(doc.nodes.length);
}

/** Reads the scene frame's screenshot in the page. `fn` runs there on its RGBA data. */
async function readFrame<T>(page: Page, fn: string): Promise<T> {
  const png = (await page.locator(FRAME).screenshot()).toString('base64');
  return page.evaluate(
    async ({ png, fn }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(bitmap, 0, 0);
      const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      return new Function('data', 'width', 'height', fn)(data, bitmap.width, bitmap.height);
    },
    { png, fn },
  );
}

/**
 * Pixels of the frame's central half (the fps badge and the stats overlay sit at its edges) that differ from the
 * frame's #3a3d42 background.
 */
const drawn = (page: Page) =>
  readFrame<number>(
    page,
    `let n = 0;
     for (let y = Math.floor(height / 4); y < Math.floor((3 * height) / 4); y++)
       for (let x = Math.floor(width / 4); x < Math.floor((3 * width) / 4); x++) {
         const i = (y * width + x) * 4;
         if (Math.abs(data[i] - 0x3a) + Math.abs(data[i + 1] - 0x3d) + Math.abs(data[i + 2] - 0x42) > 40) n++;
       }
     return n;`,
  );

type Box = { x0: number; y0: number; x1: number; y1: number; count: number };
/** The bounding box of the outline's magenta pixels (the same hue rule as `pixels()`), in screenshot pixels. */
const magentaBox = (page: Page) =>
  readFrame<Box>(
    page,
    `let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, count = 0;
     for (let y = 0; y < height; y++)
       for (let x = 0; x < width; x++) {
         const i = (y * width + x) * 4;
         const r = data[i], g = data[i + 1], b = data[i + 2];
         if (r > 120 && b > 120 && b > 0.7 * r && r > 0.7 * b && g < 0.5 * Math.min(r, b)) {
           count++;
           if (x < x0) x0 = x;
           if (x > x1) x1 = x;
           if (y < y0) y0 = y;
           if (y > y1) y1 = y;
         }
       }
     return { x0, y0, x1, y1, count };`,
  );

/** The outline's box once it is drawn (enough magenta) and holds still over two reads. */
async function settledBox(page: Page): Promise<Box> {
  let last: Box | null = null;
  let box: Box | null = null;
  await expect
    .poll(async () => {
      box = await magentaBox(page);
      const still = last !== null && box.count > 100 && sameBox(box, last, 1);
      last = box;
      return still;
    }, POLL)
    .toBe(true);
  return box!;
}
const sameBox = (a: Box, b: Box, px: number) => Math.abs(a.x0 - b.x0) <= px && Math.abs(a.y0 - b.y0) <= px && Math.abs(a.x1 - b.x1) <= px && Math.abs(a.y1 - b.y1) <= px;
const wider = (a: Box, b: Box) => a.x1 - a.x0 > b.x1 - b.x0 + 3 && a.y1 - a.y0 > b.y1 - b.y0 + 3;

/** The frame's centre, on the page. */
async function frameCentre(page: Page): Promise<Point> {
  const b = (await page.locator(FRAME).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** A mouse drag on the frame: right and down, so both the yaw and the pitch change. */
async function mouseDrag(page: Page, dx = 80, dy = 30) {
  const c = await frameCentre(page);
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(c.x + (dx * i) / 10, c.y + (dy * i) / 10);
  await page.mouse.up();
}

async function attachShot(page: Page, testInfo: TestInfo, name: string) {
  const shot = await page.locator('#stage').screenshot();
  writeFileSync(testInfo.outputPath(name), shot);
  await testInfo.attach(name, { body: shot, contentType: 'image/png' });
}

test('the bar has the AR / Scene switch, on AR by default, and no run controls while stopped (#217)', async ({ page }) => {
  await openStudio(page);
  await expect(page.locator('#scene-bar')).toBeVisible();
  await expect(page.locator('#view-ar')).toHaveAttribute('aria-checked', 'true');
  for (const sel of ['#scene-marker', '#scene-found', '#scene-reset']) await expect(page.locator(sel)).toBeHidden();
  await toScene(page);
  for (const sel of ['#scene-marker', '#scene-found', '#scene-reset']) await expect(page.locator(sel)).toBeHidden();
});

for (const engine of ['three', 'babylon'] as const) {
  test(`pinball-helpers in Scene view, ${engine}: no camera, and the outline and the bounds are drawn (#217)`, async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await withoutCamera(page);
    await loadDemo(page, 'pinball-helpers');
    if (engine === 'babylon') await importGraph(page, babylonCopy('pinball-helpers'));
    await toScene(page);
    await run(page);
    await expect(page.locator(FRAME)).toHaveCount(1, NEXT);
    await expect.poll(async () => (await pixels(page, FRAME)).magenta, POLL).toBeGreaterThan(100);
    await expect.poll(async () => (await pixels(page, FRAME)).cyan, POLL).toBeGreaterThan(100);
    await expect(page.locator('#log')).not.toContainText('✗');
    expect(await cameraCalls(page)).toBe(0);
    await attachShot(page, testInfo, `scene-view-${engine}.png`);
  });
}

for (const demo of ['pinball-three', 'pinball-babylon']) {
  test(`${demo} opens in Scene view with no camera and draws its content (#217)`, async ({ page }) => {
    await withoutCamera(page);
    await sceneDemo(page, demo);
    await expect.poll(() => drawn(page), POLL).toBeGreaterThan(200);
    await expect(page.locator('#log')).not.toContainText('✗');
    expect(await cameraCalls(page)).toBe(0);
  });
}

test('the scene frame is 4:3 (#217)', async ({ page }) => {
  await withoutCamera(page);
  await sceneDemo(page, 'pinball-three');
  const b = (await page.locator(FRAME).boundingBox())!;
  expect(Math.abs(b.width / b.height - 4 / 3) / (4 / 3)).toBeLessThanOrEqual(0.01);
});

test('Found off fires lost, on again fires found: the animated demo pauses and plays (#217)', async ({ page }) => {
  await withoutCamera(page);
  await sceneDemo(page, 'pinball-animated');
  const count = async (mark: string) => (await page.locator('#log').innerText()).split('\n').filter((l) => l.startsWith(`play: ${mark}`)).length;
  await expect.poll(() => count('▶'), POLL).toBe(1);
  await expect(page.locator('#scene-found')).toBeVisible();
  await expect(page.locator('#scene-found')).toHaveAttribute('aria-checked', 'true');
  await page.click('#scene-found');
  await expect(page.locator('#scene-found')).toHaveAttribute('aria-checked', 'false');
  await expect.poll(() => count('‖'), POLL).toBe(1);
  await page.click('#scene-found');
  await expect(page.locator('#scene-found')).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => count('▶'), POLL).toBe(2);
  await expect(page.locator('#log')).not.toContainText('✗');
});

test('the marker menu moves to another marker: the old one is lost, the new one found (#217)', async ({ page }) => {
  await withoutCamera(page);
  await sceneDemo(page, 'multi-three');
  const inspector = nodeStatus(page, 'Inspector');
  await expect(inspector).toContainText(/0 pinball\s+● tracked/, NEXT);
  await expect(inspector).toContainText(/1 kuva\s+○ lost/);
  const summary = page.locator('#scene-marker > summary');
  await expect(summary).toContainText('pinball');
  await summary.click();
  await expect(page.locator('#scene-marker .menu-items > button')).toHaveText([/pinball/, /kuva/]);
  await page.locator('#scene-marker .menu-items > button', { hasText: 'kuva' }).click();
  await expect(inspector).toContainText(/0 pinball\s+○ lost/, NEXT);
  await expect(inspector).toContainText(/1 kuva\s+● tracked/);
  await expect(summary).toContainText('kuva');
  await expect(summary).toBeFocused();
  await expect(page.locator('#log')).not.toContainText('✗');
});

test('the mouse orbits and zooms, and Reset view puts the first view back (#217)', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutCamera(page);
  await sceneDemo(page, 'pinball-helpers');
  const reset = page.locator('#scene-reset');
  await expect(reset).toBeVisible();
  await expect(reset).toBeDisabled();
  const first = await settledBox(page);

  await mouseDrag(page);
  await expect(reset).toBeEnabled();
  await expect.poll(async () => sameBox(await magentaBox(page), first, 4), POLL).toBe(false);

  await page.click('#scene-reset');
  await expect(reset).toBeDisabled();
  await expect.poll(async () => sameBox(await magentaBox(page), first, 3), POLL).toBe(true);

  // Zoom in: the outline grows. A small step, so it stays inside the frame.
  const c = await frameCentre(page);
  await page.mouse.move(c.x, c.y);
  await page.mouse.wheel(0, -150);
  await expect(reset).toBeEnabled();
  await expect.poll(async () => wider(await magentaBox(page), first), POLL).toBe(true);

  await page.click('#scene-reset');
  await expect(reset).toBeDisabled();
  await expect.poll(async () => sameBox(await magentaBox(page), first, 3), POLL).toBe(true);
});

test.describe('touch (#217)', () => {
  test.use({ viewport: { width: 1280, height: 720 }, hasTouch: true, isMobile: true });

  test('one finger orbits, two fingers pinch to zoom (#217)', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/index.html');
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the page sees a coarse pointer').toBe(true);
    await withoutCamera(page);
    await loadDemo(page, 'pinball-helpers');
    await expect(page.locator('#scene-bar')).toBeVisible();
    await page.locator('#view-scene').tap();
    await expect(page.locator('#view-scene')).toHaveAttribute('aria-checked', 'true');
    await run(page);
    await expect(page.locator(FRAME)).toHaveCount(1, NEXT);
    const reset = page.locator('#scene-reset');
    await expect(reset).toBeDisabled();
    const first = await settledBox(page);

    const c = await frameCentre(page);
    await touchDrag(page, c, { x: c.x + 80, y: c.y + 30 });
    await expect(reset).toBeEnabled();
    await expect.poll(async () => sameBox(await magentaBox(page), first, 4), POLL).toBe(false);

    await reset.tap();
    await expect(reset).toBeDisabled();
    await expect.poll(async () => sameBox(await magentaBox(page), first, 3), POLL).toBe(true);

    await touchPinch(page, c, 120, 145);
    await expect(reset).toBeEnabled();
    await expect.poll(async () => wider(await magentaBox(page), first), POLL).toBe(true);
  });
});

test('Reload keeps the orbit (#217)', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutCamera(page);
  await sceneDemo(page, 'pinball-helpers');
  const first = await settledBox(page);
  await mouseDrag(page);
  await expect(page.locator('#scene-reset')).toBeEnabled();
  await expect.poll(async () => sameBox(await magentaBox(page), first, 4), POLL).toBe(false);
  const before = await settledBox(page);

  await page.click('#btn-reload');
  await expect(page.locator('#log')).toContainText('⟳ reload');
  await expect(page.locator('#log')).toContainText('✓ running', NEXT);
  // Visible first: while hidden, the button keeps the state it had before the Reload.
  await expect(page.locator('#scene-reset')).toBeVisible(NEXT);
  await expect(page.locator('#scene-reset')).toBeEnabled();
  await expect.poll(async () => sameBox(await magentaBox(page), before, 3), POLL).toBe(true);
});

test('another demo, picked while in Scene view, starts from the default view (#217)', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutCamera(page);
  await sceneDemo(page, 'pinball-helpers');
  await settledBox(page);
  await mouseDrag(page);
  await expect(page.locator('#scene-reset')).toBeEnabled();
  await pickDemo(page, 'pinball-three');
  // Opening a document leaves the running preview as it is: stop it, then run the new one.
  await page.click('#btn-stop');
  await run(page);
  await expect(page.locator('#view-scene')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#scene-reset')).toBeVisible();
  await expect(page.locator('#scene-reset')).toBeDisabled();
});

test('back to AR asks for the camera again and tracks (#217)', async ({ page }) => {
  test.setTimeout(120_000);
  // The real fake camera, with its calls counted.
  await page.addInitScript(() => {
    const w = window as unknown as { cameraCalls: number };
    w.cameraCalls = 0;
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (constraints) => {
      w.cameraCalls++;
      return real(constraints);
    };
  });
  await sceneDemo(page, 'pinball-three');
  expect(await cameraCalls(page)).toBe(0);
  await page.click('#view-ar');
  await expect(page.locator('#view-ar')).toHaveAttribute('aria-checked', 'true');
  // The scene frame goes and the camera's video comes before the Inspector is read: it shows tracked in Scene view too.
  await expect(page.locator(FRAME)).toHaveCount(0, NEXT);
  await expect(page.locator('#stage video')).toHaveCount(1, NEXT);
  await expect.poll(() => cameraCalls(page), POLL).toBe(1);
  await expect(nodeStatus(page, 'Inspector')).toContainText('● tracked', NEXT);
  for (const sel of ['#scene-marker', '#scene-found', '#scene-reset']) await expect(page.locator(sel)).toBeHidden();
});

test('pinball-render-script draws its content in Scene view (#217)', async ({ page }) => {
  await withoutCamera(page);
  await sceneDemo(page, 'pinball-render-script');
  await expect.poll(() => drawn(page), POLL).toBeGreaterThan(200);
  await expect(page.locator('#log')).not.toContainText('✗');
  expect(await cameraCalls(page)).toBe(0);
});

test('the keyboard: arrows move between AR and Scene, Space toggles Found (#217)', async ({ page }) => {
  await withoutCamera(page);
  await loadDemo(page, 'pinball-three');
  await expect(page.locator('#scene-bar')).toBeVisible();
  // One tab stop in the radio group: the checked radio.
  await expect(page.locator('#view-ar')).toHaveAttribute('tabindex', '0');
  await expect(page.locator('#view-scene')).toHaveAttribute('tabindex', '-1');
  await page.locator('#view-ar').focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#view-scene')).toBeFocused();
  await expect(page.locator('#view-scene')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#view-scene')).toHaveAttribute('tabindex', '0');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#view-ar')).toBeFocused();
  await expect(page.locator('#view-ar')).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#view-scene')).toHaveAttribute('aria-checked', 'true');

  await run(page);
  const found = page.locator('#scene-found');
  await expect(found).toBeVisible(NEXT);
  await found.focus();
  await page.keyboard.press('Space');
  await expect(found).toHaveAttribute('aria-checked', 'false');
  await expect(nodeStatus(page, 'Inspector')).toContainText('○ lost', NEXT);
  await page.keyboard.press('Space');
  await expect(found).toHaveAttribute('aria-checked', 'true');
  await expect(nodeStatus(page, 'Inspector')).toContainText('● tracked', NEXT);
});

/**
 * The Helpers demo with an Open URL link shown on found (Qodo on #229): a press on the link must reach it, not the
 * stage's orbit. Clicks on the link are counted and their navigation stopped, in the capture phase, before the link
 * would open a tab: a click the stage's pointer capture takes lands on the stage and is not counted.
 */
function withLink() {
  const doc = JSON.parse(readFileSync('public/graphs/pinball-helpers.json', 'utf8'));
  doc.name = `${doc.name} (a link)`;
  doc.nodes.push({ id: 'link', type: 'action.openUrl', params: { url: 'https://example.com/', label: 'A link on the view' }, position: { x: 1400, y: 1200 } });
  doc.edges.push({ id: 'e-link', from: { node: 'select_pinball', port: 'onFound' }, to: { node: 'link', port: 'show' } });
  return doc;
}
async function countLinkClicks(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { linkClicks: number };
    w.linkClicks = 0;
    addEventListener(
      'click',
      (e) => {
        if (!(e.target instanceof Element) || !e.target.closest('.open-url-link')) return;
        e.preventDefault();
        w.linkClicks++;
      },
      true,
    );
  });
}
const linkClicks = (page: Page) => page.evaluate(() => (window as unknown as { linkClicks: number }).linkClicks);
async function linkInScene(page: Page) {
  await importGraph(page, withLink());
  await countLinkClicks(page);
  await run(page);
  await expect(page.locator(FRAME)).toHaveCount(1, NEXT);
  await expect(page.locator('.open-url-link')).toBeVisible(NEXT);
}

test('a link on the scene view takes a mouse click, and a drag on the stage still orbits (#217)', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutCamera(page);
  await loadDemo(page, 'pinball-helpers');
  await toScene(page);
  await linkInScene(page);
  await page.locator('.open-url-link').click();
  await expect.poll(() => linkClicks(page)).toBe(1);
  await expect(page.locator('#scene-reset')).toBeDisabled();
  await mouseDrag(page);
  await expect(page.locator('#scene-reset')).toBeEnabled();
  expect(await linkClicks(page)).toBe(1);
});

test.describe('touch on a link (#217)', () => {
  test.use({ viewport: { width: 1280, height: 720 }, hasTouch: true, isMobile: true });

  test('a link on the scene view takes a tap, and a finger on the stage still orbits (#217)', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/index.html');
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the page sees a coarse pointer').toBe(true);
    await withoutCamera(page);
    await loadDemo(page, 'pinball-helpers');
    await expect(page.locator('#scene-bar')).toBeVisible();
    await page.locator('#view-scene').tap();
    await expect(page.locator('#view-scene')).toHaveAttribute('aria-checked', 'true');
    await linkInScene(page);
    const b = (await page.locator('.open-url-link').boundingBox())!;
    await touchTap(page, { x: b.x + b.width / 2, y: b.y + b.height / 2 });
    await expect.poll(() => linkClicks(page)).toBe(1);
    await expect(page.locator('#scene-reset')).toBeDisabled();
    const c = await frameCentre(page);
    await touchDrag(page, c, { x: c.x + 80, y: c.y + 30 });
    await expect(page.locator('#scene-reset')).toBeEnabled();
    expect(await linkClicks(page)).toBe(1);
  });
});

test('Reset view from the keyboard gives the focus to the Found switch (#217)', async ({ page }) => {
  test.setTimeout(120_000);
  await withoutCamera(page);
  await sceneDemo(page, 'pinball-helpers');
  const reset = page.locator('#scene-reset');
  await expect(reset).toBeVisible();
  await mouseDrag(page);
  await expect(reset).toBeEnabled();
  await page.locator('#scene-found').focus();
  await page.keyboard.press('Tab');
  await expect(reset).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(reset).toBeDisabled();
  await expect(page.locator('#scene-found')).toBeFocused();
});
