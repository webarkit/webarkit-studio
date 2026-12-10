// The four scene helpers (#216) on a fake SceneHandle that records what each node asks of the adapter.
import { describe, expect, it } from 'vitest';
import { resolveParams, type ParamValue } from '../../src/core/graph';
import { axesSegments, boxSegments, gridSegments, outlineSegments, type LineSpec } from '../../src/core/helpers';
import type { Box } from '../../src/core/bounds';
import { NODE_CATALOG } from '../../src/nodes/catalog';
import { NODE_REGISTRY } from '../../src/runtime/registry';
import { helperAxes, helperBounds, helperGrid, helperMarkerOutline } from '../../src/runtime/nodes/helpers';
import type { SceneHandle, SceneObject } from '../../src/runtime/renderers/adapter';
import type { FrameInfo, MarkerInfoValue, NodeFactory, RuntimeContext } from '../../src/runtime/types';

const frame = { delta: 16 } as FrameInfo;
const TYPES = ['helper.axes', 'helper.grid', 'helper.markerOutline', 'helper.bounds'];

function fakeCtx(studio = true) {
  const reports: string[] = [];
  const logs: string[] = [];
  const ctx = { studio, nodeId: 'h', baseUrl: 'http://localhost/', report: (t: string) => reports.push(t), log: (m: string) => logs.push(m) } as unknown as RuntimeContext;
  return { ctx, reports, logs };
}

function fakeScene(opts: { box?: () => Box | null } = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  let n = 0;
  const make = (kind: string) => ({ scene: null, native: `${kind}${n++}` }) as unknown as SceneObject;
  const scene = {
    createGroup: () => (calls.push(['createGroup']), make('g')),
    createLines: (spec: LineSpec) => (calls.push(['createLines', spec]), make('l')),
    setLines: (o: SceneObject, spec: LineSpec) => void calls.push(['setLines', (o as unknown as { native: string }).native, spec]),
    addChild: () => void calls.push(['addChild']),
    setVisible: (_o: SceneObject, v: boolean) => void calls.push(['setVisible', v]),
    bounds: () => (calls.push(['bounds']), opts.box ? opts.box() : null),
  } as unknown as SceneHandle;
  const of = (name: string) => calls.filter((c) => c[0] === name);
  return { scene, calls, of };
}

const params = (type: string, extra: Record<string, ParamValue> = {}) => ({ ...resolveParams(NODE_CATALOG[type], {}), ...extra });
const info = (widthMM: number, heightMM: number): MarkerInfoValue => ({ id: 0, name: 'm', width: 1, height: 1, dpi: 1, widthMM, heightMM });
const box = (min: [number, number, number], max: [number, number, number]): Box => ({ min, max });
const FACTORIES: Record<string, NodeFactory> = { 'helper.axes': helperAxes, 'helper.grid': helperGrid, 'helper.markerOutline': helperMarkerOutline, 'helper.bounds': helperBounds };

describe('the helper nodes in the catalog and the registry (#216)', () => {
  it('are in both, as debug nodes of the core, with the common port and param', () => {
    for (const type of TYPES) {
      const def = NODE_CATALOG[type];
      expect(def.category).toBe('debug');
      expect(def.provider).toBe('core');
      expect(def.engine).toBeUndefined();
      expect(def.inputs.scene).toMatchObject({ type: 'scene' });
      expect(def.outputs.object).toMatchObject({ type: 'sceneObject' });
      expect(def.params.inExport).toMatchObject({ kind: 'boolean', default: false, live: true });
      expect(NODE_REGISTRY[type]).toBe(FACTORIES[type]);
      expect(def.description).toMatch(/Studio only/i);
      expect(def.description).toMatch(/1 px/);
    }
  });

  it('draw the marker outline from the centre, as the anchor does, by default', () => {
    expect(NODE_CATALOG['helper.markerOutline'].params.center).toMatchObject({ kind: 'boolean', default: true });
  });

  it('say where to wire them', () => {
    expect(NODE_CATALOG['helper.markerOutline'].description).toMatch(/Center[^.]*match[^.]*anchor|match[^.]*anchor[^.]*Center/i);
    expect(NODE_CATALOG['helper.bounds'].description).toMatch(/same parent/i);
    expect(NODE_CATALOG['helper.bounds'].description).toMatch(/group/i);
  });
});

describe.each(TYPES)('%s, studio only unless Show in exported apps is on', (type) => {
  const inputs = (scene: SceneHandle) => ({ scene, markerInfo: info(100, 50), object: { native: 'o' } });
  it('draws in the studio and returns its object', () => {
    const { scene, of } = fakeScene();
    const out = FACTORIES[type](params(type), fakeCtx(true).ctx).init!(inputs(scene)) as { object: unknown };
    expect(out.object).toBeDefined();
    expect(of('createLines').length).toBeGreaterThan(0);
  });
  it('builds nothing outside the studio', () => {
    const { scene, calls } = fakeScene();
    const node = FACTORIES[type](params(type), fakeCtx(false).ctx);
    expect(node.init).toBeUndefined();
    expect(node.update).toBeUndefined();
    expect(calls).toEqual([]);
    void scene;
  });
  it('draws outside the studio when Show in exported apps is on', () => {
    const { scene, of } = fakeScene();
    const out = FACTORIES[type](params(type, { inExport: true }), fakeCtx(false).ctx).init!(inputs(scene)) as { object: unknown };
    expect(out.object).toBeDefined();
    expect(of('createLines').length).toBeGreaterThan(0);
  });
  it('gives the defaults for a param that is not finite or is __proto__, with no throw', () => {
    const reference = fakeScene();
    FACTORIES[type](params(type), fakeCtx(true).ctx).init!(inputs(reference.scene));
    const expected = reference.of('createLines').map((c) => c[1]);
    // The first line object of a node with a colour param is drawn in that param's default.
    const colors: Record<string, string> = { 'helper.grid': '#202020', 'helper.markerOutline': '#ff00ff', 'helper.bounds': '#00ffff' };
    if (colors[type]) expect((expected[0] as LineSpec).color).toBe(colors[type]);
    for (const bad of [NaN, Infinity, '__proto__', null] as unknown as ParamValue[]) {
      const { scene, of } = fakeScene();
      const p = { ...params(type), length: bad, size: bad, step: bad, color: bad, center: bad };
      expect(() => {
        const node = FACTORIES[type](p, fakeCtx(true).ctx);
        node.init!(inputs(scene));
        node.onParamChange?.('color', bad);
      }).not.toThrow();
      // The same spec as with the default params: size 400, step 20, length 100, centred, default colour.
      expect(of('createLines').map((c) => c[1])).toEqual(expected);
    }
  });
});

describe('helper.axes', () => {
  it('is one group of three lines, X red, Y green, Z blue, from the origin', () => {
    const { scene, calls, of } = fakeScene();
    helperAxes(params('helper.axes'), fakeCtx().ctx).init!({ scene });
    const { x, y, z } = axesSegments(100);
    expect(of('createLines').map((c) => c[1])).toEqual([
      { segments: [x], color: '#ff0000' },
      { segments: [y], color: '#00ff00' },
      { segments: [z], color: '#0000ff' },
    ]);
    expect(of('createGroup')).toHaveLength(1);
    expect(of('addChild')).toHaveLength(3);
    expect(calls[0][0]).toBe('createGroup');
  });
  it('a live length redraws the three lines and creates nothing', () => {
    const { scene, of } = fakeScene();
    const p = params('helper.axes');
    const node = helperAxes(p, fakeCtx().ctx);
    node.init!({ scene });
    p.length = 250;
    node.onParamChange!('length', 250);
    expect(of('createLines')).toHaveLength(3);
    expect(of('setLines')).toHaveLength(3);
    expect((of('setLines')[0][2] as LineSpec).segments).toEqual([axesSegments(250).x]);
  });
  it('a length that is not finite draws the default', () => {
    const { scene, of } = fakeScene();
    helperAxes(params('helper.axes', { length: NaN }), fakeCtx().ctx).init!({ scene });
    expect((of('createLines')[0][1] as LineSpec).segments).toEqual([axesSegments(100).x]);
  });
});

describe('helper.grid', () => {
  it('is created from the core segments', () => {
    const { scene, of } = fakeScene();
    const { ctx, reports } = fakeCtx();
    helperGrid(params('helper.grid'), ctx).init!({ scene });
    expect(of('createLines')[0][1]).toEqual({ segments: gridSegments(400, 20).segments, color: '#202020' });
    expect(reports).toEqual([]);
  });
  it('a live size, step or colour calls setLines once with the new spec and never createLines again', () => {
    const { scene, of } = fakeScene();
    const p = params('helper.grid');
    const node = helperGrid(p, fakeCtx().ctx);
    node.init!({ scene });
    for (const [key, value] of [['size', 200], ['step', 50], ['color', '#112233']] as Array<[string, ParamValue]>) {
      const before = of('setLines').length;
      p[key] = value;
      node.onParamChange!(key, value);
      expect(of('setLines')).toHaveLength(before + 1);
    }
    expect(of('createLines')).toHaveLength(1);
    expect(of('setLines')[2][2]).toEqual({ segments: gridSegments(200, 50).segments, color: '#112233' });
  });
  it('size 10000 at step 1 draws 401 lines a direction at step 25 and says so once', () => {
    const { scene, of } = fakeScene();
    const { ctx, reports } = fakeCtx();
    const p = params('helper.grid', { size: 10000, step: 1 });
    const node = helperGrid(p, ctx);
    node.init!({ scene });
    expect((of('createLines')[0][1] as LineSpec).segments).toHaveLength(802);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatch(/step 25 mm/);
    p.color = '#ffffff';
    node.onParamChange!('color', '#ffffff');
    expect(reports).toHaveLength(1);
    // Back within the limit: the report is cleared.
    p.step = 100;
    node.onParamChange!('step', 100);
    expect(reports.at(-1)).toBe('');
  });
  it('the cap boundary: 401 lines at size 400 and 401 step 1 report nothing, size 402 step 1 is capped and reported', () => {
    for (const [size, capped] of [[400, false], [401, false], [402, true]] as const) {
      const { scene, of } = fakeScene();
      const { ctx, reports } = fakeCtx();
      helperGrid(params('helper.grid', { size, step: 1 }), ctx).init!({ scene });
      expect((of('createLines')[0][1] as LineSpec).segments).toHaveLength(802);
      expect(reports.length).toBe(capped ? 1 : 0);
    }
  });
  it('a size that is not twice a multiple of the step ends at the last multiple within half the size (100 / 30: lines at -30, 0, 30)', () => {
    const { scene, of } = fakeScene();
    const { ctx, reports } = fakeCtx();
    helperGrid(params('helper.grid', { size: 100, step: 30 }), ctx).init!({ scene });
    const segments = (of('createLines')[0][1] as LineSpec).segments;
    expect(segments.slice(0, 3).map((s) => s[0][1])).toEqual([-30, 0, 30]);
    expect(segments[0]).toEqual([[-30, -30, 0], [30, -30, 0]]);
    expect(segments).toHaveLength(6);
    expect(reports).toEqual([]);
  });
  it('a step above half the size (10 / 20) draws at step 5, three lines a direction, and says so once', () => {
    const { scene, of } = fakeScene();
    const { ctx, reports } = fakeCtx();
    const p = params('helper.grid', { size: 10, step: 20 });
    const node = helperGrid(p, ctx);
    node.init!({ scene });
    const segments = (of('createLines')[0][1] as LineSpec).segments;
    expect(segments.slice(0, 3).map((s) => s[0][1])).toEqual([-5, 0, 5]);
    expect(segments).toHaveLength(6);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatch(/drawing at step 5 mm/);
    expect(reports[0]).not.toMatch(/more than/);
    // Back to a step within half the size: the report is cleared.
    p.step = 5;
    node.onParamChange!('step', 5);
    expect(reports.at(-1)).toBe('');
  });
});

describe('helper.markerOutline', () => {
  it('with no marker info at init, draws nothing (hidden) until one arrives', () => {
    const { scene, of } = fakeScene();
    const node = helperMarkerOutline(params('helper.markerOutline'), fakeCtx().ctx);
    node.init!({ scene });
    expect(of('setVisible')).toEqual([['setVisible', false]]);
    node.update!({ markerInfo: info(100, 50) }, frame);
    expect(of('setLines')).toHaveLength(1);
    expect((of('setLines')[0][2] as LineSpec).segments).toEqual(outlineSegments(100, 50, true));
    expect(of('setVisible').at(-1)).toEqual(['setVisible', true]);
    expect(of('createLines')).toHaveLength(1);
  });
  it('is created drawn when the marker info is there at init', () => {
    const { scene, of } = fakeScene();
    helperMarkerOutline(params('helper.markerOutline'), fakeCtx().ctx).init!({ scene, markerInfo: info(100, 50) });
    expect((of('createLines')[0][1] as LineSpec).segments).toEqual(outlineSegments(100, 50, true));
    expect(of('setVisible')).toEqual([]);
  });
  it('a later size change calls setLines, an unchanged one does not, an invalid one hides the lines', () => {
    const { scene, of } = fakeScene();
    const node = helperMarkerOutline(params('helper.markerOutline'), fakeCtx().ctx);
    node.init!({ scene, markerInfo: info(100, 50) });
    node.update!({ markerInfo: info(100, 50) }, frame);
    expect(of('setLines')).toHaveLength(0);
    node.update!({ markerInfo: info(200, 80) }, frame);
    expect(of('setLines')).toHaveLength(1);
    node.update!({ markerInfo: info(NaN, 80) }, frame);
    expect(of('setVisible').at(-1)).toEqual(['setVisible', false]);
    expect(of('setLines')).toHaveLength(1);
    node.update!({ markerInfo: undefined }, frame);
    expect(of('setVisible')).toHaveLength(1);
  });
  it("its own Center decides, live, and the anchor's is never read", () => {
    const { scene, of } = fakeScene();
    const p = params('helper.markerOutline');
    const node = helperMarkerOutline(p, fakeCtx().ctx);
    node.init!({ scene, markerInfo: info(100, 50) });
    p.center = false;
    node.onParamChange!('center', false);
    expect(of('setLines')).toHaveLength(1);
    expect((of('setLines')[0][2] as LineSpec).segments).toEqual(outlineSegments(100, 50, false));
    p.color = '#00ff00';
    node.onParamChange!('color', '#00ff00');
    expect((of('setLines')[1][2] as LineSpec).color).toBe('#00ff00');
    expect(of('createLines')).toHaveLength(1);
  });
});

describe('helper.bounds', () => {
  const measured = { native: 'm' };
  it('is hidden at init and draws the box of its object, once for a box that moved by less than 1e-7', () => {
    let current: Box | null = box([0, 0, 0], [10, 20, 30]);
    const { scene, of } = fakeScene({ box: () => current });
    const node = helperBounds(params('helper.bounds'), fakeCtx().ctx);
    node.init!({ scene, object: measured });
    expect(of('setVisible')).toEqual([['setVisible', false]]);
    node.update!({ object: measured }, frame);
    expect(of('setLines')).toHaveLength(1);
    expect((of('setLines')[0][2] as LineSpec)).toEqual({ segments: boxSegments(box([0, 0, 0], [10, 20, 30])), color: '#00ffff' });
    expect(of('setVisible').at(-1)).toEqual(['setVisible', true]);
    current = box([1e-8, 0, 0], [10, 20, 30 + 1e-8]);
    node.update!({ object: measured }, frame);
    expect(of('setLines')).toHaveLength(1);
    current = box([0, 0, 0], [11, 20, 30]);
    node.update!({ object: measured }, frame);
    expect(of('setLines')).toHaveLength(2);
    expect(of('createLines')).toHaveLength(1);
  });
  it('hides on a null box and shows again when a box comes back', () => {
    let current: Box | null = box([0, 0, 0], [1, 1, 1]);
    const { scene, of } = fakeScene({ box: () => current });
    const node = helperBounds(params('helper.bounds'), fakeCtx().ctx);
    node.init!({ scene, object: measured });
    node.update!({ object: measured }, frame);
    current = null;
    node.update!({ object: measured }, frame);
    expect(of('setVisible').at(-1)).toEqual(['setVisible', false]);
    node.update!({ object: measured }, frame);
    expect(of('setVisible').filter((c) => c[1] === false)).toHaveLength(2);
    current = box([0, 0, 0], [1, 1, 1]);
    node.update!({ object: measured }, frame);
    expect(of('setVisible').at(-1)).toEqual(['setVisible', true]);
    expect(of('setLines')).toHaveLength(2);
  });
  it('stays hidden with no object wired', () => {
    const { scene, of } = fakeScene({ box: () => box([0, 0, 0], [1, 1, 1]) });
    const node = helperBounds(params('helper.bounds'), fakeCtx().ctx);
    node.init!({ scene });
    node.update!({}, frame);
    expect(of('bounds')).toHaveLength(0);
    expect(of('setLines')).toHaveLength(0);
  });
  it('an object of another scene is reported and logged once, with no throw, and hides the box', () => {
    const { scene, of } = fakeScene({
      box: () => {
        throw new Error('object created in another scene cannot be used in this three scene');
      },
    });
    const { ctx, reports, logs } = fakeCtx();
    const node = helperBounds(params('helper.bounds'), ctx);
    node.init!({ scene, object: measured });
    expect(() => {
      node.update!({ object: measured }, frame);
      node.update!({ object: measured }, frame);
    }).not.toThrow();
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatch(/another scene/);
    expect(logs).toHaveLength(1);
    expect(of('setLines')).toHaveLength(0);
  });
  it('clears an earlier report when the object is unwired', () => {
    const { scene } = fakeScene({
      box: () => {
        throw new Error('object created in another scene cannot be used in this three scene');
      },
    });
    const { ctx, reports } = fakeCtx();
    const node = helperBounds(params('helper.bounds'), ctx);
    node.init!({ scene, object: measured });
    node.update!({ object: measured }, frame);
    expect(reports).toHaveLength(1);
    node.update!({}, frame);
    expect(reports.at(-1)).toBe('');
    node.update!({}, frame);
    expect(reports).toHaveLength(2);
  });
  it('a live colour redraws the current box in the new colour', () => {
    const { scene, of } = fakeScene({ box: () => box([0, 0, 0], [1, 1, 1]) });
    const p = params('helper.bounds');
    const node = helperBounds(p, fakeCtx().ctx);
    node.init!({ scene, object: measured });
    node.update!({ object: measured }, frame);
    p.color = '#ff8800';
    node.onParamChange!('color', '#ff8800');
    expect(of('setLines')).toHaveLength(2);
    expect((of('setLines')[1][2] as LineSpec).color).toBe('#ff8800');
  });
});
