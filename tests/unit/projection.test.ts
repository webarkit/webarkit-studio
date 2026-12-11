import { describe, expect, it } from 'vitest';
import { perspective, withPlanes } from '../../src/core/projection';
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
