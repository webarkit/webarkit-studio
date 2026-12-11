import { describe, expect, it } from 'vitest';
import {
  clampOrbit,
  defaultOrbit,
  orbitDrag,
  orbitLimits,
  orbitPinch,
  orbitPosition,
  orbitView,
  orbitWheel,
  type OrbitState,
} from '../../src/core/orbit';

const pinball = { widthMM: (893 / 120) * 25.4, heightMM: (1117 / 120) * 25.4 };
const L = { minDistance: 20, maxDistance: 500 };
const base = (): OrbitState => ({ yaw: 10, pitch: 20, distance: 200, target: [1, 2, 3] });
const apply = (m: number[], v: number[]) => [0, 1, 2].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r]);
const deepFreeze = <T extends object>(o: T): T => {
  Object.values(o).forEach((v) => typeof v === 'object' && v && deepFreeze(v));
  return Object.freeze(o);
};

describe('orbitView', () => {
  it('puts the marker centre in front of the camera, marker up upwards', () => {
    const s = defaultOrbit(pinball, 45);
    const m = orbitView(s);
    const c = apply(m, s.target);
    expect(c[0]).toBeCloseTo(0, 9);
    expect(c[1]).toBeCloseTo(0, 9);
    expect(c[2]).toBeCloseTo(-s.distance, 9);
    expect(s.target).toEqual([pinball.widthMM / 2, pinball.heightMM / 2, 0]);
    expect(apply(m, [s.target[0], s.target[1], 10])[1]).toBeGreaterThan(0);
  });

  it('is a rigid transform', () => {
    const m = orbitView({ yaw: 57, pitch: 33, distance: 150, target: [5, 6, 7] });
    const R = [0, 1, 2].map((r) => [m[r], m[4 + r], m[8 + r]]);
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) {
        const d = R[i][0] * R[j][0] + R[i][1] * R[j][1] + R[i][2] * R[j][2];
        expect(d).toBeCloseTo(i === j ? 1 : 0, 9);
      }
    const det =
      R[0][0] * (R[1][1] * R[2][2] - R[1][2] * R[2][1]) -
      R[0][1] * (R[1][0] * R[2][2] - R[1][2] * R[2][0]) +
      R[0][2] * (R[1][0] * R[2][1] - R[1][1] * R[2][0]);
    expect(det).toBeCloseTo(1, 9);
    expect(m[3]).toBe(0);
    expect(m[15]).toBe(1);
  });
});

describe('orbitPosition', () => {
  it('follows the documented convention', () => {
    const t: [number, number, number] = [1, 2, 3];
    const a = orbitPosition({ yaw: 90, pitch: 0, distance: 50, target: t });
    [51, 2, 3].forEach((v, i) => expect(a[i]).toBeCloseTo(v, 9));
    const b = orbitPosition({ yaw: 0, pitch: 0, distance: 50, target: t });
    [1, -48, 3].forEach((v, i) => expect(b[i]).toBeCloseTo(v, 9));
    const c = orbitPosition({ yaw: 0, pitch: 90, distance: 50, target: t });
    [1, 2, 53].forEach((v, i) => expect(c[i]).toBeCloseTo(v, 9));
  });
});

describe('orbitLimits', () => {
  it('derives from the planes', () => {
    expect(orbitLimits(0.1, 1000)).toEqual({ minDistance: 20, maxDistance: 500 });
    expect(orbitLimits(10, 10000)).toEqual({ minDistance: 20, maxDistance: 5000 });
    expect(orbitLimits(50, 10000)).toEqual({ minDistance: 100, maxDistance: 5000 });
    for (const [n, f] of [
      [NaN, 1000],
      [1, Infinity],
      [0, 1000],
      [100, 10],
    ] as const)
      expect(orbitLimits(n, f)).toEqual({ minDistance: 20, maxDistance: 5000 });
  });
});

describe('orbitLimits with tight planes (#217)', () => {
  it('puts the limits inside the frustum when the preferred ones overlap', () => {
    const l = orbitLimits(60, 100);
    expect(l.minDistance).toBeCloseTo(64, 9);
    expect(l.maxDistance).toBeCloseTo(96, 9);
    const d = clampOrbit(defaultOrbit(pinball, 45), l).distance;
    expect(d).toBeGreaterThan(60);
    expect(d).toBeLessThan(100);
  });

  it('keeps the 20 to 5000 fallback for invalid planes only', () => {
    for (const [n, f] of [
      [NaN, 100],
      [1, NaN],
      [0, 100],
      [-1, 100],
      [100, 100],
      [100, 60],
      [1, Infinity],
      [Infinity, Infinity],
    ] as const)
      expect(orbitLimits(n, f), `${n}, ${f}`).toEqual({ minDistance: 20, maxDistance: 5000 });
  });
});

describe('defaultOrbit', () => {
  it('frames the larger side', () => {
    const s = defaultOrbit({ widthMM: 100, heightMM: 200 }, 45);
    expect(s.distance).toBeCloseTo((1.4 * 100) / Math.tan((22.5 * Math.PI) / 180), 9);
    expect(s.pitch).toBe(35);
    expect(s.yaw).toBe(0);
  });
  it('falls back on invalid input', () => {
    const a = defaultOrbit({ widthMM: NaN, heightMM: -5 }, 0);
    const b = defaultOrbit({ widthMM: 100, heightMM: 100 }, 45);
    expect(a).toEqual(b);
  });
});

describe('interaction', () => {
  it('holds pitch at +-89', () => {
    expect(orbitDrag(base(), 0, 100000, L).pitch).toBe(89);
    expect(orbitDrag(base(), 0, -100000, L).pitch).toBe(-89);
  });
  it('holds the distance within the limits', () => {
    expect(orbitWheel(base(), 1e6, L).distance).toBe(500);
    expect(orbitWheel(base(), -1e6, L).distance).toBe(20);
    expect(orbitPinch(base(), 1e6, L).distance).toBe(20);
    expect(orbitPinch(base(), 1e-6, L).distance).toBe(500);
  });
  it('wraps yaw into (-180, 180]', () => {
    expect(orbitDrag({ ...base(), yaw: 170 }, -100, 0, L).yaw).toBeCloseTo(-150, 9);
    expect(orbitDrag({ ...base(), yaw: -170 }, 100, 0, L).yaw).toBeCloseTo(150, 9);
    expect(clampOrbit({ ...base(), yaw: 180 }, L).yaw).toBe(180);
    expect(clampOrbit({ ...base(), yaw: -180 }, L).yaw).toBe(180);
    expect(clampOrbit({ ...base(), yaw: 540 }, L).yaw).toBe(180);
  });
  it('ignores non-finite input', () => {
    const s = base();
    expect(orbitDrag(s, NaN, 0, L)).toEqual(s);
    expect(orbitDrag(s, 0, Infinity, L)).toEqual(s);
    expect(orbitPinch(s, 0, L)).toEqual(s);
    expect(orbitPinch(s, Infinity, L)).toEqual(s);
    expect(orbitPinch(s, NaN, L)).toEqual(s);
    expect(orbitWheel(s, NaN, L)).toEqual(s);
    expect(orbitWheel(s, NaN, L)).not.toBe(s);
  });
  it('clamps a non-finite state to previous or defaults', () => {
    const prev = base();
    const bad = { ...base(), pitch: NaN, target: [NaN, 0, 0] as [number, number, number] };
    expect(clampOrbit(bad, L, prev)).toEqual(prev);
    const out = clampOrbit(bad, L);
    expect(out.yaw).toBe(10);
    expect(out.distance).toBe(200);
    expect(out.pitch).toBe(35);
    expect(out.target[0]).toBe(50);
    expect(out.target[1]).toBe(0);
  });
  it('applies known deltas', () => {
    const s = base();
    const d = orbitDrag(s, 10, 5, L);
    expect(d.yaw).toBeCloseTo(s.yaw - 4, 9);
    expect(d.pitch).toBeCloseTo(s.pitch + 2, 9);
    expect(orbitPinch(s, 2, L).distance).toBeCloseTo(100, 9);
    expect(orbitWheel(s, 1000, { minDistance: 20, maxDistance: 5000 }).distance).toBeCloseTo(200 * Math.E, 9);
  });
  it('never mutates its input', () => {
    const s = deepFreeze(base());
    const l = deepFreeze({ ...L });
    expect(() => {
      orbitDrag(s, 10, 5, l);
      orbitPinch(s, 2, l);
      orbitWheel(s, 5, l);
      clampOrbit(s, l, s);
      clampOrbit({ ...s, yaw: NaN } as OrbitState, l);
      orbitView(s);
      orbitPosition(s);
    }).not.toThrow();
    const out = orbitWheel(s, 0, l);
    expect(out.target).not.toBe(s.target);
  });
});
