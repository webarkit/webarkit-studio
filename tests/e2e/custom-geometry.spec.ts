// #220: geometry.custom in the studio. The conformance suite (conformance.spec.ts) checks the adapters' pixels; this is
// about the studio: the Custom Geometry demo (a ribbon a script computes, green to blue in vertex colours) draws on both
// engines where the marker is found; in Scene view (a fixed orbit, no video, no tracker jitter) the mesh rests on the
// marker, its lowest vertex at z 0, and the same shape written as JSON gives the same pixels as the script's, on each
// engine and across them; and Run refuses a malformed `json` param, naming the node and the problem.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { withoutCamera } from './camera';
import { loadDemo, nodeStatus, run } from './helpers';

const DEMO = 'pinball-custom';
const POLL = { timeout: 60_000, intervals: [500, 1000, 2000] };
const NEXT = { timeout: 30_000 };
const FRAME = '.ar-view.scene';
/** The conformance suite's `SAME` (3/255): a colour within it is the same. */
const SAME = 3;
/** What the node reports for the demo's ribbon: 33 steps of two vertices, two triangles a step. */
const RIBBON = '66 vertices, 64 triangles';

type Doc = {
  name: string;
  nodes: { id: string; type: string; params: Record<string, unknown> }[];
  edges: { id: string; from: { node: string; port: string }; to: { node: string; port: string } }[];
};
type Engine = 'three' | 'babylon';
type Shape = { positions: number[]; indices: number[]; colors: number[] };

const demoDoc = (): Doc => JSON.parse(readFileSync(`public/graphs/${DEMO}.json`, 'utf8'));
const node = (doc: Doc, id: string) => doc.nodes.find((n) => n.id === id)!;

/** The demo on `engine`: Three.js as shipped, or its renderer swapped for Babylon.js's (as fog.spec.ts does). */
function onEngine(doc: Doc, engine: Engine): Doc {
  if (engine === 'three') return doc;
  doc.name = `${doc.name} (Babylon.js)`;
  for (const n of doc.nodes) if (n.type === 'three.renderer') Object.assign(n, { type: 'babylon.renderer', params: {} });
  expect(doc.nodes.some((n) => n.type.startsWith('three.')), 'no three.* node is left').toBe(false);
  return doc;
}

/**
 * The shape the demo's script computes, run here as the node runs it (its header declares `shape` and no input), so a
 * JSON copy of it is the same shape by construction.
 */
function scriptShape(): Shape {
  const code = node(demoDoc(), 'ribbon_script').params.script as string;
  return new Function(`let shape;\n${code}\n;return shape;`)() as Shape;
}

/**
 * The demo for reading pixels: Debug Stats' overlay and the AR View's stats label removed (coloured text, which changes
 * every frame and which the ribbon's colour rule would count). With `json`, the script is removed and the shape is the
 * Custom Geometry's `json` param instead (unwired).
 */
function variant(engine: Engine, name: string, json?: Shape, rest = true): Doc {
  const doc = onEngine(demoDoc(), engine);
  doc.name = `${doc.name} · ${name}`;
  doc.nodes = doc.nodes.filter((n) => n.id !== 'stats');
  doc.edges = doc.edges.filter((e) => e.to.node !== 'stats');
  node(doc, 'view').params.stats = false;
  node(doc, 'ribbon').params.rest = rest;
  if (json) {
    doc.nodes = doc.nodes.filter((n) => n.id !== 'ribbon_script');
    doc.edges = doc.edges.filter((e) => e.from.node !== 'ribbon_script');
    node(doc, 'ribbon_geometry').params.json = JSON.stringify(json);
  }
  return doc;
}

async function importGraph(page: Page, doc: Doc) {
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

/** Ribbon pixels: green or blue well above red (the photo is grey, the wood orange, the scene view's background grey). */
type Mask = { cool: number; green: number; blue: number };

/** Counts the ribbon's pixels in a screenshot (base64 PNG). */
function mask(page: Page, png: string): Promise<Mask> {
  return page.evaluate(async (png) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    const m = { cool: 0, green: 0, blue: 0 };
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      if (Math.max(g, b) <= r + 40) continue;
      m.cool++;
      if (g > b + 20) m.green++;
      else if (b > g + 20) m.blue++;
    }
    return m;
  }, png);
}

/**
 * Compares two screenshots of the same size. `differing`: pixels with a channel more than SAME apart, anywhere in the
 * frame. `windows`: the mean RGB of 7 x 7 windows at up to 8 points spread along the ribbon, each window inside the
 * ribbon in both images (no edge pixel, so antialiasing is not compared), with the largest channel gap among them.
 */
function compare(page: Page, a: string, b: string) {
  return page.evaluate(
    async ({ a, b, SAME }) => {
      const read = async (png: string) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
        const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
        ctx.drawImage(bitmap, 0, 0);
        return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      };
      const [A, B] = [await read(a), await read(b)];
      if (A.width !== B.width || A.height !== B.height) return { size: `${A.width}x${A.height} / ${B.width}x${B.height}`, differing: -1, worst: -1, windows: [], gap: -1 };
      const { width, height } = A;
      let differing = 0;
      let worst = 0;
      for (let i = 0; i < A.data.length; i += 4) {
        const d = Math.max(...[0, 1, 2].map((c) => Math.abs(A.data[i + c] - B.data[i + c])));
        worst = Math.max(worst, d);
        if (d > SAME) differing++;
      }
      const cool = (img: ImageData, x: number, y: number) => {
        const i = (y * width + x) * 4;
        return Math.max(img.data[i + 1], img.data[i + 2]) > img.data[i] + 40;
      };
      const R = 3;
      const inside = (x: number, y: number) => {
        for (let dy = -R - 1; dy <= R + 1; dy++)
          for (let dx = -R - 1; dx <= R + 1; dx++) if (!cool(A, x + dx, y + dy) || !cool(B, x + dx, y + dy)) return false;
        return true;
      };
      const centres: [number, number][] = [];
      for (let y = R + 1; y < height - R - 1; y += 2) for (let x = R + 1; x < width - R - 1; x += 2) if (inside(x, y)) centres.push([x, y]);
      centres.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
      const picked = centres.length <= 8 ? centres : Array.from({ length: 8 }, (_, k) => centres[Math.floor(((k + 0.5) * centres.length) / 8)]);
      const mean = (img: ImageData, [x, y]: [number, number]) => {
        const s = [0, 0, 0];
        for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) for (let c = 0; c < 3; c++) s[c] += img.data[((y + dy) * width + x + dx) * 4 + c];
        return s.map((v) => v / (2 * R + 1) ** 2);
      };
      const windows = picked.map((p) => ({ at: p, a: mean(A, p), b: mean(B, p) }));
      const gap = Math.max(0, ...windows.map((w) => Math.max(...[0, 1, 2].map((c) => Math.abs(w.a[c] - w.b[c])))));
      return { size: `${width}x${height}`, differing, worst, windows, gap };
    },
    { a, b, SAME },
  );
}

/**
 * Imports `doc`, runs it in Scene view and returns a screenshot of the frame once the Custom Geometry reports the ribbon,
 * the ribbon is drawn and two screenshots in a row are the same (the frame has settled). Stops the preview after.
 */
async function sceneShot(page: Page, doc: Doc): Promise<string> {
  await importGraph(page, doc);
  await expect(page.locator('#script-trust')).not.toBeVisible(); // the demo's script was allowed when the demo was picked
  await expect(page.locator('#btn-run')).toBeEnabled();
  await run(page); // Run clears the log first: the '✓ running' it waits for is this run's
  await expect(nodeStatus(page, 'Custom Geometry')).toHaveText(RIBBON, NEXT);
  await expect(page.locator(FRAME)).toHaveCount(1, NEXT);
  let last = '';
  let shot = '';
  await expect
    .poll(async () => {
      shot = (await page.locator(FRAME).screenshot()).toString('base64');
      const settled = last !== '' && (await compare(page, last, shot)).worst === 0 && (await mask(page, shot)).cool > 200;
      last = shot;
      return settled;
    }, POLL)
    .toBe(true);
  await expect(page.locator('#log')).not.toContainText('✗');
  await page.click('#btn-stop');
  await expect(page.locator(FRAME)).toHaveCount(0, NEXT);
  return shot;
}

for (const engine of ['three', 'babylon'] as const) {
  test(`AR view, ${engine}: the demo's ribbon is drawn where the marker is found, in its vertex colours (#220)`, async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await loadDemo(page, DEMO);
    await importGraph(page, variant(engine, 'AR'));
    await run(page);
    await expect(page.locator('#script-trust')).not.toBeVisible();
    // The script's shape, not the json param's default square (4 vertices, 2 triangles).
    await expect(nodeStatus(page, 'Custom Geometry')).toHaveText(RIBBON, NEXT);

    // Found: the ribbon, green at one end and blue at the other (the fake camera's loop hides the marker for 2 s).
    let found: Mask = { cool: 0, green: 0, blue: 0 };
    await expect
      .poll(async () => {
        found = await mask(page, (await page.locator('.ar-view').screenshot()).toString('base64'));
        return found.cool;
      }, POLL)
      .toBeGreaterThan(400);
    console.log(`custom AR ${engine}: found`, JSON.stringify(found));
    expect(found.green, 'green pixels (the ribbon at x −60)').toBeGreaterThan(100);
    expect(found.blue, 'blue pixels (the ribbon at x +60)').toBeGreaterThan(100);

    // Lost: nothing of it is left, so what was counted is the ribbon on the marker.
    let lost: Mask = found;
    await expect
      .poll(async () => {
        lost = await mask(page, (await page.locator('.ar-view').screenshot()).toString('base64'));
        return lost.cool;
      }, POLL)
      .toBeLessThan(20);
    console.log(`custom AR ${engine}: lost`, JSON.stringify(lost));
    await expect(page.locator('#log')).not.toContainText('✗');
    expect(errors).toEqual([]);
  });
}

for (const engine of ['three', 'babylon'] as const) {
  test(`Scene view, ${engine}: the mesh rests on the marker, its lowest vertex at z 0 (#220)`, async ({ page }) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await withoutCamera(page);
    await loadDemo(page, DEMO);
    await toScene(page);

    // Measured, not assumed: the script's lowest vertex is above the marker, so resting has to move it.
    const shape = scriptShape();
    const lowest = Math.min(...shape.positions.filter((_, i) => i % 3 === 2));
    console.log(`custom rest ${engine}: the script's lowest z`, lowest);
    expect(lowest).toBeGreaterThan(1);
    const lifted = { ...shape, positions: shape.positions.map((v, i) => (i % 3 === 2 ? v - lowest : v)) };

    const resting = await sceneShot(page, variant(engine, 'resting'));
    // The same shape moved by hand so its lowest vertex is at z 0, drawn where it is (rest off).
    const atZero = await sceneShot(page, variant(engine, 'at z 0', lifted, false));
    // The script's shape drawn where it is (rest off): 6 mm higher.
    const asGiven = await sceneShot(page, variant(engine, 'as given', shape, false));

    const same = await compare(page, resting, atZero);
    const moved = await compare(page, resting, asGiven);
    console.log(`custom rest ${engine}: resting vs at z 0`, same.size, 'differing', same.differing, 'worst', same.worst);
    console.log(`custom rest ${engine}: resting vs as given`, moved.size, 'differing', moved.differing, 'worst', moved.worst);
    expect(same.differing, 'resting draws the shape with its lowest vertex at z 0').toBe(0);
    expect(moved.differing, 'control: the shape where the script put it is drawn elsewhere').toBeGreaterThan(200);
    expect(errors).toEqual([]);
  });
}

test('a JSON shape and the same shape from a script give the same pixels, on each engine and across them (#220)', async ({ page }) => {
  test.setTimeout(360_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await withoutCamera(page);
  await loadDemo(page, DEMO);
  await toScene(page);
  const shape = scriptShape();

  const shots = {} as Record<Engine, { script: string; json: string }>;
  for (const engine of ['three', 'babylon'] as const) {
    shots[engine] = {
      script: await sceneShot(page, variant(engine, 'script')),
      json: await sceneShot(page, variant(engine, 'json', shape)),
    };
    const r = await compare(page, shots[engine].script, shots[engine].json);
    console.log(`custom acceptance ${engine}: script vs json`, r.size, 'differing', r.differing, 'worst', r.worst, 'windows', r.windows.length, 'gap', r.gap.toFixed(2));
    expect(r.differing, `${engine}: script and json draw the same frame`).toBe(0);
    expect(r.windows.length, `${engine}: windows inside the ribbon`).toBeGreaterThanOrEqual(4);
  }
  for (const from of ['script', 'json'] as const) {
    const r = await compare(page, shots.three[from], shots.babylon[from]);
    for (const w of r.windows) console.log(`custom acceptance ${from} three / babylon at ${w.at}:`, w.a.map((v) => v.toFixed(1)).join(' '), '/', w.b.map((v) => v.toFixed(1)).join(' '));
    console.log(`custom acceptance ${from}: three vs babylon`, r.size, 'windows', r.windows.length, 'gap', r.gap.toFixed(2));
    expect(r.windows.length, `${from}: windows inside the ribbon on both engines`).toBeGreaterThanOrEqual(4);
    expect(r.gap, `${from}: the same colours on both engines`).toBeLessThanOrEqual(SAME);
  }
  expect(errors).toEqual([]);
});

test('Run refuses a malformed json on an unwired Custom Geometry, naming the node and the problem (#220)', async ({ page }) => {
  test.setTimeout(120_000);
  await loadDemo(page, DEMO);
  const doc = demoDoc();
  doc.nodes = doc.nodes.filter((n) => n.id !== 'ribbon_script');
  doc.edges = doc.edges.filter((e) => e.from.node !== 'ribbon_script');
  node(doc, 'ribbon_geometry').params.json = '{"positions": [0, 0, 0, 1]}';
  await importGraph(page, doc);
  await page.click('#btn-run');
  await expect(page.locator('#log')).toContainText('node ribbon_geometry (Custom Geometry): param "json": positions: length 4 is not a multiple of 3', NEXT);
  await expect(page.locator('#log')).not.toContainText('✓ running');
  await expect(page.locator('.ar-view canvas')).toHaveCount(0);
});
