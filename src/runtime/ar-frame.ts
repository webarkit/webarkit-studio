/**
 * The AR frame, shared by AR View and three.renderScript (#37): the camera video as background and a renderer's
 * canvas on top, both filling a box at the video's aspect, so the tracker's projection lines up with the image.
 * The canvas's drawing buffer is the video's size in device pixels, at a pixel ratio the caller gives: AR View caps
 * devicePixelRatio by its renderer's maxPixelRatio (#137), the same for both engines.
 *
 * The scene view (#217) has no camera: its panel frame (`mountPanelFrame`) is the same box with no video, at a fixed
 * aspect, and the buffer follows the box's laid out size. A node takes its frame as a `FrameMount`: `videoFrame` or
 * `panelFrame`.
 */
import type { VideoValue } from './types';

export interface ArFrame {
  /** The box, in the stage: badges and overlays go in it. */
  wrapper: HTMLDivElement;
  /** Sizes the drawing buffer again, at the pixel ratio's current value (a live change of the cap, #137). */
  resize(): void;
  remove(): void;
}

// devicePixelRatio capped by a renderer's maxPixelRatio (#137): in the core, the source export reads it too.
export { cappedPixelRatio } from '../core/renderer';

/**
 * Mounts the video and `canvas` in a new frame in `stage`, and sizes the canvas's drawing buffer through `setSize`, at
 * `pixelRatio()` (devicePixelRatio when left out).
 */
export function mountArFrame(
  stage: HTMLElement,
  video: VideoValue,
  canvas: HTMLCanvasElement,
  setSize: (width: number, height: number) => void,
  pixelRatio: () => number = () => window.devicePixelRatio,
): ArFrame {
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
  const resize = () => {
    const ratio = pixelRatio();
    setSize(video.width * ratio, video.height * ratio);
  };
  resize();
  // Frames fed by one video share it: appending the video to a new frame would take it out of the earlier one, so a
  // later frame stacks its canvas over the frame that already holds the video.
  const host = video.element.parentElement;
  if (host?.classList.contains('ar-view')) {
    host.appendChild(canvas);
    return { wrapper: host as HTMLDivElement, resize, remove: () => canvas.remove() };
  }
  const wrapper = document.createElement('div');
  wrapper.className = 'ar-view';
  // The aspect as a number too, for a layout that bounds the frame's height through its width (the studio's narrow
  // layout, #182): CSS cannot read it from `aspect-ratio`.
  wrapper.style.cssText = `position:relative;width:100%;aspect-ratio:${video.width}/${video.height};--ar-frame-aspect:${video.width / video.height};overflow:hidden;background:#000`;
  video.element.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:fill';
  wrapper.appendChild(video.element);
  wrapper.appendChild(canvas);
  stage.appendChild(wrapper);
  return {
    wrapper,
    resize,
    remove() {
      canvas.remove();
      wrapper.remove();
    },
  };
}

/** The scene view's frame aspect: the AR frame's usual 640 x 480. The scene view's projection uses it too, so the frame and the projection cannot differ. */
export const SCENE_PANEL_ASPECT = 4 / 3;

/** How a node mounts its frame: the video's (AR) or the scene view's panel. */
export type FrameMount = (
  stage: HTMLElement,
  video: VideoValue | undefined,
  canvas: HTMLCanvasElement,
  setSize: (width: number, height: number) => void,
  pixelRatio?: () => number,
) => ArFrame;

/** The AR frame: the camera video under the canvas. */
export const videoFrame: FrameMount = (stage, video, canvas, setSize, pixelRatio) => {
  if (!video) throw new Error('no video');
  return mountArFrame(stage, video, canvas, setSize, pixelRatio);
};

/** How many canvases each panel box holds: the box goes with the last one. */
const canvases = new WeakMap<object, number>();

/**
 * The scene view's frame (#217): a box at `SCENE_PANEL_ASPECT` with `canvas` in it and no video. AR View and
 * three.renderScript in one run share the box (the stage's child with class `scene`). The buffer is the box's laid out
 * size at `pixelRatio()`, and follows it; 640 x 480 while the box has no size (not laid out yet, or no DOM).
 */
export function mountPanelFrame(
  stage: HTMLElement,
  canvas: HTMLCanvasElement,
  setSize: (width: number, height: number) => void,
  pixelRatio: () => number = () => window.devicePixelRatio,
): ArFrame {
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
  const shared = Array.from(stage.children).find((c) => String(c.className).split(/\s+/).includes('scene')) as HTMLDivElement | undefined;
  let wrapper: HTMLDivElement;
  if (shared) wrapper = shared;
  else {
    wrapper = document.createElement('div');
    wrapper.className = 'ar-view scene';
    wrapper.style.cssText = `position:relative;width:100%;aspect-ratio:${SCENE_PANEL_ASPECT};--ar-frame-aspect:${SCENE_PANEL_ASPECT};overflow:hidden;background:#3a3d42`;
    stage.appendChild(wrapper);
  }
  wrapper.appendChild(canvas);
  canvases.set(wrapper, (canvases.get(wrapper) ?? 0) + 1);
  const resize = () => {
    const ratio = pixelRatio();
    const laidOut = wrapper.clientWidth > 0 && wrapper.clientHeight > 0;
    setSize((laidOut ? wrapper.clientWidth : 640) * ratio, (laidOut ? wrapper.clientHeight : 480) * ratio);
  };
  resize();
  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
  observer?.observe(wrapper);
  let removed = false;
  return {
    wrapper,
    resize,
    remove() {
      if (removed) return;
      removed = true;
      observer?.disconnect();
      canvas.remove();
      const left = (canvases.get(wrapper) ?? 1) - 1;
      canvases.set(wrapper, left);
      if (left <= 0) wrapper.remove();
    },
  };
}

export const panelFrame: FrameMount = (stage, _video, canvas, setSize, pixelRatio) => mountPanelFrame(stage, canvas, setSize, pixelRatio);
