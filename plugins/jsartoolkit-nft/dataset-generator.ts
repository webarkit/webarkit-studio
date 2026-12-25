/**
 * Making an NFT dataset from an image, in the page (#221): what the assets panel's action does (dataset-action.ts).
 * The work runs in a worker of its own (dataset-worker.ts), started for one run and terminated at its end.
 *
 * Loaded on demand, and kept out of exported apps by the manifest's exportFiles (index.ts).
 */
import type { AssetActionForm, AssetActionResult, AssetActionRun, ParamValue } from '@webarkit/studio-plugin-api';
import { GENERATOR_DIR, GENERATOR_WORKER } from './generator-files';
import { readImageHeader } from './image-header';
import { checkTrackability, formatTrackability } from './trackability';

/** The page asks once. `params`: the generator's own flags. */
export interface GeneratorRequest {
  image: Blob;
  dpi: number;
  params: string;
}

/** The worker answers with log lines, then the files or an error. */
export type GeneratorMessage = { line: string } | { files: Record<'iset' | 'fset' | 'fset3', Uint8Array> } | { error: string };

/** What a run uses of a Worker. */
export interface GeneratorWorker {
  onmessage: ((event: MessageEvent<GeneratorMessage>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(request: GeneratorRequest): void;
  terminate(): void;
}

/** For an image that states no resolution. */
export const DEFAULT_DPI = 150;

/** The generator's `-level`: how many points the tracker follows. */
export const LEVELS: readonly string[] = ['0', '1', '2', '3', '4'];
export const DEFAULT_LEVEL = '2';

/** The generator's KPM_MINIMUM_IMAGE_SIZE. */
const MIN_SIDE = 28;

/**
 * The most pixels an image may have: the largest size measured on a Galaxy Tab S9 and an Oppo A72 (#221), where the
 * generator's 0.4.0 build finished with a WASM heap of 531 MB. One limit for every device: a page over plain HTTP cannot
 * read how much memory it has.
 */
export const MAX_PIXELS = 2315 * 2896;

/** Minutes a tablet or a phone takes for a million pixels, from the same measures: 4.3 to 4.4 at 3.35 and 6.7 MP, 3.9 and 4.7 at 0.84 MP. */
const MOBILE_MINUTES_PER_MP = 4.5;

const round = (value: number, digits: number) => Number(value.toFixed(digits));

/** Checks an image from its header, before anything is decoded, and starts the form from its resolution. */
export async function prepareImage(file: File): Promise<AssetActionForm> {
  let header;
  try {
    header = readImageHeader(new Uint8Array(await file.arrayBuffer()));
  } catch (err) {
    throw new Error(`${file.name} is ${(err as Error).message}`, { cause: err });
  }
  const { width, height, dpi } = header;
  const size = `${width} × ${height} px`;
  if (width * height > MAX_PIXELS) {
    throw new Error(
      `${file.name} is ${size} (${Math.ceil((width * height) / 1e4) / 100} MP): the studio generates a dataset from an image of up to ` +
        `${round(MAX_PIXELS / 1e6, 1)} MP. Make it smaller, or use the NFT-Marker-Creator-App.`,
    );
  }
  if (Math.min(width, height) < MIN_SIDE) throw new Error(`${file.name} is ${size}: each side needs at least ${MIN_SIDE} px.`);

  // The form takes whole numbers, and a density per metre or per cm is seldom one.
  const start = dpi === null ? DEFAULT_DPI : Math.round(dpi);
  const stated = dpi === null ? null : round(dpi, 4);
  const minutes = Math.round((width * height * MOBILE_MINUTES_PER_MP) / 1e6);
  return {
    params: { dpi: start },
    describe(params) {
      const mm = (px: number) => round((px / Number(params.dpi)) * 25.4, 1);
      return [
        `${size}: ${mm(width)} × ${mm(height)} mm when printed at ${params.dpi} dpi.`,
        ...(dpi === null ? ['The file gives no resolution: set the one you print at.'] : []),
        ...(stated !== null && stated !== start ? [`The file gives ${stated} dpi, rounded to ${start}.`] : []),
        ...(minutes >= 1 ? [`Takes about ${minutes} min on a tablet or a phone, less on a desktop computer. Keep this page open and the screen on.`] : []),
      ].join('\n');
    },
  };
}

/** The generator's flags. Only a known level gets in: `-h` in that text would end the generator. */
export function generatorParams(params: Record<string, ParamValue>): string {
  return `-level=${LEVELS.find((level) => level === params.level) ?? DEFAULT_LEVEL}`;
}

/** The detection points come last, in about 2 % of the time. */
const TRACKING_SHARE = 0.98;

/**
 * Reads the generator's log into progress. It lists the dpi of every scale first, then works from the largest to the
 * smallest, each in a time that follows its area.
 */
export function progressReader(): (line: string) => { fraction: number; stage: string } | null {
  const areas: number[] = [];
  let started = 0;
  let done = 0;
  return (line) => {
    const listed = /Image DPI \(\d+\): ([\d.]+)/.exec(line);
    if (listed) areas.push(Number(listed[1]) ** 2);
    const scale = /Start for ([\d.]+) dpi image/.exec(line);
    if (scale) {
      const total = areas.reduce((a, b) => a + b, 0);
      const step = { fraction: total ? Math.min(1, done / total) * TRACKING_SHARE : 0, stage: `Tracking points, scale ${++started} of ${areas.length}` };
      done += Number(scale[1]) ** 2;
      return step;
    }
    return line.includes('Generating FeatureSet3') ? { fraction: TRACKING_SHARE, stage: 'Detection points' } : null;
  };
}

/** The dataset's rating, as text. A dataset that cannot be rated is still the author's to try. */
function rate(files: { fset: Uint8Array; fset3: Uint8Array }): string {
  try {
    return formatTrackability(checkTrackability(files));
  } catch (err) {
    return `Not rated: ${(err as Error).message}`;
  }
}

const startWorker = (): GeneratorWorker => new Worker(new URL(GENERATOR_DIR + GENERATOR_WORKER, document.baseURI), { type: 'module' });

export async function generateDataset(image: File, { params, signal, progress }: AssetActionRun, start: () => GeneratorWorker = startWorker): Promise<AssetActionResult> {
  signal.throwIfAborted();
  const worker = start();
  try {
    const files = await new Promise<Record<'iset' | 'fset' | 'fset3', Uint8Array>>((resolve, reject) => {
      const read = progressReader();
      let lastError = '';
      const fail = (reason: string) => reject(new Error(`the generator failed: ${lastError ? `${lastError} (${reason})` : reason}`));
      signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true });
      worker.onerror = (event) => fail(event.message || 'its worker did not start');
      worker.onmessage = ({ data }) => {
        if ('files' in data) resolve(data.files);
        else if ('error' in data) fail(data.error);
        else {
          lastError = /^\[error\]\s*(.+)/.exec(data.line)?.[1] ?? lastError;
          const step = read(data.line);
          if (step) progress(step.fraction, step.stage);
        }
      };
      progress(0, 'Reading the image');
      worker.postMessage({ image, dpi: Number(params.dpi ?? DEFAULT_DPI), params: generatorParams(params) });
    });
    const blob = (bytes: Uint8Array) => new Blob([bytes as Uint8Array<ArrayBuffer>]);
    return { files: { iset: blob(files.iset), fset: blob(files.fset), fset3: blob(files.fset3) }, report: rate(files) };
  } finally {
    // Also the cancel: the generator runs in one long call, which nothing else can stop.
    worker.terminate();
  }
}
