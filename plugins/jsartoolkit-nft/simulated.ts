/**
 * The simulated jsartoolkitNFT controller (#217), for the studio's scene view: no camera, no worker. The scene view
 * orbits a camera around the chosen marker and gives its pose and projection (SceneViewSource); this node reports
 * them as the controller's outputs, with the found / lost events the real tracker would fire, and the markers' sizes
 * it reads from the datasets' feature files the way the facade does. The view does the maths: nothing here imports
 * the studio.
 *
 * It fires lost on the frame the Found switch or the chosen marker changes. It applies no `lostTimeout`, no filter (the
 * `filter` input is ignored) and no AR2 settings: only the real tracker uses them, and a lost timer here would
 * reimplement the facade. Only the settings' near and far planes apply.
 */
import type {
  EventValue,
  MarkerInfoValue,
  RuntimeContext,
  SceneViewSource,
  SimulatedTrackerFactory,
  TrackedMarkerValue,
  TrackingResultValue,
} from '@webarkit/studio-plugin-api';
import type { ArtkNftDatasetValue, ArtkSettingsValue } from './types';
import { fired, NOT_FIRED } from './nodes';
import { measureMarker } from './trackability';
import { VIRTUAL_ASSET_ORIGIN } from './virtual-fetch';

/** The facade's own planes, which apply with no Settings node (tests/unit/conformance/ar-projection.ts is NftSession's projection with `settings: null`). */
const DEFAULT_NEAR = 0.1;
const DEFAULT_FAR = 1000;
/** The resolution assumed for a dataset whose dpi cannot be measured. */
const FALLBACK_DPI = 72;
const MM_PER_INCH = 25.4;

/**
 * No camera, so no raw camera matrix: the real controller's value before its lens is known. One constant, so the
 * output never changes.
 */
const NO_CAMERA_MATRIX: number[] = [];

/**
 * A dataset prefix URL with `.ext` added to its path, the query and the fragment staying after it: the rule of the
 * library's `Utils.withExtension` (`pinball?v=2` gives `pinball.zft?v=2`). Every remote request goes through it.
 */
function withExtension(url: string, ext: string): string {
  const end = url.search(/[?#]/);
  if (end < 0) return `${url}.${ext}`;
  return `${url.substring(0, end)}.${ext}${url.substring(end)}`;
}

/** The virtual file at `key`, as an own key only (`constructor` and the like are not files). */
const virtualFile = (ctx: RuntimeContext, key: string): string | undefined => {
  const files = ctx.virtualFiles;
  return files && Object.hasOwn(files, key) ? files[key] : undefined;
};

/** Whether the dataset is a compressed .zft (the asset kind's alternative to its three files), which the scene view cannot read. */
async function hasZft(ctx: RuntimeContext, url: string, signal: AbortSignal): Promise<boolean> {
  const file = `${url}.zft`;
  if (url.startsWith(`${VIRTUAL_ASSET_ORIGIN}/`)) return !!virtualFile(ctx, file);
  if (signal.aborted) return false;
  try {
    return (await fetch(new URL(withExtension(url, 'zft'), ctx.baseUrl).href, { signal })).ok;
  } catch {
    return false;
  }
}

/** The .fset3's bytes: an uploaded dataset's from its blob: URL, any other beside its prefix. */
async function fetchFset3(ctx: RuntimeContext, url: string, signal: AbortSignal): Promise<Uint8Array> {
  const file = `${url}.fset3`;
  const source = url.startsWith(`${VIRTUAL_ASSET_ORIGIN}/`) ? virtualFile(ctx, file) : new URL(withExtension(url, 'fset3'), ctx.baseUrl).href;
  if (!source) throw new Error(`${url}: no fset3 file`);
  let response: Response;
  try {
    response = await fetch(source, { signal });
  } catch (err) {
    throw new Error(`${url}: could not load ${file}: ${(err as Error)?.message ?? err}`);
  }
  if (!response.ok) throw new Error(`${url}: could not load ${file} (HTTP ${response.status})`);
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * Whether a dataset file exists, without reading it: an uploaded dataset's own key, or a request whose body is
 * cancelled once the status is known (as the library does with its .zft probe). A failed request, an abort included,
 * is "missing": the caller checks the run was not stopped.
 */
async function hasFile(ctx: RuntimeContext, url: string, extension: 'fset' | 'iset', signal: AbortSignal): Promise<boolean> {
  if (url.startsWith(`${VIRTUAL_ASSET_ORIGIN}/`)) return !!virtualFile(ctx, `${url}.${extension}`);
  if (signal.aborted) return false;
  try {
    const res = await fetch(new URL(withExtension(url, extension), ctx.baseUrl).href, { signal });
    res.body?.cancel().catch(() => {});
    return res.ok;
  } catch {
    return false;
  }
}

export const simulatedController: SimulatedTrackerFactory = (_params, ctx, view: SceneViewSource) => {
  let disposed = false;
  // Every dataset request carries its signal: dispose() aborts them, and an abort is a stopped run, not a dataset error.
  const abort = new AbortController();
  let ready = false;
  let near = DEFAULT_NEAR;
  let far = DEFAULT_FAR;
  let appliedSettings: ArtkSettingsValue | null = null;

  let markers: TrackingResultValue = [];
  let onFound: EventValue = NOT_FIRED;
  let onLost: EventValue = NOT_FIRED;
  // What the markers array shows: the chosen marker (-1: none) and the view's pose it was built from.
  let shownMarker = -1;
  let shownSource: readonly number[] | null = null;
  let shownPose: number[] | null = null;
  // The last projection read, and its copy.
  let projectionSource: readonly number[] | null = null;
  let projection: number[] = [];

  const logError = (err: unknown) => {
    if (disposed) return;
    for (const line of String((err as Error)?.message ?? err).split('\n')) ctx.log(`✗ ${ctx.nodeId}: ${line}`);
  };

  const planes = (settings: ArtkSettingsValue | undefined) => {
    if (!settings || settings === appliedSettings) return;
    appliedSettings = settings;
    const nextNear = settings.near ?? DEFAULT_NEAR;
    const nextFar = settings.far ?? DEFAULT_FAR;
    // A pair with near at or past far (the params' ranges allow it) gives a projection with no depth: keep the last valid one.
    if (!(Number.isFinite(nextNear) && Number.isFinite(nextFar) && nextNear > 0 && nextFar > nextNear)) {
      const message = `near ${nextNear} / far ${nextFar} ignored (near must be above 0 and below far): keeping near ${near} / far ${far}`;
      ctx.report(message);
      ctx.log(`${ctx.nodeId}: ${message}`);
      return;
    }
    near = nextNear;
    far = nextFar;
  };

  const readView = () => {
    const frame = view.read(near, far);
    if (frame.projection !== projectionSource) {
      projectionSource = frame.projection;
      projection = [...frame.projection];
    }
    return frame;
  };

  // Every output, as the real controller's frameOutputs(). The stats and the trace are null: debug.stats and
  // debug.trace guard a missing value, and there is no tracker to time or to record.
  const outputs = () => ({ markers, onFound, onLost, stats: null, projection, cameraMatrix: NO_CAMERA_MATRIX, trace: null });

  return {
    async init(inputs) {
      const datasets = inputs.dataset as ArtkNftDatasetValue[];
      planes(inputs.settings as ArtkSettingsValue | undefined);

      if (!datasets.length) {
        const err = new Error('at least one NFT dataset is required');
        logError(err);
        throw err;
      }

      let files: Uint8Array[];
      try {
        files = await Promise.all(
          datasets.map(async (d) => {
            const fset3 = fetchFset3(ctx, d.url, abort.signal);
            fset3.catch(() => {}); // reported by the await below, not as an unhandled rejection
            // AR loads the .iset, the .fset and the .fset3: a dataset missing one previews here and then fails there.
            const fset = hasFile(ctx, d.url, 'fset', abort.signal);
            const iset = hasFile(ctx, d.url, 'iset', abort.signal);
            let bytes: Uint8Array;
            try {
              bytes = await fset3;
            } catch (err) {
              // No .fset3 where there is a .zft: say so, rather than that a file is missing.
              if (await hasZft(ctx, d.url, abort.signal)) {
                throw new Error(`${d.url}: a .zft dataset is not supported in the scene view: use its .iset, .fset and .fset3`);
              }
              throw err;
            }
            for (const [extension, present] of [['fset', fset], ['iset', iset]] as const) {
              if (!(await present)) throw new Error(`${d.url}: no .${extension} file (AR needs its .iset, .fset and .fset3)`);
            }
            return bytes;
          }),
        );
      } catch (err) {
        if (disposed) return {};
        logError(err);
        throw err;
      }
      if (disposed) return {};

      const infos: MarkerInfoValue[] = files.map((fset3, index) => {
        let marker;
        try {
          marker = measureMarker(fset3);
        } catch (err) {
          const failure = new Error(`${datasets[index].url}: ${(err as Error)?.message ?? err}`);
          logError(failure);
          throw failure;
        }
        const { widthPx, heightPx, dpi } = marker;
        // The real controller's id is the core's target id, which is the dataset index for a fresh tracker.
        const id = index;
        const name = datasets[id].name;
        if (dpi === null) {
          const message = `${name}: size unknown (no feature point with a position): ${FALLBACK_DPI} dpi assumed, AR may differ`;
          ctx.report(message);
          ctx.log(`${ctx.nodeId}: ${message}`);
        }
        const used = dpi ?? FALLBACK_DPI;
        // From the pixels and the dpi, as the facade does, not from the report's rounded millimetres.
        return {
          id,
          name,
          width: widthPx,
          height: heightPx,
          dpi: used,
          widthMM: (widthPx / used) * MM_PER_INCH,
          heightMM: (heightPx / used) * MM_PER_INCH,
        };
      });
      view.setMarkers(infos.map(({ name, widthMM, heightMM }) => ({ name, widthMM, heightMM })));

      markers = infos.map((info, index) => ({
        index,
        name: info.name,
        found: false,
        pose: null,
        info,
        onFound: NOT_FIRED,
        onLost: NOT_FIRED,
      }));
      projectionSource = null;
      readView();
      ready = true;
      return outputs();
    },

    update(inputs) {
      if (!ready || disposed) return;
      planes(inputs.settings as ArtkSettingsValue | undefined);
      const frame = readView();

      const index = frame.found && frame.marker >= 0 && frame.marker < markers.length ? frame.marker : -1;
      const wasShown = shownMarker;
      const changedMarker = index !== wasShown;
      const changedPose = index >= 0 && frame.pose !== shownSource;
      if (changedMarker || changedPose) {
        const now = Date.now();
        const next: TrackedMarkerValue[] = markers.slice();
        // A marker that was found and no longer is: lost, before the one that is found now.
        if (changedMarker && wasShown >= 0) {
          const m = { ...next[wasShown], found: false, pose: null };
          const data = { index: wasShown, name: m.name };
          m.onLost = fired(m.onLost, now, data);
          onLost = fired(onLost, now, data);
          next[wasShown] = m;
        }
        if (index >= 0) {
          if (frame.pose !== shownSource) {
            shownSource = frame.pose;
            shownPose = [...frame.pose];
          }
          const m = { ...next[index], found: true, pose: shownPose };
          if (changedMarker) {
            const data = { index, name: m.name };
            m.onFound = fired(m.onFound, now, data);
            onFound = fired(onFound, now, data);
          }
          next[index] = m;
        }
        markers = next;
        shownMarker = index;
      }
      return outputs();
    },

    dispose() {
      disposed = true;
      abort.abort();
    },
  };
};

