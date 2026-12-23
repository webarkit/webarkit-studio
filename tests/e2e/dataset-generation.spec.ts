import { expect, test, type Page } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import { GENERATOR_BUILD, GENERATOR_DIR, GENERATOR_FILES } from '../../plugins/jsartoolkit-nft/generator-files';
import { scribbleMarker } from '../helpers/example-pipeline';
import { openStudio } from './helpers';

// #221: an NFT dataset made from an image in the assets panel, by the real generator in its worker. A run on this
// marker takes about 6 s. What the panel does with a plugin's action is in tests/unit/asset-action.test.ts.

const MARKER = Buffer.from(scribbleMarker({ seed: 7, width: 240, height: 320, dpi: 96, strokes: 60 }));
const image = (name = 'my poster.jpg') => ({ name, mimeType: 'image/jpeg', buffer: MARKER });

const panel = (page: Page) => page.locator('#assets-panel');
const job = (page: Page) => panel(page).locator('.asset-job');
const field = (page: Page, param: string) => job(page).locator(`[data-param="${param}"]`);
const pick = (page: Page, file = image()) => panel(page).locator('.asset-action-input').setInputFiles(file);
const generate = (page: Page) => job(page).getByRole('button', { name: 'Generate' }).click();

/** The size of each file of the asset with this reference, as the browser saved it. */
const savedSizes = (page: Page, ref: string) =>
  page.evaluate(async (id) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('webarkit-studio');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const store = db.objectStoreNames[0];
    const all = await new Promise<Array<{ id: string; files: Record<string, Blob> }>>((resolve, reject) => {
      const read = db.transaction(store).objectStore(store).getAll();
      read.onsuccess = () => resolve(read.result);
      read.onerror = () => reject(read.error);
    });
    db.close();
    return Object.fromEntries(Object.entries(all.find((a) => a.id === id)!.files).map(([ext, blob]) => [ext, blob.size]));
  }, new URL(ref).host || ref.split('/')[2]);

test.beforeEach(async ({ page }) => {
  await openStudio(page);
});

test('an image becomes a rated dataset the NFT Dataset node suggests, and each run has its own settings (#221)', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await pick(page);
  await expect(job(page)).toContainText('my poster.jpg');
  await expect(field(page, 'dpi')).toHaveValue('96');
  await expect(job(page)).toContainText('240 × 320 px: 63.5 × 84.7 mm when printed at 96 dpi');
  await field(page, 'dpi').fill('48');
  await expect(job(page)).toContainText('127 × 169.3 mm when printed at 48 dpi');
  await field(page, 'dpi').fill('');
  await expect(job(page).getByRole('button', { name: 'Generate' })).toBeDisabled();
  // A dpi the generator would cut to 96 in one of the three files: refused, with the browser's own reason.
  await field(page, 'dpi').fill('96.9');
  await expect(job(page).getByRole('button', { name: 'Generate' })).toBeDisabled();
  await expect(job(page).locator('.asset-job-about')).toHaveText(await field(page, 'dpi').evaluate((el) => (el as HTMLInputElement).validationMessage));
  await expect(job(page).locator('.asset-job-about')).not.toBeEmpty();
  await field(page, 'dpi').fill('96');

  const refs: string[] = [];
  for (const [level, verdict] of [['0', 'poor'], ['4', 'fair']]) {
    if (refs.length) await pick(page);
    await field(page, 'level').selectOption(level);
    await generate(page);
    await expect(job(page).getByRole('progressbar')).toBeVisible();
    await expect(job(page)).toContainText('Tracking points, scale 1 of');
    await expect(job(page).locator('.asset-report')).toContainText(`Trackability: ${verdict}`, { timeout: 60_000 });
    await expect(job(page).locator('.asset-report')).toContainText('63.5 × 84.7 mm at 96 dpi');
    await expect(panel(page).locator('.asset[data-kind=nftDataset]')).toHaveCount(refs.length + 1);
    refs.push((await panel(page).locator('.asset .asset-name:text-is("my poster")').nth(refs.length).locator('..').getAttribute('data-ref'))!);
  }

  // Three files each. A generator instance kept from the first run would keep its level, and give the same .fset.
  const [few, many] = [await savedSizes(page, refs[0]), await savedSizes(page, refs[1])];
  expect(Object.keys(few).sort()).toEqual(['fset', 'fset3', 'iset']);
  expect(many.iset).toBe(few.iset);
  expect(many.fset).toBeGreaterThan(few.fset * 2);

  // The node's field suggests them, as it does uploads.
  await expect(page.locator('.studio-node input[list="assets-nftDataset"]').first()).toBeAttached();
  await expect.poll(() => page.locator('#assets-nftDataset option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))).toEqual(refs);
  expect(errors).toEqual([]);
});

test('Cancel leaves no asset and stops the worker, and another run works (#221)', async ({ page }) => {
  await pick(page);
  await generate(page);
  await expect(job(page)).toContainText('Tracking points, scale 1 of');
  const workers = () => page.workers().filter((w) => w.url().includes(GENERATOR_DIR)).length;
  expect(workers()).toBe(1);
  await job(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(job(page)).toBeHidden();
  await expect.poll(workers).toBe(0);
  await expect(page.locator('#log')).toContainText('my poster.jpg: cancelled');
  await expect(panel(page).locator('.asset')).toHaveCount(0);

  await pick(page);
  await generate(page);
  await expect(job(page).locator('.asset-report')).toContainText('Trackability: fair', { timeout: 60_000 });
  await expect(panel(page).locator('.asset')).toHaveCount(1); // the first run's never came
  await job(page).getByRole('button', { name: 'Close' }).click();
  await expect(job(page)).toBeHidden();
});

test('opening a project ends the run: its dataset never lands in the other project (#221)', async ({ page }) => {
  await page.click('#export-menu summary');
  const [project] = await Promise.all([page.waitForEvent('download'), page.click('[data-exporter=project]')]);
  await pick(page);
  await generate(page);
  await expect(job(page)).toContainText('Tracking points, scale 1 of');
  await page.setInputFiles('#file-import', { name: 'other.zip', mimeType: 'application/zip', buffer: readFileSync(await project.path()) });
  await expect(page.locator('#log')).toContainText('project other.zip');
  await expect(page.locator('#log')).toContainText('my poster.jpg: cancelled');
  await expect(job(page)).toBeHidden();
  await expect.poll(() => page.workers().filter((w) => w.url().includes(GENERATOR_DIR)).length).toBe(0);
  await expect(panel(page).locator('.asset')).toHaveCount(0);
});

test('from the keyboard, the focus follows the run, and its end is announced (#221)', async ({ page }) => {
  const status = panel(page).getByRole('status');
  await pick(page);
  await job(page).getByRole('button', { name: 'Generate' }).focus();
  await page.keyboard.press('Enter');
  await expect(job(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expect(status).toContainText('Tracking points, scale 1 of');
  const report = job(page).getByRole('region', { name: 'Result for my poster.jpg' });
  await expect(report).toBeFocused({ timeout: 60_000 });
  await expect(status).toHaveText('my poster.jpg: done');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter'); // Close
  await expect(job(page)).toBeHidden();
  await expect(panel(page).locator('.asset-action')).toBeFocused();
});

test('a file that is no image is refused, with its name (#221)', async ({ page }) => {
  await pick(page, { name: 'notes.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not an image') });
  await expect(job(page).getByRole('alert')).toHaveText('notes.jpg is not a readable JPEG or PNG image');
  await expect(job(page).getByRole('button', { name: 'Generate' })).toHaveCount(0);
});

test('an image over the limit is refused from its header, before it is decoded (#221)', async ({ page }) => {
  // A PNG header of 6000 × 4000 px with no image behind it: decoding it would fail with another message.
  const header = Buffer.alloc(33);
  header.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  header.writeUInt32BE(13, 8);
  header.write('IHDR', 12, 'latin1');
  header.writeUInt32BE(6000, 16);
  header.writeUInt32BE(4000, 20);
  await pick(page, { name: 'photo.png', mimeType: 'image/png', buffer: header });
  await expect(job(page).getByRole('alert')).toHaveText(
    'photo.png is 6000 × 4000 px (24 MP): the studio generates a dataset from an image of up to 6.7 MP. Make it smaller, or use the NFT-Marker-Creator-App.',
  );
  await expect(job(page).getByRole('button', { name: 'Generate' })).toHaveCount(0);
});

test("the build serves the generator's licence beside it, and bundles none of it (#221)", async ({ page }) => {
  for (const file of GENERATOR_FILES) expect((await page.request.get(`/${GENERATOR_DIR}${file}`)).status(), file).toBe(200);
  expect(await (await page.request.get(`/${GENERATOR_DIR}LICENSE`)).text()).toContain('GNU LESSER GENERAL PUBLIC LICENSE');
  // The generator's own function, in its build as plain text: the control, then every bundled script.
  const SIGNATURE = 'createNftDataSet';
  expect(await (await page.request.get(`/${GENERATOR_DIR}${GENERATOR_BUILD}`)).text()).toContain(SIGNATURE);
  const bundled = readdirSync('dist/assets').filter((f) => f.endsWith('.js'));
  expect(bundled.length).toBeGreaterThan(0);
  expect(bundled.filter((f) => readFileSync(`dist/assets/${f}`, 'latin1').includes(SIGNATURE))).toEqual([]);
});

test.describe('at 390 × 844', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the form and the report cause no sideways scroll of the page or the panel (#221)', async ({ page }) => {
    await page.locator('nav.tabs [role=tab][data-tab=nodes]').click();
    /** What overflows sideways among the page and the panel, and what sticks out of the panel. */
    const overflow = () =>
      page.evaluate(() => {
        const panelEl = document.querySelector('#assets-panel')!;
        const wide = [document.documentElement, panelEl].filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.tagName + el.id);
        const right = panelEl.getBoundingClientRect().right;
        const out = [...panelEl.querySelectorAll('.asset-job *')].filter((el) => el.getBoundingClientRect().right > right + 0.5).map((el) => el.className || el.tagName);
        return [...wide, ...out];
      });
    await pick(page, image('a poster with quite a long name that has no reason to fit in this column at all.jpg'));
    await expect(field(page, 'dpi')).toBeVisible();
    expect(await overflow()).toEqual([]);
    await generate(page);
    await expect(job(page).locator('.asset-report')).toContainText('Trackability', { timeout: 60_000 });
    // The report is wider than the panel, and scrolls inside itself.
    const report = await job(page).locator('.asset-report').evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
    expect(report.scroll).toBeGreaterThan(report.client);
    expect(await overflow()).toEqual([]);
  });
});
