import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { arCamera } from '../../src/runtime/nodes/scene';
import { fovY, withPlanes } from '../../src/core/projection';
import { NODE_CATALOG } from '../../src/nodes/catalog';
import { resolveParams, type ParamValue } from '../../src/core/graph';
import { loadGraphDocument } from '../../src/core/migrations';
import type { CameraValue, PortValues } from '../../src/runtime/types';
import { AR_PROJECTION } from './conformance/ar-projection';

const FOV = 43.0138910550301;
const REJECT = 'near 500 / far 50 ignored (near must be above 0 and below far)';

/** The node with its params object (updated before onParamChange, as the runtime does) and spies. */
function make(initial: Record<string, ParamValue> = {}, ...rest: [unknown?]) {
  const input = rest.length ? rest[0] : AR_PROJECTION;
  const params: Record<string, ParamValue> = { override: false, near: 10, far: 10000, ...initial };
  const log = vi.fn();
  const report = vi.fn();
  const ctx = { nodeId: 'cam', log, report, stage: null, baseUrl: '', studio: true } as never;
  const node = arCamera(params, ctx);
  let current: PortValues = {};
  const merge = (out: PortValues | void): PortValues | void => {
    if (out) current = { ...current, ...out };
    return out;
  };
  const frame = { time: 0, delta: 0, frame: 0 } as never;
  const outs = {
    init: merge(node.init!({ projection: input } as PortValues) as PortValues | void),
    update: (i: unknown) => merge(node.update!({ projection: i } as PortValues, frame)),
    set: (key: string, value: ParamValue) => {
      params[key] = value;
      return merge(node.onParamChange!(key, value));
    },
  };
  const camera = () => current.camera as CameraValue;
  // init's outputs are what the runtime holds as the current ones
  current = { ...(outs.init as PortValues) };
  return { node, params, log, report, outs, camera, current: () => current };
}

const lastReport = (report: ReturnType<typeof vi.fn>) => report.mock.calls.at(-1)?.[0];
const keys = (out: PortValues | void) => (out ? Object.keys(out) : []);

describe('scene.arCamera factory', () => {
  it('1. override off: the input is passed on by reference, fov is the vertical field of view', () => {
    const t = make();
    expect(t.camera().projection).toBe(AR_PROJECTION);
    expect(t.current().fov).toBeCloseTo(FOV, 10);
  });

  it('2. override on replaces P[10] and P[14] only', () => {
    const t = make({ override: true, near: 10, far: 50 });
    const proj = t.camera().projection as ArrayLike<number>;
    expect(Array.from(proj)).toEqual(withPlanes(AR_PROJECTION, 10, 50));
    expect(proj).not.toBe(AR_PROJECTION);
    for (let i = 0; i < 16; i++) if (i !== 10 && i !== 14) expect(proj[i]).toBe(AR_PROJECTION[i]);
    expect(proj[10]).not.toBe(AR_PROJECTION[10]);
    expect(proj[14]).not.toBe(AR_PROJECTION[14]);
  });

  it('3. live params give a new camera; override off gives the input back', () => {
    const t = make({ override: true, near: 10, far: 50 });
    const before = t.camera();
    const out = t.outs.set('far', 20) as PortValues;
    expect(out.camera).toBeDefined();
    expect(out.camera).not.toBe(before);
    expect(Array.from((out.camera as CameraValue).projection as ArrayLike<number>)).toEqual(withPlanes(AR_PROJECTION, 10, 20));
    const off = t.outs.set('override', false) as PortValues;
    expect((off.camera as CameraValue).projection).toBe(AR_PROJECTION);
  });

  it('4. no output without a change; a new input reference gives a new camera', () => {
    const t = make({ override: true, near: 10, far: 50 });
    expect(keys(t.outs.update(AR_PROJECTION))).toEqual([]);
    expect(keys(t.outs.update(AR_PROJECTION))).toEqual([]);
    const next = Array.from(AR_PROJECTION);
    const out = t.outs.update(next) as PortValues;
    expect(Array.from((out.camera as CameraValue).projection as ArrayLike<number>)).toEqual(withPlanes(next, 10, 50));
    // override off, a new reference: passed on as it is
    const off = make();
    const out2 = off.outs.update(next) as PortValues;
    expect((out2.camera as CameraValue).projection).toBe(next);
  });

  it('5. an invalid pair keeps the last valid one, reports and logs once', () => {
    const t = make({ override: true, near: 10, far: 50 });
    t.outs.set('near', 500);
    expect(Array.from(t.camera().projection as ArrayLike<number>)).toEqual(withPlanes(AR_PROJECTION, 10, 50));
    const line = `${REJECT}: keeping near 10 / far 50`;
    expect(lastReport(t.report)).toContain(line);
    expect(t.log).toHaveBeenCalledTimes(1);
    expect(t.log).toHaveBeenCalledWith(`cam: ${line}`);
    const reports = t.report.mock.calls.length;
    t.outs.update(AR_PROJECTION);
    expect(t.report.mock.calls.length).toBe(reports);
    expect(t.log).toHaveBeenCalledTimes(1);
    // far to 1000: 500 / 1000 is valid, applied, the rejection is gone
    t.outs.set('far', 1000);
    expect(Array.from(t.camera().projection as ArrayLike<number>)).toEqual(withPlanes(AR_PROJECTION, 500, 1000));
    expect(lastReport(t.report)).not.toContain('ignored');
    expect(t.log).toHaveBeenCalledTimes(1);
  });

  it('5b. a NaN near is invalid', () => {
    const t = make({ override: true, near: 10, far: 50 });
    t.outs.set('near', Number.NaN);
    expect(Array.from(t.camera().projection as ArrayLike<number>)).toEqual(withPlanes(AR_PROJECTION, 10, 50));
    expect(lastReport(t.report)).toContain('ignored');
    expect(t.log).toHaveBeenCalledTimes(1);
  });

  it("6. invalid from the start: the tracker's planes pass through (the same reference)", () => {
    const t = make({ override: true, near: 500, far: 50 });
    expect(t.camera().projection).toBe(AR_PROJECTION);
    expect(t.camera().projection).toEqual(AR_PROJECTION);
    expect(lastReport(t.report)).toContain(`${REJECT}: keeping the tracker's planes`);
  });

  it('7. the report text, and only when it changes', () => {
    const off = make();
    expect(lastReport(off.report)).toBe('fov 43.0°');
    const on = make({ override: true, near: 10, far: 50 });
    expect(lastReport(on.report)).toBe('fov 43.0° · near / far 10 / 50');
    on.outs.set('near', 500);
    expect(lastReport(on.report)).toBe(`fov 43.0° · near / far 10 / 50\n${REJECT}: keeping near 10 / far 50`);
    const n = on.report.mock.calls.length;
    on.outs.update(AR_PROJECTION);
    on.outs.update(AR_PROJECTION);
    expect(on.report.mock.calls.length).toBe(n); // nothing changed: no report
    on.outs.set('far', 40); // still invalid (500 > 40), but the rejection names far 40 now: one report
    expect(on.report.mock.calls.length).toBe(n + 1);
    expect(lastReport(on.report)).toContain('near 500 / far 40 ignored');
    on.outs.update(AR_PROJECTION);
    expect(on.report.mock.calls.length).toBe(n + 1);
    expect(off.report).toHaveBeenCalledTimes(1);
  });

  it('8. without a projection: null camera, no fov, no fov part in the report (report not called)', () => {
    for (const input of [null, undefined]) {
      const t = make({}, input);
      expect(t.camera().projection).toBeNull();
      expect(Object.hasOwn(t.current(), 'fov')).toBe(false);
      expect(t.report).not.toHaveBeenCalled();
    }
    const on = make({ override: true, near: 10, far: 50 }, null);
    expect(on.camera().projection).toBeNull();
    expect(Object.hasOwn(on.current(), 'fov')).toBe(false);
    for (const [text] of on.report.mock.calls) expect(text).not.toContain('fov');
  });

  it('9. fov is output only when the number changes', () => {
    const t = make({ override: true, near: 10, far: 50 });
    expect(keys(t.outs.set('far', 20))).not.toContain('fov');
    expect(keys(t.outs.set('override', false))).not.toContain('fov');
    const wider = Array.from(AR_PROJECTION);
    wider[5] = 1.5;
    const out = t.outs.update(wider) as PortValues;
    expect(out.fov).toBeCloseTo(fovY(wider)!, 10);
    expect(keys(t.outs.update(Array.from(wider)))).not.toContain('fov');
  });

  it('9b. fov goes to null once when the projection given out has none, and stays absent if there never was one', () => {
    const t = make({ override: true, near: 10, far: 50 });
    const out = t.outs.update(null) as PortValues;
    expect(Object.hasOwn(out, 'fov')).toBe(true);
    expect(out.fov).toBeNull();
    expect(keys(t.outs.update(null))).toEqual([]);
    expect(t.outs.update(Array.from(AR_PROJECTION))!.fov).toBeCloseTo(FOV, 10);
    const bad = Array.from(AR_PROJECTION);
    bad[5] = 0;
    expect((t.outs.update(bad) as PortValues).fov).toBeNull();
    expect(keys(t.outs.update(Array.from(bad)))).not.toContain('fov');
  });

  it('9c. the last valid pair is the last one applied: not one seen while override was off', () => {
    const t = make({ override: false, near: 10, far: 50 });
    t.outs.set('near', 5);
    t.outs.set('far', 8);
    t.outs.set('far', 3); // invalid, override off
    // nothing the camera carries changes (the input, as before): no new camera, only the rejection is shown
    expect(keys(t.outs.set('override', true))).not.toContain('camera');
    expect(t.camera().projection).toBe(AR_PROJECTION);
    expect(lastReport(t.report)).toContain("keeping the tracker's planes");
  });

  it("9e. the override off clears the last valid pair: a later invalid pair keeps the tracker's planes", () => {
    const t = make({ override: true, near: 10, far: 50 });
    expect(Array.from(t.camera().projection as ArrayLike<number>)).toEqual(withPlanes(AR_PROJECTION, 10, 50));
    t.outs.set('override', false);
    t.outs.set('near', 500); // 500 / 50, invalid, while off
    t.outs.set('override', true);
    expect(t.camera().projection).toBe(AR_PROJECTION);
    expect(lastReport(t.report)).toContain(`${REJECT}: keeping the tracker's planes`);
    expect(t.log).toHaveBeenLastCalledWith(`cam: ${REJECT}: keeping the tracker's planes`);
  });

  it('9f. no camera when what it carries does not change', () => {
    const t = make({ override: false, near: 500, far: 50 });
    const out = t.outs.set('override', true); // invalid, no pair ever applied: still the input reference
    expect(keys(out)).not.toContain('camera');
    expect(t.camera().projection).toBe(AR_PROJECTION);
    expect(lastReport(t.report)).toContain("keeping the tracker's planes");
    // a valid pair then does change it
    expect(keys(t.outs.set('near', 10))).toContain('camera');
  });

  it('9g. the text names near / far only for planes applied (an input shorter than 16 elements)', () => {
    const short = [0, 0, 0, 0, 0, 2, 0, 0, 0, 0];
    const t = make({ override: true, near: 10, far: 50 }, short);
    expect(t.camera().projection).toBe(short);
    expect(fovY(short)).not.toBeNull();
    expect(lastReport(t.report)).toMatch(/^fov [\d.]+°$/);
    expect(lastReport(t.report)).not.toContain('near / far');
  });

  it('9d. a projection shorter than 16 elements is passed on unchanged with override on', () => {
    const empty: number[] = [];
    const t = make({ override: true, near: 10, far: 50 }, empty);
    expect(t.camera().projection).toBe(empty);
    const short = [1, 2, 3];
    expect((t.outs.update(short) as PortValues).camera).toEqual({ projection: short });
    expect(t.camera().projection).toBe(short);
  });

  it("9h. a valid pair seen during a projection outage is not kept: with none applied before, the tracker's planes come back", () => {
    const t = make({ override: true, near: 10, far: 50 }, null);
    t.outs.set('far', 40); // valid, but no projection to apply it to
    t.outs.set('near', 500); // invalid
    t.outs.update(AR_PROJECTION);
    expect(t.camera().projection).toBe(AR_PROJECTION);
    expect(lastReport(t.report)).toContain("near 500 / far 40 ignored (near must be above 0 and below far): keeping the tracker's planes");
  });

  it('9i. a valid pair seen during a projection outage is not kept: the pair applied before the outage comes back', () => {
    const t = make({ override: true, near: 10, far: 50 });
    t.outs.update(null);
    t.outs.set('far', 40); // valid, never applied
    t.outs.set('near', 500); // invalid
    t.outs.update(AR_PROJECTION);
    expect(Array.from(t.camera().projection as ArrayLike<number>)).toEqual(withPlanes(AR_PROJECTION, 10, 50));
    expect(lastReport(t.report)).toContain('near 500 / far 40 ignored (near must be above 0 and below far): keeping near 10 / far 50');
  });

  it('9j. a near that is not a number never throws: override off passes the projection on, override on keeps the planes and names its type', () => {
    const odd = { toString: 1 } as never;
    const t = make({ near: odd });
    expect(t.camera().projection).toBe(AR_PROJECTION);
    expect(t.log).not.toHaveBeenCalled();
    expect(() => t.outs.set('override', true)).not.toThrow();
    expect(t.camera().projection).toBe(AR_PROJECTION);
    expect(lastReport(t.report)).toContain("near an object / far 10000 ignored (near must be above 0 and below far): keeping the tracker's planes");
    // Only numbers are planes: a number written as text is refused too, named as written; arrays and null by type.
    t.outs.set('near', '10' as never);
    expect(lastReport(t.report)).toContain('near 10 / far 10000 ignored');
    expect(t.camera().projection).toBe(AR_PROJECTION);
    t.outs.set('near', [1] as never);
    expect(lastReport(t.report)).toContain('near an array / far 10000 ignored');
    t.outs.set('near', null as never);
    expect(lastReport(t.report)).toContain('near null / far 10000 ignored');
  });

  it('never throws on odd values', () => {
    const t = make({ override: true, near: 10, far: 50 });
    expect(() => {
      t.outs.set('near', 'x' as never);
      t.outs.set('far', undefined as never);
      t.outs.update([1, 2, 3]);
      t.outs.update('nope');
    }).not.toThrow();
  });
});

describe('scene.arCamera in a graph saved before the planes', () => {
  it('10. opens, resolves to the defaults and passes the projection on as it is', () => {
    const v4 = JSON.parse(readFileSync('tests/unit/data/pinball-three.v4.json', 'utf8'));
    const { doc } = loadGraphDocument(v4);
    const node = doc.nodes.find((n) => n.id === 'arcamera')!;
    expect(node.params).toEqual({});
    const params = resolveParams(NODE_CATALOG['scene.arCamera'], node.params);
    expect(params).toEqual({ override: false, near: 10, far: 10000 });
    const t = make(params);
    expect(t.camera().projection).toBe(AR_PROJECTION);
  });
});

describe('scene.arCamera catalog', () => {
  const def = NODE_CATALOG['scene.arCamera'];
  it('11. declares the planes as live params and a fov output', () => {
    expect(def.params.override).toMatchObject({ kind: 'boolean', default: false, live: true });
    expect(def.params.near).toMatchObject({ kind: 'number', default: 10, min: 0.1, max: 1000, step: 1, live: true });
    expect(def.params.far).toMatchObject({ kind: 'number', default: 10000, min: 1, max: 100000, step: 100, live: true });
    const near = def.params.near.default as number;
    const far = def.params.far.default as number;
    expect(Number.isFinite(near) && Number.isFinite(far) && near > 0 && near < far).toBe(true);
    expect(def.outputs.camera.type).toBe('camera');
    expect(def.outputs.fov).toMatchObject({ type: 'number', label: 'Field of view (°)' });
  });
});
