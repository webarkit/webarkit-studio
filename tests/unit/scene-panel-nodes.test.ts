// The panel nodes of the scene view (#217) start with no video: AR View and three.renderScript on the panel frame,
// with a minimal DOM and a WebGLRenderer that draws nothing (as render-script-node.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveParams, type ParamValue } from '../../src/core/graph';
import { effectiveDefinition } from '../../src/core/script';
import { videoFrame } from '../../src/runtime/ar-frame';
import { panelArView } from '../../src/runtime/nodes/ar-view';
import { panelThreeRenderScript } from '../../src/runtime/nodes/three-render-script';
import type { RuntimeContext } from '../../src/runtime/types';

const sizes: number[][] = [];
class FakeRenderer {
  setSize(w: number, h: number) {
    sizes.push([w, h]);
  }
  render() {}
  dispose() {}
}
vi.mock('three', async (importOriginal) => ({ ...(await importOriginal<typeof import('three')>()), WebGLRenderer: FakeRenderer }));

class El {
  className = '';
  style = { cssText: '' };
  hidden = false;
  textContent = '';
  children: El[] = [];
  parent: El | null = null;
  appendChild(child: El) {
    child.remove();
    child.parent = this;
    this.children.push(child);
    return child;
  }
  remove() {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
}
const g = globalThis as Record<string, unknown>;
beforeEach(() => {
  sizes.length = 0;
  g.document = { createElement: () => new El() };
  g.window = { devicePixelRatio: 1 };
});
afterEach(() => {
  delete g.document;
  delete g.window;
});

const ctxOf = (stage: El) => ({ nodeId: 'n', stage, report: () => {}, log: () => {} }) as unknown as RuntimeContext;
const renderScript = (stage: El) => {
  const params: Record<string, ParamValue> = {};
  const def = effectiveDefinition({ type: 'three.renderScript', params })!;
  return panelThreeRenderScript({ ...resolveParams(def, params) }, ctxOf(stage));
};
const arView = (stage: El) => panelArView({ stats: false }, ctxOf(stage));
const fakeScene = () => {
  const canvas = new El();
  const setSize = vi.fn();
  const scene = { renderer: { canvas, setSize, maxPixelRatio: 2, kind: 'three' }, addRoot: vi.fn(), render: vi.fn() };
  return { scene, canvas, setSize };
};
const START = { video: undefined, pose: null, found: false, projection: null };

describe('the panel nodes with no video (#217)', () => {
  it('panelThreeRenderScript mounts a scene box holding its canvas and sizes the renderer', async () => {
    const stage = new El();
    const node = renderScript(stage);
    await node.init!(START as never);
    expect(stage.children).toHaveLength(1);
    const box = stage.children[0];
    expect(box.className.split(' ')).toEqual(['ar-view', 'scene']);
    expect(box.children).toHaveLength(1);
    expect(sizes).toEqual([[640, 480]]);
    node.dispose!();
    expect(stage.children).toHaveLength(0);
  });

  it('panelArView mounts a scene box holding the renderer canvas and sizes it', async () => {
    const stage = new El();
    const { scene, canvas, setSize } = fakeScene();
    const node = arView(stage);
    await node.init!({ video: undefined, scene, objects: [] } as never);
    expect(stage.children).toHaveLength(1);
    const box = stage.children[0];
    expect(box.className.split(' ')).toEqual(['ar-view', 'scene']);
    expect(box.children).toContain(canvas);
    expect(setSize).toHaveBeenCalledWith(640, 480);
  });

  it('share one box in one stage, and AR View leaves its badge and FPS label out of it on dispose', async () => {
    const stage = new El();
    const script = renderScript(stage);
    await script.init!(START as never);
    const { scene, canvas } = fakeScene();
    const view = arView(stage);
    await view.init!({ video: undefined, scene, objects: [] } as never);
    expect(stage.children).toHaveLength(1);
    const box = stage.children[0];
    expect(box.children.length).toBe(4); // two canvases, the badge, the FPS label
    view.dispose!();
    expect(stage.children).toEqual([box]);
    expect(box.children).toHaveLength(1);
    expect(box.children).not.toContain(canvas);
    expect(box.children.every((c) => !c.className.startsWith('ar-view-'))).toBe(true);
    script.dispose!();
    expect(stage.children).toHaveLength(0);
  });

  it('videoFrame with no video throws', () => {
    expect(() => videoFrame(new El() as never, undefined, new El() as never, () => {})).toThrow('no video');
  });
});
