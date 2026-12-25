/**
 * Plugins (#12): checks on a plugin's manifest, and the plugins loaded in
 * this page. Installing one (catalog, sockets, registry) is src/plugins/host.ts.
 *
 * A plugin's id is the namespace of its node types and socket types
 * (`artoolkit5.controller`, `artoolkit5.pattern`), so two plugins never clash
 * with each other or with the built-in nodes.
 */
import type { NodeDefinition, ParamSpec } from '../nodes/catalog';
import { assetKindOfExtension, isCoreAssetKind, pluginAssetKind, type AssetKindDefinition } from './assets';
import type { ParamValue } from './graph';
import { isSocketType } from './sockets';

/** The plugin API version this studio implements (src/plugin-api). */
export const PLUGIN_API_VERSION = 1;

/** Namespaces of the built-in nodes, and `webarkit` (webarkit/webarkit trackers): no plugin may use them. */
export const RESERVED_NAMESPACES: readonly string[] = ['source', 'tracking', 'filter', 'three', 'babylon', 'scene', 'geometry', 'output', 'math', 'color', 'logic', 'action', 'page', 'ui', 'debug', 'helper', 'script', 'macro', 'webarkit'];

/** The parts of a StudioPlugin (src/plugin-api) the checks read. */
export interface PluginManifest {
  id: string;
  version: string;
  apiVersion: number;
  nodes: NodeDefinition[];
  factories: Record<string, unknown>;
  simulatedTrackers?: Record<string, unknown>;
  sockets?: Array<{ id: string; label: string; color: string }>;
  assetKinds?: readonly AssetKindDefinition[];
  assetActions?: unknown;
}

/** Loaded plugins: id → version. Written only by installPlugin (src/plugins/host.ts), read by validateGraph(). */
export const LOADED_PLUGINS: Record<string, string> = {};

export class PluginValidationError extends Error {
  constructor(
    readonly pluginId: string,
    readonly problems: string[],
  ) {
    super(`Invalid plugin "${pluginId}":\n- ${problems.join('\n- ')}`);
  }
}

const VERSION = /^\d+\.\d+\.\d+(?:[-+].*)?$/;

/** An x.y.z version, with an optional pre-release or build suffix. */
export const isVersion = (value: unknown): value is string => typeof value === 'string' && VERSION.test(value);

/** Compares two x.y.z versions (a pre-release or build suffix is ignored). */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => v.split(/[-+]/)[0].split('.').map(Number);
  const [pa, pb] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

const EXTENSION = /^[a-z0-9]+$/;

const sameKind = (a: AssetKindDefinition, b: AssetKindDefinition) =>
  a.label === b.label && a.alternative === b.alternative && a.extensions.join() === b.extensions.join();

/**
 * Adds the problems of a plugin's asset kinds to `problems`, and returns their ids.
 * A kind's id has no plugin prefix (they are stored in project files and in the
 * browser), so a clash with a loaded kind is what is refused. An identical
 * definition is no clash: two plugins can share a file format, whichever loads first.
 */
function checkAssetKinds(kinds: readonly AssetKindDefinition[], problems: string[]): Set<string> {
  const ids = new Set<string>();
  const owners = new Map<string, string>();
  for (const kind of kinds) {
    const name = `asset kind "${String(kind.id)}"`;
    if (typeof kind.id !== 'string' || !/^[A-Za-z][A-Za-z0-9]*$/.test(kind.id)) problems.push(`${name} must be a plain identifier (letters and digits)`);
    if (typeof kind.label !== 'string' || !kind.label) problems.push(`${name} has no label`);
    if (!Array.isArray(kind.extensions) || kind.extensions.length === 0) {
      problems.push(`${name} needs at least one extension`);
      ids.add(kind.id);
      continue;
    }
    const loaded = pluginAssetKind(kind.id);
    if (ids.has(kind.id) || isCoreAssetKind(kind.id) || (loaded && !sameKind(loaded, kind))) problems.push(`${name} is already defined`);
    ids.add(kind.id);
    const seen = new Set<string>();
    for (const ext of kind.extensions) {
      if (typeof ext !== 'string' || !EXTENSION.test(ext)) problems.push(`${name}: extension "${String(ext)}" must be lower-case letters and digits, without the dot`);
      if (seen.has(ext)) problems.push(`${name}: extension "${ext}" is listed twice`);
      seen.add(ext);
      const owner = owners.get(ext) ?? assetKindOfExtension(ext);
      if (owner && owner !== kind.id) problems.push(`${name}: extension "${ext}" already belongs to "${owner}"`);
      owners.set(ext, kind.id);
    }
    if (kind.alternative !== undefined && (typeof kind.alternative !== 'string' || !EXTENSION.test(kind.alternative))) {
      problems.push(`${name}: alternative "${String(kind.alternative)}" must be lower-case letters and digits, without the dot`);
    }
  }
  return ids;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A param of an asset action's form, as the plugin API declares it (AssetActionParam). */
type AssetActionParam = Extract<ParamSpec, { kind: 'number' | 'select' }>;

/** The value of a field of an asset action's form (#221), or null if its text is not one the param takes. The check of a default uses it too. */
export function actionParamValue(spec: AssetActionParam, text: string): ParamValue | null {
  if (spec.kind === 'select') return Object.values(spec.options).includes(text) ? text : null;
  const value = text.trim() === '' ? NaN : Number(text);
  if (!Number.isFinite(value) || value < (spec.min ?? -Infinity) || value > (spec.max ?? Infinity)) return null;
  // As the number field counts them: from `min`. The tolerance is for steps such as 0.1.
  const steps = spec.step ? (value - (spec.min ?? 0)) / spec.step : 0;
  return Math.abs(steps - Math.round(steps)) < 1e-6 ? value : null;
}

/** Adds the problems of a plugin's asset actions (#221) to `problems`. `ownKinds`: the ids of the plugin's asset kinds. */
function checkAssetActions(actions: unknown, ownKinds: ReadonlySet<string>, problems: string[]): void {
  if (actions === undefined) return;
  if (!Array.isArray(actions)) {
    problems.push('assetActions must be an array');
    return;
  }
  for (const [i, action] of actions.entries()) {
    if (!isRecord(action)) {
      problems.push(`asset action ${i + 1} must be an object`);
      continue;
    }
    const labelled = typeof action.label === 'string' && action.label.trim() !== '';
    const name = labelled ? `asset action "${String(action.label)}"` : `asset action ${i + 1}`;
    if (!labelled) problems.push(`${name} has no label`);
    if (typeof action.kind !== 'string' || !ownKinds.has(action.kind)) problems.push(`${name}: "${String(action.kind)}" is not one of the plugin's asset kinds`);
    // They filter the action's own picker, so another kind's extension is no clash.
    const extensions: unknown[] = Array.isArray(action.extensions) ? action.extensions : [];
    if (extensions.length === 0) problems.push(`${name} needs at least one extension`);
    for (const [at, ext] of extensions.entries()) {
      if (typeof ext !== 'string' || !EXTENSION.test(ext)) problems.push(`${name}: extension "${String(ext)}" must be lower-case letters and digits, without the dot`);
      if (extensions.indexOf(ext) !== at) problems.push(`${name}: extension "${String(ext)}" is listed twice`);
    }
    if (typeof action.run !== 'function') problems.push(`${name}: run must be a function`);
    if (action.prepare !== undefined && typeof action.prepare !== 'function') problems.push(`${name}: prepare must be a function`);
    if (action.params !== undefined && !isRecord(action.params)) problems.push(`${name}: params must be an object`);
    for (const [key, spec] of Object.entries(isRecord(action.params) ? action.params : {})) {
      const param = `${name}: param "${key}"`;
      if (!isRecord(spec) || (spec.kind !== 'number' && spec.kind !== 'select')) {
        problems.push(`${param} must be a number or a select`);
        continue;
      }
      if (typeof spec.label !== 'string' || !spec.label.trim()) problems.push(`${param} has no label`);
      const { default: initial } = spec;
      if (spec.kind === 'number') {
        const { min = -Infinity, max = Infinity, step } = spec as { min?: number; max?: number; step?: number };
        const before = problems.length;
        for (const name of ['min', 'max', 'step']) {
          if (spec[name] !== undefined && !Number.isFinite(spec[name])) problems.push(`${param}: ${name} must be a finite number`);
        }
        if (problems.length === before) {
          if (min > max) problems.push(`${param}: its min ${min} is above its max ${max}`);
          if (step !== undefined && step <= 0) problems.push(`${param}: step must be above 0`);
        }
        const sound = problems.length === before;
        if (typeof initial !== 'number' || !Number.isFinite(initial)) problems.push(`${param}: the default must be a number`);
        // By the form's own rule, which needs sound limits.
        else if (sound && actionParamValue(spec as unknown as AssetActionParam, String(initial)) === null) {
          problems.push(`${param}: the default ${initial} is ${initial < min || initial > max ? 'outside its range' : 'not on its step'}`);
        }
      } else {
        const options = isRecord(spec.options) ? Object.values(spec.options) : [];
        if (options.some((option) => typeof option !== 'string')) problems.push(`${param}: its options must be text`);
        if (!options.includes(initial)) problems.push(`${param}: the default "${String(initial)}" is not one of its options`);
      }
    }
  }
}

/**
 * Throws PluginValidationError listing every problem: id (plain identifier,
 * not reserved, not loaded twice), version, API version, node and socket
 * prefixes, one factory per node, known socket types on every port, its simulated
 * trackers (#217), its asset kinds and the
 * actions that make them (#221), and known asset kinds on every param.
 * `installed`: ids of the plugins already loaded.
 */
export function validatePlugin(plugin: PluginManifest, env: { installed: readonly string[] } = { installed: Object.keys(LOADED_PLUGINS) }): void {
  const problems: string[] = [];
  const { id } = plugin;
  if (typeof id !== 'string' || !/^[A-Za-z][A-Za-z0-9]*$/.test(id)) problems.push(`id "${String(id)}" must be a plain identifier (letters and digits)`);
  if (RESERVED_NAMESPACES.includes(id)) problems.push(`id "${id}" is reserved for built-in nodes`);
  if (env.installed.includes(id)) problems.push(`a plugin "${id}" is already loaded`);
  if (!isVersion(plugin.version)) problems.push(`version "${String(plugin.version)}" must be x.y.z`);
  if (plugin.apiVersion !== PLUGIN_API_VERSION) {
    problems.push(`built for plugin API version ${String(plugin.apiVersion)}, this studio implements version ${PLUGIN_API_VERSION}`);
  }

  const prefix = `${id}.`;
  const own = new Set<string>();
  for (const socket of plugin.sockets ?? []) {
    if (typeof socket.id !== 'string' || !socket.id.startsWith(prefix)) problems.push(`socket "${String(socket.id)}" must start with "${prefix}"`);
    else if (own.has(socket.id)) problems.push(`socket "${socket.id}" is defined twice`);
    own.add(socket.id);
  }
  const known = (type: string) => own.has(type) || isSocketType(type);

  const types = new Set<string>();
  for (const def of plugin.nodes ?? []) {
    if (typeof def.type !== 'string' || !def.type.startsWith(prefix)) problems.push(`node type "${String(def.type)}" must start with "${prefix}"`);
    if (types.has(def.type)) problems.push(`node type "${def.type}" is defined twice`);
    types.add(def.type);
    if (typeof plugin.factories?.[def.type] !== 'function') problems.push(`no factory for "${def.type}"`);
    // `engine` (#138): the engine the node needs, which the engine rule of validateGraph() reads.
    if (def.engine !== undefined && def.engine !== 'three' && def.engine !== 'babylon') problems.push(`${def.type}: engine must be "three" or "babylon"`);
    // `subcategory` (#197): the label of a subgroup in the palette, which draws a blank one as no subgroup at all.
    const subcategory: unknown = def.subcategory;
    if (subcategory !== undefined && (typeof subcategory !== 'string' || subcategory.trim() === '')) problems.push(`${def.type}: subcategory must be a non-empty string`);
    for (const [side, ports] of [['input', def.inputs], ['output', def.outputs]] as const) {
      for (const [key, port] of Object.entries(ports ?? {})) {
        if (!known(port.type)) problems.push(`${def.type}: ${side} "${key}" has unknown socket type "${port.type}"`);
        // `overrides` (#133) names params of the same node that the input sets aside while wired.
        for (const param of port.overrides ?? []) {
          if (side === 'output') problems.push(`${def.type}: output "${key}" has overrides, which only inputs take`);
          else if (!Object.hasOwn(def.params ?? {}, param)) problems.push(`${def.type}: input "${key}" overrides "${param}", which is not one of its params`);
        }
      }
    }
  }
  for (const type of Object.keys(plugin.factories ?? {})) {
    if (!types.has(type)) problems.push(`factory "${type}" has no node definition`);
  }
  // Scene view (#217): a simulated tracker stands in for one of the plugin's own controller nodes.
  const given: unknown = plugin.simulatedTrackers;
  const plain = given === undefined || (typeof given === 'object' && given !== null && !Array.isArray(given));
  if (!plain) problems.push('simulatedTrackers must be an object');
  const simulated = plain ? ((given ?? {}) as Record<string, unknown>) : {};
  for (const type of Object.getOwnPropertyNames(simulated)) {
    if (!types.has(type)) problems.push(`simulated tracker "${type}" has no node definition`);
    else if (typeof Object.getOwnPropertyDescriptor(simulated, type)?.value !== 'function') problems.push(`simulated tracker for "${type}" is not a function`);
  }

  const ownKinds = checkAssetKinds(plugin.assetKinds ?? [], problems);
  for (const def of plugin.nodes ?? []) {
    for (const [key, spec] of Object.entries(def.params ?? {})) {
      // Its own or a built-in one, never one it hopes another plugin loaded: the player loads only a graph's plugins.
      if (spec.kind === 'string' && spec.asset && !ownKinds.has(spec.asset) && !isCoreAssetKind(spec.asset)) {
        problems.push(`${def.type}: param "${key}" has unknown asset kind "${spec.asset}"`);
      }
    }
  }

  checkAssetActions(plugin.assetActions, ownKinds, problems);

  if (problems.length) throw new PluginValidationError(String(id), problems);
}
