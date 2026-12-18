import type { CDPSession, Page } from '@playwright/test';

// Touch through CDP (#193; tests/e2e/AGENTS.md, "Touch and pen"): Playwright's touchscreen only taps.

export type Point = { x: number; y: number };

/**
 * A finger drag: real touch events through CDP (Playwright's touchscreen only taps), which Chromium turns into
 * pointer events with `pointerType: 'touch'`. Never mouse events: a touch test that passes with a mouse proves
 * nothing about a finger.
 */
export async function touchDrag(page: Page, from: Point, to: Point, steps = 10) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }] });
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }] });
  }
  // The finger rests before it lifts. Observed, cause unknown: lifted on its last move, the next CDP tap, on a menu
  // entry, gives touchstart, pointerdown, pointerup and touchend but no mousedown or click, so nothing is picked; no
  // pointercancel and no scroll, and waiting 1.5 s before the tap does not help. Resting 150 ms first, it clicks.
  await page.waitForTimeout(150);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: to.x, y: to.y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** Where each finger is, by its session: `touchMoveTo` moves it from there and `touchUp` lifts it there. */
const fingers = new WeakMap<CDPSession, Point>();

/**
 * The three steps of `touchDrag`, apart, for a test that looks while the finger is down: `touchDown` puts the finger
 * on `at` and returns its CDP session, `touchMoveTo` moves it to `at` in `steps` moves, `touchUp` lifts it and detaches.
 */
export async function touchDown(page: Page, at: Point) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x, y: at.y }] });
  fingers.set(cdp, at);
  return cdp;
}

export async function touchMoveTo(cdp: CDPSession, at: Point, steps = 10) {
  const from = fingers.get(cdp)!;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + (at.x - from.x) * t, y: from.y + (at.y - from.y) * t }] });
  }
  fingers.set(cdp, at);
}

/** The finger rests 150 ms before it lifts, for the reason given in `touchDrag`. */
export async function touchUp(cdp: CDPSession) {
  const at = fingers.get(cdp)!;
  await new Promise((resolve) => setTimeout(resolve, 150));
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: at.x, y: at.y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** A finger tap through CDP. */
export async function touchTap(page: Page, at: Point) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x, y: at.y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/**
 * A two-finger pinch through CDP, centred on `center` and along the x axis: the fingers go from `fromGap` px apart to
 * `toGap` px apart (wider is a pinch out). Each touch point has its `id`, so Chromium keeps the two pointers apart.
 * The fingers rest 150 ms before they lift, as in `touchDrag`.
 */
export async function touchPinch(page: Page, center: Point, fromGap: number, toGap: number, steps = 10) {
  const cdp = await page.context().newCDPSession(page);
  const points = (gap: number) => [
    { x: center.x - gap / 2, y: center.y, id: 0 },
    { x: center.x + gap / 2, y: center.y, id: 1 },
  ];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(fromGap) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(fromGap + ((toGap - fromGap) * i) / steps) });
  }
  await page.waitForTimeout(150);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(toGap) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}
