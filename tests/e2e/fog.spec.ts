// #219: the scene.fog node in the studio. The conformance suite (conformance.spec.ts) checks the pixels through the
// adapters; this is about the studio: the Fog demo runs on both engines with the sphere between its own colour and the
// fog's, a live param changes the picture with no restart, in Scene view orbiting away fades the sphere toward the fog's
// colour, and a second fog on one scene makes Run refuse. The sphere is #2060c0 in white fog (linear 100-1000 mm).
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { withoutCamera } from './camera';
import { loadDemo, nodeStatus, run } from './helpers';

const POLL = { timeout: 60_000, intervals: [500, 1000, 2000] };
const NEXT = { timeout: 30_000 };
const FRAME = '.ar-view.scene';
/** The conformance suite's `LOOK` (8/255): a difference above it is a different picture. */
const LOOK = 8;

type Rgb = [number, number, number];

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

/**
 * The sphere's colour in a screenshot of `selector`: the mean of the 9 x 9 window around the centroid of the pixels
 * `isSphere` picks (null when fewer than 200). The AR view's sphere is the bluish pixels (the photo is grey and the
 * wood orange: red above blue); the Scene view's is whatever differs from its #3a3d42 background, in the central half.
 */
async function sphere(page: Page, selector: string, isSphere: 'bluish' | 'not-background'): Promise<{ n: number; rgb: Rgb } | null> {
  const png = (await page.locator(selector).screenshot()).toString('base64');
  return page.evaluate(
    async ({ png, isSphere }) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(bitmap, 0, 0);
      const { width, height } = bitmap;
      const { data } = ctx.getImageData(0, 0, width, height);
      let n = 0;
      let sx = 0;
      let sy = 0;
      const x0 = isSphere === 'bluish' ? 0 : Math.floor(width / 4);
      const x1 = isSphere === 'bluish' ? width : Math.floor((3 * width) / 4);
      const y0 = isSphere === 'bluish' ? 0 : Math.floor(height / 4);
      const y1 = isSphere === 'bluish' ? height : Math.floor((3 * height) / 4);
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) {
          const i = (y * width + x) * 4;
          const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
          const hit = isSphere === 'bluish' ? b > r + 25 && b >= g : Math.abs(r - 0x3a) + Math.abs(g - 0x3d) + Math.abs(b - 0x42) > 40;
          if (hit) {
            n++;
            sx += x;
            sy += y;
          }
        }
      if (n < 200) return null;
      const cx = Math.round(sx / n);
      const cy = Math.round(sy / n);
      const sum = [0, 0, 0];
      for (let y = cy - 4; y <= cy + 4; y++)
        for (let x = cx - 4; x <= cx + 4; x++) for (let c = 0; c < 3; c++) sum[c] += data[(y * width + x) * 4 + c];
      return { n, rgb: sum.map((v) => v / 81) as Rgb };
    },
    { png, isSphere },
  );
}

const maxDiff = (a: Rgb, b: Rgb) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
/** How far the colour is from white, the fog's colour: the largest channel gap. */
const fromWhite = (c: Rgb) => Math.max(...c.map((v) => 255 - v));

const fogNode = (page: Page) => page.locator('.studio-node:has(.title span:text-is("Fog"))');

async function setFogParam(page: Page, label: string, value: number) {
  const input = fogNode(page).locator(`.param:has-text("${label}") input`);
  await input.fill(String(value));
  await input.dispatchEvent('change');
}

async function frameCentre(page: Page) {
  const b = (await page.locator(FRAME).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

for (const engine of ['three', 'babylon'] as const) {
  test(`AR view, ${engine}: the sphere is between its colour and the fog's, and a live change restarts nothing (#219)`, async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await loadDemo(page, 'pinball-fog');
    if (engine === 'babylon') await importGraph(page, babylonCopy('pinball-fog'));
    await run(page);
    await expect(nodeStatus(page, 'Fog')).toContainText('linear 100–1000 mm', NEXT);

    // Fogged: read while the marker is found (the loop hides it for 2 s).
    let fogged: Rgb = [0, 0, 0];
    await expect
      .poll(async () => {
        const s = await sphere(page, '.ar-view', 'bluish');
        if (s) fogged = s.rgb;
        return s?.n ?? 0;
      }, POLL)
      .toBeGreaterThan(200);
    console.log(`fog AR ${engine}: fogged`, fogged.map((v) => v.toFixed(1)).join(' '));

    // A mark on the canvas: a restart would build a new one.
    await page.evaluate(() => ((document.querySelector('.ar-view canvas') as HTMLElement).dataset.fogProbe = '1'));
    const starts = (await page.locator('#log').innerText()).split('✓ running').length - 1;

    // Live: the fog pushed far away leaves the sphere's own colour.
    await setFogParam(page, 'End', 100000);
    await setFogParam(page, 'Start', 50000);
    await expect(nodeStatus(page, 'Fog')).toContainText('linear 50000–100000 mm', NEXT);
    let clear: Rgb = [0, 0, 0];
    await expect
      .poll(async () => {
        const s = await sphere(page, '.ar-view', 'bluish');
        if (s) clear = s.rgb;
        return s ? maxDiff(s.rgb, fogged) : 0;
      }, POLL)
      .toBeGreaterThan(40);
    console.log(`fog AR ${engine}: clear`, clear.map((v) => v.toFixed(1)).join(' '));

    // Between the sphere's colour and the fog's (white): whiter than clear, not white.
    for (let c = 0; c < 2; c++) {
      expect(fogged[c], `channel ${c}: whiter than the unfogged sphere`).toBeGreaterThan(clear[c] + 30);
      expect(fogged[c], `channel ${c}: not all the way to the fog`).toBeLessThan(255 - 30);
    }
    expect(fromWhite(fogged)).toBeGreaterThan(30);

    // No restart: the same canvas, one start in the log, and the node reports the new pair.
    expect(await page.evaluate(() => (document.querySelector('.ar-view canvas') as HTMLElement | null)?.dataset.fogProbe)).toBe('1');
    expect((await page.locator('#log').innerText()).split('✓ running').length - 1).toBe(starts);
    await expect(page.locator('#log')).not.toContainText('✗');

    // And back: the sphere is as fogged as it was.
    await setFogParam(page, 'Start', 100);
    await setFogParam(page, 'End', 1000);
    await expect
      .poll(async () => {
        const s = await sphere(page, '.ar-view', 'bluish');
        return s ? maxDiff(s.rgb, fogged) : 999;
      }, POLL)
      .toBeLessThan(LOOK * 2);
    expect(errors).toEqual([]);
  });
}

for (const engine of ['three', 'babylon'] as const) {
  test(`Scene view, ${engine}: orbiting away fades the sphere toward the fog's colour (#219)`, async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await withoutCamera(page);
    await loadDemo(page, 'pinball-fog');
    if (engine === 'babylon') await importGraph(page, babylonCopy('pinball-fog'));
    await toScene(page);
    await run(page);
    await expect(page.locator(FRAME)).toHaveCount(1, NEXT);

    let near: Rgb = [0, 0, 0];
    await expect
      .poll(async () => {
        const s = await sphere(page, FRAME, 'not-background');
        if (s) near = s.rgb;
        return s?.n ?? 0;
      }, POLL)
      .toBeGreaterThan(200);
    console.log(`fog Scene ${engine}: near`, near.map((v) => v.toFixed(1)).join(' '));

    const c = await frameCentre(page);
    await page.mouse.move(c.x, c.y);
    // Zoom out in small steps, the sphere stays in the frame.
    for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 100);
    let far: Rgb = near;
    await expect
      .poll(async () => {
        const s = await sphere(page, FRAME, 'not-background');
        if (!s) return 0;
        far = s.rgb;
        return fromWhite(near) - fromWhite(s.rgb);
      }, POLL)
      .toBeGreaterThan(LOOK * 2);
    console.log(`fog Scene ${engine}: far`, far.map((v) => v.toFixed(1)).join(' '));
    expect(far[0]).toBeGreaterThan(near[0] + LOOK * 2);
    await expect(page.locator('#log')).not.toContainText('✗');
    expect(errors).toEqual([]);
  });
}

test('a second Fog on the same scene makes Run refuse, naming both (#219)', async ({ page }) => {
  test.setTimeout(120_000);
  await loadDemo(page, 'pinball-fog');
  const doc = JSON.parse(readFileSync('public/graphs/pinball-fog.json', 'utf8'));
  doc.nodes.push({ id: 'fog2', type: 'scene.fog', params: { mode: 'exp2', color: '#ff0000', start: 100, end: 1000, density: 0.002 }, position: { x: 640, y: 1500 } });
  doc.edges.push({ id: 'f2', from: { node: 'scene', port: 'scene' }, to: { node: 'fog2', port: 'scene' } });
  await importGraph(page, doc);
  await page.click('#btn-run');
  await expect(page.locator('#log')).toContainText('node fog2 (Fog): its scene (scene.scene) already has a fog (fog): one fog per scene', NEXT);
  await expect(page.locator('#log')).not.toContainText('✓ running');
  await expect(page.locator('.ar-view canvas')).toHaveCount(0);
});
