import { describe, expect, it } from 'vitest';
import { FOG_DEFAULTS, ONE_FOG, fogSpec, fogText, normalizeFog, type FogSpec } from '../../src/core/fog';

describe('fogSpec (#219)', () => {
  it('gives the defaults for no params', () => {
    expect(fogSpec({})).toEqual({ mode: 'linear', color: '#ffffff', start: 100, end: 1000, density: 0.002 });
    expect(FOG_DEFAULTS).toEqual(fogSpec({}));
  });

  it('reads the params as written, the colour as the hex it is', () => {
    expect(fogSpec({ mode: 'exp2', color: '#3060c0', start: 10, end: 20, density: 0.5 })).toEqual({
      mode: 'exp2',
      color: '#3060c0',
      start: 10,
      end: 20,
      density: 0.5,
    });
  });

  it('an unknown mode, or one the object inherits, is linear', () => {
    for (const mode of ['fancy', '__proto__', 'constructor', 'toString', 1, null, undefined, {}]) {
      expect(fogSpec({ mode }).mode, JSON.stringify(mode) ?? "undefined").toBe('linear');
    }
  });

  it('a number param counts only when it is a finite number', () => {
    for (const bad of [{ toString: 1 }, '10', NaN, Infinity, -Infinity, null, undefined, [3]]) {
      expect(fogSpec({ start: bad, end: bad, density: bad }), JSON.stringify(bad) ?? "undefined").toEqual(fogSpec({}));
    }
  });

  it('a colour that is not a #rrggbb string is white', () => {
    for (const bad of ['red', '#fff', '#ffffffff', '#GGGGGG', 'ffffff', 5, null, [1, 0, 0, 1], {}]) {
      expect(fogSpec({ color: bad }).color, JSON.stringify(bad) ?? "undefined").toBe('#ffffff');
    }
  });

  describe('inputs override the params', () => {
    const params = { color: '#112233', start: 10, end: 20, density: 0.5 };

    it('a valid input wins over its param', () => {
      const spec = fogSpec(params, { color: [1, 0, 0, 1], start: 30, end: 40, density: 0.25 });
      expect(spec).toMatchObject({ color: '#ff0000', start: 30, end: 40, density: 0.25 });
    });

    it('each input counts on its own', () => {
      expect(fogSpec(params, { start: 5 })).toMatchObject({ color: '#112233', start: 5, end: 20, density: 0.5 });
      expect(fogSpec(params, { density: 0.1 })).toMatchObject({ start: 10, end: 20, density: 0.1 });
    });

    it('an invalid input falls back to the param', () => {
      for (const bad of [NaN, Infinity, '30', null, undefined, { toString: 1 }]) {
        expect(fogSpec(params, { start: bad, end: bad, density: bad }), JSON.stringify(bad) ?? "undefined").toMatchObject({ start: 10, end: 20, density: 0.5 });
      }
      for (const bad of ['#ff0000', [1, 0, 0], [1, 0, 0, NaN], [1, 0, 0, 1, 1], {}, 7, null]) {
        expect(fogSpec(params, { color: bad }).color, JSON.stringify(bad) ?? "undefined").toBe('#112233');
      }
    });

    it('an invalid input and an invalid param fall back to the default', () => {
      expect(fogSpec({ start: 'x' }, { start: NaN }).start).toBe(100);
      expect(fogSpec({ color: 'x' }, { color: 'y' }).color).toBe('#ffffff');
    });

    it('a colour input is clamped to 0..1 by its hex', () => {
      expect(fogSpec({}, { color: [2, -1, 0.5, 1] }).color).toBe('#ff0080');
    });
  });
});

describe('normalizeFog (#219)', () => {
  const spec = (over: Partial<FogSpec> = {}): FogSpec => ({ ...FOG_DEFAULTS, ...over });

  it('leaves a sound spec as it is, and reports nothing', () => {
    expect(normalizeFog(spec())).toEqual({ spec: spec(), changed: [] });
  });

  it('clamps start, end and density at 0, and says so', () => {
    const r = normalizeFog(spec({ start: -5, end: -2, density: -1 }));
    expect(r.spec).toMatchObject({ start: 0, end: 1, density: 0 });
    expect(r.changed.join('; ')).toMatch(/start/);
    expect(r.changed.join('; ')).toMatch(/density/);
  });

  it('end <= start gives end = start + 1, and says so', () => {
    for (const end of [100, 50, 0]) {
      const r = normalizeFog(spec({ start: 100, end }));
      expect(r.spec.start).toBe(100);
      expect(r.spec.end).toBe(101);
      expect(r.changed.join('; '), String(end)).toMatch(/end/);
    }
  });

  it('clamps start and end to 100000 mm and density to 1 /mm (the catalog maxima), names each, and keeps end above start', () => {
    for (const r of [
      normalizeFog(spec({ start: 1e20 })),
      normalizeFog(fogSpec({}, { start: 1e20 })),
      normalizeFog(fogSpec({ start: 1e20 })),
    ]) {
      expect(r.spec.start).toBe(100000);
      expect(r.spec.end).toBe(100001);
      expect(r.spec.end).toBeGreaterThan(r.spec.start);
      expect(r.changed.join('; ')).toMatch(/start .* lowered to 100000/);
    }
    const e = normalizeFog(spec({ end: 1e20 }));
    expect(e.spec).toMatchObject({ start: 100, end: 100000 });
    expect(e.changed.join('; ')).toMatch(/end .* lowered to 100000/);
    const d = normalizeFog(spec({ density: 1e9 }));
    expect(d.spec.density).toBe(1);
    expect(d.changed.join('; ')).toMatch(/density .* lowered to 1/);
    const both = normalizeFog(spec({ start: 1e20, end: 2e20 }));
    expect(both.spec).toMatchObject({ start: 100000, end: 100001 });
    expect(Math.fround(both.spec.end)).toBeGreaterThan(Math.fround(both.spec.start));
  });

  it('an ordered pair that is equal in float32 (the GPU\'s precision) gets end = start + 1, and says so in linear mode', () => {
    // 99999.999 < 100000 in float64, but both are 100000 in float32, where smoothstep's edges would be equal.
    expect(Math.fround(99999.999)).toBe(Math.fround(100000));
    const r = normalizeFog(spec({ start: 99999.999, end: 100000 }));
    expect(r.spec.end).toBe(99999.999 + 1);
    expect(Math.fround(r.spec.start)).toBeLessThan(Math.fround(r.spec.end));
    expect(r.changed.join('; ')).toMatch(/end must be above start/);
    expect(normalizeFog(spec({ mode: 'exp2', start: 99999.999, end: 100000 })).changed).toEqual([]);
  });

  it('the values at the maxima are left as they are', () => {
    expect(normalizeFog(spec({ start: 99999, end: 100000, density: 1 }))).toEqual({ spec: spec({ start: 99999, end: 100000, density: 1 }), changed: [] });
  });

  it('the end note is for linear fog only: exp2 with end <= start reports none, and keeps the clamped end', () => {
    const r = normalizeFog(spec({ mode: 'exp2', start: 100, end: 50 }));
    expect(r.changed).toEqual([]);
    expect(r.spec.end).toBe(101);
    expect(normalizeFog(spec({ mode: 'linear', start: 100, end: 50 })).changed.join('; ')).toMatch(/end must be above start/);
  });

  it('does not change its argument', () => {
    const s = spec({ start: 100, end: 50 });
    normalizeFog(s);
    expect(s.end).toBe(50);
  });

  it('a colour that is not a #rrggbb string (a spec built by hand) gives white, and says so', () => {
    for (const color of ['red', '#fff', '#12345678', '', 7, null, undefined, { toString: 1 }, ['#ffffff']]) {
      const r = normalizeFog(spec({ color: color as never }));
      expect(r.spec.color, JSON.stringify(color)).toBe('#ffffff');
      expect(r.changed.join('; '), JSON.stringify(color)).toMatch(/color/);
    }
    const ok = normalizeFog(spec({ color: '#3060C0' }));
    expect(ok).toEqual({ spec: spec({ color: '#3060C0' }), changed: [] });
  });

  it('a non-finite number (a spec built by hand) gives the default', () => {
    const r = normalizeFog(spec({ start: NaN, end: Infinity, density: NaN }));
    expect(r.spec).toMatchObject({ start: 100, end: 1000, density: 0.002 });
  });
});

describe('fogText and ONE_FOG (#219)', () => {
  it('describes linear and exp2 for the node report', () => {
    expect(fogText(FOG_DEFAULTS)).toBe('linear 100–1000 mm');
    expect(fogText({ ...FOG_DEFAULTS, mode: 'exp2' })).toBe('exp2 0.002 /mm');
  });

  it('ONE_FOG says one fog per scene', () => {
    expect(ONE_FOG).toMatch(/one fog per scene/);
  });
});
