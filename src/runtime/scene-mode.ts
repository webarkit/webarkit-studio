/**
 * Scene mode (#217): the studio runs a graph with an orbit camera instead of the camera and the tracker. The sources
 * become stubs with no video, AR View and three.renderScript draw in a panel frame, and each plugin's tracker
 * controller is replaced by its simulated tracker, which reads the orbit through a `SceneView`. The player and the
 * exports never use it: the registry here is built by the studio only.
 */
import { effectiveDefinition } from '../core/script';
import type { GraphDocument } from '../core/graph';
import { flattenGraph } from '../core/macros';
import { clampOrbit, defaultOrbit, orbitLimits, orbitView, type OrbitLimits, type OrbitState } from '../core/orbit';
import { perspective } from '../core/projection';
import { NODE_CATALOG, type NodeDefinition } from '../nodes/catalog';
import type { SceneViewFrame, SceneViewMarker, SceneViewSource, StudioPlugin } from '../plugin-api';
import { SCENE_PANEL_ASPECT } from './ar-frame';
import { panelArView } from './nodes/ar-view';
import { sourceStub } from './nodes/sources';
import { panelThreeRenderScript } from './nodes/three-render-script';
import type { NodeFactory } from './types';

/** The scene view's vertical field of view, in degrees. */
export const SCENE_VIEW_FOV_Y = 45;

const EPSILON = 1e-9;
/** The marker the view frames while it knows none. */
const NO_MARKER = { widthMM: 100, heightMM: 100 };

export interface SceneView extends SceneViewSource {
  markers(): readonly SceneViewMarker[];
  /** Index of the chosen marker. */
  chosen(): number;
  /** The Found switch. */
  found(): boolean;
  /** Null until the markers are known. */
  orbit(): OrbitState | null;
  /** True when `orbit()` is the (clamped) default for the chosen marker. */
  isDefaultOrbit(): boolean;
  setOrbit(state: OrbitState): void;
  resetOrbit(): void;
  /** Out of range: ignored. Recentres on the new marker (the default orbit). */
  chooseMarker(index: number): void;
  setFound(found: boolean): void;
  /** The distance limits of the last `read()` (a copy), null before any: the studio's gestures clamp with them. */
  limits(): OrbitLimits | null;
}

const sameOrbit = (a: OrbitState, b: OrbitState) =>
  Math.abs(a.yaw - b.yaw) <= EPSILON &&
  Math.abs(a.pitch - b.pitch) <= EPSILON &&
  Math.abs(a.distance - b.distance) <= EPSILON &&
  a.target.every((v, i) => Math.abs(v - b.target[i]) <= EPSILON);

const copyOrbit = (s: OrbitState): OrbitState => ({
  yaw: s.yaw,
  pitch: s.pitch,
  distance: s.distance,
  target: [s.target[0], s.target[1], s.target[2]],
});

/** The scene view's state: the markers, the orbit around the chosen one and the Found switch; its projection has the panel frame's aspect. `onChange` is called when a setter changed something. */
export function createSceneView(options: { onChange?: () => void } = {}): SceneView {
  let markers: SceneViewMarker[] = [];
  let chosen = 0;
  let found = true;
  let orbit: OrbitState | null = null;
  /** The limits of the last read(): the default is clamped with them. */
  let limits: OrbitLimits | null = null;
  let poseCache: { state: OrbitState; pose: number[] } | null = null;
  let projectionCache: {
    near: number;
    far: number;
    projection: number[];
  } | null = null;
  const changed = () => options.onChange?.();

  const defaultFor = (marker: SceneViewMarker): OrbitState => {
    const state = defaultOrbit(marker, SCENE_VIEW_FOV_Y);
    return limits ? clampOrbit(state, limits) : state;
  };

  const isDefaultOrbit = () => !orbit || !markers.length || sameOrbit(orbit, defaultFor(markers[chosen]));

  return {
    markers: () => markers,
    chosen: () => chosen,
    found: () => found,
    orbit: () => (orbit ? copyOrbit(orbit) : null),
    isDefaultOrbit,

    setMarkers(next) {
      const before = markers[chosen];
      markers = next.map((m) => ({
        name: m.name,
        widthMM: m.widthMM,
        heightMM: m.heightMM,
      }));
      if (chosen < 0 || chosen >= markers.length) chosen = 0;
      const now = markers[chosen];
      if (!now) orbit = null;
      else if (!orbit || !before || before.name !== now.name || before.widthMM !== now.widthMM || before.heightMM !== now.heightMM) orbit = defaultFor(now);
      changed();
    },

    setOrbit(state) {
      if (!markers.length) return;
      const next = copyOrbit(state);
      if (orbit && sameOrbit(orbit, next)) return;
      orbit = next;
      changed();
    },

    resetOrbit() {
      if (!markers.length) return;
      const next = defaultFor(markers[chosen]);
      if (orbit && sameOrbit(orbit, next)) return;
      orbit = next;
      changed();
    },

    chooseMarker(index) {
      if (!Number.isInteger(index) || index < 0 || index >= markers.length) return;
      // The marker already chosen: the orbit the user adjusted stays.
      if (index === chosen) return;
      chosen = index;
      orbit = defaultFor(markers[chosen]);
      changed();
    },

    limits: () => (limits ? { ...limits } : null),

    setFound(value) {
      if (found === value) return;
      found = value;
      changed();
    },

    read(near, far): SceneViewFrame {
      // New planes move the default (it is clamped with them): whether the orbit is the default can change with no
      // setter, and the studio's Reset view reads it. Told only when it changes, never on every frame.
      const wasDefault = isDefaultOrbit();
      limits = orbitLimits(near, far);
      const known = markers.length > 0;
      const state = clampOrbit(known && orbit ? orbit : defaultOrbit(known ? markers[chosen] : NO_MARKER, SCENE_VIEW_FOV_Y), limits);
      if (known) orbit = state;
      if (isDefaultOrbit() !== wasDefault) changed();
      // The same arrays while nothing changed: a tracker passes them on and gives a new output only when they change.
      if (!poseCache || !sameOrbit(poseCache.state, state)) poseCache = { state, pose: orbitView(state) };
      if (!projectionCache || !Object.is(projectionCache.near, near) || !Object.is(projectionCache.far, far)) {
        projectionCache = {
          near,
          far,
          projection: perspective({
            fovY: SCENE_VIEW_FOV_Y,
            aspect: SCENE_PANEL_ASPECT,
            near,
            far,
          }),
        };
      }
      return {
        pose: poseCache.pose,
        projection: projectionCache.projection,
        marker: known ? chosen : 0,
        found: known && found,
      };
    },
  };
}

type SimulatedFactory = NonNullable<StudioPlugin['simulatedTrackers']>[string];

/** The refusal of a node that needs a tracker the plugin has no simulated one for. */
export const sceneModeRefusal = (id: string, type: string, pluginId: string) => `Scene view: ${id} (${type}, plugin ${pluginId}) has no simulated tracker`;

// A plugin's definition has no script header, so the raw one is its effective one. Only a required `video` input
// counts: an optional one runs without a camera.
const takesVideo = (def: NodeDefinition | undefined) => !!def && Object.values(def.inputs ?? {}).some((p) => p.type === 'video' && !p.optional);

/** A plugin's simulated tracker for `type`: an own data property that is a function. An accessor is never called. */
const simulatedFor = (simulated: Record<string, unknown>, type: string): ((...args: never[]) => unknown) | undefined => {
  const value = Object.getOwnPropertyDescriptor(simulated, type)?.value;
  return typeof value === 'function' ? (value as (...args: never[]) => unknown) : undefined;
};

/**
 * The factories scene mode runs: `base` with the sources stood in for by stubs, AR View and three.renderScript on the
 * panel frame, and each plugin's tracker controllers replaced by their simulated trackers. Every other factory is the
 * base's own. A new object: `base` is not changed.
 */
export function sceneModeRegistry(base: Record<string, NodeFactory>, plugins: Iterable<StudioPlugin>, view: SceneViewSource): Record<string, NodeFactory> {
  const registry: Record<string, NodeFactory> = {};
  const put = (type: string, factory: NodeFactory) =>
    Object.defineProperty(registry, type, {
      value: factory,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  for (const [type, factory] of Object.entries(base)) put(type, type.startsWith('source.') ? sourceStub : factory);
  if (Object.hasOwn(base, 'output.arView')) put('output.arView', panelArView);
  if (Object.hasOwn(base, 'three.renderScript')) put('three.renderScript', panelThreeRenderScript);
  for (const plugin of plugins) {
    const simulated = plugin.simulatedTrackers ?? {};
    for (const def of plugin.nodes) {
      const factory = simulatedFor(simulated, def.type) as SimulatedFactory | undefined;
      if (factory) {
        put(def.type, (params, ctx) => factory(params, ctx, view));
      } else if (takesVideo(def)) {
        put(def.type, (_params, ctx) => ({
          async init() {
            throw new Error(sceneModeRefusal(ctx.nodeId, def.type, plugin.id));
          },
        }));
      }
    }
  }
  return registry;
}

/**
 * The nodes scene mode cannot run, as messages: a plugin node with a required `video` input and no simulated tracker. The
 * document is read flat (a macro's inner nodes are named `<macro node>/<inner node>`), through each node's effective
 * definition. Core nodes are never refused here.
 */
export function sceneModeProblems(doc: GraphDocument, plugins: Iterable<StudioPlugin>, catalog: Record<string, NodeDefinition> = NODE_CATALOG): string[] {
  const owners = new Map<string, StudioPlugin>();
  for (const plugin of plugins) for (const def of plugin.nodes) if (!owners.has(def.type)) owners.set(def.type, plugin);
  const problems: string[] = [];
  const trackers: string[] = [];
  for (const node of flattenGraph(doc).doc.nodes) {
    const plugin = owners.get(node.type);
    if (!plugin) continue;
    if (simulatedFor(plugin.simulatedTrackers ?? {}, node.type)) trackers.push(node.id);
    else if (takesVideo(effectiveDefinition(node, catalog))) problems.push(sceneModeRefusal(node.id, node.type, plugin.id));
  }
  // Every simulated tracker shares the scene view's one source: two would overwrite each other's markers.
  if (trackers.length > 1) problems.push(`Scene view: one tracker at a time (${trackers.join(', ')})`);
  return problems;
}
