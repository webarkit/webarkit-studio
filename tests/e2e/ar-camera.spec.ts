// #218: AR Camera's near / far override and its fov output. The planes are live params: with Override planes on, the
// far plane at 1 mm clips everything the marker shows (the AR view's knot, the Scene view's content), and putting it
// back brings the content back. A rejected pair (near above far) keeps the last valid one.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { loadDemo, nodeStatus, run } from './helpers';
import { pixels } from './pixels';

const POLL = { timeout: 60_000, intervals: [500, 1000, 2000] };
const NEXT = { timeout: 30_000 };
const FRAME = '.ar-view.scene';

/** A demo with its Three.js renderer swapped for Babylon.js's (as scene-view.spec.ts does). */
function babylonCopy(demo: string) {
  const doc = JSON.parse(readFileSync(`public/graphs/${demo}.json`, 'utf8'));
  doc.name = `${doc.name} (Babylon.js)`;
  for (const node of doc.nodes) if (node.type === 'three.renderer') Object.assign(node, { type: 'babylon.renderer', params: {} });
  expect(doc.nodes.some((n: { type: string }) => n.type.startsWith('three.')), 'no three.* node is left').toBe(false);
  return doc;
}

async function importGraph(page: Page, doc: { nodes: unknown[] }) {
  const before = await page.evaluate(() => Number(document.body.dataset.loads ?? 0));
  await page.setInputFiles('#file-import', { name: 'graph.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc)) });
  await expect.poll(() => page.evaluate(() => Number(document.body.dataset.loads ?? 0))).toBeGreaterThan(before);
  await expect(page.locator('.studio-node')).toHaveCount(doc.nodes.length);
}

async function toScene(page: Page) {
  await expect(page.locator('#scene-bar')).toBeVisible();
  await page.click('#view-scene');
  await expect(page.locator('#view-scene')).toHaveAttribute('aria-checked', 'true');
}

const arCamera = (page: Page) => page.locator('.studio-node:has(.title span:text-is("AR Camera"))');

async function setNumber(page: Page, label: string, value: number) {
  const input = arCamera(page).locator(`.param:has-text("${label}") input`);
  await input.fill(String(value));
  await input.dispatchEvent('change');
}

async function setOverride(page: Page, on: boolean) {
  const box = arCamera(page).locator('.param:has-text("Override planes") input');
  if (on) await box.check();
  else await box.uncheck();
}

/** Pixels of the scene frame's central half that differ from its #3a3d42 background. */
async function drawn(page: Page): Promise<number> {
  const png = (await page.locator(FRAME).screenshot()).toString('base64');
  return page.evaluate(async (png) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const { width, height } = bitmap;
    const { data } = ctx.getImageData(0, 0, width, height);
    let n = 0;
    for (let y = Math.floor(height / 4); y < Math.floor((3 * height) / 4); y++)
      for (let x = Math.floor(width / 4); x < Math.floor((3 * width) / 4); x++) {
        const i = (y * width + x) * 4;
        if (Math.abs(data[i] - 0x3a) + Math.abs(data[i + 1] - 0x3d) + Math.abs(data[i + 2] - 0x42) > 40) n++;
      }
    return n;
  }, png);
}

const knot = async (page: Page) => (await pixels(page)).knot;

for (const engine of ['three', 'babylon'] as const) {
  test(`AR view, ${engine}: a far plane of 1 mm clears the knot, 10000 brings it back (#218)`, async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await loadDemo(page, 'pinball-image');
    if (engine === 'babylon') await importGraph(page, babylonCopy('pinball-image'));
    await run(page);
    await expect.poll(() => knot(page), POLL).toBeGreaterThan(200);
    await expect(nodeStatus(page, 'AR Camera')).toContainText('fov 43.0°', NEXT);

    await setNumber(page, 'Near plane', 0.5);
    await setOverride(page, true);
    await setNumber(page, 'Far plane', 1);
    await expect(nodeStatus(page, 'AR Camera')).toContainText('near / far 0.5 / 1', NEXT);
    await expect.poll(() => knot(page), POLL).toBeLessThan(5);

    await setNumber(page, 'Far plane', 10000);
    await expect(nodeStatus(page, 'AR Camera')).toContainText('near / far 0.5 / 10000', NEXT);
    await expect.poll(() => knot(page), POLL).toBeGreaterThan(200);
    expect(errors).toEqual([]);
  });
}

test('AR view: a rejected pair is reported and the last valid planes stay (#218)', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await loadDemo(page, 'pinball-image');
  await run(page);
  await expect.poll(() => knot(page), POLL).toBeGreaterThan(200);
  // A valid pair that clears the knot (near 0.5 / far 1) is held; near 5 is then invalid against far 1.
  await setNumber(page, 'Near plane', 0.5);
  await setOverride(page, true);
  await setNumber(page, 'Far plane', 1);
  await expect(nodeStatus(page, 'AR Camera')).toContainText('near / far 0.5 / 1', NEXT);
  await expect.poll(() => knot(page), POLL).toBeLessThan(5);
  await setNumber(page, 'Near plane', 5);
  await expect(nodeStatus(page, 'AR Camera')).toContainText('ignored', NEXT);
  // The pair held stays applied: the knot stays cleared (sampled over a few seconds), never back to the tracker's planes.
  for (let i = 0; i < 3; i++) {
    expect(await knot(page)).toBeLessThan(5);
    await page.waitForTimeout(1000);
  }
  expect(errors).toEqual([]);
});

for (const engine of ['three', 'babylon'] as const) {
  test(`Scene view, ${engine}: a far plane of 100 mm clears the content, 10000 brings it back (#218)`, async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await loadDemo(page, 'pinball-helpers');
    if (engine === 'babylon') await importGraph(page, babylonCopy('pinball-helpers'));
    await toScene(page);
    await run(page);
    await expect(page.locator(FRAME)).toHaveCount(1, NEXT);
    await expect.poll(() => drawn(page), POLL).toBeGreaterThan(200);
    await expect(nodeStatus(page, 'AR Camera')).toContainText('fov 45.0°', NEXT);

    await setOverride(page, true);
    await setNumber(page, 'Far plane', 100);
    await expect(nodeStatus(page, 'AR Camera')).toContainText('near / far 10 / 100', NEXT);
    await expect.poll(() => drawn(page), POLL).toBeLessThan(5);

    await setNumber(page, 'Far plane', 10000);
    await expect.poll(() => drawn(page), POLL).toBeGreaterThan(200);
    expect(errors).toEqual([]);
  });
}
