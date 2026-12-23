/**
 * WebARKit Studio plugin API (#12): the types a plugin is written against.
 *
 * Types only, no runtime code: plugins import it with `import type` (as
 * `@webarkit/studio-plugin-api`), so nothing of the studio ends up in a plugin's
 * bundle. In this repository that name is a tsconfig.json `paths` alias for this
 * file; outside it, the package in packages/studio-plugin-api, generated from
 * this file. docs/plugins.md explains how to write one.
 *
 * The shared socket types (CoreSocketType) and the values they carry are the
 * contract between plugins: changing one is a breaking change of this API and
 * bumps the API version (PLUGIN_API_VERSION in src/core/plugins.ts). Adding one
 * is not. The `renderer`, `rendererInfo`, `scene`, `sceneObject`, `geometry`, `material`, `texture` and `meshData` values are
 * studio internals, not part of the contract: plugins may only pass them through.
 */
import type { AssetKindDefinition } from '../core/assets';
import type { GraphNode, ParamValue } from '../core/graph';
import type { PluginSocketType } from '../core/sockets';
import type { NodeDefinition, ParamSpec } from '../nodes/catalog';
import type { NodeFactory, PortValues, RuntimeContext, RuntimeNode } from '../runtime/types';
import type { VIRTUAL_ASSET_ORIGIN } from '../runtime/assets';

export type { AssetKindDefinition } from '../core/assets';
export type { GraphNode, ParamValue, PluginRef } from '../core/graph';
export type { CoreSocketType, PluginSocketType, SocketType } from '../core/sockets';
export type { AssetKind, Engine, NodeCategory, NodeDefinition, ParamSpec, PortSpec } from '../nodes/catalog';
export type {
  CameraValue,
  ColorValue,
  EventValue,
  FrameInfo,
  MarkerInfoValue,
  Matrix4Value,
  NodeFactory,
  PortValues,
  PoseFilterValue,
  PoseValue,
  ProjectionValue,
  RuntimeContext,
  RuntimeNode,
  TrackedMarkerValue,
  TrackingResultValue,
  TrackingStatsValue,
  TrackingTraceValue,
  VideoValue,
} from '../runtime/types';
export type { PoseFilterConfig } from '../runtime/filters/pose-filter';
export type { TraceFrame, TraceHeader, TraceRecord, TraceSettings, TraceSource } from '../runtime/trackers/trace';
import type { TraceFrame, TraceHeader, TraceSource } from '../runtime/trackers/trace';
export type { CodeEmitContext, CodeEmitter, CodeEmitters, CodeTarget, EmittedNode } from '../export/codegen/types';
import type { CodeEmitters } from '../export/codegen/types';

/** Origin of the virtual URLs of uploaded assets with several files (RuntimeContext.virtualFiles keys), for a worker that serves them. */
export type VirtualAssetOrigin = typeof VIRTUAL_ASSET_ORIGIN;

/** A socket type of the plugin's own, for data only its nodes exchange. */
export interface SocketDefinition {
  /** `<plugin id>.<name>`. */
  id: PluginSocketType;
  label: string;
  /** CSS color of the socket in the editor. */
  color: string;
}

/**
 * Files the standalone app export must contain when a graph uses the plugin.
 * `needed` receives the graph's nodes of this plugin (default: always, when
 * the graph uses it). `module` is a source path as the player build records
 * it, matched by its end (e.g. `plugins/acme/acme.worker.ts`).
 */
export type ExportFile =
  /** Chunks containing this module are bundled only when needed (lazy imports: tracker builds, loaders). */
  | { kind: 'module'; module: string; needed?: (nodes: GraphNode[]) => boolean }
  /** A worker entry (started with `new Worker(new URL(…))`, which the export cannot follow from imports). */
  | { kind: 'worker'; module: string; needed?: (nodes: GraphNode[]) => boolean }
  /** A static file: `from` is resolved against the studio page, `to` is its path in the bundle. */
  | { kind: 'file'; from: string; to: string; needed?: (nodes: GraphNode[]) => boolean };

/** A field of an asset action's form: a number or a select. */
export type AssetActionParam = Extract<ParamSpec, { kind: 'number' | 'select' }>;

/**
 * An action of the studio's assets panel that makes an asset of one of the plugin's kinds from a file (#221), such as
 * a tracker's dataset from an image. The panel gives it a button, a file picker, a form for its `params`, a progress
 * bar and a Cancel button, and stores what it returns like an upload. The studio only: exported apps never use it.
 */
export interface AssetAction {
  /** The button's text. */
  label: string;
  /** The kind it makes: one of the plugin's own `assetKinds`. */
  kind: string;
  /** What its file picker offers, lower case and without the dot. Only a filter: it claims nothing, and any kind's are allowed. */
  extensions: readonly string[];
  params?: Record<string, AssetActionParam>;
  /** Reads the file before the form shows. Throwing refuses the file, with the error's message. */
  prepare?(file: File): Promise<AssetActionForm>;
  /** Makes the asset. An error stores nothing and is shown. */
  run(file: File, run: AssetActionRun): Promise<AssetActionResult>;
}

/** What an asset action read from the file, for its form. */
export interface AssetActionForm {
  /** First values of the fields, in place of the params' defaults. */
  params?: Record<string, ParamValue>;
  /** Text under the fields, asked again at each change. Shown as plain text. */
  describe?(params: Record<string, ParamValue>): string;
}

export interface AssetActionRun {
  /** The form's values. */
  params: Record<string, ParamValue>;
  /** Aborted by Cancel, and when a project is opened: stop the work. The studio drops whatever the action still returns. */
  signal: AbortSignal;
  /** `fraction` is 0 to 1; `stage` says what is being done. */
  progress(fraction: number, stage: string): void;
}

export interface AssetActionResult {
  /** The asset's files by extension: exactly the kind's `extensions`. The studio names them after the source file. */
  files: Record<string, Blob>;
  /** Shown in the panel as plain text, in a fixed-width font; not saved with the project. */
  report?: string;
}

/** What a plugin package exports (as its default export). */
export interface StudioPlugin {
  /** Also the namespace of its node types and sockets, e.g. "artoolkit5". */
  id: string;
  /** The plugin's own semver (x.y.z); graphs list the minimum they need. */
  version: string;
  /** The plugin API version it was built for; the studio refuses another one (PLUGIN_API_VERSION). */
  apiVersion: number;
  /** Node metadata; every `type` starts with `${id}.`. */
  nodes: NodeDefinition[];
  /** One factory per node type. */
  factories: Record<string, NodeFactory>;
  sockets?: SocketDefinition[];
  /** Asset kinds of its own, for its params' `asset`: uploads and exports handle them like the built-in ones. */
  assetKinds?: AssetKindDefinition[];
  /** Actions of the assets panel that make an asset of one of these kinds from a file (#221). */
  assetActions?: AssetAction[];
  exportFiles?: ExportFile[];
  /**
   * Whether an exported app of a graph using this plugin must be cross-origin isolated (COOP /
   * COEP), for SharedArrayBuffer or WASM threads. `nodes`: the graph's nodes of this plugin. When
   * one plugin says yes, the export adds a service worker that sets the headers where the host
   * cannot, and a `_headers` file for hosts that can. The studio's own page is never isolated.
   */
  crossOriginIsolation?: (nodes: GraphNode[]) => boolean;
  /**
   * Source code export (#64): an emitter per node type of the plugin, keyed by target (`three` today), so a
   * later target is added without changing this field. A node with no emitter for the target is refused.
   */
  codeEmitters?: CodeEmitters;
  /**
   * Scene view (#217): a simulated tracker per controller node type of the plugin. In the studio's scene view, a node
   * of the plugin that has a required input whose socket type is `video` is replaced by its simulated tracker, and
   * refused by name when it has none.
   */
  simulatedTrackers?: Record<string, SimulatedTrackerFactory>;
}

/**
 * Scene view (#217): a stand-in for one of the plugin's tracker controllers, for the studio's scene view, which runs
 * a graph with no camera. The studio orbits a camera around the chosen marker; `view` turns it into what a tracker
 * reports. The node it returns takes the controller's params and inputs (its `video` input receives nothing) and gives
 * the controller's outputs, from `view.read()` each frame instead of from camera frames. The studio only: the player
 * and the exports never use it.
 */
export type SimulatedTrackerFactory = (params: Record<string, ParamValue>, ctx: RuntimeContext, view: SceneViewSource) => RuntimeNode;

/** What the studio's scene view gives a simulated tracker (#217). The scene view runs one simulated tracker at a time (a graph with two is refused). */
export interface SceneViewSource {
  /** The tracker's markers, in its own order, once it knows their sizes: the studio lists them in its marker menu and frames the chosen one. */
  setMarkers(markers: readonly SceneViewMarker[]): void;
  /**
   * The current view, read each frame, with the tracker's near and far planes (mm). While nothing changes (the
   * orbit, the view's aspect, the planes), `pose` and `projection` are the same array objects as the last read, so a
   * tracker can pass them on and give a new output only when they change. Before `setMarkers()`, or with no
   * markers, `found` is false and `marker` is 0.
   */
  read(near: number, far: number): SceneViewFrame;
}

/** A marker as the scene view knows it: its name and its size in millimetres (its origin is a corner, +X along the width, +Y along the height). */
export interface SceneViewMarker {
  name: string;
  widthMM: number;
  heightMM: number;
}

/** One frame of the scene view (#217). */
export interface SceneViewFrame {
  /** The orbit camera's view of the chosen marker: marker space (mm) to camera space, column-major. A tracker reports it as that marker's pose. */
  pose: readonly number[];
  /** A perspective projection for the view's aspect, with the planes given to `read()`: column-major, OpenGL clip space, the tracker convention (src/core/projection.ts). */
  projection: readonly number[];
  /** The index of the chosen marker, in the order given to `setMarkers()`. */
  marker: number;
  /** Whether the chosen marker is found (the studio's Found switch). A tracker fires its found and lost events when this or `marker` changes. */
  found: boolean;
}

/** RGBA pixels, row by row (an ImageData without the DOM). */
export interface PixelFrame {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Where the video goes in a tracker's processing frame: scaled to width × height at x, y of a frameWidth × frameHeight frame. */
export interface ProcessGeometry {
  frameWidth: number;
  frameHeight: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What a headless run of a tracker node produced. */
export interface HeadlessRun {
  header: TraceHeader;
  /** Marker names and dataset URLs, in dataset order (index = position). */
  markers: Array<{ name: string; url: string }>;
  frames: TraceFrame[];
}

/**
 * A tracker node run without a browser, on frames given as pixels (the MCP
 * server's tracking_run, #8). Its runtime factory needs a canvas and a
 * worker; this runs the same tracking code in Node. Node-only: a plugin
 * lists its headless trackers in webarkit-studio.node.config.ts, never in
 * its manifest (the studio's bundles must not pull in a Node build).
 */
export interface HeadlessTracker {
  /** Input ports the frames replace (they are not evaluated from the graph). */
  videoInputs: string[];
  /** The processing frame for a video of this size. */
  geometry(video: { width: number; height: number }): ProcessGeometry;
  /**
   * `inputs`: the node's other input values, as its factory's init() gets them.
   * `params`: its params, defaults filled in (a param may not apply in Node: the
   * jsartoolkitNFT controller's `build` picks a browser build). `video`: the images' size; `frames`
   * are already placed in the processing frame of geometry(video).
   * `setClock` pins Date.now: call it with each frame's time before processing it.
   */
  run(args: {
    inputs: PortValues;
    params: Record<string, ParamValue>;
    video: { width: number; height: number };
    frames: Array<{ image: PixelFrame; time: number }>;
    source: TraceSource;
    setClock: (now: number) => void;
  }): Promise<HeadlessRun>;
}

/** What a dataset check found. A plugin adds its own measures, all JSON-safe. */
export interface DatasetCheckReport {
  /** The dataset, named from the path that was given: not resolved, though a plugin may drop a file's extension. */
  dataset: string;
  verdict: 'good' | 'fair' | 'poor';
}

/**
 * Rates how well a plugin's dataset will track, from its files (the MCP
 * server's trackability_check, #44). Node-only: a plugin lists it in
 * webarkit-studio.node.config.ts, never in its manifest.
 */
export interface DatasetCheck {
  /** `dataset`: a path, in whatever form the plugin documents; a relative one resolves against `root`. Throws if it cannot be read. */
  check(dataset: string, root: string): DatasetCheckReport;
}
