// The jsartoolkitNFT plugin's simulated tracker (#217): no worker, no camera, the scene view's pose and projection.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SceneViewFrame, SceneViewMarker, SceneViewSource } from '../../src/plugin-api';
import type { RuntimeContext, TrackingResultValue } from '../../src/runtime/types';
import { VIRTUAL_ASSET_ORIGIN } from '../../plugins/jsartoolkit-nft/virtual-fetch';

import { simulatedController } from '../../plugins/jsartoolkit-nft/simulated';

/** A minimal .fset3: one feature point (placed at `dpi` when it is given) on one reference image. */
function fset3Bytes(widthPx: number, heightPx: number, dpi: number | null): Uint8Array {
  const point = 8 + 8 + 96 + 12 + 8;
  const bytes = new Uint8Array(4 + point + 4 + 4 + 4 + 12);
  const view = new DataView(bytes.buffer);
  let o = 0;
  const int = (v: number) => (view.setInt32(o, v, true), (o += 4));
  const float = (v: number) => (view.setFloat32(o, v, true), (o += 4));
  int(1);
  float(dpi === null ? 0 : dpi - 0.5); // x: (x + 0.5) / mmX * 25.4 = dpi for mmX = 25.4
  float(0);
  float(dpi === null ? 0 : 25.4); // mmX (not above 0: no dpi)
  float(0);
  o += 96 + 12;
  int(1); // pageNo
  int(0); // image
  int(1); // pages
  int(1); // pageNo
  int(1); // images
  int(widthPx);
  int(heightPx);
  int(0);
  return bytes;
}
/** A .fset with no scale. */
const FSET_BYTES = new Uint8Array(4);
const dataFor = (path: string) => (path.endsWith('.fset3') ? fset3Bytes(dims.widthPx, dims.heightPx, dims.dpi) : FSET_BYTES);

let dims: { widthPx: number; heightPx: number; dpi: number | null };
const setMarker = (m: { widthPx: number; heightPx: number; dpi: number | null }) => {
  dims = m;
};

const g = globalThis as Record<string, unknown>;
const POSE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, -700, 1];
const PROJ = [2, 0, 0, 0, 0, 3, 0, 0, 0, 0, -1, -1, 0, 0, -0.2, 0];

/** A scene view with arrays that change only when a test replaces them. */
function fakeView() {
  const state = { frame: { pose: POSE, projection: PROJ, marker: 0, found: true } as SceneViewFrame };
  const setMarkers = vi.fn<(markers: readonly SceneViewMarker[]) => void>();
  const read = vi.fn((_near: number, _far: number) => state.frame);
  const view: SceneViewSource = { setMarkers, read };
  return { view, state, setMarkers, read };
}

function fakeCtx(extra: Partial<RuntimeContext> = {}) {
  const log = vi.fn();
  const report = vi.fn();
  const ctx = { nodeId: 'c1', baseUrl: 'http://localhost/', log, report, studio: true, stage: {}, ...extra } as unknown as RuntimeContext;
  return { ctx, log, report };
}

const ok = (path = '') => ({ ok: true, status: 200, arrayBuffer: async () => dataFor(path).slice().buffer });
const fetchMock = vi.fn();
const FRAME = { time: 0, delta: 0 } as never;

beforeEach(() => {
  setMarker({ widthPx: 893, heightPx: 1117, dpi: 120 });
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (u: unknown) => ok(String(u)));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const datasets = (...names: string[]) => names.map((name) => ({ url: `http://localhost/data/${name}`, name }));
type Out = Record<string, any>;
const markersOf = (out: unknown) => (out as Out).markers as TrackingResultValue;

describe('simulatedController', () => {
  it('gives the view the names and the sizes from pixels and dpi, not from the rounded millimetres', async () => {
    const { view, setMarkers } = fakeView();
    const node = simulatedController({}, fakeCtx().ctx, view);
    const out = await node.init!({ dataset: datasets('pinball'), video: undefined } as never);
    expect(setMarkers).toHaveBeenCalledTimes(1);
    const [list] = setMarkers.mock.calls[0];
    expect(list).toHaveLength(1);
    expect(list[0].name).toBe('pinball');
    expect(Math.abs(list[0].widthMM - (893 / 120) * 25.4)).toBeLessThan(1e-12);
    expect(Math.abs(list[0].heightMM - (1117 / 120) * 25.4)).toBeLessThan(1e-12);
    expect(list[0].widthMM).not.toBe(189);
    expect(markersOf(out)[0].info).toEqual({ id: 0, name: 'pinball', width: 893, height: 1117, dpi: 120, widthMM: list[0].widthMM, heightMM: list[0].heightMM });
    expect((out as Out).cameraMatrix).toEqual([]);
  });

  it('starts with nothing found, then reports the pose and fires found on the first found frame', async () => {
    const { view } = fakeView();
    const node = simulatedController({}, fakeCtx().ctx, view);
    const init = (await node.init!({ dataset: datasets('a') } as never)) as Out;
    expect(markersOf(init)[0]).toMatchObject({ found: false, pose: null, onFound: { count: 0 }, onLost: { count: 0 } });
    expect(init.onFound).toEqual({ count: 0, time: 0 });
    const out = node.update!({ dataset: datasets('a') } as never, FRAME) as Out;
    const m = markersOf(out)[0];
    expect(m.found).toBe(true);
    expect(m.pose).toEqual(POSE);
    expect(m.onFound.count).toBe(1);
    expect(m.onFound.data).toEqual({ index: 0, name: 'a' });
    expect(out.onFound.count).toBe(1);
  });

  it('gives a null pose when the view says not found', async () => {
    const { view, state } = fakeView();
    state.frame = { ...state.frame, found: false };
    const node = simulatedController({}, fakeCtx().ctx, view);
    await node.init!({ dataset: datasets('a') } as never);
    const out = node.update!({} as never, FRAME);
    expect(markersOf(out)[0]).toMatchObject({ found: false, pose: null });
  });

  it('keeps the same projection and markers while nothing changes, and a new array when it does', async () => {
    const { view, state } = fakeView();
    const node = simulatedController({}, fakeCtx().ctx, view);
    await node.init!({ dataset: datasets('a') } as never);
    const a = node.update!({} as never, FRAME) as Out;
    const b = node.update!({} as never, FRAME) as Out;
    expect(b.projection).toBe(a.projection);
    expect(b.markers).toBe(a.markers);
    expect(a.projection).toEqual(PROJ);
    const newProj = [...PROJ];
    newProj[0] = 4;
    state.frame = { ...state.frame, projection: newProj };
    const c = node.update!({} as never, FRAME) as Out;
    expect(c.projection).not.toBe(a.projection);
    expect(c.projection).toEqual(newProj);
    expect(c.markers).toBe(a.markers);
    const newPose = [...POSE];
    newPose[12] = 9;
    state.frame = { ...state.frame, pose: newPose };
    const d = node.update!({} as never, FRAME) as Out;
    expect(d.markers).not.toBe(a.markers);
    expect(markersOf(d)[0].pose).toEqual(newPose);
  });

  it('fires found, lost and found again as the switch moves', async () => {
    const { view, state } = fakeView();
    const node = simulatedController({}, fakeCtx().ctx, view);
    await node.init!({ dataset: datasets('a') } as never);
    let out = node.update!({} as never, FRAME) as Out;
    expect(out.onFound.count).toBe(1);
    state.frame = { ...state.frame, found: false };
    out = node.update!({} as never, FRAME) as Out;
    expect(out.onLost.count).toBe(1);
    expect(markersOf(out)[0].onLost.count).toBe(1);
    state.frame = { ...state.frame, found: true };
    out = node.update!({} as never, FRAME) as Out;
    expect(out.onFound.count).toBe(2);
    expect(markersOf(out)[0].onFound.count).toBe(2);
  });

  it('fires lost for the old marker and found for the new one when the chosen marker changes', async () => {
    const { view, state } = fakeView();
    const node = simulatedController({}, fakeCtx().ctx, view);
    await node.init!({ dataset: datasets('a', 'b') } as never);
    node.update!({} as never, FRAME);
    state.frame = { ...state.frame, marker: 1 };
    const out = node.update!({} as never, FRAME) as Out;
    const [m0, m1] = markersOf(out);
    expect(m0).toMatchObject({ found: false, pose: null });
    expect(m0.onLost.count).toBe(1);
    expect(m0.onLost.data).toEqual({ index: 0, name: 'a' });
    expect(m1).toMatchObject({ found: true, pose: POSE });
    expect(m1.onFound.count).toBe(1);
    expect(out.onLost.count).toBe(1);
    expect(out.onLost.data).toEqual({ index: 0, name: 'a' });
    expect(out.onFound.count).toBe(2);
    expect(out.onFound.data).toEqual({ index: 1, name: 'b' });
  });

  it('assumes 72 dpi, and says so, for a dataset with no measurable dpi', async () => {
    setMarker({ widthPx: 640, heightPx: 480, dpi: null });
    const { view, setMarkers } = fakeView();
    const { ctx, report, log } = fakeCtx();
    const node = simulatedController({}, ctx, view);
    await node.init!({ dataset: datasets('flat') } as never);
    expect(setMarkers.mock.calls[0][0][0].widthMM).toBe((640 / 72) * 25.4);
    expect(setMarkers.mock.calls[0][0][0].heightMM).toBe((480 / 72) * 25.4);
    expect(report).toHaveBeenCalledTimes(1);
    for (const text of ['72 dpi', 'assumed', 'AR may differ']) expect(report.mock.calls[0][0]).toContain(text);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('fetches the blob URLs of an uploaded dataset', async () => {
    const url = `${VIRTUAL_ASSET_ORIGIN}/abc/marker`;
    const virtualFiles = { [`${url}.fset3`]: 'blob:one.fset3', [`${url}.fset`]: 'blob:two.fset', [`${url}.iset`]: 'blob:three' };
    const { view } = fakeView();
    const node = simulatedController({}, fakeCtx({ virtualFiles }).ctx, view);
    await node.init!({ dataset: [{ url, name: 'up' }] } as never);
    expect(fetchMock.mock.calls.map((c) => String(c[0])).sort()).toEqual(['blob:one.fset3', 'blob:two.fset']);
  });

  it('fetches a plain dataset beside its prefix', async () => {
    const { view } = fakeView();
    const node = simulatedController({}, fakeCtx().ctx, view);
    await node.init!({ dataset: datasets('pinball') } as never);
    expect(fetchMock.mock.calls.map((c) => String(c[0])).sort()).toEqual(['http://localhost/data/pinball.fset', 'http://localhost/data/pinball.fset3']);
  });

  it('rejects, naming the dataset and the file, and logs a line, when a fetch fails', async () => {
    fetchMock.mockImplementation(async (u: unknown) => (String(u).endsWith('.fset') ? { ok: false, status: 404 } : ok(String(u))));
    const { view, setMarkers } = fakeView();
    const { ctx, log } = fakeCtx();
    const node = simulatedController({}, ctx, view);
    await expect(node.init!({ dataset: datasets('gone') } as never)).rejects.toThrow(/http:\/\/localhost\/data\/gone.*\.fset/);
    expect(log.mock.calls.some((c) => String(c[0]).startsWith('✗ c1: '))).toBe(true);
    expect(setMarkers).not.toHaveBeenCalled();
  });

  it('logs and rejects when fetch itself rejects', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    const { ctx, log } = fakeCtx();
    const node = simulatedController({}, ctx, fakeView().view);
    await expect(node.init!({ dataset: datasets('x') } as never)).rejects.toThrow(/http:\/\/localhost\/data\/x/);
    expect(log.mock.calls.some((c) => String(c[0]).startsWith('✗ c1: '))).toBe(true);
  });

  it('refuses an empty dataset list with the real controller\'s words, and logs it', async () => {
    const { ctx, log } = fakeCtx();
    const node = simulatedController({}, ctx, fakeView().view);
    await expect(node.init!({ dataset: [] } as never)).rejects.toThrow('at least one NFT dataset is required');
    expect(log).toHaveBeenCalledWith('✗ c1: at least one NFT dataset is required');
  });

  it('names the dataset when its feature file cannot be read, logs a line and rejects', async () => {
    fetchMock.mockImplementation(async (u: unknown) => {
      const bytes = String(u).endsWith('.fset3') ? fset3Bytes(1, 1, 1).slice(0, 10) : FSET_BYTES;
      return { ok: true, status: 200, arrayBuffer: async () => bytes.slice().buffer };
    });
    const { view, setMarkers } = fakeView();
    const { ctx, log } = fakeCtx();
    const node = simulatedController({}, ctx, view);
    await expect(node.init!({ dataset: datasets('cut') } as never)).rejects.toThrow(/^http:\/\/localhost\/data\/cut: .+/);
    expect(log.mock.calls.some((c) => String(c[0]).startsWith('✗ c1: http://localhost/data/cut: '))).toBe(true);
    expect(setMarkers).not.toHaveBeenCalled();
  });

  it('says a .zft dataset is not supported, for an uploaded one', async () => {
    const url = `${VIRTUAL_ASSET_ORIGIN}/abc/zipped`;
    const virtualFiles = { [`${url}.zft`]: 'blob:zft' };
    const { ctx, log } = fakeCtx({ virtualFiles });
    const node = simulatedController({}, ctx, fakeView().view);
    const message = `${url}: a .zft dataset is not supported in the scene view: use its .iset, .fset and .fset3`;
    await expect(node.init!({ dataset: [{ url, name: 'z' }] } as never)).rejects.toThrow(message);
    expect(log).toHaveBeenCalledWith(`✗ c1: ${message}`);
  });

  it('says a .zft dataset is not supported, for a plain one', async () => {
    fetchMock.mockImplementation(async (u: unknown) => (String(u).endsWith('.zft') ? ok(String(u)) : { ok: false, status: 404 }));
    const { ctx, log } = fakeCtx();
    const node = simulatedController({}, ctx, fakeView().view);
    const message = 'http://localhost/data/zipped: a .zft dataset is not supported in the scene view: use its .iset, .fset and .fset3';
    await expect(node.init!({ dataset: datasets('zipped') } as never)).rejects.toThrow(message);
    expect(log).toHaveBeenCalledWith(`✗ c1: ${message}`);
  });

  it('keeps the plain error when there is no .zft either', async () => {
    fetchMock.mockImplementation(async () => ({ ok: false, status: 404 }));
    const node = simulatedController({}, fakeCtx().ctx, fakeView().view);
    await expect(node.init!({ dataset: datasets('gone') } as never)).rejects.toThrow(/gone.*\.fset3 \(HTTP 404\)/);
  });

  it('looks virtual files up as own keys', async () => {
    const url = `${VIRTUAL_ASSET_ORIGIN}/constructor`;
    const node = simulatedController({}, fakeCtx({ virtualFiles: {} }).ctx, fakeView().view);
    await expect(node.init!({ dataset: [{ url: `${VIRTUAL_ASSET_ORIGIN}/x`, name: 'x' }] } as never)).rejects.toThrow('no fset3 file');
    const files = Object.create({ [`${url}.fset3`]: 'blob:inherited' });
    const inherited = simulatedController({}, fakeCtx({ virtualFiles: files }).ctx, fakeView().view);
    await expect(inherited.init!({ dataset: [{ url, name: 'x' }] } as never)).rejects.toThrow('no fset3 file');
  });

  it('mounts and reports nothing when disposed during the fetch', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    fetchMock.mockImplementation(async (u: unknown) => {
      await gate;
      return ok(String(u));
    });
    const { view, setMarkers } = fakeView();
    const { ctx, report } = fakeCtx();
    const node = simulatedController({}, ctx, view);
    const init = node.init!({ dataset: datasets('a') } as never);
    node.dispose!();
    release();
    expect(await init).toEqual({});
    expect(setMarkers).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it('reads the facade planes by default, the settings planes when given, and a live change', async () => {
    const { view, read } = fakeView();
    const node = simulatedController({}, fakeCtx().ctx, view);
    await node.init!({ dataset: datasets('a') } as never);
    expect(read).toHaveBeenLastCalledWith(0.1, 1000);
    node.update!({} as never, FRAME);
    expect(read).toHaveBeenLastCalledWith(0.1, 1000);
    node.update!({ settings: { near: 5, far: 500 } } as never, FRAME);
    expect(read).toHaveBeenLastCalledWith(5, 500);

    const v2 = fakeView();
    const n2 = simulatedController({}, fakeCtx().ctx, v2.view);
    await n2.init!({ dataset: datasets('a'), settings: { near: 10, far: 10000 } } as never);
    expect(v2.read).toHaveBeenLastCalledWith(10, 10000);
  });

  it('uses no camera and no worker', async () => {
    const getUserMedia = vi.fn();
    const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: { getUserMedia } }, configurable: true, writable: true });
    const worker = vi.fn(() => {
      throw new Error('no worker');
    });
    vi.stubGlobal('Worker', worker);
    try {
      const { view } = fakeView();
      const node = simulatedController({}, fakeCtx().ctx, view);
      await node.init!({ dataset: datasets('a'), video: undefined } as never);
      node.update!({} as never, FRAME);
      node.dispose!();
      expect(getUserMedia).not.toHaveBeenCalled();
      expect(worker).not.toHaveBeenCalled();
    } finally {
      if (had) Object.defineProperty(globalThis, 'navigator', had);
      else delete g.navigator;
    }
  });
});
