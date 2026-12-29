// The runtime's scene mode (#217): the registry that swaps the camera and the trackers, the refusal, the panel frame
// and the orbit view. Node, no DOM: a minimal fake one.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GRAPH_FORMAT, GRAPH_VERSION, type GraphDocument } from '../../src/core/graph';
import { clampOrbit, defaultOrbit, orbitLimits, orbitView } from '../../src/core/orbit';
import { perspective } from '../../src/core/projection';
import { PLUGIN_API_VERSION } from '../../src/core/plugins';
import { NODE_CATALOG, type NodeDefinition } from '../../src/nodes/catalog';
import type { SceneViewSource, StudioPlugin } from '../../src/plugin-api';
import { SCENE_PANEL_ASPECT, mountPanelFrame } from '../../src/runtime/ar-frame';
import { panelArView } from '../../src/runtime/nodes/ar-view';
import { sourceStub } from '../../src/runtime/nodes/sources';
import { panelThreeRenderScript } from '../../src/runtime/nodes/three-render-script';
import { NODE_REGISTRY } from '../../src/runtime/registry';
import { SCENE_VIEW_FOV_Y, createSceneView, sceneModeProblems, sceneModeRefusal, sceneModeRegistry } from '../../src/runtime/scene-mode';
import type { NodeFactory, RuntimeContext } from '../../src/runtime/types';

const def = (type: string, inputs: NodeDefinition['inputs']): NodeDefinition => ({
  type,
  label: type,
  category: 'tracking',
  provider: 'Acme',
  description: 'A test node.',
  inputs,
  outputs: {},
  params: {},
});
const NODES = [
  def('acme.tracker', { video: { type: 'video', label: 'Video' } }),
  def('acme.other', { video: { type: 'video', label: 'Video' } }),
  def('acme.helper', {}),
];
const CATALOG: Record<string, NodeDefinition> = {
  ...NODE_CATALOG,
  ...Object.fromEntries(NODES.map((n) => [n.type, n])),
};
const simulated = vi.fn((_params: unknown, _ctx: unknown, _view: SceneViewSource) => ({ marker: 'simulated' }) as never);
const acme: StudioPlugin = {
  id: 'acme',
  version: '0.1.0',
  apiVersion: PLUGIN_API_VERSION,
  nodes: NODES,
  factories: {
    'acme.tracker': () => ({}),
    'acme.other': () => ({}),
    'acme.helper': () => ({}),
  },
  simulatedTrackers: { 'acme.tracker': simulated },
};

const g = globalThis as Record<string, unknown>;

describe('sceneModeRegistry', () => {
  const view = createSceneView();
  const base: Record<string, NodeFactory> = {
    ...NODE_REGISTRY,
    ...acme.factories,
  };
  const snapshot = { ...base };
  const scene = sceneModeRegistry(base, [acme], view);

  it('stands every source in for a stub, and the AR frame for the panel frame', () => {
    for (const type of ['source.camera', 'source.image', 'source.videoFile']) expect(scene[type], type).toBe(sourceStub);
    expect(scene['output.arView']).toBe(panelArView);
    expect(scene['three.renderScript']).toBe(panelThreeRenderScript);
  });

  it("calls a plugin's simulated tracker with the view", () => {
    const params = { a: 1 };
    const ctx = {} as RuntimeContext;
    const node = scene['acme.tracker'](params, ctx);
    expect(node).toEqual({ marker: 'simulated' });
    expect(simulated).toHaveBeenCalledTimes(1);
    expect(simulated.mock.calls[0][0]).toBe(params);
    expect(simulated.mock.calls[0][1]).toBe(ctx);
    expect(simulated.mock.calls[0][2]).toBe(view);
  });

  it('a controller with a video input and no simulated tracker refuses at init', async () => {
    const node = scene['acme.other']({}, { nodeId: 't9' } as RuntimeContext);
    await expect(Promise.resolve().then(() => node.init!({} as never))).rejects.toThrow(sceneModeRefusal('t9', 'acme.other', 'acme'));
  });

  it('keeps every other factory as it is, and does not change the base', () => {
    const swapped = new Set(['source.camera', 'source.image', 'source.videoFile', 'output.arView', 'three.renderScript', 'acme.tracker', 'acme.other']);
    for (const [type, factory] of Object.entries(base)) if (!swapped.has(type)) expect(scene[type], type).toBe(factory);
    expect(base).toEqual(snapshot);
    expect(Object.keys(scene).sort()).toEqual(Object.keys(base).sort());
  });

  it('ignores a simulated tracker for a type the plugin does not have', () => {
    const odd: StudioPlugin = {
      ...acme,
      simulatedTrackers: {
        'other.thing': simulated,
        ['__proto__']: simulated,
      } as never,
    };
    const registry = sceneModeRegistry(base, [odd], view);
    expect(registry['other.thing']).toBeUndefined();
  });
});

describe('a simulated tracker entry that is an accessor (#217)', () => {
  it('sceneModeRegistry never calls the getter, and keeps the base factory', () => {
    const getter = vi.fn(() => simulated);
    const simulatedTrackers = {} as Record<string, never>;
    Object.defineProperty(simulatedTrackers, 'acme.helper', { get: getter, enumerable: true, configurable: true });
    const plugin: StudioPlugin = { ...acme, simulatedTrackers };
    const base: Record<string, NodeFactory> = { ...NODE_REGISTRY, ...acme.factories };
    const registry = sceneModeRegistry(base, [plugin], createSceneView());
    expect(getter).not.toHaveBeenCalled();
    expect(registry['acme.helper']).toBe(base['acme.helper']);
  });

  it('sceneModeProblems does not count it as a simulated tracker, and does not call it', () => {
    const getter = vi.fn(() => simulated);
    const simulatedTrackers = {} as Record<string, never>;
    Object.defineProperty(simulatedTrackers, 'acme.other', { get: getter, enumerable: true, configurable: true });
    const plugin: StudioPlugin = { ...acme, simulatedTrackers };
    const d: GraphDocument = { format: GRAPH_FORMAT, version: GRAPH_VERSION, nodes: [{ id: 'x', type: 'acme.other', params: {} }], edges: [] };
    expect(sceneModeProblems(d, [plugin], CATALOG)).toEqual([sceneModeRefusal('x', 'acme.other', 'acme')]);
    expect(getter).not.toHaveBeenCalled();
  });
});

describe('an optional video input (#217)', () => {
  const soft = def('acme.soft', { video: { type: 'video', label: 'Video', optional: true } });
  const plugin: StudioPlugin = { ...acme, nodes: [soft], factories: { 'acme.soft': () => ({}) }, simulatedTrackers: undefined };
  it('is not refused, and the base factory stays', () => {
    const d: GraphDocument = { format: GRAPH_FORMAT, version: GRAPH_VERSION, nodes: [{ id: 's', type: 'acme.soft', params: {} }], edges: [] };
    expect(sceneModeProblems(d, [plugin], { ...CATALOG, 'acme.soft': soft })).toEqual([]);
    const base: Record<string, NodeFactory> = { ...NODE_REGISTRY, ...plugin.factories };
    expect(sceneModeRegistry(base, [plugin], createSceneView())['acme.soft']).toBe(base['acme.soft']);
  });
});

describe('no camera in scene mode', () => {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  afterEach(() => {
    if (had) Object.defineProperty(globalThis, 'navigator', had);
    else delete g.navigator;
  });

  it('the scene-mode source.camera never calls getUserMedia and gives no video', async () => {
    const getUserMedia = vi.fn().mockRejectedValue(new Error('no camera'));
    Object.defineProperty(globalThis, 'navigator', {
      value: { mediaDevices: { getUserMedia } },
      configurable: true,
      writable: true,
    });
    const registry = sceneModeRegistry(NODE_REGISTRY, [], createSceneView());
    const node = registry['source.camera']({ facingMode: 'environment', width: 640, height: 480 }, {} as RuntimeContext);
    const out = await node.init!({} as never);
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(out).toEqual({ video: undefined });
  });
});

describe('sceneModeProblems', () => {
  const doc = (nodes: GraphDocument['nodes'], macros?: GraphDocument['macros']): GraphDocument => ({
    format: GRAPH_FORMAT,
    version: GRAPH_VERSION,
    nodes,
    edges: [],
    macros,
  });
  const node = (id: string, type: string) => ({ id, type, params: {} });

  it('names a plugin node with a video input and no simulated tracker', () => {
    expect(sceneModeProblems(doc([node('t1', 'acme.other')]), [acme], CATALOG)).toEqual(['Scene view: t1 (acme.other, plugin acme) has no simulated tracker']);
    expect(sceneModeRefusal('t1', 'acme.other', 'acme')).toBe('Scene view: t1 (acme.other, plugin acme) has no simulated tracker');
  });

  it('accepts a simulated tracker, a node with no video input and the core nodes', () => {
    expect(
      sceneModeProblems(doc([node('a', 'acme.tracker'), node('b', 'acme.helper'), node('c', 'source.camera'), node('d', 'output.arView')]), [acme], CATALOG),
    ).toEqual([]);
  });

  it('reads the manifests, not the type prefix', () => {
    expect(sceneModeProblems(doc([node('t1', 'acme.other')]), [], CATALOG)).toEqual([]);
  });

  it('refuses a graph with two nodes that have a simulated tracker, naming both, and accepts one', () => {
    expect(sceneModeProblems(doc([node('a', 'acme.tracker'), node('b', 'acme.tracker')]), [acme], CATALOG)).toEqual(['Scene view: one tracker at a time (a, b)']);
    expect(sceneModeProblems(doc([node('a', 'acme.tracker'), node('b', 'acme.helper')]), [acme], CATALOG)).toEqual([]);
    const d = doc([node('a', 'acme.tracker'), { id: 'm', type: 'macro', params: { definition: 'wrap' } }], {
      wrap: { name: 'Wrap', nodes: [node('inner', 'acme.tracker')], edges: [] },
    });
    expect(sceneModeProblems(d, [acme], CATALOG)).toEqual(['Scene view: one tracker at a time (a, m/inner)']);
  });

  it('names a node inside a macro by its flat id', () => {
    const d = doc([{ id: 'm', type: 'macro', params: { definition: 'wrap' } }], {
      wrap: { name: 'Wrap', nodes: [node('inner', 'acme.other')], edges: [] },
    });
    expect(sceneModeProblems(d, [acme], CATALOG)).toEqual(['Scene view: m/inner (acme.other, plugin acme) has no simulated tracker']);
  });
});

// A fake DOM for the panel frame.
class El {
  className = '';
  style = { cssText: '' };
  children: El[] = [];
  parent: El | null = null;
  clientWidth = 0;
  clientHeight = 0;
  appendChild(child: El) {
    child.remove();
    child.parent = this;
    this.children.push(child);
    return child;
  }
  remove() {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
}

describe('mountPanelFrame', () => {
  let created: El[];
  beforeEach(() => {
    created = [];
    g.document = {
      createElement: () => {
        const el = new El();
        created.push(el);
        return el;
      },
    };
  });
  afterEach(() => {
    delete g.document;
    delete g.ResizeObserver;
  });
  const mount = (stage: El, setSize: (w: number, h: number) => void, ratio = 1) => mountPanelFrame(stage as never, new El() as never, setSize, () => ratio);

  it('makes an ar-view scene box at the panel aspect, with the canvas filling it', () => {
    const stage = new El();
    const canvas = new El();
    const frame = mountPanelFrame(
      stage as never,
      canvas as never,
      () => {},
      () => 1,
    );
    const wrapper = frame.wrapper as unknown as El;
    expect(stage.children).toEqual([wrapper]);
    expect(wrapper.className).toBe('ar-view scene');
    expect(wrapper.style.cssText).toBe(
      `position:relative;width:100%;aspect-ratio:${SCENE_PANEL_ASPECT};--ar-frame-aspect:${SCENE_PANEL_ASPECT};overflow:hidden;background:#3a3d42`,
    );
    expect(canvas.style.cssText).toBe('position:absolute;inset:0;width:100%;height:100%');
    expect(wrapper.children).toEqual([canvas]);
  });

  it('sizes the buffer from the laid out box at the pixel ratio, and 640 x 480 when not laid out', () => {
    const stage = new El();
    const sizes: number[][] = [];
    const frame = mount(stage, (w, h) => sizes.push([w, h]), 2);
    expect(sizes.at(-1)).toEqual([1280, 960]);
    const wrapper = frame.wrapper as unknown as El;
    wrapper.clientWidth = 400;
    wrapper.clientHeight = 300;
    frame.resize();
    expect(sizes.at(-1)).toEqual([800, 600]);
  });

  it('follows the box with a ResizeObserver, and disconnects it on remove', () => {
    const observers: Array<{
      callback: () => void;
      disconnect: ReturnType<typeof vi.fn>;
      target?: unknown;
    }> = [];
    g.ResizeObserver = class {
      disconnect = vi.fn();
      target?: unknown;
      constructor(public callback: () => void) {
        observers.push(this);
      }
      observe(target: unknown) {
        this.target = target;
      }
    };
    const stage = new El();
    const sizes: number[][] = [];
    const frame = mount(stage, (w, h) => sizes.push([w, h]));
    expect(observers).toHaveLength(1);
    expect(observers[0].target).toBe(frame.wrapper);
    const wrapper = frame.wrapper as unknown as El;
    wrapper.clientWidth = 320;
    wrapper.clientHeight = 240;
    observers[0].callback();
    expect(sizes.at(-1)).toEqual([320, 240]);
    frame.remove();
    expect(observers[0].disconnect).toHaveBeenCalled();
  });

  it('shares the scene box in the stage, and removes it with the last canvas', () => {
    const stage = new El();
    const first = mount(stage, () => {});
    const second = mount(stage, () => {});
    expect(stage.children).toHaveLength(1);
    expect(second.wrapper).toBe(first.wrapper);
    expect((first.wrapper as unknown as El).children).toHaveLength(2);
    first.remove();
    expect(stage.children).toHaveLength(1);
    second.remove();
    expect(stage.children).toHaveLength(0);
  });
});

describe('the scene view', () => {
  const pinball = {
    name: 'pinball',
    widthMM: (893 / 120) * 25.4,
    heightMM: (1117 / 120) * 25.4,
  };
  const other = { name: 'kuva', widthMM: 200, heightMM: 100 };
  const near = 0.1;
  const far = 1000;
  const closeTo = (a: readonly number[], b: readonly number[]) => {
    expect(a).toHaveLength(b.length);
    a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 9));
  };
  const defaultPose = (m: { widthMM: number; heightMM: number }) => orbitView(clampOrbit(defaultOrbit(m, 45), orbitLimits(near, far)));

  it('has no marker, and nothing found, before setMarkers', () => {
    const view = createSceneView();
    const frame = view.read(near, far);
    expect(frame.found).toBe(false);
    expect(frame.marker).toBe(0);
    expect(view.orbit()).toBeNull();
    expect(view.markers()).toEqual([]);
  });

  it('frames the marker at the default orbit, found, with the panel projection', () => {
    const view = createSceneView();
    view.setMarkers([pinball]);
    const frame = view.read(near, far);
    expect(SCENE_VIEW_FOV_Y).toBe(45);
    expect(frame.found).toBe(true);
    expect(frame.marker).toBe(0);
    closeTo(frame.pose, defaultPose(pinball));
    closeTo(frame.projection, perspective({ fovY: 45, aspect: SCENE_PANEL_ASPECT, near, far }));
    expect(view.isDefaultOrbit()).toBe(true);
  });

  it('gives the same pose and projection objects while nothing changes', () => {
    const view = createSceneView();
    view.setMarkers([pinball]);
    const a = view.read(near, far);
    const b = view.read(near, far);
    expect(b.pose).toBe(a.pose);
    expect(b.projection).toBe(a.projection);
    view.setOrbit({ ...view.orbit()!, yaw: 40 });
    const c = view.read(near, far);
    expect(c.pose).not.toBe(a.pose);
    expect(c.projection).toBe(a.projection);
    expect(view.isDefaultOrbit()).toBe(false);
    const d = view.read(1, 2000);
    expect(d.projection).not.toBe(c.projection);
    closeTo(d.projection, perspective({ fovY: 45, aspect: SCENE_PANEL_ASPECT, near: 1, far: 2000 }));
    expect(view.read(1, 2000).projection).toBe(d.projection);
  });

  it('has one aspect, the panel frame\'s: no setter, no option', () => {
    expect('setAspect' in createSceneView()).toBe(false);
    const view = createSceneView({ aspect: 2 } as never);
    view.setMarkers([pinball]);
    closeTo(view.read(near, far).projection, perspective({ fovY: 45, aspect: SCENE_PANEL_ASPECT, near, far }));
  });

  it('keeps the same projection for NaN planes', () => {
    const view = createSceneView();
    view.setMarkers([pinball]);
    const a = view.read(Number.NaN, Number.NaN);
    expect(view.read(Number.NaN, Number.NaN).projection).toBe(a.projection);
  });

  it('limits() are those of the last read(), as a copy, and null before any', () => {
    const view = createSceneView();
    expect(view.limits()).toBeNull();
    view.setMarkers([pinball]);
    expect(view.limits()).toBeNull();
    view.read(near, far);
    expect(view.limits()).toEqual(orbitLimits(near, far));
    view.read(1, 2000);
    const limits = view.limits()!;
    expect(limits).toEqual(orbitLimits(1, 2000));
    limits.minDistance = 999;
    expect(view.limits()).toEqual(orbitLimits(1, 2000));
  });

  it('orbit() returns a copy: editing it changes nothing until setOrbit', () => {
    const changes = vi.fn();
    const view = createSceneView({ onChange: changes });
    view.setMarkers([pinball]);
    const before = view.read(near, far).pose;
    changes.mockClear();
    const o = view.orbit()!;
    o.yaw += 30;
    o.target[0] += 5;
    expect(view.read(near, far).pose).toBe(before);
    expect(view.orbit()!.yaw).not.toBe(o.yaw);
    expect(changes).not.toHaveBeenCalled();
    view.setOrbit(o);
    expect(changes).toHaveBeenCalledTimes(1);
    const after = view.read(near, far).pose;
    expect(after).not.toBe(before);
    expect(after).not.toEqual(before);
  });

  it('chooses another marker and recentres on it, and the Found switch drives found', () => {
    const view = createSceneView();
    view.setMarkers([pinball, other]);
    view.setOrbit({ ...view.orbit()!, yaw: 40 });
    view.chooseMarker(1);
    const frame = view.read(near, far);
    expect(frame.marker).toBe(1);
    expect(view.chosen()).toBe(1);
    expect(view.orbit()!.target).toEqual([100, 50, 0]);
    expect(view.orbit()!.yaw).toBe(0);
    view.chooseMarker(5);
    view.chooseMarker(-1);
    expect(view.chosen()).toBe(1);
    view.setFound(false);
    expect(view.found()).toBe(false);
    expect(view.read(near, far).found).toBe(false);
  });

  it('keeps the view when the same markers arrive again, and resets it for another size', () => {
    const view = createSceneView();
    view.setMarkers([pinball]);
    view.setOrbit({ ...view.orbit()!, yaw: 40 });
    view.setMarkers([{ ...pinball }]);
    expect(view.orbit()!.yaw).toBe(40);
    view.setMarkers([{ ...pinball, widthMM: 50 }]);
    expect(view.orbit()!.yaw).toBe(0);
    view.setOrbit({ ...view.orbit()!, yaw: 40 });
    view.resetOrbit();
    expect(view.orbit()!.yaw).toBe(0);
  });

  it('a chosen index out of range after setMarkers goes back to the first marker', () => {
    const view = createSceneView();
    view.setMarkers([pinball, other]);
    view.chooseMarker(1);
    view.setMarkers([pinball]);
    expect(view.chosen()).toBe(0);
  });

  it('a large marker is drawn within the far plane and is still the default orbit', () => {
    const view = createSceneView();
    view.setMarkers([{ name: 'big', widthMM: (893 / 72) * 25.4, heightMM: (1117 / 72) * 25.4 }]);
    view.read(near, far);
    expect(view.orbit()!.distance).toBeLessThanOrEqual(500);
    expect(view.isDefaultOrbit()).toBe(true);
  });

  it('calls onChange from the setters', () => {
    const onChange = vi.fn();
    const view = createSceneView({ onChange });
    view.setMarkers([pinball, other]);
    expect(onChange).toHaveBeenCalledTimes(1);
    view.setOrbit({ ...view.orbit()!, yaw: 10 });
    view.chooseMarker(1);
    view.setFound(false);
    expect(onChange).toHaveBeenCalledTimes(4);
    view.resetOrbit(); // already the default after chooseMarker: nothing changed
    expect(onChange).toHaveBeenCalledTimes(4);
    view.setOrbit({ ...view.orbit()!, yaw: 20 });
    view.resetOrbit();
    expect(onChange).toHaveBeenCalledTimes(6);
  });
});

describe('the scene view after Qodo on PR #229 (#217)', () => {
  const pinball = { name: 'pinball', widthMM: (893 / 120) * 25.4, heightMM: (1117 / 120) * 25.4 };
  const other = { name: 'kuva', widthMM: 200, heightMM: 100 };

  it('choosing the marker already chosen keeps an adjusted orbit, and tells nobody', () => {
    const onChange = vi.fn();
    const view = createSceneView({ onChange });
    view.setMarkers([pinball, other]);
    view.setOrbit({ ...view.orbit()!, yaw: 40 });
    onChange.mockClear();
    view.chooseMarker(0);
    expect(view.orbit()!.yaw).toBe(40);
    expect(view.isDefaultOrbit()).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a wider far plane that leaves the clamped default behind is told: Reset can be enabled with no gesture', () => {
    const onChange = vi.fn();
    const view = createSceneView({ onChange });
    view.setMarkers([pinball]);
    // A tight far plane clamps the default orbit: the clamped one is still the default.
    view.read(0.1, 200);
    expect(view.orbit()!.distance).toBe(100);
    expect(view.isDefaultOrbit()).toBe(true);
    onChange.mockClear();
    view.read(0.1, 1000);
    expect(view.isDefaultOrbit()).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
    // Never on every frame: the same planes again change nothing.
    view.read(0.1, 1000);
    view.read(0.1, 1000);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
