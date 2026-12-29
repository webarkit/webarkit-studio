import { describe, expect, test } from 'vitest';
import {
  HELPER_DEFAULTS,
  axesSegments,
  boxSegments,
  gridSegments,
  normalizeLines,
  outlineSegments,
} from '../../src/core/helpers';
import { NODE_CATALOG } from '../../src/nodes/catalog';

describe('axesSegments', () => {
  test('one segment per axis from the origin', () => {
    expect(axesSegments(100)).toEqual({
      x: [[0, 0, 0], [100, 0, 0]],
      y: [[0, 0, 0], [0, 100, 0]],
      z: [[0, 0, 0], [0, 0, 100]],
    });
  });
  test.each([NaN, 0, -5, Infinity])('a length of %s gives the default', (n) => {
    expect(axesSegments(n).x[1]).toEqual([HELPER_DEFAULTS.axesLength, 0, 0]);
  });
  test('returns new arrays', () => {
    const a = axesSegments(100);
    const b = axesSegments(100);
    expect(a).not.toBe(b);
    expect(a.x).not.toBe(b.x);
    expect(a.x[0]).not.toBe(b.x[0]);
  });
});

describe('gridSegments', () => {
  test('400 / 20 gives 42 segments on z = 0', () => {
    const { segments, step } = gridSegments(400, 20);
    expect(step).toBe(20);
    expect(segments).toHaveLength(42);
    expect(segments.every(([a, b]) => a[2] === 0 && b[2] === 0)).toBe(true);
    expect(segments[0]).toEqual([[-200, -200, 0], [200, -200, 0]]);
    expect(segments[20]).toEqual([[-200, 200, 0], [200, 200, 0]]);
    expect(segments[21]).toEqual([[-200, -200, 0], [-200, 200, 0]]);
  });
  test('the first X line and the last X line', () => {
    const { segments } = gridSegments(400, 20);
    const xLines = segments.filter(([a, b]) => a[1] === b[1]);
    expect(xLines[0]).toEqual([[-200, -200, 0], [200, -200, 0]]);
    expect(xLines[xLines.length - 1]).toEqual([[-200, 200, 0], [200, 200, 0]]);
  });
  test('a tiny step is raised to cap the lines', () => {
    const { segments, step } = gridSegments(10000, 1e-6);
    expect(step).toBe(25);
    expect(segments).toHaveLength(802);
  });
  // The lines run through the origin, every step, out to the largest multiple of the step within half the size.
  const xLineYs = (segments: ReturnType<typeof gridSegments>['segments']) => segments.filter(([a, b]) => a[1] === b[1]).map(([a]) => a[1]);
  const extent = (segments: ReturnType<typeof gridSegments>['segments']) => {
    const cs = segments.flatMap(([a, b]) => [a[0], a[1], b[0], b[1]]);
    return [Math.min(...cs), Math.max(...cs)];
  };
  test('100 / 20: a line at 0, the extent ±40', () => {
    const { segments, step } = gridSegments(100, 20);
    expect(step).toBe(20);
    expect(xLineYs(segments)).toEqual([-40, -20, 0, 20, 40]);
    expect(extent(segments)).toEqual([-40, 40]);
    expect(segments).toHaveLength(10);
  });
  test('100 / 10: the extent ±50, 11 lines a direction', () => {
    const { segments, step } = gridSegments(100, 10);
    expect(step).toBe(10);
    expect(xLineYs(segments)).toHaveLength(11);
    expect(xLineYs(segments)).toContain(0);
    expect(extent(segments)).toEqual([-50, 50]);
  });
  test('100 / 30: lines at -30, 0, 30, the extent ±30', () => {
    const { segments, step } = gridSegments(100, 30);
    expect(step).toBe(30);
    expect(xLineYs(segments)).toEqual([-30, 0, 30]);
    expect(extent(segments)).toEqual([-30, 30]);
    expect(segments).toHaveLength(6);
  });
  test('10 / 20: a step above half the size is lowered to half the size: lines at -5, 0, 5', () => {
    const { segments, step } = gridSegments(10, 20);
    expect(step).toBe(5);
    expect(xLineYs(segments)).toEqual([-5, 0, 5]);
    expect(segments).toHaveLength(6);
    for (const [a, b] of segments) expect(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])).toBeGreaterThan(0);
  });
  test('10000 / 1 is capped: 401 lines a direction at step 25, through the origin', () => {
    const { segments, step } = gridSegments(10000, 1);
    expect(step).toBe(25);
    expect(xLineYs(segments)).toHaveLength(401);
    expect(xLineYs(segments)).toContain(0);
    expect(extent(segments)).toEqual([-5000, 5000]);
  });
  test.each([0, -1, NaN])('a step of %s gives the default step', (s) => {
    expect(gridSegments(400, s).step).toBe(HELPER_DEFAULTS.gridStep);
  });
  test('a size of NaN gives the default size', () => {
    const { segments } = gridSegments(NaN, 20);
    expect(segments[0]).toEqual([[-200, -200, 0], [200, -200, 0]]);
  });
  test('returns new arrays', () => {
    const a = gridSegments(400, 20);
    const b = gridSegments(400, 20);
    expect(a.segments).not.toBe(b.segments);
    expect(a.segments[0]).not.toBe(b.segments[0]);
  });
});

describe('outlineSegments', () => {
  test('centred, four closed edges', () => {
    const s = outlineSegments(200, 100, true)!;
    expect(s).toHaveLength(4);
    expect(s.map(([a]) => a)).toEqual([[-100, -50, 0], [100, -50, 0], [100, 50, 0], [-100, 50, 0]]);
    s.forEach(([, b], i) => expect(b).toEqual(s[(i + 1) % 4][0]));
  });
  test('not centred, from the origin to the size', () => {
    const s = outlineSegments(200, 100, false)!;
    expect(s[0][0]).toEqual([0, 0, 0]);
    expect(s[1][1]).toEqual([200, 100, 0]);
  });
  test.each([[NaN, 100], [0, 100], [100, -1], [Infinity, 100]])('a size of %s x %s gives null', (w, h) => {
    expect(outlineSegments(w, h, true)).toBeNull();
  });
  test('returns new arrays', () => {
    expect(outlineSegments(200, 100, true)).not.toBe(outlineSegments(200, 100, true));
  });
});

describe('boxSegments', () => {
  const segs = boxSegments({ min: [0, 0, 0], max: [1, 2, 3] });
  test('12 edges, each corner three times, each edge parallel to an axis', () => {
    expect(segs).toHaveLength(12);
    const counts = new Map<string, number>();
    for (const [a, b] of segs) {
      for (const p of [a, b]) counts.set(p.join(','), (counts.get(p.join(',')) ?? 0) + 1);
      const differing = [0, 1, 2].filter((i) => a[i] !== b[i]);
      expect(differing).toHaveLength(1);
    }
    expect(counts.size).toBe(8);
    for (const n of counts.values()) expect(n).toBe(3);
  });
  test('returns new arrays', () => {
    expect(boxSegments({ min: [0, 0, 0], max: [1, 2, 3] })).not.toBe(segs);
  });
});

describe('normalizeLines', () => {
  test('drops a non-finite segment and a bad colour', () => {
    const out = normalizeLines(
      { segments: [[[0, 0, 0], [1, NaN, 0]], [[0, 0, 0], [1, 1, 1]]], color: 'red' },
      '#00ffff',
    );
    expect(out.segments).toEqual([[[0, 0, 0], [1, 1, 1]]]);
    expect(out.color).toBe('#00ffff');
  });
  test('keeps a valid colour', () => {
    expect(normalizeLines({ segments: [], color: '#FF00aa' }, '#000000').color).toBe('#FF00aa');
  });
  test.each([null, undefined, 5, 'x', [], { segments: 3 }, { segments: [null, [1], [[0, 0], [1, 1, 1]]] }])(
    'a malformed spec %j gives an empty spec with the fallback',
    (spec) => {
      const out = normalizeLines(spec, '#123456');
      expect(out.segments).toEqual([]);
      expect(out.color).toBe('#123456');
    },
  );
  test('returns new arrays', () => {
    const spec = { segments: [[[0, 0, 0], [1, 1, 1]]], color: '#ffffff' };
    const a = normalizeLines(spec, '#000000');
    expect(a.segments).not.toBe(spec.segments);
    expect(a.segments[0]).not.toBe(spec.segments[0]);
    expect(a.segments[0][0]).not.toBe(spec.segments[0][0]);
  });
});

// The scene view's background (`src/runtime/ar-frame.ts`) and white paper, behind a marker in AR.
const SCENE_VIEW_BACKGROUND = '#3a3d42';
const PAPER = '#ffffff';

/** WCAG 2 relative luminance of a `#rrggbb` colour. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio of two colours, 1 to 21. */
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('the helpers\' default colours (#217)', () => {
  test('the contrast function gives the WCAG values', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#777777')).toBe(1);
  });

  test('the grid stands out at 3:1 or more on the scene view\'s background and on white paper', () => {
    expect(contrast(HELPER_DEFAULTS.grid, SCENE_VIEW_BACKGROUND)).toBeGreaterThanOrEqual(3);
    expect(contrast(HELPER_DEFAULTS.grid, PAPER)).toBeGreaterThanOrEqual(3);
  });

  test('the catalog\'s grid default is HELPER_DEFAULTS.grid', () => {
    const grid = NODE_CATALOG['helper.grid'];
    expect(grid.params?.color?.default).toBe(HELPER_DEFAULTS.grid);
  });

  // For the record: the other colours are kept. The axes keep the RGB convention, whatever their contrast (the blue
  // Z axis is about 1.27 on the scene view's background), and are not params.
  test('the other helpers keep their colours, and the blue Z axis stays low on the background', () => {
    expect({ outline: HELPER_DEFAULTS.outline, bounds: HELPER_DEFAULTS.bounds, axes: HELPER_DEFAULTS.axes }).toEqual({
      outline: '#ff00ff',
      bounds: '#00ffff',
      axes: { x: '#ff0000', y: '#00ff00', z: '#0000ff' },
    });
    expect(contrast(HELPER_DEFAULTS.axes.z, SCENE_VIEW_BACKGROUND)).toBeCloseTo(1.27, 2);
  });
});
