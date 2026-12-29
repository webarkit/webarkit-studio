/**
 * The worker that generates one NFT dataset (#221): it decodes the image and runs the generator's build, which sits
 * next to it (generator-files.ts). The page starts a worker per run, since terminating it is the only way to cancel.
 *
 * This file is served to the browser as it is, with its types stripped and no bundling (vite.ts): it must import types
 * only (tests/unit/jsartoolkit-nft-plugin.test.ts checks it).
 */
import type { GeneratorMessage, GeneratorRequest } from './dataset-generator';

/** What the worker uses of the build's module. */
interface Generator {
  createNftDataSet(rgb: Uint8Array, dpi: number, width: number, height: number, channels: number, params: string): void;
  FS: { readFile(path: string): Uint8Array };
}

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<GeneratorRequest>) => void) | null;
  postMessage(message: GeneratorMessage, transfer?: Transferable[]): void;
};

// The generator logs through the console (emscripten_console_warn / _error), not through Emscripten's print hook.
console.warn = console.error = (...args: unknown[]) => scope.postMessage({ line: args.join(' ').trim() });

/** The image as people see it: turned by its EXIF orientation, on white paper where it is transparent. Three bytes a pixel. */
async function pixelsOf(image: Blob): Promise<{ rgb: Uint8Array; width: number; height: number }> {
  const bitmap = await createImageBitmap(image);
  const { width, height } = bitmap;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const rgb = new Uint8Array(width * height * 3);
  for (let from = 0, to = 0; from < rgba.length; from += 4) {
    rgb[to++] = rgba[from];
    rgb[to++] = rgba[from + 1];
    rgb[to++] = rgba[from + 2];
  }
  return { rgb, width, height };
}

// No top-level await in this module: the page's message would arrive before the handler, and be lost (#215).
scope.onmessage = async ({ data: { image, dpi, params } }) => {
  try {
    const { rgb, width, height } = await pixelsOf(image);
    const { default: load } = (await import(new URL('./NftMarkerCreator_ES6_wasm.js', import.meta.url).href)) as { default: () => Promise<Generator> };
    // A new instance for this run: the generator keeps its settings in static variables and never resets them, so a
    // second run in the same instance would keep the first one's level.
    const generator = await load();
    generator.createNftDataSet(rgb, dpi, width, height, 3, params);
    // The name is fixed in the generator's source. Copies: the originals are views of its memory.
    const read = (extension: string) => generator.FS.readFile(`tempFilename.${extension}`).slice();
    const files = { iset: read('iset'), fset: read('fset'), fset3: read('fset3') };
    scope.postMessage({ files }, Object.values(files).map((f) => f.buffer as ArrayBuffer));
  } catch (err) {
    // The generator's own exit() throws an object that is not an Error.
    scope.postMessage({ error: String((err as Error | null)?.message ?? err) });
  }
};
