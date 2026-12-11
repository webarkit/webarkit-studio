// The studio's Scene view state (#217, src/app/scene-view.ts): which view a run takes. Node, no DOM.
import { afterEach, describe, expect, it } from 'vitest';
import { sceneState } from '../../src/app/scene-view';

afterEach(() => {
  sceneState.runStopped();
  sceneState.setMode('ar');
});

describe('sceneState (#217)', () => {
  it('a run takes the view of the document it copied, not that of one loaded while it waited', () => {
    sceneState.setMode('scene');
    // run() copies the document and its view, then waits (scriptsAllowed); a load lands meanwhile.
    const snapshot = sceneState.documentView();
    sceneState.newDocument();
    const fresh = sceneState.documentView();
    expect(fresh).not.toBe(snapshot);
    const started = sceneState.runStarted(snapshot);
    expect(started).toBe(snapshot);
    // The new document's view is left as it was: the old graph's markers never reach it.
    started!.setMarkers([{ name: 'pinball', widthMM: 189, heightMM: 236 }]);
    expect(fresh.markers()).toEqual([]);
    expect(sceneState.documentView()).toBe(fresh);
    expect(sceneState.active()).toBe(snapshot);
  });

  it('in AR mode a run takes no view', () => {
    expect(sceneState.runStarted(sceneState.documentView())).toBeNull();
    expect(sceneState.active()).toBeNull();
  });
});
