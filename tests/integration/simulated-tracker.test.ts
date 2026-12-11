/**
 * The jsartoolkitNFT simulated tracker (#217) against NftSession, on the real datasets.
 * Needs `npm run assets`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { NftSession } from '../../plugins/jsartoolkit-nft/nft-session';
import { letterbox } from '../../plugins/jsartoolkit-nft/nodes';
import jsartoolkitNftPlugin from '../../plugins/jsartoolkit-nft/index';
import { simulatedController } from '../../plugins/jsartoolkit-nft/simulated';
import { NODE_REGISTRY } from '../../src/runtime/registry';
import { createSceneView, sceneModeRegistry } from '../../src/runtime/scene-mode';
import type { RuntimeContext, TrackingResultValue } from '../../src/runtime/types';
import { CAMERA, KUVA, nodeTrackerFactory, PINBALL } from '../helpers/nft-node';

const haveAssets = existsSync(`${PINBALL}.iset`) && existsSync(`${KUVA}.iset`);
const BASE = 'http://localhost/';
const ctx = { nodeId: 'c1', baseUrl: BASE, log: () => {}, report: () => {}, studio: true, stage: {} } as unknown as RuntimeContext;
const sessions: NftSession[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(sessions.splice(0).map((s) => s.dispose()));
});

/** fetch() that reads the dataset files from disk: http://localhost/<repo path>. */
function serveFromDisk() {
  vi.stubGlobal('fetch', async (input: unknown) => {
    const path = decodeURIComponent(new URL(String(input)).pathname.slice(1));
    if (!existsSync(path)) return { ok: false, status: 404 };
    const bytes = readFileSync(path);
    return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
  });
}

const datasets = [
  { url: `${BASE}${PINBALL}`, name: 'pinball' },
  { url: `${BASE}${KUVA}`, name: 'kuva' },
];
const settingsOf = (planes: { near: number; far: number }) => ({ continuousDetection: true, detectionInterval: 0, logLevel: 3, ...planes });
const open = async (settings: { near: number; far: number } | null) => {
  const s = await NftSession.create(nodeTrackerFactory, {
    cameraUrl: CAMERA,
    datasetUrls: [PINBALL, KUVA],
    filter: null,
    settings: settings ? settingsOf(settings) : null,
    geometry: letterbox(320, 240),
  });
  sessions.push(s);
  return s;
};

describe.skipIf(!haveAssets)('the simulated jsartoolkitNFT controller', () => {
  it('reports the same marker sizes as NftSession, for pinball and kuva', async () => {
    serveFromDisk();
    const session = await open(null);
    const node = simulatedController({}, ctx, createSceneView());
    const out = (await node.init!({ dataset: datasets } as never)) as { markers: TrackingResultValue };
    expect(out.markers).toHaveLength(2);
    session.markers.forEach((real, i) => {
      const info = out.markers[i].info;
      expect(info.name).toBe(datasets[i].name);
      for (const key of ['id', 'width', 'height', 'dpi', 'widthMM', 'heightMM'] as const) expect(info[key]).toBe(real[key]);
    });
  });

  it.each([
    ['no settings', null],
    ['near 10, far 10000', { near: 10, far: 10000 }],
  ])('has the facade projection planes with %s', async (_label, planes) => {
    serveFromDisk();
    const session = await open(planes);
    const node = simulatedController({}, ctx, createSceneView());
    const inputs = { dataset: datasets, ...(planes ? { settings: settingsOf(planes) } : {}) };
    const init = (await node.init!(inputs as never)) as { projection: number[] };
    for (const i of [10, 11, 14, 15]) expect(init.projection[i]).toBeCloseTo(session.projection[i], 9);
    const out = node.update!(inputs as never, { time: 0, delta: 0 } as never) as unknown as { projection: number[] };
    for (const i of [10, 11, 14, 15]) expect(out.projection[i]).toBeCloseTo(session.projection[i], 9);
    expect(out.projection[11]).toBe(session.projection[11]);
    expect(out.projection[15]).toBe(session.projection[15]);
  });

  it('is what the scene-mode registry gives for the controller', async () => {
    serveFromDisk();
    const registry = sceneModeRegistry(NODE_REGISTRY, [jsartoolkitNftPlugin], createSceneView());
    const node = registry['jsartoolkitNFT.controller']({}, ctx);
    const out = (await node.init!({ dataset: datasets, video: undefined } as never)) as { markers: TrackingResultValue };
    expect(out.markers.map((m) => m.name)).toEqual(['pinball', 'kuva']);
  });
});
