import { ClassicPreset, type GetSchemes } from 'rete';
import { NODE_CATALOG, type NodeDefinition } from '../nodes/catalog';
import type { ParamValue } from '../core/graph';
import { effectiveDefinition } from '../core/script';
import { DEFINITION_PARAM, MACRO_TYPE, type MacroDefinitions } from '../core/macros';
import type { SocketType } from '../core/sockets';
import type { WireState } from './wiring';

/** One Rete socket instance per socket type; which ones a wire can join is `canWire` (wiring.ts). */
export class TypedSocket extends ClassicPreset.Socket {
  constructor(public readonly type: SocketType) {
    super(type);
  }
}

/**
 * A param the node body and the Properties panel do not show: a macro node's `definition` (#140), which names its
 * definition and is not edited by hand.
 */
export const hiddenParam = (type: string, key: string) => type === MACRO_TYPE && key === DEFINITION_PARAM;

const sockets = new Map<SocketType, TypedSocket>();
const socketFor = (type: SocketType) => {
  if (!sockets.has(type)) sockets.set(type, new TypedSocket(type));
  return sockets.get(type)!;
};

/**
 * Editor-side node: a view of its definition plus its params. The definition is the effective one
 * (src/core/script.ts): a script node's ports and params come from its header, and follow its script; a macro node's
 * (#140) from its definition among the editor's `macros`.
 */
export class StudioNode extends ClassicPreset.Node<
  Record<string, TypedSocket>,
  Record<string, TypedSocket>,
  Record<string, never>
> {
  params: Record<string, ParamValue>;
  /** Runtime feedback shown in the node (Inspector values, init errors). Not saved. */
  status: { text: string; error?: boolean } | null = null;
  /** Params set by a connected input of the same name (shown disabled). Not saved: derived from the wires. */
  driven = new Set<string>();
  /** While a wire is picked (#222), by `wireKey`: each socket's state, and the inputs whose wire a drop replaces. Not saved. */
  wire: ReadonlyMap<string, WireState> = new Map();
  replaces: ReadonlySet<string> = new Set();
  /** Drawn size in px, measured by the renderer (minimap, Arrange); an estimate until then. */
  width = 230;
  height = 160;

  /** The editor's macro definitions, read each time: a macro node's ports follow them. */
  private readonly macros: () => MacroDefinitions | undefined;

  constructor(
    readonly type: string,
    params: Record<string, ParamValue> = {},
    macros: () => MacroDefinitions | undefined = () => undefined,
  ) {
    const def = NODE_CATALOG[type];
    if (!def) throw new Error(`Unknown node type "${type}"`);
    super(def.label);
    this.params = { ...params };
    this.macros = macros;
    this.label = this.def.label; // a macro node is named after its definition
    this.syncPorts();
  }

  /**
   * The node's definition: the catalog's, with a script node's header ports and params (parsed once per script text),
   * or a macro node's from its definition.
   */
  get def(): NodeDefinition {
    return effectiveDefinition({ type: this.type, params: this.params }, NODE_CATALOG, this.macros())!;
  }

  /**
   * Makes the Rete ports match the definition: a port that is gone or changed type is removed, a new one added. An
   * input that changed between one wire and several is rebuilt too: a macro's exposed input can, with the same socket
   * type, and the connection pipe reads the Rete input's limit (Qodo on #175).
   */
  syncPorts(): void {
    const { inputs, outputs } = this.def;
    for (const [key, port] of Object.entries(this.inputs)) {
      const spec = Object.hasOwn(inputs, key) ? inputs[key] : undefined;
      if ((port?.socket as TypedSocket | undefined)?.type !== spec?.type || Boolean(port?.multipleConnections) !== Boolean(spec?.multiple)) this.removeInput(key);
    }
    for (const [key, port] of Object.entries(this.outputs)) {
      if ((port?.socket as TypedSocket | undefined)?.type !== outputs[key]?.type) this.removeOutput(key);
    }
    for (const [key, spec] of Object.entries(inputs)) {
      if (!this.inputs[key]) this.addInput(key, new ClassicPreset.Input(socketFor(spec.type), spec.label, Boolean(spec.multiple)));
    }
    for (const [key, spec] of Object.entries(outputs)) {
      if (!this.outputs[key]) this.addOutput(key, new ClassicPreset.Output(socketFor(spec.type), spec.label));
    }
  }
}

// Typed against the base Node so the scheme satisfies the ClassicScheme constraint of rete plugins.
export class StudioConnection extends ClassicPreset.Connection<ClassicPreset.Node, ClassicPreset.Node> {}

export type Schemes = GetSchemes<StudioNode, StudioConnection>;
