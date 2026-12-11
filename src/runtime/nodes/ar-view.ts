/**
 * output.arView — camera video as background, the scene drawn on top through
 * the AR camera. The renderer (and its canvas) is reached through the scene.
 */
import type { CameraValue, NodeFactory, SceneObjectValue, SceneValue, VideoValue } from '../types';
import { cappedPixelRatio, panelFrame, videoFrame, type ArFrame, type FrameMount } from '../ar-frame';

/** AR View on a frame: the video's (`arView`) or the scene view's panel (`panelArView`, #217). */
export const makeArView = (mount: FrameMount): NodeFactory => (params, ctx) => {
  let scene: SceneValue | null = null;
  let arFrame: ArFrame | null = null;
  let wrapper: HTMLDivElement | null = null;
  let badge: HTMLDivElement | null = null;
  let fpsLabel: HTMLDivElement | null = null;
  let fpsFrames = 0;
  let fpsTime = 0;
  /** The renderer's pixel ratio cap the canvas was last sized with (#137): a live change sizes it again. */
  let sizedCap = 0;

  return {
    init(inputs) {
      const video = inputs.video as VideoValue | undefined;
      scene = inputs.scene as SceneValue;
      const renderer = scene.renderer;

      // The frame three.renderScript mounts too (#37), at devicePixelRatio capped by the renderer's maxPixelRatio (#137).
      sizedCap = renderer.maxPixelRatio;
      arFrame = mount(ctx.stage, video, renderer.canvas, (w, h) => renderer.setSize(w, h), () => cappedPixelRatio(window.devicePixelRatio, sizedCap));
      wrapper = arFrame.wrapper;

      badge = document.createElement('div');
      badge.className = 'ar-view-badge'; // kept clear of by ui.* panels
      badge.style.cssText = 'position:absolute;top:6px;right:8px;font:11px monospace;color:#fff;opacity:.7;text-shadow:0 0 2px #000';
      badge.textContent = renderer.kind;
      wrapper.appendChild(badge);
      fpsLabel = document.createElement('div');
      fpsLabel.className = 'ar-view-fps'; // kept clear of by ui.* panels
      fpsLabel.style.cssText = 'position:absolute;top:6px;left:8px;font:12px monospace;color:#0f0;text-shadow:0 0 2px #000';
      fpsLabel.hidden = !params.stats;
      wrapper.appendChild(fpsLabel);

      for (const obj of (inputs.objects as SceneObjectValue[]) ?? []) scene.addRoot(obj);
      return {};
    },

    update(inputs, frame) {
      if (!scene) return;
      if (scene.renderer.maxPixelRatio !== sizedCap) {
        sizedCap = scene.renderer.maxPixelRatio;
        arFrame?.resize();
      }
      scene.render((inputs.camera as CameraValue | undefined)?.projection ?? null);

      if (fpsLabel && params.stats) {
        fpsFrames++;
        fpsTime += frame.delta;
        if (fpsTime >= 500) {
          fpsLabel.textContent = `${Math.round((fpsFrames * 1000) / fpsTime)} fps`;
          fpsFrames = 0;
          fpsTime = 0;
        }
      }
    },

    onParamChange(key, value) {
      if (key === 'stats' && fpsLabel) fpsLabel.hidden = !value;
    },

    dispose() {
      // A box shared with three.renderScript outlives this node: leave it clean.
      badge?.remove();
      fpsLabel?.remove();
      arFrame?.remove();
    },
  };
};

export const arView = makeArView(videoFrame);
export const panelArView = makeArView(panelFrame);
