/**
 * Scene helpers (#216): axes, a grid, the marker's outline and the box of an object, drawn as 1 px lines through the
 * scene's `createLines` / `setLines`, on plain numbers (src/core/helpers.ts). Studio only: a node whose `ctx.studio` is
 * false and whose "Show in exported apps" (`inExport`) is off returns no `init`, so an exported app builds nothing.
 * `inExport` only matters outside the studio, where params never change; in the studio it changes nothing on screen,
 * so it is live (no restart) and onParamChange ignores it.
 * Like scene.shadowCatcher, a helper's object is freed by its scene's teardown: on Three.js the adapter keeps the lines'
 * geometry and material in the set its dispose() frees (and takes them out when the object is released), on Babylon.js
 * the lines mesh belongs to the engine's scene, which its disposal frees.
 */
import { sameBox, type Box } from '../../core/bounds';
import {
  axesSegments,
  boxSegments,
  gridSegments,
  HELPER_DEFAULTS,
  normalizeLines,
  outlineSegments,
  type LineSpec,
  type Segment,
} from '../../core/helpers';
import type { ParamValue } from '../../core/graph';
import type { NodeFactory, RuntimeContext, SceneObjectValue, SceneValue } from '../types';

/**
 * What a helper hangs on before it has anything to show (no marker info yet, no box): one zero-length segment, hidden.
 * The object has to exist at init to be wired into its parent, and an empty line system is not drawn the same on both engines.
 */
const PLACEHOLDER: Segment[] = [[[0, 0, 0], [0, 0, 0]]];

const drawn = (params: Record<string, ParamValue>, ctx: RuntimeContext): boolean => ctx.studio || params.inExport === true;

/** A value as a number, or NaN (which the core's functions turn into the default). */
const numberOf = (value: unknown): number => (typeof value === 'number' ? value : NaN);

const shown = (n: number): number => Number(n.toPrecision(6));

/** helper.axes — X red, Y green, Z blue from the origin, `length` mm each: one group of three line objects. */
export const helperAxes: NodeFactory = (params, ctx) => {
  if (!drawn(params, ctx)) return {};
  let scene: SceneValue | null = null;
  let parts: SceneObjectValue[] = [];
  const specs = (): LineSpec[] => {
    const { x, y, z } = axesSegments(numberOf(params.length));
    const c = HELPER_DEFAULTS.axes;
    return [
      { segments: [x], color: c.x },
      { segments: [y], color: c.y },
      { segments: [z], color: c.z },
    ];
  };
  return {
    init(inputs) {
      const s = (scene = inputs.scene as SceneValue);
      const group = s.createGroup();
      parts = specs().map((spec) => s.createLines(spec));
      for (const part of parts) s.addChild(group, part);
      return { object: group };
    },
    onParamChange(key) {
      if (!scene || key === 'inExport') return;
      const s = scene;
      specs().forEach((spec, i) => s.setLines(parts[i], spec));
    },
  };
};

/**
 * helper.grid — a grid on the marker plane, a line every `step` mm through the origin, out to the largest multiple of the
 * step within half of `size`. A step above half the size is lowered to half the size; at most 401 lines a direction, a
 * smaller step is raised. Either way the node says so, with the step it drew at.
 */
export const helperGrid: NodeFactory = (params, ctx) => {
  if (!drawn(params, ctx)) return {};
  let scene: SceneValue | null = null;
  let lines: SceneObjectValue | null = null;
  let reported = '';
  const spec = (): LineSpec => {
    const size = numberOf(params.size);
    const requested = numberOf(params.step);
    const { segments, step } = gridSegments(size, requested);
    const wanted = Number.isFinite(requested) && requested > 0 ? requested : HELPER_DEFAULTS.gridStep;
    const across = Number.isFinite(size) && size > 0 ? size : HELPER_DEFAULTS.gridSize;
    // Reported once per change, and cleared when the grid is back within the limits: a step raised to stay under the
    // line cap, or lowered to half the size.
    const text =
      step > wanted * (1 + 1e-9)
        ? `Grid: ${shown(across)} mm at step ${shown(wanted)} mm needs more than ${HELPER_DEFAULTS.gridMaxLines} lines a direction; drawing at step ${shown(step)} mm`
        : step < wanted * (1 - 1e-9)
          ? `Grid: step ${shown(wanted)} mm is above half the ${shown(across)} mm size; drawing at step ${shown(step)} mm`
          : '';
    if (text !== reported) {
      reported = text;
      ctx.report(text);
    }
    return normalizeLines({ segments, color: params.color }, HELPER_DEFAULTS.grid);
  };
  return {
    init(inputs) {
      scene = inputs.scene as SceneValue;
      lines = scene.createLines(spec());
      return { object: lines };
    },
    onParamChange(key) {
      if (scene && lines && key !== 'inExport') scene.setLines(lines, spec());
    },
  };
};

/**
 * helper.markerOutline — the marker's rectangle on its plane, from the size of the markerInfo wired in. Its own Center
 * param places it (the anchor's Center is never read): it must match the anchor it is wired into. Hidden while there is
 * no valid size.
 */
export const helperMarkerOutline: NodeFactory = (params, ctx) => {
  if (!drawn(params, ctx)) return {};
  let scene: SceneValue | null = null;
  let lines: SceneObjectValue | null = null;
  let info: unknown;
  let visible = true;
  const center = (): boolean => params.center !== false;
  const size = (): [number, number] => {
    const m = typeof info === 'object' && info !== null ? (info as Record<string, unknown>) : {};
    return [numberOf(m.widthMM), numberOf(m.heightMM)];
  };
  const segments = (): Segment[] | null => outlineSegments(...size(), center());
  /** What the outline depends on, to redraw only on a change. */
  const key = (): string => `${size().join('x')}|${center()}`;
  const spec = (segs: Segment[]): LineSpec => normalizeLines({ segments: segs, color: params.color }, HELPER_DEFAULTS.outline);
  let seen = '';
  const apply = () => {
    seen = key();
    if (!scene || !lines) return;
    const segs = segments();
    if (!segs) {
      if (visible) scene.setVisible(lines, false);
      visible = false;
      return;
    }
    scene.setLines(lines, spec(segs));
    if (!visible) scene.setVisible(lines, true);
    visible = true;
  };
  return {
    init(inputs) {
      scene = inputs.scene as SceneValue;
      info = inputs.markerInfo;
      const segs = segments();
      lines = scene.createLines(spec(segs ?? PLACEHOLDER));
      visible = segs !== null;
      if (!segs) scene.setVisible(lines, false);
      seen = key();
      return { object: lines };
    },
    update(inputs) {
      info = inputs.markerInfo;
      if (key() !== seen) apply();
    },
    onParamChange(changed) {
      if (changed !== 'inExport') apply();
    },
  };
};

/**
 * helper.bounds — the box of its `object` input (the meshes under it), in that object's parent's frame: wire it into the
 * same parent as the object it measures. Follows the object every frame and redraws only when the box changes.
 * Hidden while the object has no mesh, or cannot be measured (an object of another scene: logged and shown on the node).
 */
export const helperBounds: NodeFactory = (params, ctx) => {
  if (!drawn(params, ctx)) return {};
  let scene: SceneValue | null = null;
  let lines: SceneObjectValue | null = null;
  let measured: unknown;
  let last: Box | null = null;
  let visible = true;
  let failure = '';
  const spec = (box: Box): LineSpec => normalizeLines({ segments: boxSegments(box), color: params.color }, HELPER_DEFAULTS.bounds);
  const hide = () => {
    if (visible && scene && lines) scene.setVisible(lines, false);
    visible = false;
    last = null;
  };
  const measure = (): Box | null => {
    if (!scene || !measured) {
      // Nothing wired: an earlier "cannot measure" report no longer applies.
      if (failure) {
        failure = '';
        ctx.report('');
      }
      return null;
    }
    try {
      const box = scene.bounds(measured as SceneObjectValue);
      if (failure) {
        failure = '';
        ctx.report('');
      }
      return box;
    } catch (err) {
      // Said once per distinct problem, not every frame.
      const message = err instanceof Error ? err.message : String(err);
      if (message !== failure) {
        failure = message;
        ctx.report(`✗ ${message}`);
        ctx.log(`${ctx.nodeId}: cannot measure its object: ${message}`);
      }
      return null;
    }
  };
  const refresh = () => {
    if (!scene || !lines) return;
    const box = measure();
    if (!box) return hide();
    if (visible && sameBox(last, box, 1e-6)) return;
    scene.setLines(lines, spec(box));
    if (!visible) scene.setVisible(lines, true);
    visible = true;
    last = box;
  };
  return {
    init(inputs) {
      scene = inputs.scene as SceneValue;
      measured = inputs.object;
      lines = scene.createLines(normalizeLines({ segments: PLACEHOLDER, color: params.color }, HELPER_DEFAULTS.bounds));
      scene.setVisible(lines, false);
      visible = false;
      return { object: lines };
    },
    update(inputs) {
      measured = inputs.object;
      refresh();
    },
    onParamChange(key) {
      if (key === 'inExport') return;
      last = null;
      refresh();
    },
  };
};
