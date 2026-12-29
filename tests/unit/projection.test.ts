import { describe, expect, it } from 'vitest';
import { fovY, perspective, planeTerms, withPlanes } from '../../src/core/projection';
import { AR_PROJECTION } from './conformance/ar-projection';

const project = (p: readonly number[], v: [number, number, number]) => {
  const c = [0, 1, 2, 3].map((r) => p[r] * v[0] + p[4 + r] * v[1] + p[8 + r] * v[2] + p[12 + r]);
  return c.slice(0, 3).map((x) => x / c[3]);
};

describe('withPlanes', () => {
  it('keeps the tracker projection for its own planes', () => {
    const out = withPlanes(AR_PROJECTION, 0.1, 1000);
    out.forEach((v, i) => expect(Math.abs(v - AR_PROJECTION[i])).toBeLessThan(1e-12));
  });

  it('replaces P[10] and P[14] only, without mutating', () => {
    const copy = [...AR_PROJECTION];
    const out = withPlanes(AR_PROJECTION, 10, 10000);
    expect(out[10]).toBeCloseTo(-10010 / 9990, 12);
    expect(out[14]).toBeCloseTo(-200000 / 9990, 9);
    out.forEach((v, i) => {
      if (i !== 10 && i !== 14) expect(v).toBe(AR_PROJECTION[i]);
    });
    expect([...AR_PROJECTION]).toEqual(copy);
  });

  it('keeps the off-centre terms and maps near and far to NDC -1 and +1 on the tracker projection', () => {
    const out = withPlanes(AR_PROJECTION, 10, 10000);
    out.forEach((v, i) => {
      if (i !== 10 && i !== 14) expect(v).toBe(AR_PROJECTION[i]);
    });
    expect(out[8]).toBe(AR_PROJECTION[8]);
    expect(out[9]).toBe(AR_PROJECTION[9]);
    expect(project(out, [0, 0, -10])[2]).toBeCloseTo(-1, 9);
    expect(project(out, [0, 0, -10000])[2]).toBeCloseTo(1, 9);
  });

  it('returns an unchanged copy for invalid planes', () => {
    for (const [n, f] of [
      [NaN, 10],
      [1, Infinity],
      [0, 10],
      [-1, 10],
      [5, 5],
      [5, 2],
    ] as const) {
      const out = withPlanes(AR_PROJECTION, n, f);
      expect(out).toEqual([...AR_PROJECTION]);
      expect(out).not.toBe(AR_PROJECTION);
    }
  });
});

describe('planeTerms', () => {
  it('gives P[10] and P[14] for a valid pair', () => {
    expect(planeTerms(10, 50)).toEqual({ p10: -(50 + 10) / (50 - 10), p14: (-2 * 50 * 10) / (50 - 10) });
  });

  it('is null for an invalid pair', () => {
    for (const [n, f] of [[NaN, 10], [1, Infinity], [0, 10], [-1, 10], [5, 5], [5, 2]] as const) expect(planeTerms(n, f)).toBeNull();
  });

  it('is null when a term overflows, and withPlanes then returns an unchanged copy', () => {
    expect(planeTerms(1e308, 1.7e308)).toBeNull();
    const out = withPlanes(AR_PROJECTION, 1e308, 1.7e308);
    expect(out).toEqual([...AR_PROJECTION]);
    expect(out).not.toBe(AR_PROJECTION);
  });
});

describe('perspective', () => {
  it('builds an OpenGL projection', () => {
    const p = perspective({ fovY: 45, aspect: 16 / 9, near: 1, far: 100 });
    const f = 1 / Math.tan((22.5 * Math.PI) / 180);
    expect(p[5]).toBeCloseTo(f, 12);
    expect(p[0]).toBeCloseTo(f / (16 / 9), 12);
    expect(p[11]).toBe(-1);
    expect(p[15]).toBe(0);
    expect(p[8]).toBe(0);
    expect(p[9]).toBe(0);
    expect(project(p, [0, 0, -1])[2]).toBeCloseTo(-1, 9);
    expect(project(p, [0, 0, -100])[2]).toBeCloseTo(1, 9);
  });

  it('falls back on an invalid fovY and aspect', () => {
    const ref = perspective({ fovY: 45, aspect: 1, near: 1, far: 100 });
    for (const fovY of [NaN, 0, -3, 180, 200, Infinity]) {
      expect(perspective({ fovY, aspect: 1, near: 1, far: 100 })).toEqual(ref);
    }
    for (const aspect of [NaN, 0, -1, Infinity]) {
      expect(perspective({ fovY: 45, aspect, near: 1, far: 100 })).toEqual(ref);
    }
  });
});

describe('fovY', () => {
  it('reads the vertical field of view of the tracker projection', () => {
    expect(fovY(AR_PROJECTION)).toBeCloseTo(43.0138910550301, 9);
    expect(fovY(AR_PROJECTION)).toBeCloseTo((2 * Math.atan(1 / 2.5377457054523322) * 180) / Math.PI, 9);
  });

  it('reads back the fovY of a perspective projection', () => {
    expect(fovY(perspective({ fovY: 45, aspect: 4 / 3, near: 1, far: 100 }))).toBeCloseTo(45, 9);
  });

  it('does not depend on the planes', () => {
    expect(fovY(withPlanes(AR_PROJECTION, 10, 10000))).toBe(fovY(AR_PROJECTION));
  });

  it('gives null without a usable y scale', () => {
    const withP5 = (v: number) => Object.assign([...AR_PROJECTION], { 5: v });
    expect(fovY(withP5(0))).toBeNull();
    expect(fovY(withP5(-2))).toBeNull();
    expect(fovY(withP5(NaN))).toBeNull();
    expect(fovY(withP5(Infinity))).toBeNull();
    expect(fovY(null)).toBeNull();
    expect(fovY(undefined)).toBeNull();
    expect(fovY([1, 0, 0, 0, 0])).toBeNull();
  });
});
