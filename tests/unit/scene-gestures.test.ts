// The Scene view's pointer bookkeeping (#217): one pointer drags, two fingers pinch.
import { describe, expect, it } from 'vitest';
import { createGestureTracker } from '../../src/app/scene-gestures';

describe('the scene gestures', () => {
  it('one pointer drags by its movement since the last event', () => {
    const g = createGestureTracker();
    g.down(1, 'mouse', 10, 20);
    expect(g.move(1, 15, 18)).toEqual({ kind: 'drag', dx: 5, dy: -2 });
    expect(g.move(1, 25, 18)).toEqual({ kind: 'drag', dx: 10, dy: 0 });
    expect(g.move(1, 25, 18)).toBeNull();
  });

  it('a finger alone drags too', () => {
    const g = createGestureTracker();
    g.down(7, 'touch', 0, 0);
    expect(g.move(7, 3, 4)).toEqual({ kind: 'drag', dx: 3, dy: 4 });
  });

  it('ignores a pointer that is not down, and after it is up', () => {
    const g = createGestureTracker();
    expect(g.move(1, 5, 5)).toBeNull();
    g.down(1, 'mouse', 0, 0);
    g.up(1);
    expect(g.move(1, 5, 5)).toBeNull();
    expect(g.size()).toBe(0);
  });

  it('two fingers pinch by the ratio of their distances, and do not drag', () => {
    const g = createGestureTracker();
    g.down(1, 'touch', 100, 100);
    g.down(2, 'touch', 200, 100);
    expect(g.move(2, 300, 100)).toEqual({ kind: 'pinch', ratio: 2 });
    expect(g.move(1, 200, 100)).toEqual({ kind: 'pinch', ratio: 0.5 });
  });

  it('a lifted finger leaves the other dragging from where it was, with no jump', () => {
    const g = createGestureTracker();
    g.down(1, 'touch', 100, 100);
    g.down(2, 'touch', 200, 100);
    g.move(2, 250, 120);
    g.up(1);
    expect(g.move(2, 260, 120)).toEqual({ kind: 'drag', dx: 10, dy: 0 });
  });

  it('reads no ratio from fingers at the same point, nor a mouse with a finger', () => {
    const g = createGestureTracker();
    g.down(1, 'touch', 100, 100);
    g.down(2, 'touch', 100, 100);
    expect(g.move(2, 150, 100)).toBeNull();
    const m = createGestureTracker();
    m.down(1, 'mouse', 0, 0);
    m.down(2, 'touch', 50, 0);
    expect(m.move(2, 80, 0)).toBeNull();
    expect(m.move(1, 10, 0)).toBeNull();
  });

  it('a non-finite position means nothing and is not kept', () => {
    const g = createGestureTracker();
    g.down(1, 'mouse', Number.NaN, 0);
    expect(g.has(1)).toBe(false);
    g.down(1, 'mouse', 0, 0);
    expect(g.move(1, Number.POSITIVE_INFINITY, 0)).toBeNull();
    expect(g.move(1, 4, 0)).toEqual({ kind: 'drag', dx: 4, dy: 0 });
  });

  it('clear forgets every pointer', () => {
    const g = createGestureTracker();
    g.down(1, 'touch', 0, 0);
    g.down(2, 'touch', 10, 0);
    g.clear();
    expect(g.size()).toBe(0);
  });
});
