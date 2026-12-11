import type { Page } from '@playwright/test';

/**
 * The camera-free sources: no getUserMedia at all. The browser still has the
 * fake camera (playwright.config.ts), so the page's getUserMedia is replaced
 * by one that fails and counts its calls: any use of the camera shows up.
 */
export async function withoutCamera(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { cameraCalls: number };
    w.cameraCalls = 0;
    navigator.mediaDevices.getUserMedia = async () => {
      w.cameraCalls++;
      throw new DOMException('no camera in this test', 'NotAllowedError');
    };
  });
}
export const cameraCalls = (page: Page) => page.evaluate(() => (window as unknown as { cameraCalls: number }).cameraCalls);
