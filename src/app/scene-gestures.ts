/**
 * The Scene view's pointer bookkeeping (#217), on plain numbers: no DOM. The studio feeds it the stage's pointer
 * events; it says what each move means. One pointer (mouse, pen or finger) drags; two fingers pinch, by the ratio
 * of their distances. Nothing here throws: a move it cannot read means nothing.
 */

export type Gesture = { kind: 'drag'; dx: number; dy: number } | { kind: 'pinch'; ratio: number };

export interface GestureTracker {
  /** A pointer went down at (x, y). `type` is the event's `pointerType`. */
  down(id: number, type: string, x: number, y: number): void;
  /** A pointer moved to (x, y): what that move does, or null (a pointer not down, or nothing to read). */
  move(id: number, x: number, y: number): Gesture | null;
  /** A pointer went up, was cancelled or lost its capture. */
  up(id: number): void;
  /** Whether a pointer is down. */
  has(id: number): boolean;
  /** How many pointers are down. */
  size(): number;
  clear(): void;
}

type Tracked = { type: string; x: number; y: number };

/** Below this distance (px) between two fingers, their ratio is not read. */
const MIN_GAP = 1;

export function createGestureTracker(): GestureTracker {
  // In the order they went down: a pinch reads the first two fingers.
  const pointers = new Map<number, Tracked>();
  const fingers = () => [...pointers.values()].filter((p) => p.type === 'touch');

  return {
    down(id, type, x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      pointers.set(id, { type, x, y });
    },

    move(id, x, y) {
      const pointer = pointers.get(id);
      if (!pointer || !Number.isFinite(x) || !Number.isFinite(y)) return null;
      if (pointers.size === 1) {
        const gesture: Gesture = { kind: 'drag', dx: x - pointer.x, dy: y - pointer.y };
        pointer.x = x;
        pointer.y = y;
        return gesture.dx || gesture.dy ? gesture : null;
      }
      const touch = fingers();
      const pair = touch.slice(0, 2);
      const before = pair.length === 2 ? Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y) : 0;
      // Every pointer keeps its last position, so the gesture that follows (one finger lifted) starts from there.
      pointer.x = x;
      pointer.y = y;
      if (pointer.type !== 'touch' || pair.length < 2 || !pair.includes(pointer)) return null;
      const after = Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y);
      if (before < MIN_GAP || after < MIN_GAP || before === after) return null;
      return { kind: 'pinch', ratio: after / before };
    },

    up(id) {
      pointers.delete(id);
    },

    has: (id) => pointers.has(id),
    size: () => pointers.size,
    clear: () => pointers.clear(),
  };
}
