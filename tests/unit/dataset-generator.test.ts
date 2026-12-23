// The NFT dataset generation (#221) around its worker, which a fake stands in for: the browser part is
// tests/e2e/dataset-generation.spec.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatTrackability, checkTrackability } from '../../plugins/jsartoolkit-nft/trackability';
import { generateDataset, generatorParams, prepareImage, progressReader, type GeneratorWorker } from '../../plugins/jsartoolkit-nft/dataset-generator';
import { actionParamValue } from '../../src/app/asset-action';
import { generateDatasetAction } from '../../plugins/jsartoolkit-nft/dataset-action';

/** A PNG's signature, IHDR and pHYs, and nothing to decode: reading the pixels would fail. */
function pngHeader(width: number, height: number, perMetre = 0): File {
  const bytes = new Uint8Array(33 + 21);
  const view = new DataView(bytes.buffer);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  view.setUint32(8, 13);
  bytes.set([...'IHDR'].map((c) => c.charCodeAt(0)), 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  view.setUint32(33, 9);
  bytes.set([...'pHYs'].map((c) => c.charCodeAt(0)), 37);
  view.setUint32(41, perMetre);
  bytes[49] = perMetre ? 1 : 0;
  return new File([bytes], 'poster.png');
}

describe('prepareImage', () => {
  it("starts from the file's dpi, and shows the printed size at the dpi of the form", async () => {
    const form = await prepareImage(pngHeader(1637, 2048, 8661)); // 219.99 dpi
    expect(form.params).toEqual({ dpi: 220 });
    expect(form.describe!({ dpi: 220 })).toContain('1637 × 2048 px: 189 × 236.5 mm when printed at 220 dpi');
    expect(form.describe!({ dpi: 110 })).toContain('378 × 472.9 mm when printed at 110 dpi');
    expect(form.describe!({ dpi: 220 })).not.toContain('no resolution');
  });

  it.each([
    [2835, 72, '72.009'],
    [3780, 96, '96.012'],
  ])('rounds a file of %i pixels per metre to %i dpi, a value the form takes, and says so', async (perMetre, dpi, stated) => {
    const form = await prepareImage(pngHeader(300, 600, perMetre));
    expect(form.params).toEqual({ dpi });
    expect(actionParamValue(generateDatasetAction.params!.dpi, String(form.params!.dpi))).toBe(dpi);
    expect(form.describe!({ dpi })).toContain(`The file gives ${stated} dpi, rounded to ${dpi}.`);
  });

  it('says nothing of rounding for a whole number', async () => {
    const form = await prepareImage(pngHeader(300, 600, 5000)); // 127 dpi exactly
    expect(form.params).toEqual({ dpi: 127 });
    expect(form.describe!({ dpi: 127 })).not.toContain('The file gives');
  });

  it('starts from 150 dpi for a file that states none, and says so', async () => {
    const form = await prepareImage(pngHeader(300, 600));
    expect(form.params).toEqual({ dpi: 150 });
    expect(form.describe!({ dpi: 150 })).toContain('The file gives no resolution');
  });

  it('takes an image of the size measured on the devices, either way up, and refuses one pixel column more from its header', async () => {
    await expect(prepareImage(pngHeader(2315, 2896))).resolves.toBeDefined();
    await expect(prepareImage(pngHeader(2896, 2315))).resolves.toBeDefined();
    await expect(prepareImage(pngHeader(2316, 2896))).rejects.toThrow(
      'poster.png is 2316 × 2896 px (6.71 MP): the studio generates a dataset from an image of up to 6.7 MP. Make it smaller, or use the NFT-Marker-Creator-App.',
    );
    // Just over: its size is rounded up, never to the limit itself.
    await expect(prepareImage(pngHeader(1001, 6698))).rejects.toThrow('poster.png is 1001 × 6698 px (6.71 MP)');
    await expect(prepareImage(pngHeader(6000, 4000))).rejects.toThrow('poster.png is 6000 × 4000 px (24 MP)');
  });

  it('says how long a tablet or a phone takes, as measured, once that is a minute or more', async () => {
    const note = async (width: number, height: number) => (await prepareImage(pngHeader(width, height))).describe!({ dpi: 150 });
    expect(await note(1637, 2048)).toContain('Takes about 15 min on a tablet or a phone, less on a desktop computer. Keep this page open and the screen on.');
    expect(await note(2315, 2896)).toContain('Takes about 30 min on a tablet or a phone');
    expect(await note(300, 300)).not.toContain('Takes about');
  });

  it("refuses an image under the generator's 28 px", async () => {
    await expect(prepareImage(pngHeader(27, 400))).rejects.toThrow('poster.png is 27 × 400 px: each side needs at least 28 px.');
    await expect(prepareImage(pngHeader(28, 400))).resolves.toBeDefined();
  });

  it('refuses a file that is no image, by name', async () => {
    await expect(prepareImage(new File(['text'], 'notes.jpg'))).rejects.toThrow('notes.jpg is not a readable JPEG or PNG image');
  });
});

it('gives the generator its level only, never other text', () => {
  expect(generatorParams({ level: '4' })).toBe('-level=4');
  for (const level of ['9', '-h', '__proto__', undefined, 3]) expect(generatorParams({ level: level as string }), String(level)).toBe('-level=2');
});

describe('progressReader', () => {
  // The generator's own log at 409 × 512 px, shortened to three scales.
  const log = [
    '[info] Image DPI (1): 151.805374',
    '[info] Image DPI (2): 191.262787',
    '[info] Image DPI (3): 220.000000',
    '[info] Generating ImageSet...',
    '[info] Start for 220.000000 dpi image.',
    '[info]          ImageSize =  209408[pixel]',
    '[info] Start for 191.262787 dpi image.',
    '[info] Start for 151.805374 dpi image.',
    '[info] Generating FeatureSet3...',
  ];

  it("weighs each scale by its area, largest first, and keeps the last 2 % for the detection points", () => {
    const read = progressReader();
    const steps = log.map(read).filter((s) => s !== null);
    const areas = [220, 191.262787, 151.805374].map((dpi) => dpi ** 2);
    const total = areas.reduce((a, b) => a + b);
    expect(steps.map((s) => s.stage)).toEqual(['Tracking points, scale 1 of 3', 'Tracking points, scale 2 of 3', 'Tracking points, scale 3 of 3', 'Detection points']);
    expect(steps[0].fraction).toBe(0);
    expect(steps[1].fraction).toBeCloseTo((0.98 * areas[0]) / total, 6);
    expect(steps[2].fraction).toBeCloseTo((0.98 * (areas[0] + areas[1])) / total, 6);
    expect(steps[3].fraction).toBeCloseTo(0.98, 6);
  });
});

describe('generateDataset', () => {
  class FakeWorker implements GeneratorWorker {
    onmessage: GeneratorWorker['onmessage'] = null;
    onerror: GeneratorWorker['onerror'] = null;
    sent: unknown[] = [];
    terminated = 0;
    postMessage(message: unknown) {
      this.sent.push(message);
    }
    terminate() {
      this.terminated++;
    }
    say(data: unknown) {
      this.onmessage?.({ data } as MessageEvent);
    }
  }
  const start = (signal = new AbortController().signal) => {
    const worker = new FakeWorker();
    const progress: Array<[number, string]> = [];
    const run = generateDataset(pngHeader(300, 400), { params: { dpi: 96, level: '0' }, signal, progress: (...p) => progress.push(p) }, () => worker);
    return { worker, progress, run };
  };
  const pinball = (ext: string) => Uint8Array.from(readFileSync(`public/data/DataNFT/pinball.${ext}`));

  it('sends the image once, passes the progress on, and returns the three files with their rating', async () => {
    const { worker, progress, run } = start();
    expect(worker.sent).toEqual([{ image: expect.any(File), dpi: 96, params: '-level=0' }]);
    worker.say({ line: '[info] Image DPI (1): 96.0' });
    worker.say({ line: '[info] Start for 96.000000 dpi image.' });
    const files = { iset: pinball('iset'), fset: pinball('fset'), fset3: pinball('fset3') };
    worker.say({ files });
    const result = await run;
    expect(progress.at(-1)).toEqual([0, 'Tracking points, scale 1 of 1']);
    expect(Object.keys(result.files)).toEqual(['iset', 'fset', 'fset3']);
    expect(new Uint8Array(await result.files.fset.arrayBuffer())).toEqual(files.fset);
    expect(result.report).toBe(formatTrackability(checkTrackability(files)));
    expect(worker.terminated).toBe(1);
  });

  it('still gives the dataset when it cannot be rated, and says so', async () => {
    const { worker, run } = start();
    worker.say({ files: { iset: new Uint8Array(1), fset: new Uint8Array(1), fset3: new Uint8Array(1) } });
    expect((await run).report).toMatch(/^Not rated: /);
  });

  it("fails with the generator's own error line", async () => {
    const { worker, run } = start();
    worker.say({ line: '[error] Image size is too small.' });
    worker.say({ error: 'Program terminated with exit(1)' });
    await expect(run).rejects.toThrow('the generator failed: Image size is too small. (Program terminated with exit(1))');
    expect(worker.terminated).toBe(1);
  });

  it('fails when the worker does not load', async () => {
    const { worker, run } = start();
    worker.onerror?.({ message: '' } as ErrorEvent);
    await expect(run).rejects.toThrow('the generator failed: its worker did not start');
    expect(worker.terminated).toBe(1);
  });

  it('terminates the worker on cancel', async () => {
    const abort = new AbortController();
    const { worker, run } = start(abort.signal);
    abort.abort();
    await expect(run).rejects.toThrow();
    expect(worker.terminated).toBe(1);
  });

  it('starts no worker for a run cancelled before it began', async () => {
    const abort = new AbortController();
    abort.abort();
    let started = 0;
    const run = generateDataset(pngHeader(300, 400), { params: {}, signal: abort.signal, progress: () => {} }, () => (started++, new FakeWorker()));
    await expect(run).rejects.toThrow();
    expect(started).toBe(0);
  });
});

it('offers dpi and the level, from the values the CLI takes', () => {
  expect(generateDatasetAction).toMatchObject({ kind: 'nftDataset', extensions: ['jpg', 'jpeg', 'png'] });
  expect(Object.keys(generateDatasetAction.params!)).toEqual(['dpi', 'level']);
  // Whole, and at most 65535: the .iset holds the dpi in 16 bits, while the .fset and .fset3 take it as it is.
  expect(generateDatasetAction.params!.dpi).toMatchObject({ default: 150, min: 1, max: 65535, step: 1 });
  expect(generateDatasetAction.params!.level).toMatchObject({ default: '2' });
  expect(Object.values((generateDatasetAction.params!.level as { options: Record<string, string> }).options)).toEqual(['0', '1', '2', '3', '4']);
});
