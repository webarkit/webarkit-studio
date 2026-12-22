/**
 * Running a plugin's asset action (#221, StudioPlugin.assetActions) and storing what it makes. No DOM: the assets
 * panel (assets-panel.ts) draws the form, the progress and the report.
 */
import type { AssetStore, StoredAsset } from '../assets/asset-store';
import { assetKindLabel, pluginAssetKind } from '../core/assets';
import type { ParamValue } from '../core/graph';
import type { AssetAction, AssetActionParam, AssetActionResult, AssetActionRun } from '../plugin-api';

export interface AssetActionOutcome {
  asset: StoredAsset;
  report?: string;
}

/** The value of a form's field, or null if its text is not one the param takes. */
export function actionParamValue(spec: AssetActionParam, text: string): ParamValue | null {
  if (spec.kind === 'select') return Object.values(spec.options).includes(text) ? text : null;
  const value = text.trim() === '' ? NaN : Number(text);
  if (!Number.isFinite(value) || value < (spec.min ?? -Infinity) || value > (spec.max ?? Infinity)) return null;
  // As the number field counts them: from `min`. The tolerance is for steps such as 0.1.
  const steps = spec.step ? (value - (spec.min ?? 0)) / spec.step : 0;
  return Math.abs(steps - Math.round(steps)) < 1e-6 ? value : null;
}

/** The message of whatever a plugin threw, which may be anything. */
export const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err ?? '')) || 'unknown error';

const dotted = (extensions: readonly string[]) => extensions.map((ext) => `.${ext}`).join(', ') || 'no file';

/** The result as the files of an upload, named after the source file. Throws unless they are exactly the kind's. */
function uploadOf(action: AssetAction, source: File, files: AssetActionResult['files']): File[] {
  const expected = pluginAssetKind(action.kind)?.extensions ?? [];
  const given = Object.keys(files);
  if (given.length !== expected.length || !expected.every((ext) => given.includes(ext))) {
    throw new Error(`"${action.label}" gave ${dotted(given)}, not the ${dotted(expected)} of its kind (${assetKindLabel(action.kind)})`);
  }
  const dot = source.name.lastIndexOf('.');
  const name = dot > 0 ? source.name.slice(0, dot) : source.name;
  return expected.map((ext) => {
    if (!(files[ext] instanceof Blob)) throw new Error(`"${action.label}" gave a .${ext} that is not a file`);
    return new File([files[ext]], `${name}.${ext}`);
  });
}

/**
 * Runs an action on a file and stores its result as one new asset. Null when it was cancelled: `run.signal` ends the
 * run at once, whether or not the plugin listens to it, and nothing of a cancelled run stays in the store.
 */
export async function runAssetAction(store: AssetStore, action: AssetAction, file: File, run: AssetActionRun): Promise<AssetActionOutcome | null> {
  const { params, signal } = run;
  if (signal.aborted) return null;
  const cancelled = new Promise<null>((resolve) => signal.addEventListener('abort', () => resolve(null), { once: true }));
  const progress: AssetActionRun['progress'] = (fraction, stage) => {
    if (!signal.aborted && Number.isFinite(fraction)) run.progress(Math.min(1, Math.max(0, fraction)), stage);
  };
  let result: AssetActionResult | null;
  try {
    result = await Promise.race([action.run(file, { params, signal, progress }), cancelled]);
  } catch (err) {
    if (signal.aborted) return null;
    throw err;
  }
  if (signal.aborted) return null;
  // A plugin in plain JavaScript can return anything.
  if (typeof result?.files !== 'object' || result.files === null) throw new Error(`"${action.label}" gave no files`);
  const [asset] = await store.add(uploadOf(action, file, result.files));
  // Cancelled while it was being saved. A removal that fails is an error: the asset is still there.
  if (signal.aborted) {
    await store.remove(asset.id);
    return null;
  }
  return { asset, report: result.report };
}
