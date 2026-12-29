// scene.fog's factory (#219): it hands the scene a normalised spec at init and on every change, with no restart, and
// takes the fog away on dispose. The adapters' own setFog is tested in scene-fog.test.ts.
import { describe, expect, it, vi } from 'vitest';
import { fog } from '../../src/runtime/nodes/scene';
import { NODE_CATALOG } from '../../src/nodes/catalog';
import { NODE_REGISTRY } from '../../src/runtime/registry';
import { FOG_DEFAULTS, type FogSpec } from '../../src/core/fog';
import type { ParamValue } from '../../src/core/graph';
import type { PortValues } from '../../src/runtime/types';

function make(initial: Record<string, ParamValue> = {}) {
  const params: Record<string, ParamValue> = { mode: 'linear', color: '#ffffff', start: 100, end: 1000, density: 0.002, ...initial };
  const setFog = vi.fn<(spec: FogSpec | null) => void>();
  const scene = { setFog } as never;
  const log = vi.fn();
  const report = vi.fn();
  const ctx = { nodeId: 'fog1', log, report, stage: null, baseUrl: '', studio: true } as never;
  const node = fog(params, ctx);
  const frame = { time: 0, delta: 0, frame: 0 } as never;
  const inputs = (extra: PortValues = {}): PortValues => ({ scene, ...extra });
  return {
    node,
    params,
    setFog,
    log,
    report,
    inputs,
    init: (extra: PortValues = {}) => node.init!(inputs(extra)),
    update: (extra: PortValues = {}) => node.update!(inputs(extra), frame),
    set: (key: string, value: ParamValue) => {
      params[key] = value;
      return node.onParamChange!(key, value);
    },
  };
}
const last = (f: { setFog: ReturnType<typeof vi.fn> }) => f.setFog.mock.calls.at(-1)?.[0] as FogSpec | null;
const lastReport = (r: ReturnType<typeof vi.fn>) => r.mock.calls.at(-1)?.[0] as string;

describe('scene.fog is in the catalog and the registry (#219)', () => {
  const def = NODE_CATALOG['scene.fog'];

  it('is a core scene node with no engine, no outputs, and live params', () => {
    expect(def).toBeDefined();
    expect(def.category).toBe('scene');
    expect(def.provider).toBe('core');
    expect(def.engine).toBeUndefined();
    expect(Object.keys(def.outputs)).toEqual([]);
    for (const p of Object.values(def.params)) expect(p.live).toBe(true);
    expect(NODE_REGISTRY['scene.fog']).toBe(fog);
  });

  it('has the required scene input and the four optional inputs of the same name as the params', () => {
    expect(def.inputs.scene.optional).toBeFalsy();
    expect(def.inputs.color).toMatchObject({ type: 'color', optional: true });
    for (const k of ['start', 'end', 'density']) expect(def.inputs[k], k).toMatchObject({ type: 'number', optional: true });
    for (const k of ['color', 'start', 'end', 'density']) expect(def.params[k], k).toBeDefined();
  });

  it('has the params the plan gives, with their defaults', () => {
    expect(def.params.mode).toMatchObject({ kind: 'select', default: 'linear', options: { Linear: 'linear', Exp2: 'exp2' } });
    expect(def.params.color).toMatchObject({ kind: 'color', default: '#ffffff' });
    expect(def.params.start).toMatchObject({ kind: 'number', default: 100, min: 0, max: 100000, step: 10 });
    expect(def.params.end).toMatchObject({ kind: 'number', default: 1000, min: 0, max: 100000, step: 10 });
    expect(def.params.density).toMatchObject({ kind: 'number', default: 0.002, min: 0, max: 1, step: 0.0005 });
  });

  it('says what the fog does not reach, that OpenPBR is translated, and the end rule', () => {
    expect(def.description).toMatch(/OpenPBR materials are fogged with the translated formula/);
    expect(def.description).toMatch(/Shadow Catcher/);
    expect(def.description).toMatch(/start \+ 1 mm/);
    expect(def.description).toMatch(/One per scene/);
  });
});

describe('scene.fog factory (#219)', () => {
  it('sets the normalised fog at init, once, and reports it', async () => {
    const t = make();
    await t.init();
    expect(t.setFog).toHaveBeenCalledTimes(1);
    expect(last(t)).toEqual(FOG_DEFAULTS);
    expect(lastReport(t.report)).toBe('linear 100–1000 mm');
  });

  it('every param change sets the fog again, with no restart', async () => {
    const t = make();
    await t.init();
    t.set('start', 200);
    expect(last(t)).toMatchObject({ start: 200, end: 1000 });
    t.set('mode', 'exp2');
    expect(last(t)).toMatchObject({ mode: 'exp2' });
    expect(lastReport(t.report)).toBe('exp2 0.002 /mm');
    t.set('color', '#3060c0');
    expect(last(t)).toMatchObject({ color: '#3060c0' });
    expect(t.setFog).toHaveBeenCalledTimes(4);
  });

  it('is not called again for an unchanged spec (a param that does not change the fog, an update with the same inputs)', async () => {
    const t = make();
    await t.init();
    t.set('start', 100);
    t.update();
    t.update();
    expect(t.setFog).toHaveBeenCalledTimes(1);
    t.set('density', 0.5); // linear: the density is not used, but it is part of the spec the adapter holds
    expect(t.setFog).toHaveBeenCalledTimes(2);
  });

  it('dispose takes the fog away', async () => {
    const t = make();
    await t.init();
    t.node.dispose!();
    expect(last(t)).toBeNull();
  });

  it('a node disposed during init sets nothing (and a dispose before init takes nothing away that was never set)', async () => {
    const t = make();
    t.node.dispose!();
    t.setFog.mockClear();
    await t.init();
    expect(t.setFog).not.toHaveBeenCalled();
    t.set('start', 5);
    t.update();
    expect(t.setFog).not.toHaveBeenCalled();
  });

  it('moves an end at or below the start to start + 1, sends that to the scene, and reports and logs it once', async () => {
    const t = make({ start: 300, end: 200 });
    await t.init();
    expect(last(t)).toMatchObject({ start: 300, end: 301 });
    expect(lastReport(t.report)).toBe('linear 300–301 mm\nend must be above start: end set to 301');
    expect(t.log).toHaveBeenCalledTimes(1);
    expect(t.log.mock.calls[0][0]).toContain('fog1');
    t.set('density', 0.1); // same adjustment, not logged again
    expect(t.log).toHaveBeenCalledTimes(1);
    t.set('end', 900);
    expect(lastReport(t.report)).toBe('linear 300–900 mm');
    t.set('end', 100);
    expect(t.log).toHaveBeenCalledTimes(2);
  });

  it('a negative start is raised to 0 and said so', async () => {
    const t = make({ start: -50 });
    await t.init();
    expect(last(t)).toMatchObject({ start: 0 });
    expect(lastReport(t.report)).toMatch(/start -50 raised to 0/);
  });

  it('a param of the wrong type (a graph written by hand) gives the defaults, and never throws', async () => {
    const t = make({ mode: '__proto__', color: 'nope', start: 'x', end: { toString: 1 } as never, density: NaN });
    await expect(Promise.resolve(t.init())).resolves.not.toThrow();
    expect(last(t)).toEqual(FOG_DEFAULTS);
  });

  it('a scene that throws in setFog is logged, not thrown out of the node', async () => {
    const t = make();
    t.setFog.mockImplementation(() => {
      throw new Error('boom');
    });
    await expect(Promise.resolve(t.init())).resolves.not.toThrow();
    expect(() => t.set('start', 5)).not.toThrow();
    expect(t.log.mock.calls.some((c) => String(c[0]).includes('boom'))).toBe(true);
  });
});

describe('scene.fog factory, a scene that keeps throwing (#219)', () => {
  it('logs a message once, again only when it changes', async () => {
    const t = make();
    let message = 'boom';
    t.setFog.mockImplementation(() => {
      throw new Error(message);
    });
    await t.init();
    t.update({});
    t.update({});
    t.set('start', 5);
    t.set('start', 6);
    expect(t.log.mock.calls.filter((c) => String(c[0]).includes('boom'))).toHaveLength(1);
    message = 'bang';
    t.set('start', 7);
    t.set('start', 8);
    expect(t.log.mock.calls.filter((c) => String(c[0]).includes('bang'))).toHaveLength(1);
    expect(t.log.mock.calls.filter((c) => String(c[0]).includes('boom'))).toHaveLength(1);
  });
});

describe('scene.fog inputs override the params of the same name while valid (#219)', () => {
  it('color: a valid colour wins, an invalid one falls back to the param', async () => {
    const t = make({ color: '#102030' });
    await t.init({ color: [1, 0, 0, 1] });
    expect(last(t)).toMatchObject({ color: '#ff0000' });
    t.update({ color: [0, 1, 0, 1] });
    expect(last(t)).toMatchObject({ color: '#00ff00' });
    t.update({ color: 'red' });
    expect(last(t)).toMatchObject({ color: '#102030' });
    t.update({ color: undefined });
    expect(last(t)).toMatchObject({ color: '#102030' });
  });

  it.each([
    ['start', 250, 'x', { start: 250, end: 1000 }, { start: 100, end: 1000 }],
    ['end', 600, NaN, { start: 100, end: 600 }, { start: 100, end: 1000 }],
    ['density', 0.01, Infinity, { density: 0.01 }, { density: 0.002 }],
  ] as const)('%s: a finite number wins, an invalid one falls back to the param', async (key, good, bad, wins, falls) => {
    const t = make();
    await t.init({ [key]: good });
    expect(last(t)).toMatchObject(wins);
    t.update({ [key]: bad });
    expect(last(t)).toMatchObject(falls);
    t.update({});
    expect(last(t)).toMatchObject(falls);
  });

  it('a wired input wins over a changed param, and the param applies again when the input goes', async () => {
    const t = make();
    await t.init({ start: 400 });
    t.set('start', 50);
    expect(last(t)).toMatchObject({ start: 400 });
    t.update({});
    expect(last(t)).toMatchObject({ start: 50 });
  });

  it('an input is normalised like a param: a wired end below the start is moved', async () => {
    const t = make();
    await t.init({ end: 20 });
    expect(last(t)).toMatchObject({ start: 100, end: 101 });
  });
});
