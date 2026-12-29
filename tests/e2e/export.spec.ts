import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { exportApp, loadDemo, serveDir } from './helpers';

for (const [demo, engine, absent] of [
  ['pinball-three', 'three-adapter', 'babylon-adapter'],
  ['multi-three', 'three-adapter', 'babylon-adapter'],
  ['pinball-babylon', 'babylon-adapter', 'three-adapter'],
  ['pinball-image', 'three-adapter', 'babylon-adapter'],
  ['pinball-math', 'three-adapter', 'babylon-adapter'],
  ['pinball-expression', 'three-adapter', 'babylon-adapter'],
  ['pinball-material', 'three-adapter', 'babylon-adapter'],
] as const) {
  test(`export ${demo}: standalone app runs from a plain static server`, async ({ page, browser }) => {
    await loadDemo(page, demo);
    const { dir, files } = await exportApp(page);
    expect(files.some((f) => f.endsWith('/index.html'))).toBe(true);
    expect(files.some((f) => f.endsWith('/graph.json'))).toBe(true);
    expect(files.some((f) => f.includes(engine))).toBe(true);
    expect(files.some((f) => f.includes(absent))).toBe(false); // unused engine left out
    expect(files.some((f) => f.includes('GLTFLoader'))).toBe(false); // no glTF Model: no loader
    expect(files.some((f) => f.endsWith('DataNFT/pinball.fset3'))).toBe(true);
    if (demo === 'multi-three') expect(files.some((f) => f.endsWith('DataNFT/kuva.fset3'))).toBe(true);
    if (demo === 'pinball-image') expect(files.some((f) => f.endsWith('/data/pinball-demo.jpg'))).toBe(true);
    // #133: a texture's image (asset kind file) ships with the app.
    if (demo === 'pinball-material') expect(files.some((f) => f.endsWith('/textures/tiles.png'))).toBe(true);

    const server = await serveDir(dir);
    try {
      const app = await browser.newPage();
      const errors: string[] = [];
      const missing: string[] = [];
      app.on('pageerror', (e) => errors.push(e.message));
      app.on('response', (r) => r.status() >= 400 && !r.url().endsWith('.zft') && missing.push(`${r.status()} ${r.url()}`));
      await app.goto(server.url);
      await app.click('#start');
      await expect(app.locator('.ar-view canvas')).toHaveCount(1, { timeout: 30_000 });
      await app.waitForTimeout(3000);
      await expect(app.locator('#error')).toBeHidden();
      expect(errors).toEqual([]);
      expect(missing).toEqual([]);
      await app.close();
    } finally {
      await server.close();
    }
  });
}

test("an exported app has nothing of the NFT dataset generator (#221)", async ({ page }) => {
  await loadDemo(page, 'pinball-three');
  const { dir, files } = await exportApp(page);
  const names = /nft-marker-creator|NftMarkerCreator|dataset-generator|dataset-worker/;
  // Texts of the generator's build and our worker, then of the code that starts it, which survive minification.
  const texts = ['createNftDataSet', 'use the NFT-Marker-Creator-App'];

  // The control: the player's build, which the export copies from, has the chunk the export must leave out.
  const manifest = (await (await page.request.get('/__player/manifest.json')).json()) as { chunks: Record<string, { modules: string[] }> };
  const chunk = Object.entries(manifest.chunks).find(([, c]) => c.modules.some((m) => m.endsWith('plugins/jsartoolkit-nft/dataset-generator.ts')))?.[0];
  expect(chunk).toBeDefined();
  expect(await (await page.request.get(`/__player/${chunk}`)).text()).toContain(texts[1]);

  expect(files.some((f) => f.includes('jsartoolkit-nft'))).toBe(true);
  expect(files.filter((f) => names.test(f) || f.endsWith(`/${chunk}`))).toEqual([]);
  for (const f of files.filter((name) => /\.(js|html|json|css)$/.test(name))) {
    const text = readFileSync(join(dir, '..', f), 'utf8');
    for (const t of texts) expect(text.includes(t), `${f} contains "${t}"`).toBe(false);
  }
});
