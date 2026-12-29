/**
 * The studio's Scene view (#217): the bar above the stage and the gestures on it. The preview shows the graph either
 * in AR (the camera and the tracker) or in Scene view (an orbit camera around a marker, with the plugins' simulated
 * trackers; `src/runtime/scene-mode.ts`).
 *
 * State, in this module: the mode and the document's `SceneView`. They survive Reload (Stop, then Run in the same
 * page); loading another document gives a fresh view (default orbit, first marker, Found on) and keeps the mode; a
 * page refresh resets both (nothing is stored). A run takes the view it starts with: the bar and the gestures act on
 * that one while it runs, and a document loaded meanwhile is seen at the next run.
 */
import { orbitDrag, orbitLimits, orbitPinch, orbitWheel, type OrbitLimits, type OrbitState } from '../core/orbit';
import { createSceneView, type SceneView } from '../runtime/scene-mode';
import { rovingIndex } from './keys';
import { createGestureTracker } from './scene-gestures';

export type ViewMode = 'ar' | 'scene';

/** What a press on the stage leaves to the element: a gesture never starts on one of these. */
const INTERACTIVE = 'a[href], button, input, select, textarea, [contenteditable]:not([contenteditable="false"])';

/** The limits gestures use before the view has read any planes: the facade's own near and far. */
const FALLBACK_LIMITS: OrbitLimits = orbitLimits(0.1, 1000);

let mode: ViewMode = 'ar';
let documentView: SceneView = freshView();
/** The view of the Scene run going (or starting), null otherwise. */
let runView: SceneView | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* a listener's failure never reaches the runtime that changed the view */
    }
  }
}

function freshView(): SceneView {
  const view: SceneView = createSceneView({
    onChange: () => {
      if (view === documentView || view === runView) notify();
    },
  });
  return view;
}

export const sceneState = {
  mode: (): ViewMode => mode,
  /** Sets the mode; the bar redraws. Nothing else: a run going keeps its view until the studio restarts it. */
  setMode(next: ViewMode): void {
    if (next === mode) return;
    mode = next;
    notify();
  },
  /** The view the next Scene run uses. */
  documentView: (): SceneView => documentView,
  /** Another document was loaded: its view starts fresh. The mode stays. */
  newDocument(): void {
    documentView = freshView();
    notify();
  },
  /**
   * A run starts: in Scene mode it takes `view`, which it returns; in AR mode, null. `view` is the document's view
   * read together with the document the run copied (run() waits between the two: a document loaded meanwhile has
   * its own view, which the old graph must not take).
   */
  runStarted(view: SceneView): SceneView | null {
    runView = mode === 'scene' ? view : null;
    notify();
    return runView;
  },
  runStopped(): void {
    runView = null;
    notify();
  },
  /** The view the bar and the gestures act on: a Scene run's, once its markers are known. Null otherwise. */
  active(): SceneView | null {
    return mode === 'scene' && runView && runView.markers().length > 0 ? runView : null;
  },
};

export interface SceneBarElements {
  bar: HTMLElement;
  stage: HTMLElement;
  ar: HTMLButtonElement;
  scene: HTMLButtonElement;
  marker: HTMLDetailsElement;
  found: HTMLButtonElement;
  reset: HTMLButtonElement;
}

/**
 * Wires the bar and the stage's gestures, once at startup. `onModeChange` is called after the user switched the
 * mode (the studio restarts a run that is going).
 */
export function mountSceneView(els: SceneBarElements, onModeChange: (mode: ViewMode) => void): { setMode(next: ViewMode): void } {
  const radios = [els.ar, els.scene];
  const summary = els.marker.querySelector('summary')!;
  const items = els.marker.querySelector<HTMLElement>('.menu-items')!;
  let shownMarkers: readonly unknown[] | null = null;

  const render = () => {
    for (const radio of radios) {
      const checked = radio.dataset.mode === mode;
      radio.setAttribute('aria-checked', String(checked));
      radio.tabIndex = checked ? 0 : -1;
    }
    els.stage.classList.toggle('scene-mode', mode === 'scene');
    const view = sceneState.active();
    // A control about to be hidden with the focus gives it to the checked radio, not to the page.
    const focused = document.activeElement;
    if (!view && focused && [els.marker, els.found, els.reset].some((el) => !el.hidden && el.contains(focused))) {
      radios.find((r) => r.dataset.mode === mode)?.focus();
    }
    els.marker.hidden = els.found.hidden = els.reset.hidden = !view;
    if (!view) {
      els.marker.open = false;
      shownMarkers = null;
      return;
    }
    const markers = view.markers();
    // Rebuilt only for a new list: onChange fires on every move of an orbit.
    if (markers !== shownMarkers) {
      shownMarkers = markers;
      // An item that had the focus is replaced: the focus goes to the summary, not to the page.
      if (items.contains(document.activeElement)) summary.focus();
      items.replaceChildren(
        ...markers.map((m, index) => {
          const item = document.createElement('button');
          item.type = 'button';
          item.textContent = m.name; // from the graph: text, never markup
          item.dataset.marker = String(index);
          return item;
        }),
      );
    }
    const chosen = markers[view.chosen()];
    summary.textContent = `${chosen?.name ?? ''} ▾`;
    for (const item of items.querySelectorAll<HTMLButtonElement>('button')) item.setAttribute('aria-current', String(item.dataset.marker === String(view.chosen())));
    els.found.setAttribute('aria-checked', String(view.found()));
    const resetOff = view.isDefaultOrbit();
    // Reset is about to be disabled with the focus (the user just pressed it): the focus goes to Found, not the page.
    if (resetOff && document.activeElement === els.reset) els.found.focus();
    els.reset.disabled = resetOff;
  };
  listeners.add(render);

  const setMode = sceneState.setMode;
  const pick = (radio: HTMLButtonElement) => {
    const next = radio.dataset.mode === 'scene' ? 'scene' : 'ar';
    if (next === mode) return;
    setMode(next);
    onModeChange(next);
  };
  for (const radio of radios) radio.addEventListener('click', () => pick(radio));
  // A radio group: the arrows move the focus and the choice together; one tab stop, the checked radio.
  els.ar.parentElement!.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const current = radios.indexOf(document.activeElement as HTMLButtonElement);
    const next = rovingIndex(current, e.key, radios.length, 'horizontal') ?? rovingIndex(current, e.key, radios.length, 'vertical');
    if (next === null || current < 0) return;
    e.preventDefault();
    radios[next].focus();
    pick(radios[next]);
  });

  items.addEventListener('click', (e) => {
    const item = (e.target as Element).closest<HTMLButtonElement>('button[data-marker]');
    if (!item) return;
    els.marker.open = false;
    // The item is hidden with the list: the focus goes back to the summary (#190).
    summary.focus();
    sceneState.active()?.chooseMarker(Number(item.dataset.marker));
  });
  els.found.addEventListener('click', () => {
    const view = sceneState.active();
    view?.setFound(!view.found());
  });
  els.reset.addEventListener('click', () => sceneState.active()?.resetOrbit());

  attachGestures(els.stage);
  render();
  return { setMode };
}

/** Applies `change` to the active view's orbit. Nothing a gesture does may throw. */
function changeOrbit(change: (state: OrbitState, limits: OrbitLimits) => OrbitState): void {
  try {
    const view = sceneState.active();
    const state = view?.orbit();
    if (!view || !state) return;
    view.setOrbit(change(state, view.limits() ?? FALLBACK_LIMITS));
  } catch {
    /* a gesture never breaks the preview */
  }
}

/** Pointer Events on the stage, which survive runs (Run and Reload replace its children, not the stage). */
function attachGestures(stage: HTMLElement): void {
  const gestures = createGestureTracker();
  const release = (e: PointerEvent) => gestures.up(e.pointerId);

  stage.addEventListener('pointerdown', (e) => {
    // The AR view's UI panels stop their events before they get here; the bar is outside the stage. Other controls on
    // the view (action.openUrl's link) do not: a press on one is theirs, never captured, or its click lands on the stage.
    if (!sceneState.active()) return;
    const control = e.target instanceof Element ? e.target.closest(INTERACTIVE) : null;
    if (control && control !== stage && stage.contains(control)) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    gestures.down(e.pointerId, e.pointerType, e.clientX, e.clientY);
    try {
      stage.setPointerCapture(e.pointerId);
    } catch {
      /* a pointer that is already gone */
    }
    if (e.pointerType === 'mouse') e.preventDefault(); // no text selection while dragging
  });
  stage.addEventListener('pointermove', (e) => {
    if (!gestures.has(e.pointerId)) return;
    if (!sceneState.active()) {
      gestures.clear();
      return;
    }
    const gesture = gestures.move(e.pointerId, e.clientX, e.clientY);
    if (!gesture) return;
    if (gesture.kind === 'drag') changeOrbit((s, limits) => orbitDrag(s, gesture.dx, gesture.dy, limits));
    else changeOrbit((s, limits) => orbitPinch(s, gesture.ratio, limits));
  });
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release);
  // It bubbles: only the stage's own capture counts.
  stage.addEventListener('lostpointercapture', (e) => {
    if (e.target === stage) release(e);
  });
  stage.addEventListener(
    'wheel',
    (e) => {
      if (!sceneState.active()) return;
      e.preventDefault();
      const delta = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 16 : e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? e.deltaY * 400 : e.deltaY;
      changeOrbit((s, limits) => orbitWheel(s, delta, limits));
    },
    { passive: false },
  );
}
