/**
 * geometry.custom (#220): a triangle mesh from a meshData value, made in the connected scene.
 *
 * - The meshData input wins while a valid value arrives on it; otherwise the `json` param (live) applies. Both are read
 *   by the core (readMeshData, meshDataFromJson in src/core/mesh-data.ts), which never throws and gives new arrays.
 * - At init, an invalid input falls back to the param; with no valid data at all the node outputs an empty geometry
 *   (EMPTY_CUSTOM: no vertices, zero bounds) and reports why.
 * - Later, a valid change (a new input value, or a live `json` change while no valid input is in force) rebuilds the
 *   geometry in place (SceneHandle.setGeometry) and outputs a new value with the new bounds, so scene.mesh rests again.
 *   An input value that is not a mesh hands back to the `json` param, as any overridden param applies again (AGENTS.md,
 *   "Inputs override params"), and so does a mesh the scene refuses, as at init; only when the param is invalid too is the
 *   last good geometry kept. Every problem is reported. The same input value as last frame is not read again.
 * - The node reports what it drew (`n vertices, m triangles`) or the problem; each distinct problem also goes to the log,
 *   once. Nothing a value does throws out of the node.
 * - A geometry is released with its scene (as the geometry.* nodes' are): dispose only lets go of it.
 */
import { customSpec, EMPTY_CUSTOM, geometryBounds, type CustomSpec } from '../../core/geometry';
import { meshDataFromJson, readMeshData, type MeshData } from '../../core/mesh-data';
import type { GeometryValue, NodeFactory, PortValues, SceneValue } from '../types';

/** What a meshData draws, for the node's report. */
const drawn = (data: Pick<MeshData, 'positions' | 'indices'>) => `${data.positions.length / 3} vertices, ${(data.indices?.length ?? data.positions.length / 3) / 3} triangles`;

export const customGeometry: NodeFactory = (params, ctx) => {
  let scene: SceneValue | null = null;
  let value: GeometryValue | null = null;
  /** The input value read last (by reference): the same value next frame is not read again. */
  let input: unknown = undefined;
  /** A valid input is in force: the json param is set aside. */
  let inputInForce = false;
  /** Why the wired input's value was refused, while it still is: a live json edit reports it too. Null when valid or unwired. */
  let inputProblem: string | null = null;
  /** The json text drawn now, when the param is what is drawn: an unchanged one is not rebuilt. */
  let drawnJson: unknown = undefined;
  let reported: string | null = null;
  /** The problems logged already: each distinct one is logged once, however often the report toggles back to it. */
  const logged = new Set<string>();

  /** Shows `text` on the node when it changes; a problem also goes to the log, the first time it is seen. */
  const report = (text: string) => {
    if (text === reported) return;
    reported = text;
    ctx.report(text);
    if (text.startsWith('✗ ') && !logged.has(text)) {
      logged.add(text);
      ctx.log(`✗ ${ctx.nodeId}: ${text.slice(2)}`);
    }
  };

  /**
   * Rebuilds the geometry in place from `spec`: the new value to output, or why the scene refused it, which keeps the last
   * geometry (nothing throws out of the node). The caller reports a refusal.
   */
  const rebuild = (spec: CustomSpec): { out: PortValues } | { refused: string } => {
    if (!scene || !value) return { refused: 'no scene' };
    try {
      scene.setGeometry(value.handle, spec);
    } catch (err) {
      return { refused: err instanceof Error ? err.message : 'the geometry could not be rebuilt' };
    }
    value = { handle: value.handle, spec, bounds: geometryBounds(spec) };
    return { out: { geometry: value } };
  };

  /** What is kept when a value is refused: said in the report. */
  const kept = () => (value && value.spec !== EMPTY_CUSTOM ? 'keeping the last shape' : 'nothing drawn');

  /**
   * The spec of the json param, reported; null (with the problem reported) when it is not a mesh. `inputProblem` is the
   * input's, when the input was refused and the param stands in for it.
   */
  const fromJson = (inputProblem: string | null): CustomSpec | null => {
    const read = meshDataFromJson(params.json);
    if ('problem' in read) {
      report(inputProblem ? `✗ input "meshData": ${inputProblem}; param "json": ${read.problem}; ${kept()}` : `✗ param "json": ${read.problem}; ${kept()}`);
      return null;
    }
    report(inputProblem ? `✗ input "meshData": ${inputProblem}; drawing the json param (${drawn(read.data)})` : drawn(read.data));
    return customSpec(read.data);
  };

  /**
   * Draws the json param after init, unless it is the one drawn already; a refused one keeps the last geometry.
   * `inputProblem`: the input's, when its value is not a mesh.
   */
  const drawJson = (inputProblem: string | null = null): PortValues | undefined => {
    if (!value) return undefined;
    if (drawnJson !== undefined && Object.is(drawnJson, params.json)) {
      const shape = drawn(value.spec as CustomSpec);
      report(inputProblem ? `✗ input "meshData": ${inputProblem}; drawing the json param (${shape})` : shape);
      return undefined;
    }
    const spec = fromJson(inputProblem);
    if (!spec) return undefined;
    const built = rebuild(spec);
    if ('refused' in built) {
      report(inputProblem ? `✗ input "meshData": ${inputProblem}; param "json": ${built.refused}; ${kept()}` : `✗ ${built.refused}; ${kept()}`);
      return undefined;
    }
    drawnJson = params.json;
    return built.out;
  };

  return {
    init(inputs) {
      const sceneValue = inputs.scene as SceneValue;
      scene = sceneValue;
      input = inputs.meshData;
      const make = (spec: CustomSpec): GeometryValue => ({ handle: sceneValue.createGeometry(spec), spec, bounds: geometryBounds(spec) });
      const failure = (err: unknown) => (err instanceof Error ? err.message : 'the geometry could not be made');
      inputProblem = null;
      // The input first, while it carries a mesh the scene accepts.
      if (input !== undefined) {
        const read = readMeshData(input);
        if ('data' in read) {
          try {
            value = make(customSpec(read.data));
            inputInForce = true;
            report(drawn(read.data));
            return { geometry: value };
          } catch (err) {
            inputProblem = failure(err);
          }
        } else {
          inputProblem = read.problem;
        }
      }
      // Then the json param.
      const spec = fromJson(inputProblem);
      if (spec) {
        try {
          value = make(spec);
          drawnJson = params.json;
          return { geometry: value };
        } catch (err) {
          report(`✗ ${failure(err)}; nothing drawn`);
        }
      }
      // Then the empty geometry, so the meshes made from it still start. A scene that refuses even that is broken, and its
      // error stops the graph, as for the other shapes.
      value = make(EMPTY_CUSTOM);
      return { geometry: value };
    },
    update(inputs) {
      if (!scene || !value) return;
      const next = inputs.meshData;
      if (next === input) return;
      input = next;
      if (next === undefined) {
        // No value on the input any more: the param applies again.
        inputInForce = false;
        inputProblem = null;
        return drawJson();
      }
      const read = readMeshData(next);
      // A wired value that is not a mesh: the json param applies again, or the last good geometry stays if it is invalid too.
      if ('problem' in read) {
        inputInForce = false;
        inputProblem = read.problem;
        return drawJson(inputProblem);
      }
      const built = rebuild(customSpec(read.data));
      if ('refused' in built) {
        // A valid mesh the scene refuses: the json param applies, as at init, or the last good geometry stays.
        inputInForce = false;
        inputProblem = built.refused;
        return drawJson(inputProblem);
      }
      inputProblem = null;
      inputInForce = true;
      drawnJson = undefined;
      report(drawn(read.data));
      return built.out;
    },
    onParamChange(key) {
      if (key !== 'json' || !scene || !value || inputInForce) return;
      return drawJson(inputProblem);
    },
    dispose() {
      scene = null;
      value = null;
      input = undefined;
      inputInForce = false;
      inputProblem = null;
      drawnJson = undefined;
    },
  };
};
