import type { Locator, Page } from '@playwright/test';

/**
 * How many pixels of an element's area are magenta, how many are cyan (the Helpers demo's bounds, #00ffff), and how
 * many are the knot's red (#ff0055 lit: red well above green, blue clearly below red, so magenta is not counted): the
 * knot shows the view is drawing the tracked scene. The element is a locator, or a page and a selector (the AR view,
 * `.ar-view`, by default); it is read from a screenshot.
 */
export async function pixels(target: Page | Locator, selector = '.ar-view'): Promise<{ magenta: number; cyan: number; knot: number }> {
  const locator = 'goto' in target ? target.locator(selector) : target;
  const png = (await locator.screenshot()).toString('base64');
  return locator.page().evaluate(async (png) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    let magenta = 0;
    let cyan = 0;
    let knot = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      // A 1 px line is resampled by the canvas scaling into faint, dashed pixels, so "magenta" is the hue (red and
      // blue high and alike, green well below both), not the exact value; the knot's #ff0055 is excluded by it.
      // "Cyan" is the same rule on green and blue; the demo's blue box (#0088ff) has green well below blue.
      if (r > 120 && b > 120 && b > 0.7 * r && r > 0.7 * b && g < 0.5 * Math.min(r, b)) magenta++;
      else if (g > 120 && b > 120 && b > 0.7 * g && g > 0.7 * b && r < 0.5 * Math.min(g, b)) cyan++;
      else if (r > 100 && g < r * 0.4 && b < r * 0.7) knot++;
    }
    return { magenta, cyan, knot };
  }, png);
}
