// Renderer conformance in the browser (#129; #130 makes it the suite every common scene node adds to): tables of cases,
// each run on both real adapters through tests/e2e/harness/conformance-harness.ts. Pixel tolerances are stated per
// table; the report (docs/proposals/scene-nodes-equivalence.md) explains each and names the Chromium revision they were
// measured on (1248).
//
// - "conformance: SceneHandle" is the table of the adapters as the studio's nodes drive them: a new common scene node
//   or adapter method adds one entry there (tests/e2e/AGENTS.md, "Conformance cases").
// - "conformance: lights in the current adapters" also goes through the adapters (buildWithAdapter): it holds the three
//   light kinds on scene.mesh, with the values each engine renders (alike since #131). It also checks that an
//   adopted hemisphere is aimed on the frame its parent turns (#145; the directions: tests/unit/conformance/hemisphere.test.ts).
// - The other tables are the report's experiments, built with each engine's own classes for what the adapters do not
//   have yet; a Phase 4 issue that implements one moves its case to the SceneHandle table.
// - Node cases (no WebGL): tests/unit/conformance/. Animations keep their own table on both engines:
//   tests/e2e/animations.spec.ts. Light kinds outside the catalog: tests/unit/light-kind.test.ts.
import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';
import type { AdapterOp, Harness, LinesDesc, OpenOptions, SceneDesc, V3 } from './harness/conformance-harness';
import type { MaterialSpec, TextureSpec } from '../../src/core/material';
import type { LightSpec } from '../../src/core/light';
import type { EnvironmentSpec } from '../../src/core/environment';
import { customSpec, type GeometrySpec } from '../../src/core/geometry';
import { readMeshData, type MeshData } from '../../src/core/mesh-data';
import type { FogSpec } from '../../src/core/fog';
import { axesSegments, gridSegments, HELPER_DEFAULTS, outlineSegments, type LineSpec } from '../../src/core/helpers';
import { multiplyMatrices, nonZeroScale, transformMatrix, transformPoint } from '../../src/core/math';
import { babylonFog, babylonPbrPixel, threeFog, threePixel } from '../unit/conformance/fog-model';
import { AR_PROJECTION } from '../unit/conformance/ar-projection';

const ENGINES = ['three', 'babylon'] as const;
type Engine = (typeof ENGINES)[number];

/** "Same formula": per channel, in 8-bit sRGB (see the report). */
const SAME = 3;
/** "Same look": a translation that is not exact. */
const LOOK = 8;

let bundle = '';
test.beforeAll(async () => {
  const out = await build({
    entryPoints: [resolve('tests/e2e/harness/conformance-harness.ts')],
    bundle: true,
    format: 'iife',
    write: false,
    platform: 'browser',
    logLevel: 'silent',
  });
  bundle = out.outputFiles[0].text;
});

/**
 * exactSrgb: Babylon.js's useExactSrgbConversions forced on or off; left out, the adapter's own, which is on since #131
 * (the translation the report asked for). The report's experiments of the approximate encode force it off.
 * extra: the harness's other options (#219: `projection`, `fogTranslation`).
 */
async function open(page: Page, engine: Engine, size = 128, exactSrgb?: boolean, extra: Omit<OpenOptions, 'exactSrgb'> = {}) {
  await page.setContent('<!doctype html><title>conformance</title><body style="margin:0">');
  await page.addScriptTag({ content: bundle });
  await page.evaluate(
    async ([e, s, x, o]) => {
      const w = window as never as { H: Harness; openConformance(e: string, s: number, o: object): Promise<Harness> };
      w.H = await w.openConformance(e, s, { ...o, exactSrgb: x });
    },
    [engine, size, exactSrgb, extra] as const,
  );
}

/** Builds the scene, renders once, and returns the RGBA averages of the regions asked for. */
async function shoot(page: Page, desc: SceneDesc, regions: Record<string, [number, number, number, number]>): Promise<Record<string, number[]>> {
  return page.evaluate(
    async ([d, r]) => {
      const H = (window as never as { H: Harness }).H;
      await H.build(d);
      H.render();
      return Object.fromEntries(Object.entries(r).map(([k, [x, y, w, h]]) => [k, H.region(x, y, w, h)]));
    },
    [desc, regions] as const,
  );
}

/** Both engines' results, each from `run(engine)` in a fresh page; Babylon.js with exact sRGB (the adapter's own since #131). */
async function onBoth<T>(page: Page, size: number, run: (engine: Engine) => Promise<T>, exactSrgb = true, extra: Omit<OpenOptions, 'exactSrgb'> = {}): Promise<Record<Engine, T>> {
  const out = {} as Record<Engine, T>;
  for (const engine of ENGINES) {
    await open(page, engine, size, exactSrgb, extra);
    out[engine] = await run(engine);
  }
  return out;
}

const rgb = (v: number[]) => v.slice(0, 3);
const maxDiff = (a: number[], b: number[]) => Math.max(...a.slice(0, 3).map((v, i) => Math.abs(v - b[i])));
const toLinear = (c: number) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
/**
 * A glTF 2.0 JSON document (#153): a square of side 2 × `half` mm, one half-transparent PBR material (alphaMode BLEND), its
 * buffer a data: URI, so no binary asset. The square lies in glTF's XZ plane, facing glTF +Y, which the adapters turn
 * into marker +Z (Y_UP_TO_Z_UP): it faces the camera. Wound counter-clockwise seen from +Y.
 */
function transparentSquareGltf(half: number, baseColor: [number, number, number, number], roughness: number): object {
  const positions = new Float32Array([-half, 0, half, half, 0, half, half, 0, -half, -half, 0, -half]);
  const normals = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
  const indices = new Uint16Array([0, 1, 2, 0, 2, 3, 0, 0]); // two padding indices: 4-byte aligned, not read
  const bytes = Buffer.concat([Buffer.from(positions.buffer), Buffer.from(normals.buffer), Buffer.from(indices.buffer)]);
  return {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: baseColor, metallicFactor: 0, roughnessFactor: roughness }, alphaMode: 'BLEND' }],
    buffers: [{ byteLength: bytes.length, uri: `data:application/octet-stream;base64,${bytes.toString('base64')}` }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 48 },
      { buffer: 0, byteOffset: 48, byteLength: 48 },
      { buffer: 0, byteOffset: 96, byteLength: 12 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-half, 0, -half], max: [half, 0, half] },
      { bufferView: 1, componentType: 5126, count: 4, type: 'VEC3' },
      { bufferView: 2, componentType: 5123, count: 6, type: 'SCALAR' },
    ],
  };
}

/** The #153 scene: the square (30 mm half side, 80 mm away) under a directional light, an opaque box beside it. */
const GLTF_HIGHLIGHT_OPS: AdapterOp[] = [
  { op: 'createLight', id: 'sun', spec: { kind: 'directional', color: '#ffffff', intensity: 1 } },
  { op: 'addRoot', id: 'sun' },
  { op: 'loadModel', id: 'm', gltf: transparentSquareGltf(30, [0.75, 0.5, 0.25, 0.5], 0.3) },
  { op: 'setPosition', id: 'm', position: [0, 0, -80] },
  { op: 'addRoot', id: 'm' },
  { op: 'createPrimitive', id: 'b', spec: { shape: 'box', size: 20, color: '#808080' } },
  { op: 'setPosition', id: 'b', position: [50, 0, -80] },
  { op: 'addRoot', id: 'b' },
];

/**
 * The #155 scene: two half-transparent boxes, one in front of the other, overlapping at the centre, and an opaque box
 * above them (so a frame read is drawn). The harness's 90° view at 128 px shows 64 / d px per mm at d mm. The far box,
 * z −170..−110, shows its front face (110 mm away) at x 59..94 px, y 47..81; the near one, z −100..−60, at x 27..69,
 * y 43..85. Only their front faces are seen, and they do not intersect. Regions: `near` and `far` alone, `both`, and
 * the opaque `top` (x 55..73, y 18..37).
 */
const OVERLAP_OPS: AdapterOp[] = [
  { op: 'createPrimitive', id: 'far', spec: { shape: 'box', size: 60, color: '#808080' } },
  { op: 'setPosition', id: 'far', position: [21, 0, -140] },
  { op: 'addRoot', id: 'far' },
  { op: 'createPrimitive', id: 'near', spec: { shape: 'box', size: 40, color: '#808080' } },
  { op: 'setPosition', id: 'near', position: [-15, 0, -80] },
  { op: 'addRoot', id: 'near' },
  { op: 'setColor', id: 'far', color: [0.25, 0.5, 0.75, 0.5] },
  { op: 'setColor', id: 'near', color: [0.75, 0.5, 0.25, 0.5] },
  { op: 'createPrimitive', id: 'top', spec: { shape: 'box', size: 20, color: '#808080' } },
  { op: 'setPosition', id: 'top', position: [0, 40, -80] },
  { op: 'addRoot', id: 'top' },
];
const OVERLAP_REGIONS: Record<string, [number, number, number, number]> = { near: [34, 62, 4, 4], both: [62, 62, 4, 4], far: [84, 62, 4, 4], top: [62, 22, 4, 4] };

/** The clipping rule: a sample is only evidence if every channel lies in 30..225. */
const unclipped = (v: number[]) => v.slice(0, 3).every((c) => c >= 30 && c <= 225);

/** A plane filling the 90° view at 50 mm. */
const FILL = { shape: 'plane' as const, size: 120, position: [0, 0, -50] as [number, number, number] };
const CENTRE: [number, number, number, number] = [56, 56, 16, 16];

test.describe('conformance: calibration', () => {
  test('both renderers: state that decides colours, and a frame renders twice the same', async ({ page, browser }) => {
    const info: Record<string, unknown> = { browser: browser.version() };
    for (const engine of ENGINES) {
      await open(page, engine);
      info[engine] = await page.evaluate(async (d) => {
        const H = (window as never as { H: Harness }).H;
        await H.build(d);
        return { ...H.calibration(), repeatIdentical: H.repeatIdentical() };
      }, { size: 128, objects: [{ ...FILL, material: { kind: 'pbr', color: '#808080' } }], lights: [{ kind: 'directional', intensity: 1, direction: [0, -0.7071, -0.7071] }] } satisfies SceneDesc);
    }
    test.info().annotations.push({ type: 'calibration', description: JSON.stringify(info) });
    console.log('calibration', JSON.stringify(info));
    expect(browser.version()).toMatch(/^\d+\./);
    for (const engine of ENGINES) expect((info[engine] as { repeatIdentical: boolean }).repeatIdentical).toBe(true);
    const three = info.three as Record<string, unknown>;
    const babylon = info.babylon as Record<string, unknown>;
    expect(three.outputColorSpace).toBe('srgb');
    expect(three.toneMapping).toBe(0); // NoToneMapping
    expect(babylon.toneMappingEnabled).toBe(false);
    expect(babylon.exposure).toBe(1);
    expect(three.premultipliedAlpha).toBe(true);
    expect(three.toneMappingExposure).toBe(1);
    expect(three.clearAlpha).toBe(0);
    expect(babylon.premultipliedAlpha).toBe(true); // #144: its framebuffer holds colour × alpha, as Three.js's does
    expect(babylon.contrast).toBe(1);
    expect(babylon.clearColor).toEqual([0, 0, 0, 0]);
  });
});

test.describe('conformance: colour pipeline', () => {
  test('unlit: a hex colour comes out unchanged on both, when Babylon.js is given it in linear', async ({ page }) => {
    const r = await onBoth(page, 128, () =>
      shoot(page, { size: 128, objects: [{ ...FILL, material: { kind: 'basic', color: '#8040c0' } }], lights: [] }, { c: CENTRE }),
    );
    for (const engine of ENGINES) expect(maxDiff(r[engine].c, [128, 64, 192]), engine).toBeLessThanOrEqual(SAME);
  });

  test('unlit: the hex colour given to Babylon.js unconverted (Color3.FromHexString, as the adapter did before #131) comes out brighter', async ({ page }) => {
    await open(page, 'babylon', 128, false);
    const r = await shoot(page, { size: 128, objects: [{ ...FILL, material: { kind: 'basic', color: '#8040c0', rawHex: true } }], lights: [] }, { c: CENTRE });
    // Treated as linear and encoded to sRGB on output: 128 → 188, 64 → 137, 192 → 225.
    expect(maxDiff(r.c, [188, 137, 225])).toBeLessThanOrEqual(SAME);
  });

  test('emissive alone, no light: the same colour on both', async ({ page }) => {
    const r = await onBoth(page, 128, () =>
      shoot(page, { size: 128, objects: [{ ...FILL, material: { kind: 'pbr', color: '#000000', emissive: '#8040c0' } }], lights: [] }, { c: CENTRE }),
    );
    expect(maxDiff(r.three.c, [128, 64, 192])).toBeLessThanOrEqual(SAME);
    expect(maxDiff(r.babylon.c, r.three.c)).toBeLessThanOrEqual(SAME);
  });
});

test.describe('conformance: output encode', () => {
  test('Babylon.js encodes with pow(x, 1/2.2) unless useExactSrgbConversions is on; Three.js uses the sRGB curve', async ({ page }) => {
    const desc: SceneDesc = { size: 128, objects: [{ ...FILL, material: { kind: 'basic', color: '#303030' } }], lights: [] };
    const exact = await onBoth(page, 128, () => shoot(page, desc, { c: CENTRE }));
    await open(page, 'babylon', 128, false);
    const approx = await shoot(page, desc, { c: CENTRE });
    expect(maxDiff(exact.three.c, [48, 48, 48])).toBeLessThanOrEqual(1);
    expect(maxDiff(exact.babylon.c, exact.three.c)).toBeLessThanOrEqual(1);
    // pow(0.0296, 1/2.2) = 0.202 → 52: four levels brighter in the darks.
    expect(maxDiff(approx.c, [52, 52, 52])).toBeLessThanOrEqual(1);
  });
});

/** Directional light at 45° to a plane facing the camera; the plane diffuse only (no specular), so k is the diffuse's. */
const D45: [number, number, number] = [0, -0.7071068, -0.7071068];
const D60: [number, number, number] = [0, -0.8660254, -0.5];
const diffusePlane = (color: string, z = -50, size = 120) => ({ shape: 'plane' as const, size, position: [0, 0, z] as [number, number, number], material: { kind: 'pbr' as const, color, noSpecular: true } });

test.describe('conformance: lights (Babylon.js on PBRMaterial, exact sRGB)', () => {
  /** k: the factor on Babylon.js's intensity. Measured, then hard-coded: a refit would hide a change. */
  const K = { directional: 1, point: 1, spot: 1, hemisphere: 1 / Math.PI, ambient: 1 / Math.PI };
  const directionalCases: Array<{ name: string; desc: SceneDesc }> = [
    { name: 'grey, 45°, I 1', desc: { size: 128, objects: [diffusePlane('#808080')], lights: [{ kind: 'directional', intensity: 1, direction: D45 }] } },
    { name: 'grey, 45°, I 3', desc: { size: 128, objects: [diffusePlane('#808080')], lights: [{ kind: 'directional', intensity: 3, direction: D45 }] } },
    { name: 'grey, 60°, I 2', desc: { size: 128, objects: [diffusePlane('#808080')], lights: [{ kind: 'directional', intensity: 2, direction: D60 }] } },
    // Light #ff8040 at I 2 was rejected by the clipping rule (Three.js blue 16): this one keeps every channel in 30..225.
    { name: 'saturated albedo, coloured light, 45°, I 3', desc: { size: 128, objects: [diffusePlane('#40c080')], lights: [{ kind: 'directional', intensity: 3, direction: D45, color: '#ffc080' }] } },
    { name: 'white, 45°, I 1', desc: { size: 128, objects: [diffusePlane('#ffffff')], lights: [{ kind: 'directional', intensity: 1, direction: D45 }] } },
  ];
  for (const c of directionalCases) {
    test(`directional, k = 1: ${c.name}`, async ({ page }) => {
      const r = await onBoth(page, 128, () => shoot(page, { ...c.desc, babylonLightScale: K.directional }, { c: CENTRE, corner: [8, 8, 8, 8] }));
      for (const at of ['c', 'corner']) {
        expect(unclipped(r.three[at]), `three ${at} ${r.three[at]}`).toBe(true);
        expect(maxDiff(r.babylon[at], r.three[at]), `${at}: ${rgb(r.three[at])} / ${rgb(r.babylon[at])}`).toBeLessThanOrEqual(SAME);
      }
    });
  }

  test('directional: the interval of k the tolerance allows, and controls at 1.1 and at 0.4 (BABYLON_INTENSITY) that must fail', async ({ page }) => {
    const desc: SceneDesc = { size: 128, objects: [diffusePlane('#808080')], lights: [{ kind: 'directional', intensity: 3, direction: D45 }] };
    const at = (k: number) => onBoth(page, 128, () => shoot(page, { ...desc, babylonLightScale: k }, { c: CENTRE }));
    const one = await at(1);
    const t = one.three.c[0];
    const b = toLinear(one.babylon.c[0]);
    // Babylon's linear output is proportional to k here (one light, no ambient): k such that encode(k·b) stays within t ± SAME.
    const interval = [toLinear(t - SAME) / b, toLinear(t + SAME) / b];
    test.info().annotations.push({ type: 'k interval (directional)', description: interval.map((v) => v.toFixed(3)).join('–') });
    console.log('k interval (directional)', interval.map((v) => v.toFixed(3)).join('–'));
    expect(interval[0]).toBeLessThan(1);
    expect(interval[1]).toBeGreaterThan(1);
    expect(interval[1]).toBeLessThan(1.1);
    for (const k of [1.1, 0.4]) {
      const control = await at(k);
      expect(maxDiff(control.babylon.c, control.three.c), `k ${k}`).toBeGreaterThan(SAME);
    }
  });

  test('hemisphere, k = 1/π: Babylon.js PBR does not divide a hemispheric light by π', async ({ page }) => {
    const desc: SceneDesc = { size: 128, objects: [diffusePlane('#808080')], lights: [{ kind: 'hemisphere', intensity: 2, direction: [0, 1, 0], ground: '#000000' }] };
    const r = await onBoth(page, 128, () => shoot(page, { ...desc, babylonLightScale: K.hemisphere }, { c: CENTRE }));
    expect(unclipped(r.three.c)).toBe(true);
    expect(maxDiff(r.babylon.c, r.three.c)).toBeLessThanOrEqual(SAME);
    const control = await onBoth(page, 128, () => shoot(page, { ...desc, babylonLightScale: 1 }, { c: CENTRE }));
    expect(maxDiff(control.babylon.c, control.three.c)).toBeGreaterThan(SAME);
  });

  test('ambient (a hemispheric light with the same sky and ground), k = 1/π', async ({ page }) => {
    const desc: SceneDesc = { size: 128, objects: [diffusePlane('#808080')], lights: [{ kind: 'ambient', intensity: 1 }], babylonLightScale: K.ambient };
    const r = await onBoth(page, 128, () => shoot(page, desc, { c: CENTRE }));
    expect(unclipped(r.three.c)).toBe(true);
    expect(maxDiff(r.babylon.c, r.three.c)).toBeLessThanOrEqual(SAME);
  });

  test('hemisphere facing the sky, k = 1/pi: the same; and PBRMaterial adds a specular term unless the light specular is black', async ({ page }) => {
    // Sky towards the camera, a dielectric at roughness 0.3 with its specular on.
    const desc = (specularBlack: boolean): SceneDesc => ({
      size: 128,
      objects: [{ ...diffusePlane('#808080'), material: { kind: 'pbr', color: '#808080', metalness: 0, roughness: 0.3 } }],
      lights: [{ kind: 'hemisphere', intensity: 2, direction: [0, 0, 1], ground: '#000000', specularBlack }],
      babylonLightScale: K.hemisphere,
    });
    const black = await onBoth(page, 128, () => shoot(page, desc(true), { c: CENTRE }));
    expect(unclipped(black.three.c)).toBe(true);
    expect(maxDiff(black.babylon.c, black.three.c)).toBeLessThanOrEqual(SAME);
    await open(page, 'babylon', 128, true);
    const white = await shoot(page, desc(false), { c: CENTRE });
    console.log('pbr hemisphere specular', rgb(black.three.c), rgb(black.babylon.c), rgb(white.c));
    expect(maxDiff(white.c, black.three.c)).toBeGreaterThan(LOOK); // measured 145 against 102
  });

  test('hemisphere, the ground colour alone (sky turned away), #444444 as sRGB on both, k = 1/pi', async ({ page }) => {
    const desc: SceneDesc = { size: 128, objects: [diffusePlane('#ffffff')], lights: [{ kind: 'hemisphere', intensity: 2, direction: [0, 0, -1], color: '#000000', ground: '#444444', specularBlack: true }], babylonLightScale: K.hemisphere };
    const r = await onBoth(page, 128, () => shoot(page, desc, { c: CENTRE }));
    console.log('pbr ground', rgb(r.three.c), rgb(r.babylon.c));
    expect(unclipped(r.three.c)).toBe(true);
    expect(maxDiff(r.babylon.c, r.three.c)).toBeLessThanOrEqual(SAME);
  });

  // A plane at d mm, a point light at the origin with intensity 2·d² (candela, mm): the same irradiance at the centre.
  for (const d of [20, 100, 500, 1000]) {
    test(`point, inverse square in mm, k = 1: plane at ${d} mm`, async ({ page }) => {
      const desc: SceneDesc = { size: 128, objects: [diffusePlane('#808080', -d, 3 * d)], lights: [{ kind: 'point', intensity: 2 * d * d, position: [0, 0, 0] }] };
      const r = await onBoth(page, 128, () => shoot(page, desc, { c: CENTRE }));
      expect(unclipped(r.three.c)).toBe(true);
      expect(maxDiff(r.babylon.c, r.three.c)).toBeLessThanOrEqual(SAME);
    });
  }

  // Three.js distance windows the light by (1 − (d/distance)⁴)²: Babylon.js's glTF falloff with range does the same.
  for (const d of [100, 200, 280, 300]) {
    test(`point, Three.js distance 300 = Babylon.js range 300 with the glTF falloff: plane at ${d} mm`, async ({ page }) => {
      const desc: SceneDesc = { size: 128, objects: [diffusePlane('#808080', -d, 3 * d)], lights: [{ kind: 'point', intensity: 2 * d * d, position: [0, 0, 0], distance: 300, falloff: 'gltf' }] };
      const r = await onBoth(page, 128, () => shoot(page, desc, { c: CENTRE }));
      expect(maxDiff(r.babylon.c, r.three.c)).toBeLessThanOrEqual(SAME);
    });
  }

  test('point: the physical falloff (Babylon.js default) ignores range', async ({ page }) => {
    await open(page, 'babylon', 128, true);
    const desc: SceneDesc = { size: 128, objects: [diffusePlane('#808080', -280, 840)], lights: [{ kind: 'point', intensity: 2 * 280 * 280, position: [0, 0, 0], distance: 300 }] };
    const r = await shoot(page, desc, { c: CENTRE });
    expect(r.c[0]).toBeGreaterThan(90); // Three.js's distance gives 22 here (the glTF-falloff cases above)
  });

  test('point: decay other than 2 is Three.js only (Babylon.js has no decay exponent)', async ({ page }) => {
    const desc: SceneDesc = { size: 128, objects: [diffusePlane('#808080', -100, 300)], lights: [{ kind: 'point', intensity: 200, position: [0, 0, 0], decay: 1 }] };
    const r = await onBoth(page, 128, () => shoot(page, desc, { c: CENTRE }));
    expect(unclipped(r.three.c)).toBe(true);
    expect(r.babylon.c[3]).toBe(255); // the plane is drawn
    expect(r.babylon.c[0]).toBeLessThan(10); // inverse square regardless
    // Control: decay 2 at the same distance agrees, so the dark plane is the decay, not a failed draw.
    const control = await onBoth(page, 128, () => shoot(page, { ...desc, lights: [{ kind: 'point', intensity: 2 * 100 * 100, position: [0, 0, 0] }] }, { c: CENTRE }));
    expect(maxDiff(control.babylon.c, control.three.c)).toBeLessThanOrEqual(SAME);
  });

  // A spot at the origin onto a plane at 100 mm, half-angle 20°: the lit disc's radius is 36 mm, ±47 px of 256.
  async function spotRow(page: Page, engine: Engine, extra: object): Promise<number[]> {
    await open(page, engine, 256, true);
    const desc: SceneDesc = { size: 256, objects: [diffusePlane('#808080', -100, 300)], lights: [{ kind: 'spot', intensity: 2 * 100 * 100, position: [0, 0, 0], angle: 20, ...extra }] };
    return page.evaluate(async (d) => {
      const H = (window as never as { H: Harness }).H;
      await H.build(d);
      H.render();
      return H.row(128);
    }, desc);
  }
  const edges = (row: number[]) => {
    const lit = row.map((v) => v > 6);
    return [lit.indexOf(true), lit.lastIndexOf(true)];
  };

  test('spot, hard cone: Babylon.js angle = 2 × Three.js angle, glTF falloff, innerAngle = angle; same edges within ±2 px', async ({ page }) => {
    const three = await spotRow(page, 'three', { penumbra: 0 });
    const babylon = await spotRow(page, 'babylon', { penumbra: 0, falloff: 'gltf', innerAngle: 40, exponent: 0 });
    const [t0, t1] = edges(three);
    const [b0, b1] = edges(babylon);
    expect(t1 - t0).toBeGreaterThan(80);
    expect(Math.abs(b0 - t0)).toBeLessThanOrEqual(2);
    expect(Math.abs(b1 - t1)).toBeLessThanOrEqual(2);
    expect(maxDiff([babylon[128]], [three[128]])).toBeLessThanOrEqual(SAME);
  });

  test('spot, penumbra 0.5 (innerAngle = 2 × angle × (1 − penumbra)): same outer edge, not the same profile', async ({ page }) => {
    const three = await spotRow(page, 'three', { penumbra: 0.5 });
    const babylon = await spotRow(page, 'babylon', { penumbra: 0.5, falloff: 'gltf', innerAngle: 20, exponent: 0 });
    const [t0, t1] = edges(three);
    const [b0, b1] = edges(babylon);
    expect(Math.abs(b0 - t0)).toBeLessThanOrEqual(2);
    expect(Math.abs(b1 - t1)).toBeLessThanOrEqual(2);
    // Three.js: smoothstep between the cosines; Babylon.js glTF: a squared linear ramp. The largest difference across the penumbra:
    const worst = Math.max(...three.map((v, i) => Math.abs(v - babylon[i])));
    test.info().annotations.push({ type: 'spot penumbra residual', description: String(worst) });
    console.log('spot penumbra residual', worst);
    expect(worst).toBeGreaterThan(LOOK);
  });
});

test.describe('conformance: lights in the current adapters (scene.light on scene.mesh)', () => {
  // Three.js MeshStandardMaterial; Babylon.js PBRMaterial with the report's light mapping since #131 (k = 1, 1/π for
  // hemisphere and ambient; colours in linear; exact sRGB; a hemispheric light's specular black). Before #131 it was
  // StandardMaterial with every light x 0.4, and these values differed (Babylon.js 20, 51, 56). Red channel of a #808080
  // box whose front face looks at the camera (+Z). Both adapters point a hemisphere's sky along +Z, so with the sky
  // black and the box facing it, the ground weighs nothing: a specular term on Babylon.js's hemispheric light, which
  // Three.js's HemisphereLight does not have, would show there.
  const RX180 = [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1];
  const cases = {
    hemisphereSpecular: { lights: [{ kind: 'hemisphere', color: '#000000', intensity: 1 }] },
    ambient: { lights: [{ kind: 'ambient', color: '#ffffff', intensity: 1 }] },
    directional: { lights: [{ kind: 'directional', color: '#ffffff', intensity: 1 }] },
    // The hemisphere under a group turned 180 degrees about X: the adapters re-orient an adopted hemisphere from its
    // parent, so the sky points away and the front face sees only the ground (0x444444 on both, in linear).
    groundOnly: { lights: [{ kind: 'hemisphere', color: '#000000', intensity: 1 }], lightsMatrix: RX180 },
  };
  // groundOnly is read on the second frame; the first frame after the hemisphere is adopted, and the frame right after
  // its parent turns, are checked below (#145).
  type Name = keyof typeof cases;
  const pinned: Record<Name, { three: number; babylon: number }> = {
    hemisphereSpecular: { three: 0, babylon: 0 },
    ambient: { three: 74, babylon: 73 },
    directional: { three: 72, babylon: 72 },
    groundOnly: { three: 13, babylon: 12 },
  };
  const measure = (page: Page, extra: object = {}, frames = 2) =>
    onBoth(
      page,
      128,
      () =>
        page.evaluate(
          async ([all, x, n]) => {
            const H = (window as never as { H: Harness }).H;
            const out: Record<string, number> = {};
            for (const [name, c] of Object.entries(all)) {
              await H.buildWithAdapter({ size: 40, color: '#808080', position: [0, 0, -60], ...(c as object), ...(x as object) } as never);
              for (let i = 0; i < n; i++) H.render();
              out[name] = Math.round(H.region(60, 60, 8, 8)[0]);
            }
            return out;
          },
          [cases, extra, frames] as const,
        ),
    );

  test('pinned: what each adapter renders', async ({ page }) => {
    const r = await measure(page);
    console.log('lights', JSON.stringify(r));
    for (const name of Object.keys(pinned) as Name[]) {
      expect(Math.abs(r.three[name] - pinned[name].three), `three ${name} ${r.three[name]}`).toBeLessThanOrEqual(1);
      expect(Math.abs(r.babylon[name] - pinned[name].babylon), `babylon ${name} ${r.babylon[name]}`).toBeLessThanOrEqual(1);
    }
  });

  test("the Babylon.js adapter's hemispheric light has no specular: forcing it black changes nothing (#131)", async ({ page }) => {
    const r = await measure(page);
    const black = await measure(page, { babylonSpecularBlack: true });
    // babylonSpecularBlack blacks out every light's specular: the directional light keeps its own on both engines.
    for (const name of ['hemisphereSpecular', 'ambient', 'groundOnly'] as const) expect(Math.abs(black.babylon[name] - r.babylon[name]), name).toBeLessThanOrEqual(1);
  });

  test('the ground colour alone: the two adapters agree', async ({ page }) => {
    const r = await measure(page);
    expect(Math.abs(r.babylon.groundOnly - r.three.groundOnly)).toBeLessThanOrEqual(SAME);
  });

  test('pinned: the first frame after a hemisphere is adopted, the ground already on both', async ({ page }) => {
    const r = await measure(page, {}, 1);
    expect(Math.abs(r.three.groundOnly - pinned.groundOnly.three), `three ${r.three.groundOnly}`).toBeLessThanOrEqual(1);
    expect(Math.abs(r.babylon.groundOnly - pinned.groundOnly.babylon), `babylon ${r.babylon.groundOnly}`).toBeLessThanOrEqual(1);
  });

  // #145: the Three.js adapter recomputes the world matrices before it aims the adopted hemispheres.
  test('the Three.js adapter re-orients an adopted hemisphere on its first frame (#145)', async ({ page }) => {
    const r = await measure(page, {}, 1);
    expect(Math.abs(r.babylon.groundOnly - r.three.groundOnly)).toBeLessThanOrEqual(SAME);
  });

  // The parent's matrix changes between two frames; the frame right after is read with one render. Direct: the hemisphere's
  // own group turns. Nested: an anchor turns, the group inside it does not.
  const afterChange = (page: Page, nested: boolean) =>
    onBoth(page, 128, () => page.evaluate((n) => (window as never as { H: Harness }).H.hemisphereAfterChange(n), nested));

  for (const nested of [false, true]) {
    const shape = nested ? 'a group inside an anchor that turns' : 'its own group that turns';
    test(`pinned: a hemisphere in ${shape}, the frame after the change`, async ({ page }) => {
      const r = await afterChange(page, nested);
      console.log('hemisphere after change', nested ? 'nested' : 'direct', JSON.stringify(r));
      for (const engine of ENGINES) {
        expect(r[engine].settled, `${engine} settled`).toBe(0); // sky towards the box: no ground
        expect(r[engine].secondFrame, `${engine} second frame`).toBeGreaterThan(8); // turned: the ground shows
      }
      for (const engine of ENGINES)
        expect(Math.abs(r[engine].afterChange - r[engine].secondFrame), `${engine} on the frame itself`).toBeLessThanOrEqual(1);
    });

    test(`the Three.js adapter re-orients a hemisphere in ${shape} on the frame of the change (#145)`, async ({ page }) => {
      const r = await afterChange(page, nested);
      expect(Math.abs(r.three.afterChange - r.babylon.afterChange)).toBeLessThanOrEqual(SAME);
    });
  }

  for (const name of ['hemisphereSpecular', 'ambient', 'directional', 'groundOnly'] as const) {
    test(`${name} renders alike on both adapters (#131)`, async ({ page }) => {
      const r = await measure(page);
      expect(Math.abs(r.babylon[name] - r.three[name])).toBeLessThanOrEqual(SAME);
    });
  }
});

test.describe('conformance: SceneHandle (the adapters as the studio drives them)', () => {
  // One entry per behaviour: an ordered list of SceneHandle calls (AdapterOp), the regions to read, and the rules both
  // engines must meet. Run on the adapters as they are, as the studio renders (Babylon.js with exact sRGB since #131).
  // 128 px, the harness's 90° projection: a point (x, y, z) shows at pixel
  // 64 + 64·x/−z, 64 − 64·y/−z.
  //
  // A rule reads the frame after the last operation, or, with `frame`, the frame a `render` operation captured under
  // that name (`{ op: 'render', capture: 'hidden' }`), so a case can check a state it later leaves.
  //
  // A difference the adapters have today is `known`: its rules become a test marked test.fail with the issue that fixes
  // it, and a passing test pins what each engine renders, so the failing one fails for that reason and no other.
  //
  // The scene has no default lights: an unlit primitive is black on both engines, so a `same` rule on it compares
  // coverage (alpha) only; the cases with a light compare the lit colour (#131).

  type Region = [number, number, number, number];
  type Rule = (
    /** Per engine: alpha ≥ 250 (something drawn) or ≤ 2 (nothing). A frame with `empty` needs a `drawn` (checked). */
    | { region: string; is: 'drawn' | 'empty' }
    /** Per engine: alpha within SAME of `value`. */
    | { region: string; is: 'alpha'; value: number }
    /** Across engines: RGBA within SAME. */
    | { region: string; is: 'same' }
    /** Across engines: alpha within SAME. */
    | { region: string; is: 'sameAlpha' }
    /**
     * Across engines: every transition along the row between lit (alpha > 128) and unlit, the same number on both and
     * each within EDGE px; something drawn on both. A hole is two transitions, so a filled shape with the same outline
     * fails.
     */
    | { row: number; is: 'edges'; /** #134: a colour channel (0–2) instead of alpha, lit above `threshold` (128). */ channel?: number; threshold?: number }
    /** Per engine: the object's world bounds, within the report's 1e-4 mm. */
    | { bounds: string; min: V3; max: V3 }
    /** Per engine: RGBA within SAME of another region of the same frame (a live change against a fresh object, #133). */
    | { region: string; is: 'matches'; other: string }
    /**
     * #135: across engines, each colour channel within LOOK, where the report measured a residual (the environment):
     * only channels Three.js renders in 30..225 count (the report's clipping rule), and at least one must.
     */
    | { region: string; is: 'look' }
    /** #135, a control: per engine, the region differs by more than LOOK from the same region in frame `from`. */
    | { region: string; is: 'changed'; from: string; /** #195: only this engine; both when omitted. */ engine?: Engine }
    /** #219: per engine, RGBA within SAME of the same region in frame `from` (fog that must not reach an object). */
    | { region: string; is: 'unchanged'; from: string }
    /** #220: per engine, RGB within SAME of `value` (a value pinned in the test: vertex colours read as linear). */
    | { region: string; is: 'rgb'; value: number[] }
  ) & {
    /** The frame the rule reads: a `render` operation's `capture`; the final frame when omitted. */
    frame?: string;
  };
  interface Case {
    name: string;
    ops: AdapterOp[];
    /** #219: the projection every render uses (column-major); the harness's 90° PROJECTION when omitted. */
    projection?: readonly number[];
    regions?: Record<string, Region>;
    rules: Rule[];
    known?: {
      issue: string;
      why: string;
      /** The rules that fail today; the others stay in the passing test. */
      rules: Rule[];
      /** RGBA each engine renders today, per region, within 1 level. */
      pinned: Record<Engine, Record<string, number[]>>;
    };
  }
  /** The report's ±2 px at 256 px for an edge (the spot cone), at this suite's 128 px. */
  const EDGE = 1;
  const GEOMETRY = 1e-4;

  const box = (id: string, size: number, at: V3, color = '#808080'): AdapterOp[] => [
    { op: 'createPrimitive', id, spec: { shape: 'box', size, color } },
    { op: 'setPosition', id, position: at },
  ];
  /** Rotated 90° about Z, translated 80 mm down −Z (column-major). */
  const RZ90_AT_80 = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, -80, 1];

  // #133: materials and textures. The 90° view at 128 px shows 64 / d px per mm at d mm: a 100 mm plane 50 mm away
  // fills the frame; two 40 mm planes at x ±25 show at x 6..57 and 70..121 (regions L and R).
  /** A material spec: an unlit white by default, so a case states what it changes. */
  const mat = (over: Partial<MaterialSpec> = {}): MaterialSpec => ({ color: [1, 1, 1], metalness: 0, roughness: 1, emissive: [0, 0, 0], emissiveIntensity: 1, opacity: 1, side: 'front', unlit: true, ...over });
  const tex = (wrap: TextureSpec['wrap'] = 'repeat', repeat = 1): TextureSpec => ({ wrap, repeatU: repeat, repeatV: repeat });
  /** Rotated about X by `deg`, then moved to `at` (column-major). */
  const rotX = (deg: number, at: V3) => {
    const a = (deg * Math.PI) / 180;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    return [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, at[0], at[1], at[2], 1];
  };
  /** A plane mesh `id` of `width` × `depth` mm at `at` (or placed by a matrix), drawn with material `material`. */
  const plane = (id: string, width: number, depth: number, at: V3 | number[], material: string): AdapterOp[] => [
    { op: 'createGeometry', id: `${id}_g`, spec: { shape: 'plane', width, depth } },
    { op: 'createMesh', id, geometry: `${id}_g` },
    at.length === 3 ? { op: 'setPosition', id, position: at as V3 } : { op: 'setMatrix', id, matrix: at as number[] },
    { op: 'addRoot', id },
    { op: 'setMeshMaterial', mesh: id, material },
  ];
  const SUN: AdapterOp[] = [{ op: 'createLight', id: 'sun', spec: { kind: 'directional', color: '#ffffff', intensity: 1 } }, { op: 'addRoot', id: 'sun' }];

  // #134: lights and shadows. A lit grey material; a shadow catcher 300 mm square, 200 mm away, at opacity 0.8 (so a
  // shadow's alpha, 204, is past the edges rule's 128); a 50 mm cube standing on it to the right of the centre
  // (x 15..65 mm). A light from the right at 45° throws the cube's shadow to its left, on the catcher: x −35..15 mm, at
  // 0.32 px per mm there px 53..69 (region S); the cube's front face is px 70..92 (C); far left, no shadow (O).
  const LIT_OPS: AdapterOp[] = [{ op: 'createMaterial', id: 'lit', spec: mat({ unlit: false, color: [0.7, 0.7, 0.7] }) }];
  const lightOps = (spec: LightSpec, id = 'l'): AdapterOp[] => [{ op: 'createLight', id, spec }, { op: 'addRoot', id }];
  const meshOps = (id: string, shape: GeometrySpec, at: V3, cast = false, receive = false, material = 'lit'): AdapterOp[] => [
    { op: 'createGeometry', id: `${id}_g`, spec: shape },
    { op: 'createMesh', id, geometry: `${id}_g` },
    { op: 'setPosition', id, position: at },
    { op: 'addRoot', id },
    { op: 'setMeshMaterial', mesh: id, material },
    { op: 'setShadowCasting', id, cast, receive },
  ];
  const catcherOps = (opacity = 0.8, size = 300): AdapterOp[] => [
    { op: 'createShadowCatcher', id: 'c', spec: { width: size, depth: size, opacity } },
    { op: 'setPosition', id: 'c', position: [0, 0, -200] },
    { op: 'addRoot', id: 'c' },
  ];
  const STANDING_CUBE = meshOps('cube', { shape: 'box', width: 50, depth: 50, height: 50 }, [40, 0, -175], true);
  const SIDE_SUN: LightSpec = { kind: 'directional', color: '#ffffff', intensity: 2, position: [300, 0, 100], target: [0, 0, -200], castShadow: true };
  const SIDE_SPOT: LightSpec = { kind: 'spot', color: '#ffffff', intensity: 0.5, position: [150, 0, -50], target: [0, 0, -200], angle: 40, castShadow: true };
  const SHADOW_REGIONS: Record<string, Region> = { S: [56, 62, 8, 4], C: [78, 62, 4, 4], O: [20, 62, 4, 4] };
  const shadowRules = (alpha = 204): Rule[] => [
    { region: 'C', is: 'drawn' },
    { region: 'O', is: 'empty' },
    { region: 'S', is: 'alpha', value: alpha },
    { region: 'S', is: 'same' },
    { region: 'C', is: 'same' },
    { row: 64, is: 'edges' },
    { row: 60, is: 'edges' },
  ];
  /** The whole frame in a grid of 4 px regions, 8 × 8: g<i>_<j> at x 6 + 16 i, y 6 + 16 j. */
  const GRID: Record<string, Region> = Object.fromEntries([...Array(64)].map((_, k) => [`g${k % 8}_${(k / 8) | 0}`, [6 + 16 * (k % 8), 6 + 16 * ((k / 8) | 0), 4, 4] as Region]));
  const sameEverywhere = (regions: Record<string, Region>): Rule[] => Object.keys(regions).map((region) => ({ region, is: 'same' }));
  /** Two 40 mm planes side by side: L made with one setup and changed live to another, R made with that other (#133). */
  const LIVE_REGIONS: Record<string, Region> = { L: [28, 60, 8, 8], R: [92, 60, 8, 8] };
  const liveRules = (drawn = true): Rule[] => [
    ...(drawn ? [{ region: 'L', is: 'drawn' } as Rule, { region: 'R', is: 'drawn' } as Rule] : []),
    { region: 'L', is: 'matches', other: 'R' },
    { region: 'L', is: 'same' },
  ];

  // #135: a sphere 80 mm across, 70 mm away, lit by the environment only. Mirror (metalness 1, roughness 0.05): what it
  // reflects to its left and right is the room beside the viewer, so the four longitude bands show there. Rough white
  // (metalness 0, roughness 1): the diffuse light, by latitude. The report's regions and tolerance (look).
  const ENV_REGIONS: Record<string, Region> = { left: [36, 64, 4, 4], right: [88, 64, 4, 4], top: [62, 36, 4, 4], bottom: [62, 90, 4, 4] };
  const envSphere = (metalness: number, roughness: number, grey = 1): AdapterOp[] => [
    { op: 'createMaterial', id: 'env_m', spec: mat({ unlit: false, metalness, roughness, color: [grey, grey, grey] }) },
    ...meshOps('ball', { shape: 'sphere', radius: 40, detail: 64 }, [0, 0, -70], false, false, 'env_m'),
  ];
  const ENV = (over: Partial<EnvironmentSpec> = {}): EnvironmentSpec => ({ source: 'hdr', intensity: 1, rotation: 0, ...over });
  const drawnEverywhere = (frame?: string): Rule[] => Object.keys(ENV_REGIONS).map((region) => ({ region, is: 'drawn', ...(frame ? { frame } : {}) }));
  /** A marker anchor whose +Z is the view's +Y (turned -90 deg about X): the environment under it stands as in camera space. */
  const UPRIGHT = rotX(-90, [0, 0, -300]);
  /** The same anchor turned a further quarter turn about the marker's +Z. */
  const UPRIGHT_TURNED = (() => {
    const z = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; // 90 deg about +Z
    const out = new Array<number>(16).fill(0);
    for (let col = 0; col < 4; col++) for (let row = 0; row < 4; row++) for (let k = 0; k < 4; k++) out[col * 4 + row] += UPRIGHT[k * 4 + row] * z[col * 4 + k];
    return out;
  })();

  // #136: groups. A group's matrix as scene.group sets it (transformMatrix, the mesh's), and the world bounds of a box
  // centred at `at` in it: its eight corners through the composed matrix.
  const T = (position: V3, rotation: V3 = [0, 0, 0], scale: V3 = [1, 1, 1]) => transformMatrix({ position, rotation, scale });
  const boundsUnder = (world: number[], at: V3, size: number): { min: V3; max: V3 } => {
    const h = size / 2;
    const corners = [-h, h].flatMap((x) => [-h, h].flatMap((y) => [-h, h].map((z) => transformPoint(world, [at[0] + x, at[1] + y, at[2] + z]))));
    return {
      min: [0, 1, 2].map((i) => Math.min(...corners.map((c) => c[i]))) as V3,
      max: [0, 1, 2].map((i) => Math.max(...corners.map((c) => c[i]))) as V3,
    };
  };
  const MOVED_TURNED_SCALED = T([10, -5, -100], [20, 30, 40], [1.5, -0.75, 1]); // one axis mirrored
  const OUTER = T([0, 0, -120], [0, 0, 30], [2, 2, 2]);
  const INNER = T([10, 0, 0], [0, 45, 0], [1, 0.5, 1]);
  /** A floor 600 mm square, 200 mm away, of the lit grey: what a light in a group lights. */
  const FLOOR = meshOps('floor', { shape: 'plane', width: 600, depth: 600 }, [0, 0, -200]);
  /** A group `id` at the root, with `matrix`. */
  const groupOps = (id: string, matrix: number[], parent?: string): AdapterOp[] => [
    { op: 'createGroup', id },
    { op: 'setMatrix', id, matrix },
    parent ? { op: 'addChild', parent, child: id } : { op: 'addRoot', id },
  ];

  /**
   * #216: the group `g` the helpers' lines hang from, at (0.5, 0.5, −64): 1 px per mm there, and a line through the
   * group's origin lies on a pixel centre (column 64, row 63).
   */
  const HELPER_GROUP: AdapterOp[] = [
    { op: 'createGroup', id: 'g' },
    { op: 'setPosition', id: 'g', position: [0.5, 0.5, -64] },
    { op: 'addRoot', id: 'g' },
  ];
  /** A lines object `id` under `g`. */
  const linesOps = (id: string, segments: LineSpec['segments'], color: string): AdapterOp[] => [
    { op: 'createLines', id, spec: { segments, color } },
    { op: 'addChild', parent: 'g', child: id },
  ];
  /** The three axes, one lines object each (a lines object has one colour), in the helpers' axis colours. */
  const axesOps = (length: number): AdapterOp[] => {
    const a = axesSegments(length);
    return (['x', 'y', 'z'] as const).flatMap((k) => linesOps(`axis_${k}`, [a[k]], HELPER_DEFAULTS.axes[k]));
  };

  /** #137: the centre of a 40 mm plane 80 mm away (px 48..79), and a corner of the canvas it leaves empty. */
  const TONE_REGIONS: Record<string, Region> = { centre: [60, 60, 8, 8], corner: [4, 4, 8, 8] };

  // #219: fog through SceneHandle.setFog, tone mapping off. Babylon.js's fog is translated by the adapter's StudioFog
  // plugin (src/runtime/renderers/babylon-fog.ts), so the same FogSpec is `same` on both engines; what it gives without
  // the plugin is the "not equivalent" describes' (#215), and the probe below. An unlit plane of side 3d at d mm fills
  // the 90° view; each case captures the frame before the fog, so `changed` shows the fog was drawn at all. The amounts
  // stay mid-range where a case compares the mix (dense fog saturates to the fog colour on both, whatever the mix).
  const fogLinear = (color: string, start: number, end: number): FogSpec => ({ mode: 'linear', color, start, end, density: 0.002 });
  const fogExp2 = (color: string, density: number): FogSpec => ({ mode: 'exp2', color, start: 100, end: 1000, density });
  const WHITE_LINEAR_SPEC = fogLinear('#ffffff', 100, 1000);
  const WHITE_EXP2_SPEC = fogExp2('#ffffff', 0.002);
  const COLOURED_FOG_SPEC = fogLinear('#3060c0', 100, 1000);
  /** #808080 as the graph carries it (sRGB 0–1). */
  const GREY_808080: [number, number, number] = [128 / 255, 128 / 255, 128 / 255];
  const FOG_C: Region = [62, 62, 4, 4];
  /** #215's off-axis regions, under the AR projection: the centre, the right edge, the top-right corner. */
  const FOG_OFF_AXIS: Record<string, Region> = { c: FOG_C, edge: [122, 62, 4, 4], corner: [122, 2, 4, 4] };
  /** An unlit plane `fp` of side 3d at d mm, in material `fm` (colour, opacity). */
  const fogPlane = (d: number, color: [number, number, number], opacity = 1): AdapterOp[] => [
    { op: 'createMaterial', id: 'fm', spec: mat({ color, opacity }) },
    ...plane('fp', 3 * d, 3 * d, [0, 0, -d], 'fm'),
  ];
  /** The fogged plane's rules on `regions`: drawn and `same` before and in the fog, and `changed` by it. */
  const fogRules = (regions: string[]): Rule[] =>
    regions.flatMap((region): Rule[] => [
      { frame: 'nofog', region, is: 'drawn' },
      { frame: 'nofog', region, is: 'same' },
      { region, is: 'drawn' },
      { region, is: 'same' },
      { region, is: 'changed', from: 'nofog' },
    ]);
  /** The ops of a fog case: its scene, the frame without fog, then the fog. */
  const fogged = (scene: AdapterOp[], spec: FogSpec): AdapterOp[] => [...scene, { op: 'render', capture: 'nofog' }, { op: 'setFog', spec }];

  // #220: custom geometry (geometry.custom's spec) through the adapters' createGeometry and setGeometry, never the
  // harness's own VertexData ("conformance: custom geometry shown"). Each spec is a meshData value read by the core, as
  // the node reads it (readMeshData, then customSpec): plain JSON, so it crosses page.evaluate. Its normals are the
  // core's where none are given. Two meshes side by side, 80 mm away, at x −30 and +30 mm, show at px 40 and 88: a
  // triangle of half side 20 mm covers px 24..56 (or 72..104) across and 48..80 down, and its regions L and R sit at
  // its middle (the box of `box()` there too).
  const meshSpec = (data: MeshData): GeometrySpec => {
    const read = readMeshData(data);
    if ('problem' in read) throw new Error(`meshData: ${read.problem}`);
    return customSpec(read.data);
  };
  /** A triangle of half side h about the origin, in the XY plane, counter-clockwise seen from +Z (facing the camera). */
  const triPositions = (h: number) => [-h, -h, 0, h, -h, 0, 0, h, 0];
  const perVertex = (n: number, v: number[]) => [...Array(n)].flatMap(() => v);
  const VCOLOUR = [0.5, 0.25, 0.75];
  /** VCOLOUR read as linear and encoded for the sRGB output (#215: no translation on either engine). */
  const VCOLOUR_PIXEL = [188, 137, 225];
  const rgbTri = (h = 20, alpha?: number) => meshSpec({ positions: triPositions(h), indices: [0, 1, 2], colors: perVertex(3, alpha === undefined ? VCOLOUR : [...VCOLOUR, alpha]) });
  /** A custom mesh `id` of `spec` at `at`, at the root, drawn with `material`, or its own material when omitted. */
  const customOps = (id: string, spec: GeometrySpec, at: V3, material?: string): AdapterOp[] => [
    { op: 'createGeometry', id: `${id}_g`, spec },
    { op: 'createMesh', id, geometry: `${id}_g` },
    { op: 'setPosition', id, position: at },
    { op: 'addRoot', id },
    ...(material ? [{ op: 'setMeshMaterial', mesh: id, material } as AdapterOp] : []),
  ];
  const SIDE_BY_SIDE: Record<string, Region> = { L: [38, 64, 4, 4], R: [86, 64, 4, 4] };
  /** A triangle of half side 30 mm, 80 mm away, centred: px 40..88 down; its region C is inside it at any row 56..72. */
  const CENTRED: Record<string, Region> = { C: [62, 66, 4, 4] };
  const plainTri = (h = 30, dx = 0) => meshSpec({ positions: triPositions(h).map((v, i) => (i % 3 === 0 ? v + dx : v)), indices: [0, 1, 2] });
  const encodeSrgb = (c: number) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
  /** The pixel of VCOLOUR under an unlit material of sRGB colour `material` (decoded, multiplied, encoded), times `alpha`. */
  const tinted = (material: number[], alpha = 1) => material.map((m, i) => encodeSrgb(toLinear(255 * m) * VCOLOUR[i]) * alpha);
  /** A directional light from the upper right front, aimed at the meshes 80 mm away (#220's lit cases). */
  const SLANT_SUN: AdapterOp[] = lightOps({ kind: 'directional', color: '#ffffff', intensity: 1, position: [100, 50, 100], target: [0, 0, -80] }, 'sun');
  /** #215's fan (tests/unit/conformance/custom-geometry.test.ts), × 6: three triangles sharing vertex 0, not in one plane. */
  /**
   * What row 6 measured (#220), Three.js and Babylon.js within 0.2 of each other: the fan's first triangle with flat
   * normals (106 everywhere), and with the core's (brighter towards the shared vertex 0; near vertex 1 within LOOK).
   */
  const FAN_FLAT_PIXEL = { v0: [106, 106, 106], mid: [106, 106, 106], v1: [106, 106, 106] };
  const FAN_SMOOTH_PIXEL = { v0: [126.6, 126.6, 126.6], mid: [121.4, 121.4, 121.4], v1: [112.4, 112.4, 112.4] };
  const FAN = { positions: [0, 0, 0, 10, 0, 0, 0, 10, 0, -2, 0, 2, 0, -3, 3].map((v) => v * 6), indices: [0, 1, 2, 0, 2, 3, 0, 3, 4] };

  const CASES: Case[] = [
    ...(['box', 'sphere', 'torusKnot'] as const).map(
      (shape): Case => ({
        name: `createPrimitive ${shape}, unlit: the same silhouette`,
        ops: [{ op: 'createPrimitive', id: 'p', spec: { shape, size: 40, color: '#808080' } }, { op: 'setPosition', id: 'p', position: [0, 0, -80] }, { op: 'addRoot', id: 'p' }],
        // The torus knot has a hole about its axis (2 px here): its rows carry the check, not its centre. Each row of
        // it crosses the tube several times (4 to 6 transitions), so a filled shape with the same outline fails.
        regions: shape === 'torusKnot' ? {} : { centre: [62, 62, 4, 4] },
        rules: [
          ...(shape === 'torusKnot' ? [] : [{ region: 'centre', is: 'drawn' } as const, { region: 'centre', is: 'same' } as const]),
          { row: 64, is: 'edges' },
          { row: 56, is: 'edges' },
          { row: 72, is: 'edges' },
        ],
      }),
    ),
    {
      name: 'setVisible false: the object is not drawn, its neighbour is',
      ops: [...box('a', 30, [-30, 0, -80]), { op: 'addRoot', id: 'a' }, ...box('b', 30, [30, 0, -80]), { op: 'addRoot', id: 'b' }, { op: 'setVisible', id: 'a', visible: false }],
      regions: { a: [30, 62, 4, 4], b: [94, 62, 4, 4] },
      rules: [{ region: 'a', is: 'empty' }, { region: 'b', is: 'drawn' }],
    },
    {
      name: 'setVisible false on a group hides its child',
      ops: [{ op: 'createGroup', id: 'g' }, { op: 'addRoot', id: 'g' }, ...box('a', 30, [-30, 0, -80]), { op: 'addChild', parent: 'g', child: 'a' }, ...box('b', 30, [30, 0, -80]), { op: 'addRoot', id: 'b' }, { op: 'setVisible', id: 'g', visible: false }],
      regions: { a: [30, 62, 4, 4], b: [94, 62, 4, 4] },
      rules: [{ region: 'a', is: 'empty' }, { region: 'b', is: 'drawn' }],
    },
    {
      name: 'setVisible true on the group, a frame later: its child shows again',
      ops: [
        { op: 'createGroup', id: 'g' },
        { op: 'addRoot', id: 'g' },
        ...box('a', 30, [-30, 0, -80]),
        { op: 'addChild', parent: 'g', child: 'a' },
        ...box('b', 30, [30, 0, -80]),
        { op: 'addRoot', id: 'b' },
        { op: 'setVisible', id: 'g', visible: false },
        { op: 'render', capture: 'hidden' },
        { op: 'setVisible', id: 'g', visible: true },
      ],
      regions: { a: [30, 62, 4, 4], b: [94, 62, 4, 4] },
      rules: [
        // The group was hidden in the frame between: the child shows again, it was not always shown.
        { frame: 'hidden', region: 'a', is: 'empty' },
        { frame: 'hidden', region: 'b', is: 'drawn' },
        { region: 'a', is: 'drawn' },
        { region: 'b', is: 'drawn' },
        { region: 'a', is: 'same' },
      ],
    },
    {
      name: 'an object hidden before it is added to a group stays hidden (SceneHandle.addChild)',
      ops: [{ op: 'createGroup', id: 'g' }, { op: 'addRoot', id: 'g' }, ...box('a', 30, [-30, 0, -80]), { op: 'setVisible', id: 'a', visible: false }, { op: 'addChild', parent: 'g', child: 'a' }, ...box('b', 30, [30, 0, -80]), { op: 'addRoot', id: 'b' }],
      regions: { a: [30, 62, 4, 4], b: [94, 62, 4, 4] },
      rules: [{ region: 'a', is: 'empty' }, { region: 'b', is: 'drawn' }],
    },
    {
      name: "a child under its group's matrix (turned 90° about Z, moved): the same place and bounds",
      ops: [{ op: 'createGroup', id: 'g' }, { op: 'setMatrix', id: 'g', matrix: RZ90_AT_80 }, { op: 'addRoot', id: 'g' }, ...box('a', 20, [20, 0, 0]), { op: 'addChild', parent: 'g', child: 'a' }],
      // The child at x 20 in the group shows at y 20 once turned: above the centre, not to its right.
      regions: { turned: [62, 44, 4, 4], unturned: [80, 62, 4, 4] },
      rules: [{ region: 'turned', is: 'drawn' }, { region: 'unturned', is: 'empty' }, { region: 'turned', is: 'same' }, { bounds: 'a', min: [-10, 10, -90], max: [10, 30, -70] }],
    },
    {
      name: 'setColor with alpha 0.5, then 1: opaque again',
      ops: [
        ...box('a', 40, [0, 0, -80]),
        { op: 'addRoot', id: 'a' },
        // An opaque neighbour: the half-transparent frame is drawn, so its alpha cannot be a blank one.
        ...box('b', 30, [40, 0, -80]),
        { op: 'addRoot', id: 'b' },
        { op: 'setColor', id: 'a', color: [0.75, 0.5, 0.25, 0.5] },
        { op: 'render', capture: 'half' },
        { op: 'setColor', id: 'a', color: [0.75, 0.5, 0.25, 1] },
      ],
      regions: { centre: [60, 60, 8, 8], b: [104, 62, 4, 4] },
      rules: [
        // Alpha 0.5 took effect in the frame between: half opacity on both, then opaque again.
        { frame: 'half', region: 'b', is: 'drawn' },
        { frame: 'half', region: 'centre', is: 'alpha', value: 128 },
        { frame: 'half', region: 'centre', is: 'sameAlpha' },
        { region: 'centre', is: 'drawn' },
        { region: 'centre', is: 'same' },
      ],
    },
    {
      name: 'setColor with alpha 0.5 under a directional light: the same coverage',
      ops: [
        { op: 'createLight', id: 'sun', spec: { kind: 'directional', color: '#ffffff', intensity: 1 } },
        { op: 'addRoot', id: 'sun' },
        ...box('a', 40, [0, 0, -80]),
        { op: 'addRoot', id: 'a' },
        { op: 'setColor', id: 'a', color: [0.75, 0.5, 0.25, 0.5] },
        // An opaque neighbour: the frame is drawn, so a half-transparent alpha cannot be a blank one.
        ...box('b', 30, [40, 0, -80]),
        { op: 'addRoot', id: 'b' },
      ],
      regions: { centre: [60, 60, 8, 8], b: [104, 62, 4, 4] },
      // Premultiplied in the framebuffer on both: colour × alpha, alpha 128. Before #131 the lit colour differed
      // (Three.js 55, 36, 18 against Babylon.js 40, 28, 16).
      rules: [{ region: 'b', is: 'drawn' }, { region: 'centre', is: 'sameAlpha' }, { region: 'b', is: 'same' }, { region: 'centre', is: 'same' }],
    },
    {
      // #155: two half-transparent boxes, one in front of the other, overlapping at the centre. Over the clear canvas
      // the framebuffer's alpha is what the page lets through of the camera: 0.5 where one box covers it, and where both
      // do, 0.5 + 0.5 × (1 − 0.5) = 0.75 (192), Three.js's NormalBlending. An alpha channel that adds up gives 1.
      name: 'two overlapping boxes at alpha 0.5: alpha 0.75 where they overlap (#155)',
      ops: OVERLAP_OPS,
      regions: OVERLAP_REGIONS,
      rules: [
        { region: 'top', is: 'drawn' },
        { region: 'near', is: 'alpha', value: 128 },
        { region: 'far', is: 'alpha', value: 128 },
        { region: 'both', is: 'alpha', value: 192 },
        { region: 'both', is: 'sameAlpha' },
        { region: 'both', is: 'same' },
      ],
    },
    {
      // #155 on loaded models: the same layout with two glTF squares (alphaMode BLEND, alpha 0.5), whose materials the
      // loaders make, not the adapter. Flat squares, so sized for the regions: the far one (70 mm, 140 mm away) at
      // x 59..91 px, y 48..80; the near one (50 mm, 80 mm away) at x 32..72, y 44..84.
      name: 'two overlapping glTF squares at alpha 0.5: alpha 0.75 where they overlap (#155)',
      ops: [
        { op: 'loadModel', id: 'far', gltf: transparentSquareGltf(35, [0.25, 0.5, 0.75, 0.5], 1) },
        { op: 'setPosition', id: 'far', position: [25, 0, -140] },
        { op: 'addRoot', id: 'far' },
        { op: 'loadModel', id: 'near', gltf: transparentSquareGltf(25, [0.75, 0.5, 0.25, 0.5], 1) },
        { op: 'setPosition', id: 'near', position: [-15, 0, -80] },
        { op: 'addRoot', id: 'near' },
        { op: 'createPrimitive', id: 'top', spec: { shape: 'box', size: 20, color: '#808080' } },
        { op: 'setPosition', id: 'top', position: [0, 40, -80] },
        { op: 'addRoot', id: 'top' },
      ],
      regions: OVERLAP_REGIONS,
      rules: [
        { region: 'top', is: 'drawn' },
        { region: 'near', is: 'alpha', value: 128 },
        { region: 'far', is: 'alpha', value: 128 },
        { region: 'both', is: 'alpha', value: 192 },
        { region: 'both', is: 'sameAlpha' },
        { region: 'both', is: 'same' },
      ],
    },
    // #131: a coloured primitive under each light kind, and a light's colour and intensity set live. A light's colour
    // and the material's are sRGB on both (converted to linear on Babylon.js); Babylon.js takes k = 1 for a directional
    // light, 1/π for hemisphere and ambient. The box faces the camera; a hemisphere's sky (+Z) faces the box.
    ...(['directional', 'hemisphere', 'ambient'] as const).map(
      (kind): Case => ({
        name: `a coloured box under ${kind === 'ambient' ? 'an' : 'a'} ${kind} light: the same colour (#131)`,
        ops: [{ op: 'createLight', id: 'l', spec: { kind, color: '#ffffff', intensity: 1 } }, { op: 'addRoot', id: 'l' }, ...box('a', 40, [0, 0, -80], '#c08040'), { op: 'addRoot', id: 'a' }],
        regions: { centre: [60, 60, 8, 8] },
        rules: [{ region: 'centre', is: 'drawn' }, { region: 'centre', is: 'same' }],
      }),
    ),
    {
      name: "setColor and setIntensity on a light: the box's colour follows on both (#131)",
      ops: [
        { op: 'createLight', id: 'l', spec: { kind: 'directional', color: '#ffffff', intensity: 1 } },
        { op: 'addRoot', id: 'l' },
        ...box('a', 40, [0, 0, -80]),
        { op: 'addRoot', id: 'a' },
        { op: 'setColor', id: 'l', color: [1, 0.5, 0.25, 1] },
        { op: 'setIntensity', id: 'l', intensity: 2 },
      ],
      regions: { centre: [60, 60, 8, 8] },
      rules: [{ region: 'centre', is: 'drawn' }, { region: 'centre', is: 'same' }],
    },
    // #131: the pinball demos' scene (pinball-three, pinball-babylon): a torus knot under a directional light at 2.5 and
    // an ambient one at 0.6, in each demo's colour. Its tube slopes away from the camera, so the regions (one pixel row
    // each, inside the tube on rows 56, 64 and 72; the knot's transitions are in the createPrimitive case) see grazing
    // angles the boxes do not.
    ...(['#ff0055', '#3a8dff'] as const).map(
      (color): Case => ({
        name: `the pinball demos' torus knot (${color}) under their two lights: the same shading (#131)`,
        ops: [
          { op: 'createLight', id: 'sun', spec: { kind: 'directional', color: '#ffffff', intensity: 2.5 } },
          { op: 'addRoot', id: 'sun' },
          { op: 'createLight', id: 'amb', spec: { kind: 'ambient', color: '#ffffff', intensity: 0.6 } },
          { op: 'addRoot', id: 'amb' },
          { op: 'createPrimitive', id: 'k', spec: { shape: 'torusKnot', size: 40, color } },
          { op: 'setPosition', id: 'k', position: [0, 0, -80] },
          { op: 'addRoot', id: 'k' },
        ],
        regions: { r64a: [51, 64, 4, 1], r64b: [68, 64, 3, 1], r56: [65, 56, 6, 1], r72: [66, 72, 6, 1] },
        rules: (['r64a', 'r64b', 'r56', 'r72'] as const).flatMap((region): Rule[] => [
          { region, is: 'drawn' },
          { region, is: 'same' },
        ]),
      }),
    ),
    // #132: each core shape through createGeometry and createMesh, 80 mm away, its marker-space Z axis towards the
    // camera, unlit: the same silhouette on three rows (every lit / unlit transition: the torus's hole counts).
    ...(
      [
        { shape: 'box', width: 40, depth: 30, height: 20 },
        { shape: 'sphere', radius: 20, detail: 32 },
        { shape: 'cylinder', radiusTop: 10, radiusBottom: 20, height: 30, detail: 32 },
        { shape: 'plane', width: 40, depth: 30 },
        { shape: 'torus', radius: 15, tube: 5, detail: 32 },
        { shape: 'torusKnot', radius: 40 / 3, tube: 4, p: 2, q: 3, detail: 100 },
        { shape: 'capsule', radius: 10, height: 40, detail: 16 },
      ] as const
    ).map(
      (spec): Case => ({
        name: `createGeometry ${spec.shape} and createMesh, unlit: the same silhouette (#132)`,
        ops: [
          { op: 'createGeometry', id: 'g', spec },
          { op: 'createMesh', id: 'm', geometry: 'g' },
          { op: 'setPosition', id: 'm', position: [0, 0, -80] },
          { op: 'addRoot', id: 'm' },
        ],
        rules: [
          { row: 56, is: 'edges' },
          { row: 64, is: 'edges' },
          { row: 72, is: 'edges' },
        ],
      }),
    ),
    // #132: a mesh scaled to 0 on an axis is flat on both engines. scene.mesh writes each scale component at least
    // MIN_SCALE in magnitude (nonZeroScale): a 0 would make a singular matrix, which three's Matrix4.decompose turns
    // into scale 1 and no rotation, so Three.js would draw the full box where Babylon.js flattens it.
    ...(
      [
        ['[1, 1, 0]: flat, facing the camera', [1, 1, 0], 'drawn'],
        ['[0, 1, 1]: flat, a plane the camera sees from the side', [0, 1, 1], 'drawn'],
        ['[0, 0, 0]: nothing seen', [0, 0, 0], 'empty'],
      ] as const
    ).map(
      ([what, scale, seen]): Case => ({
        name: `a mesh scaled ${what}, as scene.mesh writes it (#132)`,
        ops: [
          { op: 'createGeometry', id: 'g', spec: { shape: 'box', width: 30, depth: 30, height: 30 } },
          { op: 'createMesh', id: 'm', geometry: 'g' },
          { op: 'setMatrix', id: 'm', matrix: transformMatrix({ position: [-25, 0, -80], rotation: [0, 0, 0], scale: scale.map(nonZeroScale) as V3 }) },
          { op: 'addRoot', id: 'm' },
          ...box('b', 30, [30, 0, -80]),
          { op: 'addRoot', id: 'b' },
        ],
        // The flattened box's region: its face at 64 + 64 · −25 / 80 = 44 px, or, edge-on, the plane at x = −25 mm.
        regions: { m: [42, 62, 3, 3], b: [94, 62, 4, 4] },
        rules: [
          { region: 'm', is: seen },
          { region: 'b', is: 'drawn' },
        ],
      }),
    ),
    // #132: a live geometry change grows a sphere from radius 10 to 25: a sample outside the small silhouette (about
    // 8 px from the centre) and inside the large one (about 21 px) is empty before setGeometry, drawn after, on both.
    // A growth, not a shrink: stale culling bounds would leave the new rim undrawn.
    {
      name: 'setGeometry grows a sphere on a running scene: its mesh follows, on the next frame (#132)',
      ops: [
        { op: 'createGeometry', id: 'g', spec: { shape: 'sphere', radius: 10, detail: 32 } },
        { op: 'createMesh', id: 'm', geometry: 'g' },
        { op: 'setPosition', id: 'm', position: [0, 0, -80] },
        { op: 'addRoot', id: 'm' },
        { op: 'render', capture: 'small' },
        { op: 'setGeometry', id: 'g', spec: { shape: 'sphere', radius: 25, detail: 32 } },
      ],
      regions: { centre: [62, 62, 4, 4], rim: [78, 62, 3, 3] },
      rules: [
        { frame: 'small', region: 'centre', is: 'drawn' },
        { frame: 'small', region: 'rim', is: 'empty' },
        { region: 'centre', is: 'drawn' },
        { region: 'rim', is: 'drawn' },
        { region: 'rim', is: 'sameAlpha' },
      ],
    },
    // #153: a half-transparent glTF material (alpha 0.5, roughness 0.3) under a directional light. Its highlight peaks
    // near pixel (77, 83), where the view ray reflects toward the light (0.2, −0.3, 1): `hl` samples it, and a 5 × 5
    // grid samples the rest of the square (pixels 40..88). A highlight must not raise the framebuffer's alpha. Without
    // the fix, Babylon.js gave 168 at the peak (the screenshot test below checks the highlight is there).
    {
      name: 'a half-transparent glTF material under a directional light: alpha 0.5 everywhere, highlight included (#153)',
      ops: GLTF_HIGHLIGHT_OPS,
      regions: {
        b: [104, 62, 4, 4],
        hl: [76, 82, 2, 2],
        ...Object.fromEntries([44, 54, 64, 74, 84].flatMap((x) => [44, 54, 64, 74, 84].map((y) => [`g${x}_${y}`, [x - 1, y - 1, 2, 2] as Region]))),
      },
      rules: [
        { region: 'b', is: 'drawn' },
        { region: 'hl', is: 'alpha', value: 128 },
        { region: 'hl', is: 'sameAlpha' },
        ...[44, 54, 64, 74, 84].flatMap((x) =>
          [44, 54, 64, 74, 84].flatMap((y): Rule[] => [
            { region: `g${x}_${y}`, is: 'alpha', value: 128 },
            { region: `g${x}_${y}`, is: 'sameAlpha' },
          ]),
        ),
      ],
    },

    // #133: materials and textures, as measured on both engines (docs/proposals/scene-nodes-equivalence.md, "Materials"
    // and "Textures"). A texture on a plane, unlit: the image the same way up, each wrap at repeat 2.
    {
      name: 'a texture on a plane, unlit: the same image the same way up (#133)',
      ops: [{ op: 'createTexture', id: 't', source: 'quadrants', spec: tex() }, { op: 'createMaterial', id: 'm', spec: mat(), map: 't' }, ...plane('p', 100, 100, [0, 0, -50], 'm')],
      regions: GRID,
      rules: [{ region: 'g0_0', is: 'drawn' }, ...sameEverywhere(GRID)],
    },
    ...(['clamp', 'repeat', 'mirror'] as const).map(
      (wrap): Case => ({
        name: `a texture repeated twice, wrap ${wrap}: the same (#133)`,
        ops: [{ op: 'createTexture', id: 't', source: 'quadrants', spec: tex(wrap, 2) }, { op: 'createMaterial', id: 'm', spec: mat(), map: 't' }, ...plane('p', 100, 100, [0, 0, -50], 'm')],
        regions: GRID,
        rules: [{ region: 'g0_0', is: 'drawn' }, ...sameEverywhere(GRID)],
      }),
    ),
    {
      // Minified and at a grazing angle: mipmaps, trilinear filtering and an sRGB buffer on both (#133: 27 levels apart
      // before Babylon.js's texture was decoded before filtering).
      name: 'a texture repeated 4 times on a tilted plane: the same where it is minified (#133)',
      ops: [{ op: 'createTexture', id: 't', source: 'quadrants', spec: tex('repeat', 4) }, { op: 'createMaterial', id: 'm', spec: mat(), map: 't' }, ...plane('p', 200, 400, rotX(-70, [0, 0, -80]), 'm')],
      regions: GRID,
      rules: [{ region: 'g3_7', is: 'drawn' }, ...sameEverywhere(GRID)],
    },
    {
      name: 'an unlit material tints its map, and has no emissive (#133)',
      ops: [
        { op: 'createTexture', id: 't', source: 'quadrants', spec: tex() },
        { op: 'createMaterial', id: 'a', spec: mat({ color: [0.75, 0.5, 0.25] }), map: 't' },
        { op: 'createMaterial', id: 'b', spec: mat({ color: [0.25, 0.25, 0.25], emissive: [0.75, 0.5, 0.25] }) },
        ...plane('l', 40, 40, [-25, 0, -50], 'a'),
        ...plane('r', 40, 40, [25, 0, -50], 'b'),
      ],
      regions: { ...LIVE_REGIONS, Ltop: [16, 16, 4, 4] },
      rules: [{ region: 'L', is: 'drawn' }, { region: 'R', is: 'drawn' }, { region: 'L', is: 'same' }, { region: 'Ltop', is: 'same' }, { region: 'R', is: 'same' }],
    },
    {
      name: 'emissive in the dark, and under a light (#133)',
      ops: [
        { op: 'createMaterial', id: 'a', spec: mat({ unlit: false, color: [0.2, 0.2, 0.2], emissive: [0.75, 0.5, 0.25] }) },
        { op: 'createMaterial', id: 'b', spec: mat({ unlit: false, color: [0.2, 0.2, 0.2], emissive: [0.75, 0.5, 0.25], emissiveIntensity: 0.5 }) },
        ...plane('l', 40, 40, [-25, 0, -50], 'a'),
        ...plane('r', 40, 40, [25, 0, -50], 'b'),
        { op: 'render', capture: 'dark' },
        ...SUN,
      ],
      regions: LIVE_REGIONS,
      rules: [
        { frame: 'dark', region: 'L', is: 'drawn' },
        { frame: 'dark', region: 'L', is: 'same' },
        { frame: 'dark', region: 'R', is: 'same' },
        { region: 'L', is: 'drawn' },
        { region: 'L', is: 'same' },
        { region: 'R', is: 'same' },
      ],
    },
    {
      name: 'metalness and roughness under one light, with a map (#133)',
      ops: [
        ...SUN,
        { op: 'createTexture', id: 't', source: 'quadrants', spec: tex() },
        { op: 'createMaterial', id: 'a', spec: mat({ unlit: false, color: [0.5, 0.5, 0.5], metalness: 1, roughness: 0.6 }) },
        { op: 'createMaterial', id: 'b', spec: mat({ unlit: false }), map: 't' },
        ...plane('l', 40, 40, [-25, 0, -50], 'a'),
        ...plane('r', 40, 40, [25, 0, -50], 'b'),
      ],
      regions: { ...LIVE_REGIONS, Rtop: [80, 16, 4, 4] },
      rules: [{ region: 'L', is: 'drawn' }, { region: 'L', is: 'same' }, { region: 'R', is: 'same' }, { region: 'Rtop', is: 'same' }],
    },
    {
      // One texture with alpha (its right half at 0.5) on an opaque and a half-transparent material: the opaque one stays
      // opaque, the transparent one multiplies its opacity by the map's alpha, as Three.js does (#133).
      name: "a map's alpha counts only on a transparent material, the texture shared by both (#133)",
      ops: [
        { op: 'createTexture', id: 't', source: 'alphaQuadrants', spec: tex() },
        { op: 'createMaterial', id: 'o', spec: mat(), map: 't' },
        { op: 'createMaterial', id: 'h', spec: mat({ opacity: 0.5 }), map: 't' },
        ...plane('l', 50, 100, [-25, 0, -50], 'o'),
        ...plane('r', 50, 100, [25, 0, -50], 'h'),
      ],
      regions: { opaqueLeft: [16, 60, 8, 8], opaqueRight: [44, 60, 4, 4], halfLeft: [76, 60, 4, 4], halfRight: [108, 60, 8, 8] },
      rules: [
        { region: 'opaqueLeft', is: 'drawn' },
        { region: 'opaqueRight', is: 'drawn' },
        { region: 'halfLeft', is: 'alpha', value: 128 },
        { region: 'halfRight', is: 'alpha', value: 64 },
        ...sameEverywhere({ opaqueLeft: [0, 0, 0, 0], opaqueRight: [0, 0, 0, 0], halfLeft: [0, 0, 0, 0], halfRight: [0, 0, 0, 0] }),
      ],
    },
    {
      name: 'side back shows a plane facing away, side front does not (#133)',
      ops: [
        { op: 'createMaterial', id: 'b', spec: mat({ color: [0.75, 0.5, 0.25], side: 'back' }) },
        { op: 'createMaterial', id: 'f', spec: mat({ color: [0.75, 0.5, 0.25] }) },
        ...plane('l', 40, 40, rotX(180, [-25, 0, -50]), 'b'),
        ...plane('r', 40, 40, rotX(180, [25, 0, -50]), 'f'),
      ],
      regions: LIVE_REGIONS,
      rules: [{ region: 'L', is: 'drawn' }, { region: 'R', is: 'empty' }, { region: 'L', is: 'same' }],
    },
    {
      // A closed box at 0.5 with both sides: its back faces show through its front ones (alpha 0.75 at the centre).
      name: 'a half-transparent box with both sides: alpha 0.75 through it (#133)',
      ops: [
        { op: 'createMaterial', id: 'm', spec: mat({ color: [0.75, 0.5, 0.25], side: 'double', opacity: 0.5 }) },
        { op: 'createGeometry', id: 'g', spec: { shape: 'box', width: 60, depth: 60, height: 60 } },
        { op: 'createMesh', id: 'box', geometry: 'g' },
        { op: 'setPosition', id: 'box', position: [0, 0, -100] },
        { op: 'addRoot', id: 'box' },
        { op: 'setMeshMaterial', mesh: 'box', material: 'm' },
        ...box('n', 10, [40, 40, -60]),
        { op: 'addRoot', id: 'n' },
      ],
      regions: { centre: [60, 60, 8, 8], n: [108, 16, 4, 4] },
      rules: [{ region: 'n', is: 'drawn' }, { region: 'centre', is: 'alpha', value: 192 }, { region: 'centre', is: 'same' }],
    },
    {
      // A mesh given a material, then its own back: its own colour (setColor) shows again; the other mesh keeps the
      // material, which that setColor did not touch.
      name: "setColor colours a mesh's own material, not the one it was given; null shows its own again (#133)",
      ops: [
        { op: 'createMaterial', id: 'm', spec: mat({ color: [0.75, 0.5, 0.25] }) },
        ...plane('l', 40, 40, [-25, 0, -50], 'm'),
        ...plane('r', 40, 40, [25, 0, -50], 'm'),
        { op: 'setColor', id: 'l', color: [0.25, 0.5, 0.75, 1] },
        { op: 'render', capture: 'shared' },
        { op: 'setMeshMaterial', mesh: 'l', material: null },
      ],
      regions: LIVE_REGIONS,
      rules: [
        { frame: 'shared', region: 'L', is: 'drawn' },
        { frame: 'shared', region: 'L', is: 'matches', other: 'R' },
        { region: 'L', is: 'drawn' },
        { region: 'L', is: 'same' },
        { region: 'R', is: 'same' },
      ],
    },
    // Live equals fresh (#133): L is made with one setup and changed live; R is made with the setup L ends with.
    ...(
      [
        ['side front to double, a plane facing away', { side: 'front' }, { side: 'double' }, true],
        ['opacity 1 to 0.5', { opacity: 1 }, { opacity: 0.5 }, false],
        ['opacity 0.5 to 1', { opacity: 0.5 }, { opacity: 1 }, true],
        ['lit to unlit, under a light', { unlit: false }, { unlit: true }, true],
        ['unlit to lit, under a light', { unlit: true }, { unlit: false }, true],
      ] as const
    ).map(
      ([what, from, to, opaque]): Case => ({
        name: `live equals fresh: ${what} (#133)`,
        ops: [
          ...SUN,
          { op: 'createMaterial', id: 'a', spec: mat({ color: [0.75, 0.5, 0.25], ...from }) },
          { op: 'createMaterial', id: 'b', spec: mat({ color: [0.75, 0.5, 0.25], ...to }) },
          ...plane('l', 40, 40, what.includes('facing away') ? rotX(180, [-25, 0, -50]) : [-25, 0, -50], 'a'),
          ...plane('r', 40, 40, what.includes('facing away') ? rotX(180, [25, 0, -50]) : [25, 0, -50], 'b'),
          { op: 'render' },
          { op: 'setMaterial', id: 'a', spec: mat({ color: [0.75, 0.5, 0.25], ...to }) },
          // An opaque neighbour, so a frame of two half-transparent planes is a drawn one.
          ...box('n', 10, [0, 40, -60]),
          { op: 'addRoot', id: 'n' },
        ],
        regions: { ...LIVE_REGIONS, n: [62, 16, 4, 4] },
        rules: [{ region: 'n', is: 'drawn' }, ...liveRules(opaque)],
      }),
    ),
    {
      name: 'live equals fresh: a map set, then taken away (#133)',
      ops: [
        { op: 'createTexture', id: 't', source: 'quadrants', spec: tex() },
        { op: 'createMaterial', id: 'a', spec: mat() },
        { op: 'createMaterial', id: 'b', spec: mat(), map: 't' },
        { op: 'createMaterial', id: 'c', spec: mat() },
        ...plane('l', 40, 40, [-25, 0, -50], 'a'),
        ...plane('r', 40, 40, [25, 0, -50], 'b'),
        { op: 'render' },
        { op: 'setMaterial', id: 'a', spec: mat(), map: 't' },
        { op: 'render', capture: 'mapped' },
        { op: 'setMaterial', id: 'a', spec: mat(), map: null },
        { op: 'setMeshMaterial', mesh: 'r', material: 'c' },
      ],
      regions: LIVE_REGIONS,
      rules: [{ frame: 'mapped', region: 'L', is: 'drawn' }, { frame: 'mapped', region: 'L', is: 'matches', other: 'R' }, ...liveRules()],
    },
    {
      name: 'live equals fresh: wrap repeat to mirror, repeat 2 (#133)',
      ops: [
        { op: 'createTexture', id: 'tl', source: 'quadrants', spec: tex('repeat', 2) },
        { op: 'createTexture', id: 'tr', source: 'quadrants', spec: tex('mirror', 2) },
        { op: 'createMaterial', id: 'a', spec: mat(), map: 'tl' },
        { op: 'createMaterial', id: 'b', spec: mat(), map: 'tr' },
        ...plane('l', 40, 40, [-25, 0, -50], 'a'),
        ...plane('r', 40, 40, [25, 0, -50], 'b'),
        { op: 'render' },
        { op: 'setTexture', id: 'tl', spec: tex('mirror', 2) },
      ],
      regions: { L: [24, 44, 4, 4], R: [88, 44, 4, 4], L2: [44, 70, 4, 4], R2: [108, 70, 4, 4] },
      rules: [...liveRules(), { region: 'L2', is: 'matches', other: 'R2' }],
    },
    // #133: a texture on the other shapes, the same on both engines since #162 builds Babylon.js's shapes from
    // Three.js's generators (before, only the plane matched: tests/unit/conformance/geometry-uvs.test.ts).
    ...(
      [
        ['box', { shape: 'box', width: 60, depth: 60, height: 60 }, [0, 0, -120], null, { c: [62, 62, 4, 4], a: [50, 50, 4, 4], b: [74, 74, 4, 4] }],
        ['sphere', { shape: 'sphere', radius: 45, detail: 64 }, [0, 0, -100], null, { c: [62, 62, 4, 4], a: [50, 50, 4, 4], b: [74, 74, 4, 4] }],
        ['cylinder, its top', { shape: 'cylinder', radiusTop: 40, radiusBottom: 40, height: 20, detail: 64 }, [0, 0, -100], null, { c: [62, 62, 4, 4], a: [50, 76, 4, 4], b: [76, 50, 4, 4] }],
        ['cylinder, its side', { shape: 'cylinder', radiusTop: 40, radiusBottom: 40, height: 80, detail: 64 }, null, rotX(-90, [0, 0, -130]), { c: [62, 62, 4, 4], a: [54, 50, 4, 4], b: [70, 74, 4, 4] }],
        ['torus', { shape: 'torus', radius: 35, tube: 15, detail: 64 }, [0, 0, -110], null, { c: [84, 62, 4, 4], a: [40, 62, 4, 4], b: [62, 40, 4, 4] }],
        ['capsule, its side', { shape: 'capsule', radius: 30, height: 100, detail: 64 }, null, rotX(-90, [0, 0, -130]), { c: [62, 62, 4, 4], a: [56, 46, 4, 4], b: [68, 78, 4, 4] }],
      ] as const
    ).map(
      ([what, spec, at, matrix, regions]): Case => ({
        name: `a texture on a ${what}, unlit (#133)`,
        ops: [
          { op: 'createTexture', id: 't', source: 'quadrants', spec: tex() },
          { op: 'createMaterial', id: 'm', spec: mat(), map: 't' },
          { op: 'createGeometry', id: 'g', spec: spec as never },
          { op: 'createMesh', id: 'shape', geometry: 'g' },
          matrix ? { op: 'setMatrix', id: 'shape', matrix: [...matrix] } : { op: 'setPosition', id: 'shape', position: at as unknown as V3 },
          { op: 'addRoot', id: 'shape' },
          { op: 'setMeshMaterial', mesh: 'shape', material: 'm' },
        ],
        regions: regions as unknown as Record<string, Region>,
        rules: [
          { region: 'c', is: 'drawn' },
          { region: 'a', is: 'drawn' },
          { region: 'b', is: 'drawn' },
          { region: 'c', is: 'same' },
          { region: 'a', is: 'same' },
          { region: 'b', is: 'same' },
        ],
      }),
    ),

    // #134: shadows on the catcher, where they fall and how dark, on both engines.
    ...(
      [
        ['a directional light', SIDE_SUN],
        ['a spot light', SIDE_SPOT],
      ] as const
    ).map(
      ([what, spec]): Case => ({
        name: `${what}: a cube's shadow on the catcher, in the same place on both (#134)`,
        ops: [...LIT_OPS, ...lightOps(spec), ...catcherOps(), ...STANDING_CUBE],
        regions: SHADOW_REGIONS,
        rules: shadowRules(),
      }),
    ),
    {
      name: 'a hidden caster casts nothing (#134)',
      ops: [...LIT_OPS, ...lightOps(SIDE_SUN), ...catcherOps(), ...STANDING_CUBE, { op: 'setVisible', id: 'cube', visible: false }, ...meshOps('n', { shape: 'box', width: 20, depth: 20, height: 20 }, [0, 60, -150])],
      regions: { ...SHADOW_REGIONS, N: [62, 38, 4, 4] },
      rules: [{ region: 'N', is: 'drawn' }, { region: 'S', is: 'empty' }, { region: 'C', is: 'empty' }, { region: 'N', is: 'same' }],
    },
    {
      // Measured: a single-sided plane facing the light casts nothing, on both engines.
      name: 'a single-sided plane facing the light casts no shadow, on both (#134)',
      ops: [...LIT_OPS, ...lightOps({ ...SIDE_SUN, position: [0, 0, 100], target: [0, 0, -200] }), ...catcherOps(), ...meshOps('p', { shape: 'plane', width: 60, depth: 60 }, [0, 0, -150], true)],
      regions: { P: [62, 62, 4, 4], below: [62, 30, 4, 4] },
      rules: [{ region: 'P', is: 'drawn' }, { region: 'below', is: 'empty' }, { region: 'P', is: 'same' }],
    },
    {
      // A mesh that casts and receives: no shadow acne on its lit faces, the same on both (the bias translated: Babylon.js
      // adds its own to the caster's depth, Three.js to the receiver's).
      name: 'a cube that casts and receives, over a floor that does too: no acne, the same on both (#134)',
      ops: [...LIT_OPS, ...lightOps(SIDE_SUN), ...meshOps('floor', { shape: 'plane', width: 300, depth: 300 }, [0, 0, -200], true, true), ...meshOps('cube', { shape: 'box', width: 50, depth: 50, height: 50 }, [40, 0, -175], true, true)],
      regions: GRID,
      rules: [{ region: 'g4_3', is: 'drawn' }, ...sameEverywhere(GRID)],
    },
    {
      name: 'a sphere that casts and receives, under a spot: its own shadow the same on both (#134)',
      ops: [...LIT_OPS, ...lightOps({ ...SIDE_SPOT, position: [100, 100, -60], target: [0, 0, -200] }), ...meshOps('s', { shape: 'sphere', radius: 50, detail: 64 }, [0, 0, -200], true, true)],
      regions: GRID,
      rules: [{ region: 'g3_3', is: 'drawn' }, ...sameEverywhere(GRID)],
    },
    {
      // An unlit receiver shows no shadow on either engine (Three.js's MeshBasicMaterial has no lighting at all).
      name: 'an unlit mesh shows no shadow, on both (#134)',
      ops: [{ op: 'createMaterial', id: 'u', spec: mat({ unlit: true, color: [0.7, 0.7, 0.7] }) }, ...LIT_OPS, ...lightOps(SIDE_SUN), ...meshOps('floor', { shape: 'plane', width: 300, depth: 300 }, [0, 0, -200], false, true, 'u'), ...STANDING_CUBE],
      regions: SHADOW_REGIONS,
      rules: [{ region: 'S', is: 'drawn' }, { region: 'S', is: 'same' }, { region: 'O', is: 'same' }],
    },
    {
      name: 'a point light, no distance and distance 150: the same falloff on both (#134)',
      ops: [
        ...LIT_OPS,
        ...lightOps({ kind: 'point', color: '#ffffff', intensity: 0.02, position: [-100, 0, 0] }, 'p1'),
        ...lightOps({ kind: 'point', color: '#ffffff', intensity: 0.02, position: [100, 0, 0], distance: 150 }, 'p2'),
        ...meshOps('floor', { shape: 'plane', width: 600, depth: 600 }, [0, 0, -100]),
      ],
      regions: GRID,
      rules: [{ region: 'g3_3', is: 'drawn' }, ...sameEverywhere(GRID)],
    },
    {
      // Babylon.js's materials take 4 lights by default; the adapter's take 16, as Three.js's take every light.
      name: 'five point lights at once: all of them light the floor, the same on both (#134)',
      ops: [
        ...LIT_OPS,
        ...([[-60, -60], [60, -60], [-60, 60], [60, 60], [0, 0]] as const).flatMap(([x, y], i) => lightOps({ kind: 'point', color: '#ffffff', intensity: 0.004, position: [x, y, -150] }, `p${i}`)),
        ...meshOps('floor', { shape: 'plane', width: 300, depth: 300 }, [0, 0, -200]),
      ],
      regions: GRID,
      rules: [{ region: 'g3_3', is: 'drawn' }, ...sameEverywhere(GRID)],
    },
    {
      // A hard cone (penumbra 0): its edge where the red channel crosses 64, the same within 1 px on both.
      name: 'a spot, hard cone: the same edges on both (#134)',
      ops: [...LIT_OPS, ...lightOps({ kind: 'spot', color: '#ffffff', intensity: 0.08, position: [0, 0, 0], target: [0, 0, -200], angle: 15 }), ...meshOps('floor', { shape: 'plane', width: 600, depth: 600 }, [0, 0, -200])],
      regions: { c: [62, 62, 4, 4] },
      rules: [{ region: 'c', is: 'drawn' }, { region: 'c', is: 'same' }, { row: 64, is: 'edges', channel: 0, threshold: 64 }, { row: 56, is: 'edges', channel: 0, threshold: 64 }],
    },
    {
      // A spot on a group turned 90° about Z: it follows its parent on both.
      name: 'a spot under a turned group follows it, the same on both (#134)',
      ops: [
        ...LIT_OPS,
        { op: 'createGroup', id: 'grp' },
        { op: 'setMatrix', id: 'grp', matrix: RZ90_AT_80 },
        { op: 'addRoot', id: 'grp' },
        { op: 'createLight', id: 'l', spec: { kind: 'spot', color: '#ffffff', intensity: 0.08, position: [60, 0, 100], target: [60, 0, -100], angle: 15 } },
        { op: 'addChild', parent: 'grp', child: 'l' },
        ...meshOps('floor', { shape: 'plane', width: 600, depth: 600 }, [0, 0, -200]),
      ],
      regions: GRID,
      rules: [{ region: 'g3_3', is: 'drawn' }, ...sameEverywhere(GRID), { row: 40, is: 'edges', channel: 0, threshold: 64 }],
    },
    {
      // The report's "longitude with Babylon.js rotationY 90 deg", now the adapter's own quarter turn.
      name: 'a mirror sphere under an .hdr, in camera space: the same bands left and right on both (#135)',
      ops: [...envSphere(1, 0.05), { op: 'createEnvironment', id: 'env', spec: ENV(), hdr: 'bands' }, { op: 'addRoot', id: 'env' }],
      regions: ENV_REGIONS,
      rules: [...drawnEverywhere(), { region: 'left', is: 'look' }, { region: 'right', is: 'look' }],
    },
    {
      name: 'a rough sphere under an .hdr, red above and blue below: the same diffuse light on both (#135)',
      ops: [...envSphere(0, 1), { op: 'createEnvironment', id: 'env', spec: ENV(), hdr: 'latitude' }, { op: 'addRoot', id: 'env' }],
      regions: ENV_REGIONS,
      rules: [...drawnEverywhere(), ...Object.keys(ENV_REGIONS).map((region): Rule => ({ region, is: 'look' }))],
    },
    {
      // #195: a metal sphere under an .hdr, the mirror (roughness 0.05), then roughness 0.3, live. Both engines blur it, by
      // different means: Three.js through its PMREM, Babylon.js through the mips its prefiltering builds. g3_1 and g4_1 (the
      // red and green bands at the top) change on both, 22.8 on Three.js: the control that the change reached both engines.
      // g2_2 and g2_5 (the upper and lower left of the sphere, mirror images of each other: the white band, which the red
      // blurs into) are the detector, on Babylon.js only: 19.8 with its prefiltering, 3.5 without (canPrefilter() false).
      // Elsewhere Babylon.js still blurs without it, from its plain mips (28.4 in g3_1), and at roughness 0.6 no region
      // tells the two apart, so the detector is these two regions at 0.3. Three.js's PMREM barely changes in them (1.1);
      // and three.js prefilters an equirect environment itself, so without the adapter's PMREM step it renders the same
      // (measured): it has no detector.
      // Across engines, each of the 28 regions on the sphere (ENV_REGIONS and the grid) judged as look judges it: within
      // LOOK by at least 3 in left (3.94), g2_3 and g2_4 (3.88), the inside of the white band on the left, where the blur
      // changes little, so they are look (on the final frame; they agree without the prefiltering too, 2.0, and detect
      // nothing). Too close to LOOK: g3_3 and g3_4 (6.81), no rule. The other 23 disagree, up to 45.2: Babylon.js's
      // prefiltering blurs more than Three.js's PMREM. Measured on SwiftShader, Chromium revision 1248.
      name: 'a metal sphere of roughness 0.3 under an .hdr: each engine blurs the mirror, Babylon.js through its prefiltered mips (#195)',
      ops: [
        ...envSphere(1, 0.05),
        { op: 'createEnvironment', id: 'env', spec: ENV(), hdr: 'bands' },
        { op: 'addRoot', id: 'env' },
        { op: 'render', capture: 'mirror' },
        { op: 'setMaterial', id: 'env_m', spec: mat({ unlit: false, metalness: 1, roughness: 0.3 }) },
      ],
      regions: { ...ENV_REGIONS, ...Object.fromEntries(['g2_2', 'g2_5', 'g3_1', 'g4_1', 'g2_3', 'g2_4'].map((k) => [k, GRID[k]])) },
      rules: [
        ...drawnEverywhere('mirror'),
        ...drawnEverywhere(),
        { region: 'g3_1', is: 'changed', from: 'mirror' },
        { region: 'g4_1', is: 'changed', from: 'mirror' },
        { region: 'g2_2', is: 'changed', from: 'mirror', engine: 'babylon' },
        { region: 'g2_5', is: 'changed', from: 'mirror', engine: 'babylon' },
        { region: 'left', is: 'look' },
        { region: 'g2_3', is: 'look' },
        { region: 'g2_4', is: 'look' },
      ],
    },
    {
      // The same scale on both, the same look up to 1 (the ruling); 0.5 first, then 1, live.
      name: 'the intensity scales the environment alike, live: 0.5 then 1 (#135)',
      ops: [
        ...envSphere(0, 1),
        { op: 'createEnvironment', id: 'env', spec: ENV({ intensity: 0.5 }), hdr: 'latitude' },
        { op: 'addRoot', id: 'env' },
        { op: 'render', capture: 'half' },
        { op: 'setEnvironment', id: 'env', spec: ENV({ intensity: 1 }) },
      ],
      regions: ENV_REGIONS,
      rules: [...drawnEverywhere('half'), { frame: 'half', region: 'top', is: 'look' }, ...drawnEverywhere(), { region: 'top', is: 'look' }, { region: 'top', is: 'changed', from: 'half' }],
    },
    {
      name: "rotation turns the environment about the view's vertical, the same way on both (#135)",
      ops: [
        ...envSphere(1, 0.05),
        { op: 'createEnvironment', id: 'env', spec: ENV(), hdr: 'bands' },
        { op: 'addRoot', id: 'env' },
        { op: 'render', capture: 'still' },
        { op: 'setEnvironment', id: 'env', spec: ENV({ rotation: 90 }) },
      ],
      regions: ENV_REGIONS,
      rules: [...drawnEverywhere('still'), ...drawnEverywhere(), { region: 'left', is: 'look' }, { region: 'right', is: 'look' }, { region: 'left', is: 'changed', from: 'still' }],
    },
    {
      // The ruling on the environment's space: under an anchor (here two nested groups) it follows the anchor's world
      // rotation. Upright, it stands as in camera space; the anchor turned about the marker's +Z, the reflection turns.
      name: 'under an anchor, the environment turns with the marker, the same way on both (#135)',
      ops: [
        ...envSphere(1, 0.05),
        { op: 'createGroup', id: 'anchor' },
        { op: 'setMatrix', id: 'anchor', matrix: UPRIGHT },
        { op: 'addRoot', id: 'anchor' },
        { op: 'createGroup', id: 'content' },
        { op: 'addChild', parent: 'anchor', child: 'content' },
        { op: 'createEnvironment', id: 'env', spec: ENV(), hdr: 'bands' },
        { op: 'addChild', parent: 'content', child: 'env' },
        { op: 'render', capture: 'upright' },
        { op: 'setMatrix', id: 'anchor', matrix: UPRIGHT_TURNED },
        // The marker lost: the anchor hidden; the environment keeps lighting, with its last turn.
        { op: 'setVisible', id: 'anchor', visible: false },
      ],
      regions: ENV_REGIONS,
      rules: [
        ...drawnEverywhere('upright'),
        { frame: 'upright', region: 'left', is: 'look' },
        { frame: 'upright', region: 'right', is: 'look' },
        ...drawnEverywhere(),
        { region: 'left', is: 'look' },
        { region: 'right', is: 'look' },
        { region: 'left', is: 'changed', from: 'upright' },
      ],
    },
    {
      // A group as scene.group sets it, moved, turned and scaled per axis: its child where the composed matrix puts it.
      name: 'a child under a moved, turned and scaled group, one axis mirrored: the same place and bounds on both (#136)',
      ops: [...groupOps('g', MOVED_TURNED_SCALED), ...box('a', 20, [10, 0, 0]), { op: 'addChild', parent: 'g', child: 'a' }],
      regions: GRID,
      rules: [{ bounds: 'a', ...boundsUnder(MOVED_TURNED_SCALED, [10, 0, 0], 20) }, ...sameEverywhere(GRID)],
    },
    {
      name: 'a group inside a group: the child under both matrices, the same on both (#136)',
      ops: [...groupOps('outer', OUTER), ...groupOps('inner', INNER, 'outer'), ...box('a', 10, [5, 0, 0]), { op: 'addChild', parent: 'inner', child: 'a' }],
      regions: GRID,
      rules: [{ bounds: 'a', ...boundsUnder(multiplyMatrices(OUTER, INNER), [5, 0, 0], 10) }, ...sameEverywhere(GRID)],
    },
    {
      // Hiding a group hides its children and turns off the lights in it (Three.js: an invisible parent's children are
      // skipped, lights included; Babylon.js: setEnabled, which the children inherit through isEnabled()).
      name: 'hiding a group turns off the point light in it, the same on both (#136)',
      ops: [
        ...LIT_OPS,
        ...FLOOR,
        ...groupOps('g', T([0, 0, 0])),
        { op: 'createLight', id: 'l', spec: { kind: 'point', color: '#ffffff', intensity: 0.02, position: [0, 0, -100] } },
        { op: 'addChild', parent: 'g', child: 'l' },
        { op: 'render', capture: 'lit' },
        { op: 'setVisible', id: 'g', visible: false },
      ],
      regions: { c: [62, 62, 4, 4], edge: [14, 62, 4, 4] },
      rules: [
        { frame: 'lit', region: 'c', is: 'drawn' },
        { frame: 'lit', region: 'c', is: 'same' },
        { frame: 'lit', region: 'edge', is: 'same' },
        { region: 'c', is: 'drawn' },
        { region: 'c', is: 'same' },
        { region: 'c', is: 'changed', from: 'lit' },
      ],
    },
    {
      // Hiding a group turns off a hemisphere light in it too: the Three.js adapter keeps an adopted hemisphere in the root
      // and hides it when any ancestor of its parent is hidden; Babylon.js's setEnabled reaches it as a child.
      name: 'hiding a group turns off the hemisphere light in it, the same on both (#136)',
      ops: [
        ...LIT_OPS,
        ...meshOps('wall', { shape: 'plane', width: 600, depth: 600 }, [0, 0, -200]),
        ...groupOps('outer', T([0, 0, -150])),
        ...groupOps('inner', T([0, 0, 0]), 'outer'),
        { op: 'createLight', id: 'sky', spec: { kind: 'hemisphere', color: '#ffffff', intensity: 2 } },
        { op: 'addRoot', id: 'sky' },
        { op: 'addChild', parent: 'inner', child: 'sky' },
        { op: 'render', capture: 'lit' },
        { op: 'setVisible', id: 'outer', visible: false },
      ],
      regions: { c: [62, 62, 4, 4] },
      rules: [
        { frame: 'lit', region: 'c', is: 'drawn' },
        { frame: 'lit', region: 'c', is: 'same' },
        { region: 'c', is: 'drawn' },
        { region: 'c', is: 'same' },
        { region: 'c', is: 'changed', from: 'lit' },
      ],
    },
    {
      // #145's rule with groups between: a hemisphere light under a group inside a group inside an anchor follows a turn
      // of the outer group on the frame of the turn. Its sky is the marker's +Z: towards the viewer, then turned away.
      name: 'a hemisphere light under nested groups follows a turn of the outer one on the same frame, on both (#136)',
      ops: [
        ...LIT_OPS,
        ...meshOps('wall', { shape: 'plane', width: 600, depth: 600 }, [0, 0, -200]),
        ...groupOps('anchor', T([0, 0, -150])),
        ...groupOps('outer', T([0, 0, 0]), 'anchor'),
        ...groupOps('inner', T([0, 0, 0]), 'outer'),
        // As the light node does: in the root first, then adopted (the Three.js adapter keeps an adopted hemisphere in the
        // root and aims it from its parent).
        { op: 'createLight', id: 'sky', spec: { kind: 'hemisphere', color: '#ffffff', intensity: 2 } },
        { op: 'addRoot', id: 'sky' },
        { op: 'addChild', parent: 'inner', child: 'sky' },
        { op: 'render', capture: 'facing' },
        { op: 'setMatrix', id: 'outer', matrix: T([0, 0, 0], [180, 0, 0]) },
      ],
      regions: { c: [62, 62, 4, 4] },
      rules: [
        { frame: 'facing', region: 'c', is: 'drawn' },
        { frame: 'facing', region: 'c', is: 'same' },
        { region: 'c', is: 'drawn' },
        { region: 'c', is: 'same' },
        { region: 'c', is: 'changed', from: 'facing' },
      ],
    },
    {
      // The environment under a group inside a group inside an anchor: a turn of the outer group about the marker's +Z
      // turns the reflection on the same frame, the same on both (the ruling on #135, with groups between).
      name: 'the environment under nested groups follows a turn of the outer one, on both (#136)',
      ops: [
        ...envSphere(1, 0.05),
        ...groupOps('anchor', UPRIGHT),
        ...groupOps('outer', T([0, 0, 0]), 'anchor'),
        ...groupOps('inner', T([0, 0, 0]), 'outer'),
        { op: 'createEnvironment', id: 'env', spec: ENV(), hdr: 'bands' },
        { op: 'addChild', parent: 'inner', child: 'env' },
        { op: 'render', capture: 'upright' },
        { op: 'setMatrix', id: 'outer', matrix: T([0, 0, 0], [0, 0, 90]) },
      ],
      regions: ENV_REGIONS,
      rules: [
        ...drawnEverywhere('upright'),
        { frame: 'upright', region: 'left', is: 'look' },
        { frame: 'upright', region: 'right', is: 'look' },
        ...drawnEverywhere(),
        { region: 'left', is: 'look' },
        { region: 'right', is: 'look' },
        { region: 'left', is: 'changed', from: 'upright' },
      ],
    },
    {
      // A light under a group scaled 2: the scale moves its position (world z −100), not its range (150 mm), on both.
      // Its lit disc on the floor, 100 mm from it, ends 112 mm out; a doubled range would end it 283 mm out.
      name: 'a point light under a scaled group: the position scales, the range does not, the same on both (#136)',
      ops: [
        ...LIT_OPS,
        ...FLOOR,
        ...groupOps('g', T([0, 0, 0], [0, 0, 0], [2, 2, 2])),
        { op: 'createLight', id: 'l', spec: { kind: 'point', color: '#ffffff', intensity: 0.02, position: [0, 0, -50], distance: 150 } },
        { op: 'addChild', parent: 'g', child: 'l' },
      ],
      regions: GRID,
      rules: [{ region: 'g3_3', is: 'drawn' }, ...sameEverywhere(GRID), { row: 64, is: 'edges', channel: 0, threshold: 16 }],
    },
    {
      // A shadow-casting directional light under a group scaled 2, its position and target halved: in world space the
      // same light as SIDE_SUN. Its shadow extents are the adapter's (±250 mm), not scaled.
      name: "a casting directional light under a scaled group: the cube's shadow where SIDE_SUN puts it, on both (#136)",
      ops: [
        ...LIT_OPS,
        ...catcherOps(),
        ...STANDING_CUBE,
        ...groupOps('g', T([0, 0, 0], [0, 0, 0], [2, 2, 2])),
        { op: 'createLight', id: 'l', spec: { ...SIDE_SUN, position: [150, 0, 50], target: [0, 0, -100] } },
        { op: 'addChild', parent: 'g', child: 'l' },
      ],
      regions: SHADOW_REGIONS,
      rules: shadowRules(),
    },
    {
      // The extents themselves: a catcher 400 mm away, 800 mm square, and a 40 mm cube on it at y 300 mm, just outside
      // the ±250 mm directional shadow camera (the light 45° from +X, through the catcher's centre: y is square to it).
      // Under a group scaled 2, the extents stay ±250 mm, so the cube casts nothing on either engine; a scale that
      // reached them (±500 mm) would shadow the catcher left of the cube (region S, px 55..59 by 15..19).
      // Babylon.js widens even explicit ortho extents by shadowOrthoScale (0.1 a side, directionalLight.pure.js:233-238),
      // to ±300 mm, where the cube half cast (alpha 153): the adapter sets it to 0 (#169).
      name: 'a casting directional light under a scaled group: its shadow extents do not scale, on both (#136)',
      ops: [
        ...LIT_OPS,
        { op: 'createShadowCatcher', id: 'c', spec: { width: 800, depth: 800, opacity: 0.8 } },
        { op: 'setPosition', id: 'c', position: [0, 0, -400] },
        { op: 'addRoot', id: 'c' },
        ...meshOps('far', { shape: 'box', width: 40, depth: 40, height: 40 }, [0, 300, -380], true),
        ...groupOps('g', T([0, 0, 0], [0, 0, 0], [2, 2, 2])),
        { op: 'createLight', id: 'l', spec: { kind: 'directional', color: '#ffffff', intensity: 2, position: [200, 0, 0], target: [0, 0, -200], castShadow: true } },
        { op: 'addChild', parent: 'g', child: 'l' },
      ],
      regions: { C: [62, 9, 3, 3], S: [55, 15, 4, 4] },
      rules: [{ region: 'C', is: 'drawn' }, { region: 'C', is: 'same' }, { region: 'S', is: 'empty' }],
    },
    {
      // A tilted marker, the usual AR pose: its +Z towards the viewer, turned 30 deg about the view's X; the environment
      // turned 50 deg about the marker's +Z. A rotation that is not about the view's vertical does not commute with Babylon.js's quarter turn
      // about Y, so an inverse or a product taken in the wrong order shows here (the graph reviewer on #135).
      name: 'under a tilted anchor, the environment turns with the marker, the same on both (#135)',
      ops: [
        ...envSphere(1, 0.05),
        { op: 'createGroup', id: 'anchor' },
        { op: 'setMatrix', id: 'anchor', matrix: UPRIGHT },
        { op: 'addRoot', id: 'anchor' },
        { op: 'createEnvironment', id: 'env', spec: ENV({ rotation: 50 }), hdr: 'bands' },
        { op: 'addChild', parent: 'anchor', child: 'env' },
        { op: 'render', capture: 'upright' },
        { op: 'setMatrix', id: 'anchor', matrix: transformMatrix({ position: [0, 0, -300], rotation: [30, 0, 0], scale: 1 }) },
      ],
      regions: ENV_REGIONS,
      rules: [
        ...drawnEverywhere('upright'),
        ...drawnEverywhere(),
        ...Object.keys(ENV_REGIONS).map((region): Rule => ({ region, is: 'look' })),
        { region: 'top', is: 'changed', from: 'upright' },
      ],
    },
    // #137: tone mapping, each engine with its own names (neither promises the other's look): a mid-grey plane before
    // and after it, with an exposure of 2, which both apply under a tone mapping. The canvas stays transparent around
    // the plane: the camera video under it is never tone-mapped.
    {
      name: 'tone mapping on (#137): the object is drawn differently, and the canvas around it stays transparent',
      ops: [
        { op: 'createMaterial', id: 'grey', spec: mat({ color: [0.5, 0.5, 0.5] }) },
        ...plane('p', 40, 40, [0, 0, -80], 'grey'),
        { op: 'render', capture: 'plain' },
        {
          op: 'setRendererOption',
          three: { toneMapping: 'ACESFilmicToneMapping', toneMappingExposure: 2 },
          babylon: { toneMappingEnabled: true, toneMappingType: 'TONEMAPPING_ACES', exposure: 2 },
        },
      ],
      regions: TONE_REGIONS,
      rules: [
        { frame: 'plain', region: 'centre', is: 'drawn' },
        { frame: 'plain', region: 'corner', is: 'empty' },
        { frame: 'plain', region: 'centre', is: 'same' },
        { region: 'centre', is: 'drawn' },
        { region: 'corner', is: 'empty' },
        { region: 'centre', is: 'changed', from: 'plain' },
      ],
    },
    // #216: the helpers' lines, drawn through SceneHandle.createLines. 128 px, antialias off, 1 px per mm at z −64
    // (HELPER_GROUP), so the helpers' own coordinates stay as the nodes write them. `edges` reads a row that crosses
    // the lines across their width (the grid's row 50 crosses only its vertical lines; a row along a line gives two).
    {
      name: 'helper lines, axes of length 40: each axis its own colour, 1 px (#216)',
      ops: [...HELPER_GROUP, ...axesOps(40)],
      regions: { x: [74, 63, 10, 1], y: [64, 34, 1, 10] },
      rules: [
        { region: 'x', is: 'drawn' },
        { region: 'y', is: 'drawn' },
        { region: 'x', is: 'same' },
        { region: 'y', is: 'same' },
        { row: 63, is: 'edges' },
        { row: 40, is: 'edges' },
        // Row 40 crosses only the Y axis: lit in green only if it is green (not channel 0, which row 63's X axis owns).
        { row: 40, is: 'edges', channel: 1 },
      ],
    },
    {
      // The grid cases draw white, not HELPER_DEFAULTS.grid: `same` and `changed` read colour, and white keeps each
      // channel at its brightest, well away from black, whatever the default grey.
      name: 'helper lines, a grid of size 80 and step 20: five lines each way, 20 px apart (#216)',
      ops: [...HELPER_GROUP, ...linesOps('grid', gridSegments(80, 20).segments, '#ffffff')],
      regions: { line: [60, 83, 10, 1], gap: [66, 50, 16, 1] },
      rules: [
        { region: 'line', is: 'drawn' },
        { region: 'line', is: 'same' },
        { region: 'gap', is: 'empty' },
        { row: 50, is: 'edges' },
      ],
    },
    {
      name: 'helper lines, a marker outline of 60 x 40, centred: a closed rectangle (#216)',
      ops: [...HELPER_GROUP, ...linesOps('outline', outlineSegments(60, 40, true)!, HELPER_DEFAULTS.outline)],
      regions: { top: [60, 43, 10, 1], inside: [50, 60, 10, 10] },
      rules: [
        { region: 'top', is: 'drawn' },
        { region: 'top', is: 'same' },
        { region: 'inside', is: 'empty' },
        { row: 60, is: 'edges' },
        { row: 43, is: 'edges' },
      ],
    },
    {
      // The mesh is hidden, so only the lines of its box draw: bounds() counts hidden meshes. The box is 1 mm thick, so
      // its front and back edges fall on the same pixel.
      name: 'helper lines, the bounds box of a hidden box mesh: its edges, 1 px (#216)',
      ops: [
        ...HELPER_GROUP,
        { op: 'createGeometry', id: 'm_g', spec: { shape: 'box', width: 60, depth: 40, height: 1 } },
        { op: 'createMesh', id: 'm', geometry: 'm_g' },
        { op: 'addChild', parent: 'g', child: 'm' },
        { op: 'setVisible', id: 'm', visible: false },
        { op: 'bounds', id: 'm', into: 'g' },
      ],
      regions: { top: [60, 43, 10, 1], inside: [50, 60, 10, 10] },
      rules: [
        { region: 'top', is: 'drawn' },
        { region: 'top', is: 'same' },
        { region: 'inside', is: 'empty' },
        { row: 60, is: 'edges' },
        { row: 43, is: 'edges' },
      ],
    },
    {
      // setLines with more segments: the handle stays, the grid gets denser.
      name: 'helper lines, a grid of step 20 then 10, live (setLines): the edges of a row follow (#216)',
      ops: [
        ...HELPER_GROUP,
        ...linesOps('grid', gridSegments(80, 20).segments, '#ffffff'),
        { op: 'render', capture: 'before' },
        { op: 'setLines', id: 'grid', spec: { segments: gridSegments(80, 10).segments, color: '#ffffff' } },
      ],
      // `line` (row 83, y −20) is a line at both steps; `new` (row 73, y −10) is a gap at step 20 and a line at step 10,
      // so a setLines that did nothing on both engines fails here.
      regions: { line: [60, 83, 10, 1], new: [66, 73, 10, 1] },
      rules: [
        { frame: 'before', region: 'line', is: 'drawn' },
        { frame: 'before', region: 'line', is: 'same' },
        { frame: 'before', region: 'new', is: 'empty' },
        { frame: 'before', row: 50, is: 'edges' },
        { region: 'line', is: 'drawn' },
        { region: 'line', is: 'same' },
        { region: 'new', is: 'drawn' },
        { region: 'new', is: 'changed', from: 'before' },
        { row: 50, is: 'edges' },
      ],
    },
    {
      // The same segments, a new colour: the shape stays, the colour changes on both engines alike.
      name: 'helper lines, an outline whose colour changes live (setLines), #ff00ff then #20a040 (#216)',
      ops: [
        ...HELPER_GROUP,
        ...linesOps('outline', outlineSegments(60, 40, true)!, '#ff00ff'),
        { op: 'render', capture: 'before' },
        { op: 'setLines', id: 'outline', spec: { segments: outlineSegments(60, 40, true)!, color: '#20a040' } },
      ],
      regions: { top: [60, 43, 10, 1] },
      rules: [
        { frame: 'before', region: 'top', is: 'drawn' },
        { frame: 'before', region: 'top', is: 'same' },
        { frame: 'before', row: 60, is: 'edges' },
        { region: 'top', is: 'drawn' },
        { region: 'top', is: 'same' },
        { row: 60, is: 'edges' },
        { region: 'top', is: 'changed', from: 'before' },
      ],
    },

    // #219: fog. #215's six: black in white fog, linear 100–1000 and exp2 0.002, at 200, 500 and 800 mm. Linear at
    // 200 mm is the faintest: 9 levels on both, one above LOOK, so its `changed` still holds.
    ...(
      [
        ['linear 100–1000', WHITE_LINEAR_SPEC],
        ['exp2 0.002', WHITE_EXP2_SPEC],
      ] as const
    ).flatMap(([mode, spec]) =>
      [200, 500, 800].map(
        (d): Case => ({
          name: `fog (setFog), ${mode}, black in white at ${d} mm: the same on both (#219)`,
          ops: fogged(fogPlane(d, [0, 0, 0]), spec),
          regions: { c: FOG_C },
          rules: fogRules(['c']),
        }),
      ),
    ),
    {
      name: 'fog (setFog), #808080 in #3060c0, linear 100–1000 at 500 mm: the same on both (#219)',
      ops: fogged(fogPlane(500, GREY_808080), COLOURED_FOG_SPEC),
      regions: { c: FOG_C },
      rules: fogRules(['c']),
    },
    // Off-axis, under the studio's AR projection: Three.js fogs by view depth, Babylon.js's own fog by the radial
    // distance (19 % more in the corner); the plugin uses the view depth.
    ...(
      [
        ['linear 100–1000, black in white', WHITE_LINEAR_SPEC, [0, 0, 0]],
        ['exp2 0.002, black in white', WHITE_EXP2_SPEC, [0, 0, 0]],
        ['linear 100–1000, #808080 in #3060c0', COLOURED_FOG_SPEC, GREY_808080],
      ] as const
    ).map(
      ([what, spec, color]): Case => ({
        name: `fog (setFog), ${what} at 500 mm, off-axis (AR projection: centre, edge, corner): the same on both (#219)`,
        projection: AR_PROJECTION,
        ops: fogged(fogPlane(500, [...color]), spec),
        regions: FOG_OFF_AXIS,
        rules: fogRules(Object.keys(FOG_OFF_AXIS)),
      }),
    ),
    {
      // Through the adapter's createMaterial: its blending and premultiplied alpha under the plugin. A plane 500 mm wide
      // at 500 mm (px 32..96): alpha 128, so its outline is read at alpha 64.
      name: 'fog (setFog) on a half-transparent plane, #808080 at opacity 0.5 in #3060c0 linear 100–1000 at 500 mm: colour and alpha the same on both (#219)',
      ops: fogged([{ op: 'createMaterial', id: 'fm', spec: mat({ color: GREY_808080, opacity: 0.5 }) }, ...plane('fp', 500, 500, [0, 0, -500], 'fm')], COLOURED_FOG_SPEC),
      regions: { c: FOG_C },
      rules: [
        { frame: 'nofog', row: 64, is: 'edges', channel: 3, threshold: 64 },
        { frame: 'nofog', region: 'c', is: 'alpha', value: 128 },
        { frame: 'nofog', region: 'c', is: 'same' },
        { row: 64, is: 'edges', channel: 3, threshold: 64 },
        { region: 'c', is: 'alpha', value: 128 },
        { region: 'c', is: 'same' },
        { region: 'c', is: 'changed', from: 'nofog' },
      ],
    },
    {
      // #134's catcher and cube in dense fog (linear 50–250: the cube's front face at 150 mm half fogged, the catcher at
      // 200 mm 84 %): the shadow reads as it did without fog, while the cube, fogged, changes.
      name: 'fog (setFog) does not reach the shadow catcher: its shadow the same as without fog, the cube fogged, on both (#219)',
      ops: fogged([...LIT_OPS, ...lightOps(SIDE_SUN), ...catcherOps(), ...STANDING_CUBE], fogLinear('#3060c0', 50, 250)),
      regions: SHADOW_REGIONS,
      rules: [
        ...shadowRules().map((r): Rule => ({ ...r, frame: 'nofog' })),
        // Before the final frame's `same`, so a fogged shadow fails on this rule, on either engine alone.
        { region: 'S', is: 'unchanged', from: 'nofog' },
        ...shadowRules(),
        { region: 'C', is: 'changed', from: 'nofog' },
      ],
    },
    {
      // #216's outline at 64 mm in linear 10–150 fog (34 % there, if it reached them), in front of an unlit black plane at
      // 200 mm, fully fogged: the control that the fog is on.
      name: 'fog (setFog) does not reach lines (createLines): an outline the same as without fog, on both (#219)',
      ops: fogged(
        [
          ...HELPER_GROUP,
          ...linesOps('outline', outlineSegments(60, 40, true)!, '#ff00ff'),
          { op: 'createMaterial', id: 'bg', spec: mat({ color: [0, 0, 0] }) },
          ...plane('bgp', 600, 600, [0, 0, -200], 'bg'),
        ],
        fogLinear('#3060c0', 10, 150),
      ),
      regions: { top: [60, 43, 10, 1], bg: [10, 10, 4, 4] },
      rules: [
        { frame: 'nofog', region: 'top', is: 'drawn' },
        { frame: 'nofog', region: 'top', is: 'same' },
        { frame: 'nofog', region: 'bg', is: 'drawn' },
        { region: 'top', is: 'drawn' },
        // Before the final frame's `same`, so fogged lines fail on this rule, on either engine alone.
        { region: 'top', is: 'unchanged', from: 'nofog' },
        { region: 'top', is: 'same' },
        { region: 'bg', is: 'drawn' },
        { region: 'bg', is: 'changed', from: 'nofog' },
      ],
    },
    // An OpenPBRMaterial (KHR_materials_openpbr's class, a PushMaterial, not a PBRBaseMaterial) made by the harness in
    // the adapter's scene: the StudioFog plugin reaches it by class name. Three.js draws a MeshStandardMaterial. Black,
    // with no light: the pixel is the fog alone, its amount and its colour.
    ...(
      [
        ['black in white linear 100–1000', WHITE_LINEAR_SPEC],
        ['black in white exp2 0.002', WHITE_EXP2_SPEC],
        ['black in #3060c0 linear 100–1000', COLOURED_FOG_SPEC],
      ] as const
    ).map(
      ([what, spec]): Case => ({
        name: `fog (setFog) on an OpenPBR plane (Babylon.js OpenPBRMaterial, Three.js MeshStandardMaterial), ${what} at 500 mm: the same on both (#219)`,
        ops: fogged([...fogPlane(500, [0, 0, 0]), { op: 'setOpenPbrMaterial', mesh: 'fp', color: [0, 0, 0] }], spec),
        regions: { c: FOG_C },
        rules: fogRules(['c']),
      }),
    ),
    {
      // #215 never measured a lit, coloured PBR material in fog: a rough red-brown plane under a directional light,
      // in #3060c0 fog at 500 mm. The frame without fog is the lighting's own control (`same` there first).
      name: 'fog (setFog) on a lit, coloured scene.material (PBR, a directional light), #3060c0 linear 100–1000 at 500 mm: the same on both (#219)',
      ops: fogged([...SUN, { op: 'createMaterial', id: 'fm', spec: mat({ unlit: false, color: [0.75, 0.375, 0.25] }) }, ...plane('fp', 1500, 1500, [0, 0, -500], 'fm')], COLOURED_FOG_SPEC),
      regions: { c: FOG_C },
      rules: fogRules(['c']),
    },
    {
      // A textured scene.material (the quadrants, unlit) in coloured fog: a plane 1200 mm square at 500 mm fills the
      // view, a region in each quadrant.
      name: 'fog (setFog) on a textured scene.material (the quadrants), #3060c0 linear 100–1000 at 500 mm: the same on both (#219)',
      ops: fogged([{ op: 'createTexture', id: 't', source: 'quadrants', spec: tex() }, { op: 'createMaterial', id: 'fm', spec: mat(), map: 't' }, ...plane('fp', 1200, 1200, [0, 0, -500], 'fm')], COLOURED_FOG_SPEC),
      regions: { tl: [30, 30, 4, 4], tr: [94, 30, 4, 4], bl: [30, 94, 4, 4], br: [94, 94, 4, 4] },
      rules: fogRules(['tl', 'tr', 'bl', 'br']),
    },
    {
      // #220: a coloured mesh under a shared scene.material draws with a copy of its own, flagged (Three.js
      // vertexColors and transparent; Babylon.js hasVertexAlpha and ALPHABLEND), which writeMaterial would reset on a
      // setMaterial. A box beside it is the opaque control.
      name: 'custom geometry, RGBA alpha 0.5 under a shared scene.material at opacity 1, then a live setMaterial: still blended, the same on both (#220)',
      ops: [
        { op: 'createMaterial', id: 'sm', spec: mat() },
        ...customOps('c', rgbTri(20, 0.5), [-30, 0, -80], 'sm'),
        ...box('b', 30, [30, 0, -80]),
        { op: 'addRoot', id: 'b' },
        { op: 'render', capture: 'before' },
        { op: 'setMaterial', id: 'sm', spec: mat({ color: [0.5, 1, 0.5] }) },
      ],
      regions: { c: SIDE_BY_SIDE.L, b: SIDE_BY_SIDE.R },
      rules: [
        { frame: 'before', region: 'b', is: 'drawn' },
        { frame: 'before', region: 'c', is: 'alpha', value: 128 },
        { frame: 'before', region: 'c', is: 'same' },
        { frame: 'before', region: 'c', is: 'rgb', value: tinted([1, 1, 1], 0.5) },
        { region: 'b', is: 'drawn' },
        { region: 'c', is: 'alpha', value: 128 },
        { region: 'c', is: 'same' },
        { region: 'c', is: 'rgb', value: tinted([0.5, 1, 0.5], 0.5) },
        { region: 'c', is: 'changed', from: 'before' },
      ],
    },
    {
      // #220: a map's alpha on an RGBA custom mesh at opacity 1. Three.js multiplies the map's alpha in whatever the
      // material's transparency; Babylon.js reads it only with useAlphaFromAlbedoTexture, which the adapter sets on the
      // mesh's copy of the shared material when its colours are RGBA. A quad of half side 30 mm, 80 mm away (px 40..88),
      // vertex alpha 0.75, under a map whose centre half is cut out (px 52..76): row 64 crosses the quad's two edges and
      // the cutout's two.
      name: "custom geometry, RGBA vertex colours under a map with a cutout at opacity 1: the map's alpha counts, the same on both (#220)",
      ops: [
        { op: 'createTexture', id: 't', source: 'cutout', spec: tex() },
        { op: 'createMaterial', id: 'sm', spec: mat(), map: 't' },
        ...customOps(
          'q',
          meshSpec({
            positions: [-30, -30, 0, 30, -30, 0, 30, 30, 0, -30, 30, 0],
            indices: [0, 1, 2, 0, 2, 3],
            uvs: [0, 0, 1, 0, 1, 1, 0, 1],
            colors: perVertex(4, [...VCOLOUR, 0.75]),
          }),
          [0, 0, -80],
          'sm',
        ),
      ],
      regions: { rim: [43, 62, 4, 4], hole: [62, 62, 4, 4] },
      rules: [
        { row: 64, is: 'edges' },
        { region: 'hole', is: 'alpha', value: 0 },
        { region: 'rim', is: 'alpha', value: 191 },
        { region: 'rim', is: 'rgb', value: tinted([1, 1, 1], 0.75) },
        { region: 'rim', is: 'same' },
        { region: 'hole', is: 'same' },
      ],
    },
    {
      // #220: one shared scene.material on a coloured custom mesh and a box. The box keeps the shared material
      // itself, unflagged: it draws as it did before the custom mesh existed; a setMaterial reaches both.
      name: 'custom geometry, one shared scene.material on an RGB custom mesh and a box: the box unchanged by it, both follow a setMaterial, the same on both (#220)',
      ops: [
        { op: 'createMaterial', id: 'sm', spec: mat({ color: [0.8, 0.6, 0.4] }) },
        ...customOps('b', { shape: 'box', width: 30, depth: 30, height: 30 }, [30, 0, -80], 'sm'),
        { op: 'render', capture: 'nocustom' },
        ...customOps('c', rgbTri(), [-30, 0, -80], 'sm'),
        { op: 'render', capture: 'custom' },
        { op: 'setMaterial', id: 'sm', spec: mat({ color: [0.4, 0.6, 0.8] }) },
      ],
      regions: { c: SIDE_BY_SIDE.L, b: SIDE_BY_SIDE.R },
      rules: [
        { frame: 'nocustom', region: 'b', is: 'drawn' },
        { frame: 'nocustom', region: 'b', is: 'same' },
        { frame: 'custom', region: 'b', is: 'drawn' },
        { frame: 'custom', region: 'c', is: 'drawn' },
        { frame: 'custom', region: 'c', is: 'same' },
        { frame: 'custom', region: 'c', is: 'rgb', value: tinted([0.8, 0.6, 0.4]) },
        { frame: 'custom', region: 'b', is: 'same' },
        { frame: 'custom', region: 'b', is: 'unchanged', from: 'nocustom' },
        { region: 'b', is: 'drawn' },
        { region: 'c', is: 'drawn' },
        { region: 'b', is: 'same' },
        { region: 'c', is: 'same' },
        { region: 'c', is: 'rgb', value: tinted([0.4, 0.6, 0.8]) },
        { region: 'b', is: 'changed', from: 'custom' },
        { region: 'c', is: 'changed', from: 'custom' },
      ],
    },
    {
      name: 'custom geometry, a triangle counter-clockwise from +Z, side front: drawn, the same silhouette on both (#220)',
      ops: [{ op: 'createMaterial', id: 'sm', spec: mat() }, ...customOps('t', plainTri(), [0, 0, -80], 'sm')],
      regions: CENTRED,
      rules: [{ region: 'C', is: 'drawn' }, { region: 'C', is: 'same' }, { row: 56, is: 'edges' }, { row: 72, is: 'edges' }],
    },
    {
      // The adapters' winding: Babylon.js's indices are reversed per triangle (#215), so a clockwise one is a back face.
      name: 'custom geometry, the same triangle given clockwise, side front: culled on both, a counter-clockwise one beside it drawn (#220)',
      ops: [
        { op: 'createMaterial', id: 'sm', spec: mat() },
        ...customOps('cw', meshSpec({ positions: triPositions(20), indices: [0, 2, 1] }), [-30, 0, -80], 'sm'),
        ...customOps('ccw', plainTri(20), [30, 0, -80], 'sm'),
      ],
      regions: SIDE_BY_SIDE,
      rules: [{ region: 'L', is: 'empty' }, { region: 'R', is: 'drawn' }, { region: 'R', is: 'same' }],
    },
    {
      // Babylon.js draws nothing unindexed (#215, "facing"): its adapter gives 0…n−1, reversed.
      name: 'custom geometry, an unindexed triangle: drawn, the same silhouette on both (#220)',
      ops: [{ op: 'createMaterial', id: 'sm', spec: mat() }, ...customOps('t', meshSpec({ positions: triPositions(30) }), [0, 0, -80], 'sm')],
      regions: CENTRED,
      rules: [{ region: 'C', is: 'drawn' }, { region: 'C', is: 'same' }, { row: 56, is: 'edges' }, { row: 72, is: 'edges' }],
    },
    {
      name: 'custom geometry, RGB vertex colours (0.5, 0.25, 0.75), unlit: changed from a white triangle, the same on both (#220)',
      ops: [
        { op: 'createMaterial', id: 'sm', spec: mat() },
        ...customOps('w', plainTri(), [0, 0, -80], 'sm'),
        { op: 'render', capture: 'white' },
        { op: 'setVisible', id: 'w', visible: false },
        ...customOps('c', rgbTri(30), [0, 0, -80], 'sm'),
      ],
      regions: CENTRED,
      rules: [
        { frame: 'white', region: 'C', is: 'drawn' },
        { frame: 'white', region: 'C', is: 'same' },
        { region: 'C', is: 'drawn' },
        { region: 'C', is: 'same' },
        { region: 'C', is: 'changed', from: 'white' },
      ],
    },
    {
      // Colours are linear on both engines (#215): (0.5, 0.25, 0.75) is 188 / 137 / 225, not 128 / 64 / 191 (sRGB).
      name: 'custom geometry, RGB vertex colours read as linear: 188 / 137 / 225 on both (#220)',
      ops: [{ op: 'createMaterial', id: 'sm', spec: mat() }, ...customOps('c', rgbTri(30), [0, 0, -80], 'sm')],
      regions: CENTRED,
      rules: [{ region: 'C', is: 'drawn' }, { region: 'C', is: 'same' }, { region: 'C', is: 'rgb', value: VCOLOUR_PIXEL }],
    },
    {
      // No normals given: the core computes them, area-weighted (meshNormals), and both adapters draw those. #215's fan
      // at (−20, −20, −80): its first triangle (face normal +Z) covers px 48..96 across, 32..80 down. The shared vertex 0
      // gets (0.20, 0.05, 0.98), vertex 2 (0.16, 0, 0.99), vertex 1 (0, 0, 1): a light grazing from +X (70° from the
      // normal, intensity 3) brightens the first triangle near vertex 0 (v0) and at its middle (mid) against flat per-face
      // normals, and barely near vertex 1 (v1). The control frame `flat` draws the same fan unindexed, where the core
      // gives each face its own normal; `setGeometry` then gives the indexed fan with no normals.
      name: "custom geometry, no normals (#215's fan), lit by a grazing directional light: the core's area-weighted normals, not flat ones, the same on both (#220)",
      ops: [
        ...lightOps({ kind: 'directional', color: '#ffffff', intensity: 3, position: [94, 0, -46], target: [0, 0, -80] }, 'sun'),
        ...LIT_OPS,
        ...customOps('fan', meshSpec({ positions: FAN.indices.flatMap((i) => FAN.positions.slice(3 * i, 3 * i + 3)) }), [-20, -20, -80], 'lit'),
        { op: 'render', capture: 'flat' },
        { op: 'setGeometry', id: 'fan_g', spec: meshSpec(FAN) },
      ],
      regions: { v0: [52, 72, 4, 4], mid: [62, 62, 4, 4], v1: [82, 72, 4, 4] },
      rules: [
        ...(['v0', 'mid', 'v1'] as const).flatMap((region): Rule[] => [
          { frame: 'flat', region, is: 'drawn' },
          { frame: 'flat', region, is: 'same' },
          { frame: 'flat', region, is: 'rgb', value: FAN_FLAT_PIXEL[region] },
          { region, is: 'drawn' },
          { region, is: 'same' },
          { region, is: 'rgb', value: FAN_SMOOTH_PIXEL[region] },
        ]),
        { region: 'v0', is: 'changed', from: 'flat' },
        { region: 'mid', is: 'changed', from: 'flat' },
      ],
    },
    {
      // Normals given are used as given: the triangle with the core's (0, 0, 1), then the same positions with normals
      // turned away from the light, (−0.6, 0, 0.8): it darkens on both.
      name: 'custom geometry, normals given, lit: used as given, the same on both (#220)',
      ops: [
        ...SLANT_SUN,
        ...LIT_OPS,
        ...customOps('t', plainTri(), [0, 0, -80], 'lit'),
        { op: 'render', capture: 'computed' },
        { op: 'setGeometry', id: 't_g', spec: meshSpec({ positions: triPositions(30), indices: [0, 1, 2], normals: perVertex(3, [-0.6, 0, 0.8]) }) },
      ],
      regions: CENTRED,
      rules: [
        { frame: 'computed', region: 'C', is: 'drawn' },
        { frame: 'computed', region: 'C', is: 'same' },
        { region: 'C', is: 'drawn' },
        { region: 'C', is: 'same' },
        { region: 'C', is: 'changed', from: 'computed' },
      ],
    },
    {
      // The mesh's own material (createMesh's), lit: RGBA blends at alpha 0.5; an RGB mesh beside it stays opaque.
      name: "custom geometry, RGBA alpha 0.5 on the mesh's own material, lit: blended, an RGB one opaque, the same on both (#220)",
      ops: [...SLANT_SUN, ...customOps('c', rgbTri(20, 0.5), [-30, 0, -80]), ...customOps('o', rgbTri(20), [30, 0, -80])],
      regions: SIDE_BY_SIDE,
      rules: [
        { region: 'R', is: 'drawn' },
        { region: 'R', is: 'same' },
        { region: 'L', is: 'alpha', value: 128 },
        { region: 'L', is: 'same' },
        { region: 'L', is: 'sameAlpha' },
      ],
    },
    {
      // uvs as given: a quad of 60 mm at 50 mm (px 26..102), uv (0, 0) at its (−, −) corner, the quadrants image the
      // same way up as on a plane (#133). The plan names a data texture; the adapters' textures are images (createTexture),
      // so the quadrants canvas stands in, each quadrant pinned so a flip both engines shared would not pass.
      name: 'custom geometry, uvs with the quadrants texture, unlit: each quadrant where its uvs put it, the same on both (#220)',
      ops: [
        { op: 'createTexture', id: 'tx', source: 'quadrants', spec: tex() },
        { op: 'createMaterial', id: 'sm', spec: mat(), map: 'tx' },
        ...customOps('q', meshSpec({ positions: [-30, -30, 0, 30, -30, 0, 30, 30, 0, -30, 30, 0], indices: [0, 1, 2, 0, 2, 3], uvs: [0, 0, 1, 0, 1, 1, 0, 1] }), [0, 0, -50], 'sm'),
      ],
      regions: { tl: [36, 36, 8, 8], tr: [84, 36, 8, 8], bl: [36, 84, 8, 8], br: [84, 84, 8, 8] },
      rules: (
        [
          ['tl', [255, 0, 0]],
          ['tr', [0, 255, 0]],
          ['bl', [0, 0, 255]],
          ['br', [255, 255, 255]],
        ] as const
      ).flatMap(([region, value]): Rule[] => [{ region, is: 'drawn' }, { region, is: 'same' }, { region, is: 'rgb', value: [...value] }]),
    },
    {
      // setGeometry on a running scene: the triangle moves from the left to the right of the mesh's origin.
      name: 'custom geometry, a live setGeometry from one shape to another: the mesh follows, the same on both (#220)',
      ops: [{ op: 'createMaterial', id: 'sm', spec: mat() }, ...customOps('t', plainTri(20, -30), [0, 0, -80], 'sm'), { op: 'render', capture: 'first' }, { op: 'setGeometry', id: 't_g', spec: plainTri(20, 30) }],
      regions: SIDE_BY_SIDE,
      rules: [
        { frame: 'first', region: 'L', is: 'drawn' },
        { frame: 'first', region: 'R', is: 'empty' },
        { frame: 'first', region: 'L', is: 'same' },
        { region: 'R', is: 'drawn' },
        { region: 'L', is: 'empty' },
        { region: 'R', is: 'same' },
        { region: 'L', is: 'changed', from: 'first' },
        { region: 'R', is: 'changed', from: 'first' },
      ],
    },
    {
      // A coloured mesh under a shared material draws with its copy; plain data gives it the shared material back.
      name: "custom geometry, a live setGeometry from RGB to no colours under a shared scene.material: the material's own colour, the same on both (#220)",
      ops: [
        { op: 'createMaterial', id: 'sm', spec: mat({ color: [0.8, 0.6, 0.4] }) },
        ...customOps('t', rgbTri(30), [0, 0, -80], 'sm'),
        { op: 'render', capture: 'coloured' },
        { op: 'setGeometry', id: 't_g', spec: plainTri() },
      ],
      regions: CENTRED,
      rules: [
        { frame: 'coloured', region: 'C', is: 'drawn' },
        { frame: 'coloured', region: 'C', is: 'same' },
        { frame: 'coloured', region: 'C', is: 'rgb', value: tinted([0.8, 0.6, 0.4]) },
        { region: 'C', is: 'drawn' },
        { region: 'C', is: 'same' },
        { region: 'C', is: 'rgb', value: [204, 153, 102] },
        { region: 'C', is: 'changed', from: 'coloured' },
      ],
    },
    {
      // geometry.custom's output before any valid data: no vertices (EMPTY_CUSTOM). readMeshData refuses it, so the
      // spec is written as the core's constant is. On its own material and on a shared one, beside a drawn box.
      name: 'custom geometry, an empty geometry beside a box: nothing drawn where it is, the box drawn, no throw, on both (#220)',
      ops: [
        { op: 'createMaterial', id: 'sm', spec: mat() },
        ...customOps('e', { shape: 'custom', positions: [], normals: [] }, [-30, 0, -80]),
        ...customOps('es', { shape: 'custom', positions: [], normals: [] }, [-30, 0, -80], 'sm'),
        ...box('b', 30, [30, 0, -80]),
        { op: 'addRoot', id: 'b' },
      ],
      regions: SIDE_BY_SIDE,
      rules: [{ region: 'L', is: 'empty' }, { region: 'R', is: 'drawn' }, { region: 'R', is: 'same' }],
    },
    {
      // One RGBA mesh that overlaps itself: two parallel quads, the near one (red, 20 mm half side, at the mesh's origin)
      // first in index order, the far one (blue, 30 mm, 20 mm behind) after it; at 60 mm both cover the region O. If both
      // blend, the far one is drawn over the near one: (64, 0, 128) at alpha 191 (0.5 + 0.5 × 0.5); if the near one wrote
      // depth, the far one is rejected: (128, 0, 0) at 128. A box beside them is the opaque control.
      name: 'custom geometry, one RGBA mesh at alpha 0.5 overlapping itself, far triangles after near ones: both blend, the same on both (#220)',
      ops: [
        { op: 'createMaterial', id: 'sm', spec: mat() },
        ...customOps(
          'm',
          meshSpec({
            positions: [-20, -20, 0, 20, -20, 0, 20, 20, 0, -20, 20, 0, -30, -30, -20, 30, -30, -20, 30, 30, -20, -30, 30, -20],
            indices: [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7],
            colors: [...perVertex(4, [1, 0, 0, 0.5]), ...perVertex(4, [0, 0, 1, 0.5])],
          }),
          [0, 0, -60],
          'sm',
        ),
        ...box('b', 20, [45, 0, -80]),
        { op: 'addRoot', id: 'b' },
      ],
      regions: { O: [60, 60, 8, 8], b: [102, 62, 4, 4] },
      rules: [
        { region: 'b', is: 'drawn' },
        { region: 'O', is: 'same' },
        { region: 'O', is: 'sameAlpha' },
        { region: 'O', is: 'alpha', value: 191 },
        { region: 'O', is: 'rgb', value: [64, 0, 128] },
      ],
    },
  ];

  const FINAL = 'final';
  const frameOf = (r: Rule) => r.frame ?? FINAL;
  interface Shot {
    regions: Record<string, number[]>;
    /** By `<row>/<channel>`. */
    rows: Record<string, number[]>;
    bounds: Record<string, { min: V3; max: V3 }>;
  }
  /** One engine's frames, by name: FINAL and each capture. */
  type Shots = Record<string, Shot>;
  const measure = (page: Page, c: Case) => {
    // What each frame reads: every region; the rows and bounds its rules name.
    const needs: Record<string, { rows: Array<[number, number]>; ids: string[] }> = {};
    for (const r of [...c.rules, ...(c.known?.rules ?? [])]) {
      const n = (needs[frameOf(r)] ??= { rows: [], ids: [] });
      if ('row' in r) n.rows.push([r.row, r.channel ?? 3]);
      if ('bounds' in r) n.ids.push(r.bounds);
      if ('is' in r && (r.is === 'changed' || r.is === 'unchanged')) needs[r.from] ??= { rows: [], ids: [] };
    }
    return onBoth(
      page,
      128,
      () =>
        page.evaluate(
          async ([ops, regions, needs, final]) => {
            const H = (window as never as { H: Harness }).H;
            const out: Record<string, Shot> = {};
            const read = (frame: string) => {
              const shot: Shot = { regions: {}, rows: {}, bounds: {} };
              for (const [k, [x, y, w, h]] of Object.entries(regions)) shot.regions[k] = H.region(x, y, w, h);
              for (const [y, c] of needs[frame]?.rows ?? []) shot.rows[`${y}/${c}`] = H.channelRow(y, c);
              for (const id of needs[frame]?.ids ?? []) shot.bounds[id] = H.adapterBounds(id);
              out[frame] = shot;
            };
            await H.buildAdapterScene(ops, read);
            H.render();
            read(final);
            return out;
          },
          [c.ops, c.regions ?? {}, needs, FINAL] as const,
        ),
      true,
      c.projection ? { projection: [...c.projection] } : {},
    );
  };

  /** Where the row turns lit (alpha > 128) or unlit: the first pixel after the change, the row's length if it ends lit. */
  const transitionsOf = (row: number[], threshold = 128) => {
    const out: number[] = [];
    for (let i = 0; i <= row.length; i++) if ((i < row.length && row[i] > threshold) !== (i > 0 && row[i - 1] > threshold)) out.push(i);
    return out;
  };
  function check(all: Record<Engine, Shots>, rule: Rule) {
    const frame = frameOf(rule);
    const r = { three: all.three[frame], babylon: all.babylon[frame] };
    for (const engine of ENGINES) expect(r[engine], `${engine}: frame "${frame}" was read`).toBeDefined();
    const at = frame === FINAL ? '' : ` (frame "${frame}")`;
    if ('row' in rule) {
      const key = `${rule.row}/${rule.channel ?? 3}`;
      const t = transitionsOf(r.three.rows[key], rule.threshold);
      const b = transitionsOf(r.babylon.rows[key], rule.threshold);
      const msg = `row ${rule.row}${at} transitions: three ${t} / babylon ${b}`;
      expect(t.length, `${msg}: something drawn on Three.js`).toBeGreaterThan(0);
      expect(b.length, `${msg}: something drawn on Babylon.js`).toBeGreaterThan(0);
      expect(b.length, msg).toBe(t.length);
      expect(Math.max(...t.map((x, i) => Math.abs(x - b[i]))), msg).toBeLessThanOrEqual(EDGE);
    } else if ('bounds' in rule) {
      for (const engine of ENGINES) {
        const got = r[engine].bounds[rule.bounds];
        for (let i = 0; i < 3; i++) {
          expect(Math.abs(got.min[i] - rule.min[i]), `${engine} ${rule.bounds} min[${i}] ${got.min[i]}`).toBeLessThanOrEqual(GEOMETRY);
          expect(Math.abs(got.max[i] - rule.max[i]), `${engine} ${rule.bounds} max[${i}] ${got.max[i]}`).toBeLessThanOrEqual(GEOMETRY);
        }
      }
    } else {
      const t = r.three.regions[rule.region];
      const b = r.babylon.regions[rule.region];
      if (rule.is === 'drawn' || rule.is === 'empty' || rule.is === 'alpha') {
        const value = rule.is === 'alpha' ? rule.value : 0;
        for (const engine of ENGINES) {
          const a = r[engine].regions[rule.region][3];
          const msg = `${engine} ${rule.region}${at} alpha ${a}`;
          if (rule.is === 'drawn') expect(a, msg).toBeGreaterThanOrEqual(250);
          else if (rule.is === 'empty') expect(a, msg).toBeLessThanOrEqual(2);
          else expect(Math.abs(a - value), `${msg}, expected ${value}`).toBeLessThanOrEqual(SAME);
        }
      } else if (rule.is === 'matches') {
        for (const engine of ENGINES) {
          const [x, y] = [r[engine].regions[rule.region], r[engine].regions[rule.other]];
          expect(Math.max(maxDiff(x, y), Math.abs(x[3] - y[3])), `${engine} ${rule.region} / ${rule.other}${at}: ${x} / ${y}`).toBeLessThanOrEqual(SAME);
        }
      } else if (rule.is === 'look') {
        const judged = [0, 1, 2].filter((ch) => t[ch] >= 30 && t[ch] <= 225);
        expect(judged.length, `${rule.region}${at}: no channel in 30..225 on Three.js (${t})`).toBeGreaterThan(0);
        expect(Math.max(...judged.map((ch) => Math.abs(b[ch] - t[ch]))), `${rule.region}${at} look: ${t} / ${b}`).toBeLessThanOrEqual(LOOK);
      } else if (rule.is === 'changed') {
        for (const engine of rule.engine ? [rule.engine] : ENGINES) {
          const before = r[engine] && all[engine][rule.from]?.regions[rule.region];
          expect(before, `${engine}: frame "${rule.from}" was read`).toBeDefined();
          const now = r[engine].regions[rule.region];
          expect(maxDiff(now, before!), `${engine} ${rule.region}${at} against "${rule.from}": ${before} → ${now}`).toBeGreaterThan(LOOK);
        }
      } else if (rule.is === 'unchanged') {
        for (const engine of ENGINES) {
          const before = all[engine][rule.from]?.regions[rule.region];
          expect(before, `${engine}: frame "${rule.from}" was read`).toBeDefined();
          const now = r[engine].regions[rule.region];
          expect(Math.max(maxDiff(now, before!), Math.abs(now[3] - before![3])), `${engine} ${rule.region}${at} against "${rule.from}": ${before} → ${now}`).toBeLessThanOrEqual(SAME);
        }
      } else if (rule.is === 'rgb') {
        for (const engine of ENGINES) {
          const v = r[engine].regions[rule.region];
          expect(maxDiff(v, rule.value), `${engine} ${rule.region}${at} ${rgb(v)}, expected ${rule.value}`).toBeLessThanOrEqual(SAME);
        }
      } else if (rule.is === 'sameAlpha') expect(Math.abs(b[3] - t[3]), `${rule.region}${at} alpha: ${t[3]} / ${b[3]}`).toBeLessThanOrEqual(SAME);
      else expect(Math.max(maxDiff(b, t), Math.abs(b[3] - t[3])), `${rule.region}${at}: ${t} / ${b}`).toBeLessThanOrEqual(SAME);
    }
  }

  for (const c of CASES) {
    // Every frame a case reads must see something drawn, or a blank frame (alpha 0 on both) would pass its `same`,
    // `sameAlpha` and `empty` rules. A capture no rule reads, or a rule on a frame never captured, is a mistake too.
    const captures = c.ops.flatMap((o) => (o.op === 'render' && o.capture !== undefined ? [o.capture] : []));
    if (new Set(captures).size !== captures.length || captures.includes(FINAL)) throw new Error(`case "${c.name}": captures must be unique and not "${FINAL}"`);
    for (const frame of [FINAL, ...captures]) {
      const kinds = new Set<string>(c.rules.filter((r) => frameOf(r) === frame).map((r) => ('row' in r ? 'edges' : 'bounds' in r ? 'bounds' : r.is)));
      if (!['drawn', 'edges', 'bounds'].some((k) => kinds.has(k))) throw new Error(`case "${c.name}", frame "${frame}": no drawn, edges or bounds rule`);
      if (kinds.has('empty') && !kinds.has('drawn')) throw new Error(`case "${c.name}", frame "${frame}": an empty rule needs a drawn one in the same frame`);
    }
    for (const r of [...c.rules, ...(c.known?.rules ?? [])])
      for (const f of [frameOf(r), ...('is' in r && (r.is === 'changed' || r.is === 'unchanged') ? [r.from] : [])])
        if (f !== FINAL && !captures.includes(f)) throw new Error(`case "${c.name}": no render captures frame "${f}"`);
    test(c.known ? `pinned: ${c.name}` : c.name, async ({ page }) => {
      const r = await measure(page, c);
      console.log('scene handle', c.name, JSON.stringify(r.three), JSON.stringify(r.babylon));
      for (const rule of c.rules) check(r, rule);
      if (c.known)
        for (const engine of ENGINES)
          for (const [k, v] of Object.entries(c.known.pinned[engine]))
            expect(Math.max(...r[engine][FINAL].regions[k].map((x, i) => Math.abs(x - v[i]))), `${engine} ${k} ${r[engine][FINAL].regions[k]}`).toBeLessThanOrEqual(1);
    });
    if (c.known) {
      const known = c.known;
      test(`known difference (${known.issue}): ${c.name}`, async ({ page }) => {
        test.fail(true, known.why);
        const r = await measure(page, c);
        for (const rule of known.rules) check(r, rule);
      });
    }
  }

  // The ruling on #135: the neutral source promises an offline, room-like soft light on both engines, not the same look.
  // Three.js's RoomEnvironment against the room the studio writes for Babylon.js: measured and logged here (the report
  // records it), not asserted.
  test('the neutral environment works offline on both: ready, lit, and its intensity scales (#135)', async ({ page }) => {
    const outside: string[] = [];
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith('http') && !/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(url)) {
        outside.push(url);
        return route.abort();
      }
      return route.continue();
    });
    const at = (metalness: number, roughness: number, intensity: number): Case => ({
      name: 'neutral',
      // A mid-grey rough sphere, so that intensity 2 stays below white on both.
      ops: [...envSphere(metalness, roughness, metalness ? 1 : 0.5), { op: 'createEnvironment', id: 'env', spec: { source: 'neutral', intensity, rotation: 0 } }, { op: 'addRoot', id: 'env' }],
      regions: ENV_REGIONS,
      rules: [],
    });
    const dim = await measure(page, at(0, 1, 0.5));
    const one = await measure(page, at(0, 1, 1));
    const bright = await measure(page, at(0, 1, 2));
    const mirror = await measure(page, at(1, 0.05, 1));
    const residual = (r: typeof one) => Object.fromEntries(Object.keys(ENV_REGIONS).map((k) => [k, maxDiff(r.three[FINAL].regions[k], r.babylon[FINAL].regions[k])]));
    console.log('neutral environment', JSON.stringify({ dim, one, bright, mirror, residual: { rough: residual(one), mirror: residual(mirror) } }));
    for (const engine of ENGINES)
      for (const k of Object.keys(ENV_REGIONS)) {
        const [d, o, b] = [dim, one, bright].map((r) => r[engine][FINAL].regions[k]);
        expect(o[3], `${engine} ${k} drawn`).toBeGreaterThanOrEqual(250);
        expect(Math.max(...o.slice(0, 3)), `${engine} ${k}: lit (${o})`).toBeGreaterThan(30);
        expect(Math.min(o[0] - d[0], b[0] - o[0]), `${engine} ${k}: 0.5 ${d}, 1 ${o}, 2 ${b}`).toBeGreaterThan(0);
        expect(maxDiff(b, d), `${engine} ${k}: 2 against 0.5`).toBeGreaterThan(LOOK);
      }
    expect(outside, 'nothing fetched from the network').toEqual([]);
  });
});

test.describe('conformance: materials (MeshStandardMaterial against PBRMaterial, exact sRGB, k = 1)', () => {
  // A plane turned 45° about X and a light 45° from its normal on the other side: the mirror direction, and so the
  // highlight, falls at the centre of the view. Two regions, each with its own intensity so that it lands unclipped.
  const scene = (color: string, metalness: number, roughness: number, I: number): SceneDesc => ({
    size: 128,
    objects: [{ shape: 'plane', size: 160, position: [0, 0, -60], rotation: [45, 0, 0], material: { kind: 'pbr', color, metalness, roughness } }],
    lights: [{ kind: 'directional', intensity: I, direction: [0, 1, 0], position: [0, 0, -60] }],
  });
  const REGIONS = { highlight: [60, 60, 8, 8], diffuse: [60, 16, 8, 8] } as const;
  type Region = keyof typeof REGIONS;
  /** Measured; 'look' where the residual exceeds SAME (8/255 at most), with the residual in the report. */
  const GRID: Array<{ color: string; metalness: number; roughness: number; expect: Record<Region, 'same' | 'look' | 'rejected'> }> = [
    { color: '#808080', metalness: 0, roughness: 0.2, expect: { highlight: 'look', diffuse: 'same' } },
    { color: '#808080', metalness: 0, roughness: 0.6, expect: { highlight: 'same', diffuse: 'same' } },
    { color: '#808080', metalness: 0, roughness: 1, expect: { highlight: 'same', diffuse: 'same' } },
    { color: '#808080', metalness: 1, roughness: 0.2, expect: { highlight: 'same', diffuse: 'same' } },
    { color: '#808080', metalness: 1, roughness: 0.6, expect: { highlight: 'same', diffuse: 'same' } },
    { color: '#808080', metalness: 1, roughness: 1, expect: { highlight: 'same', diffuse: 'look' } },
    { color: '#c04040', metalness: 0, roughness: 0.2, expect: { highlight: 'look', diffuse: 'same' } },
    { color: '#c04040', metalness: 0, roughness: 0.6, expect: { highlight: 'same', diffuse: 'same' } },
    { color: '#c04040', metalness: 0, roughness: 1, expect: { highlight: 'same', diffuse: 'same' } },
    { color: '#c04040', metalness: 1, roughness: 0.2, expect: { highlight: 'same', diffuse: 'same' } },
    { color: '#c04040', metalness: 1, roughness: 0.6, expect: { highlight: 'same', diffuse: 'same' } },
    { color: '#c04040', metalness: 1, roughness: 1, expect: { highlight: 'look', diffuse: 'look' } },
  ];

  async function sample(page: Page, desc: SceneDesc, region: Region) {
    return (await shoot(page, desc, { v: REGIONS[region] as unknown as [number, number, number, number] })).v;
  }

  for (const c of GRID) {
    for (const region of ['highlight', 'diffuse'] as const) {
      test(`${c.color}, metalness ${c.metalness}, roughness ${c.roughness}: ${region} (${c.expect[region]})`, async ({ page }) => {
        // The intensity that puts Three.js's brightest channel near sRGB 128, found on Three.js (linear in I).
        await open(page, 'three', 128);
        let I = 1;
        let three = await sample(page, scene(c.color, c.metalness, c.roughness, I), region);
        for (let i = 0; i < 4 && !(Math.max(...rgb(three)) >= 110 && Math.max(...rgb(three)) <= 150); i++) {
          const top = Math.max(...rgb(three));
          I *= top >= 250 ? 1 / 8 : top <= 2 ? 64 : 0.216 / toLinear(top);
          three = await sample(page, scene(c.color, c.metalness, c.roughness, I), region);
        }
        await open(page, 'babylon', 128, true);
        const babylon = await sample(page, scene(c.color, c.metalness, c.roughness, I), region);
        const residual = maxDiff(babylon, three);
        console.log('material', c.color, c.metalness, c.roughness, region, `I ${I.toFixed(3)}`, rgb(three), rgb(babylon), residual);
        // The clipping rule on the brightest channel: a darker channel of a saturated colour is reported, not judged.
        const usable = Math.max(...rgb(three)) >= 30 && Math.max(...rgb(three)) <= 225;
        if (c.expect[region] === 'rejected') return void expect(usable).toBe(false);
        expect(usable, `three ${rgb(three)}`).toBe(true);
        const channels = [0, 1, 2].filter((k) => three[k] >= 30 && three[k] <= 225);
        const judged = Math.max(...channels.map((k) => Math.abs(babylon[k] - three[k])));
        if (c.expect[region] === 'same') expect(judged).toBeLessThanOrEqual(SAME);
        else {
          expect(judged).toBeGreaterThan(SAME);
          expect(judged).toBeLessThanOrEqual(LOOK);
        }
      });
    }
  }

  test('side: back and double show a plane facing away on both', async ({ page }) => {
    for (const side of ['back', 'double'] as const) {
      const desc: SceneDesc = { size: 128, objects: [{ ...FILL, rotation: [0, 180, 0], material: { kind: 'basic', color: '#ffffff', side } }], lights: [] };
      const r = await onBoth(page, 128, () => shoot(page, desc, { c: CENTRE }));
      for (const engine of ENGINES) expect(r[engine].c[3], `${engine} ${side}`).toBe(255);
    }
  });

  test('double side: a back face lit from behind is lit on Three.js; Babylon.js needs twoSidedLighting', async ({ page }) => {
    // The plane faces away (its back towards the camera); the light comes from the camera's side.
    const desc = (twoSidedLighting: boolean): SceneDesc => ({
      size: 128,
      objects: [{ ...FILL, rotation: [0, 180, 0], material: { kind: 'pbr', color: '#808080', side: 'double', noSpecular: true, twoSidedLighting } }],
      lights: [{ kind: 'directional', intensity: 3, direction: D45 }],
    });
    const plain = await onBoth(page, 128, () => shoot(page, desc(false), { c: CENTRE }));
    await open(page, 'babylon', 128, true);
    const twoSided = await shoot(page, desc(true), { c: CENTRE });
    console.log('double side', rgb(plain.three.c), rgb(plain.babylon.c), rgb(twoSided.c));
    expect(unclipped(plain.three.c)).toBe(true);
    expect(maxDiff(plain.babylon.c, plain.three.c)).toBeGreaterThan(LOOK);
    expect(maxDiff(twoSided.c, plain.three.c)).toBeLessThanOrEqual(SAME);
  });
});

test.describe('conformance: opacity over the camera (framebuffer RGBA, then the page)', () => {
  // The canvas is composited over the camera video. Both engines' framebuffers hold colour × alpha, and both contexts
  // are premultiplied (the Babylon.js adapter's since #144; before, the page multiplied by alpha a second time). A
  // half-transparent unlit plane of #c08040 over a clear canvas, then over a #4080c0 element.
  const BG = [0x40, 0x80, 0xc0];
  const desc: SceneDesc = { size: 128, objects: [{ ...FILL, material: { kind: 'basic', color: '#c08040', opacity: 0.5 } }], lights: [] };
  /** The page's composite of a framebuffer pixel from a premultiplied context (both, checked by the calibration). */
  const composite = (px: number[]) => {
    const a = px[3] / 255;
    return [0, 1, 2].map((k) => px[k] + BG[k] * (1 - a));
  };

  async function screenshotCentre(page: Page) {
    await page.evaluate((bg) => {
      const back = document.createElement('div');
      back.style.cssText = `position:absolute;left:0;top:0;width:128px;height:128px;background:rgb(${bg.join(',')})`;
      document.body.prepend(back);
      const canvas = document.querySelector('canvas')!;
      canvas.style.zIndex = '1';
    }, BG);
    await page.evaluate(() => (window as never as { H: Harness }).H.render());
    const png = await page.screenshot({ clip: { x: 60, y: 60, width: 8, height: 8 } });
    return page.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = c.height = 8;
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, 8, 8).data;
      const sum = [0, 0, 0];
      for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += d[i + k];
      return sum.map((v) => v / 64);
    }, png.toString('base64'));
  }

  const measure = async (page: Page) => {
    const out = {} as Record<Engine, { framebuffer: number[]; computed: number[]; screen: number[] }>;
    for (const engine of ENGINES) {
      await open(page, engine, 128, true);
      const framebuffer = (await shoot(page, desc, { c: CENTRE })).c;
      const computed = composite(framebuffer);
      const screen = await screenshotCentre(page);
      out[engine] = { framebuffer, computed, screen };
    }
    console.log('opacity', JSON.stringify(out));
    return out;
  };

  test('pinned: the framebuffer, the computed composite and the screenshot agree, per engine', async ({ page }) => {
    const r = await measure(page);
    for (const engine of ENGINES) {
      expect(r[engine].framebuffer[3], engine).toBeCloseTo(128, -1);
      expect(maxDiff(r[engine].screen, r[engine].computed), `${engine} screen ${rgb(r[engine].screen)} computed ${r[engine].computed}`).toBeLessThanOrEqual(SAME);
    }
    // 0.5 · #c08040 + 0.5 · #4080c0 in sRGB values, as the page blends.
    for (const engine of ENGINES) expect(maxDiff(r[engine].screen, [128, 128, 128]), `${engine} ${rgb(r[engine].screen)}`).toBeLessThanOrEqual(SAME);
  });

  test('a half-transparent object looks the same over the camera on both adapters (#144)', async ({ page }) => {
    const r = await measure(page);
    expect(maxDiff(r.babylon.screen, r.three.screen)).toBeLessThanOrEqual(SAME);
  });

  // #155: two overlapping half-transparent boxes (OVERLAP_OPS) over the page. Where both cover it, a quarter of the
  // background shows through on Three.js (framebuffer alpha 0.75); the page composites the framebuffer as premultiplied.
  test('two overlapping half-transparent objects let the same camera through on both adapters (#155)', async ({ page }) => {
    const out = {} as Record<Engine, Record<string, { framebuffer: number[]; screen: number[] }>>;
    for (const engine of ENGINES) {
      await open(page, engine, 128);
      const framebuffer = await page.evaluate(
        async ([ops, regions]) => {
          const H = (window as never as { H: Harness }).H;
          await H.buildAdapterScene(ops);
          H.render();
          return Object.fromEntries(Object.entries(regions).map(([k, [x, y, w, h]]) => [k, H.region(x, y, w, h)]));
        },
        [OVERLAP_OPS, OVERLAP_REGIONS] as const,
      );
      await page.evaluate((bg) => {
        const back = document.createElement('div');
        back.style.cssText = `position:absolute;left:0;top:0;width:128px;height:128px;background:rgb(${bg.join(',')})`;
        document.body.prepend(back);
        document.querySelector('canvas')!.style.zIndex = '1';
      }, BG);
      await page.evaluate(() => (window as never as { H: Harness }).H.render());
      out[engine] = {};
      for (const k of ['near', 'both', 'far']) {
        const [x, y, w, h] = OVERLAP_REGIONS[k];
        const png = await page.screenshot({ clip: { x, y, width: w, height: h } });
        const screen = await page.evaluate(
          async ([b64, n]) => {
            const img = new Image();
            img.src = `data:image/png;base64,${b64}`;
            await img.decode();
            const c = document.createElement('canvas');
            c.width = img.width;
            c.height = img.height;
            const g = c.getContext('2d')!;
            g.drawImage(img, 0, 0);
            const d = g.getImageData(0, 0, img.width, img.height).data;
            const sum = [0, 0, 0];
            for (let i = 0; i < d.length; i += 4) for (let q = 0; q < 3; q++) sum[q] += d[i + q];
            return sum.map((v) => v / n);
          },
          [png.toString('base64'), w * h] as const,
        );
        out[engine][k] = { framebuffer: framebuffer[k], screen };
      }
    }
    console.log('overlap opacity', JSON.stringify(out));
    for (const engine of ENGINES) {
      // The control: one box alone lets half the background through on both, as #144 left it.
      for (const k of ['near', 'far']) expect(Math.abs(out[engine][k].framebuffer[3] - 128), `${engine} ${k} alpha ${out[engine][k].framebuffer}`).toBeLessThanOrEqual(SAME);
      // The page composites what the framebuffer holds, on each engine.
      for (const k of ['near', 'both', 'far']) {
        const { framebuffer, screen } = out[engine][k];
        expect(maxDiff(screen, composite(framebuffer)), `${engine} ${k} screen ${rgb(screen)} computed ${composite(framebuffer)}`).toBeLessThanOrEqual(SAME);
      }
    }
    for (const k of ['near', 'both', 'far']) {
      expect(maxDiff(out.babylon[k].screen, out.three[k].screen), `${k} screen: three ${rgb(out.three[k].screen)} / babylon ${rgb(out.babylon[k].screen)}`).toBeLessThanOrEqual(SAME);
    }
  });

  // #153: a half-transparent glTF material under a directional light (GLTF_HIGHLIGHT_OPS), over the page: its
  // highlight, near pixel (77, 83), and a region away from it. Framebuffer alpha and the page's composite, both engines.
  test('a half-transparent glTF material over the camera: the same at its highlight on both adapters (#153)', async ({ page }) => {
    const spots = { highlight: [75, 81, 4, 4], away: [44, 44, 4, 4] } as const;
    const out = {} as Record<Engine, Record<string, { framebuffer: number[]; screen: number[] }>>;
    for (const engine of ENGINES) {
      await open(page, engine, 128);
      const framebuffer = await page.evaluate(
        async ([ops, spots]) => {
          const H = (window as never as { H: Harness }).H;
          await H.buildAdapterScene(ops);
          H.render();
          return Object.fromEntries(Object.entries(spots).map(([k, [x, y, w, h]]) => [k, H.region(x, y, w, h)]));
        },
        [GLTF_HIGHLIGHT_OPS, spots] as const,
      );
      await page.evaluate((bg) => {
        const back = document.createElement('div');
        back.style.cssText = `position:absolute;left:0;top:0;width:128px;height:128px;background:rgb(${bg.join(',')})`;
        document.body.prepend(back);
        document.querySelector('canvas')!.style.zIndex = '1';
      }, BG);
      await page.evaluate(() => (window as never as { H: Harness }).H.render());
      out[engine] = {};
      for (const [k, [x, y, w, h]] of Object.entries(spots)) {
        const png = await page.screenshot({ clip: { x, y, width: w, height: h } });
        const screen = await page.evaluate(
          async ([b64, n]) => {
            const img = new Image();
            img.src = `data:image/png;base64,${b64}`;
            await img.decode();
            const c = document.createElement('canvas');
            c.width = img.width;
            c.height = img.height;
            const g = c.getContext('2d')!;
            g.drawImage(img, 0, 0);
            const d = g.getImageData(0, 0, img.width, img.height).data;
            const sum = [0, 0, 0];
            for (let i = 0; i < d.length; i += 4) for (let q = 0; q < 3; q++) sum[q] += d[i + q];
            return sum.map((v) => v / n);
          },
          [png.toString('base64'), w * h] as const,
        );
        out[engine][k] = { framebuffer: framebuffer[k], screen };
      }
    }
    console.log('gltf opacity', JSON.stringify(out));
    // A control: the highlight is there, brighter than the square away from it, on both engines; a case without one
    // would pass whatever the over-alpha flags do.
    for (const engine of ENGINES) expect(out[engine].highlight.framebuffer[0] - out[engine].away.framebuffer[0], `${engine} highlight brighter`).toBeGreaterThan(20);
    for (const k of Object.keys(spots)) {
      for (const engine of ENGINES) expect(Math.abs(out[engine][k].framebuffer[3] - 128), `${engine} ${k} alpha ${out[engine][k].framebuffer}`).toBeLessThanOrEqual(SAME);
      expect(maxDiff(out.babylon[k].screen, out.three[k].screen), `${k} screen: three ${rgb(out.three[k].screen)} / babylon ${rgb(out.babylon[k].screen)}`).toBeLessThanOrEqual(SAME);
    }
  });
});

test.describe('conformance: a video texture through the adapters (#133)', () => {
  // The harness's video is a canvas stream painted #c08040, then #4080c0: a texture stuck on its first frame shows. The
  // source node owns the element (source.videoFile): the texture leaves its loop, autoplay and mute alone, and neither a
  // mesh's release nor the scene's teardown pauses it.
  test('a video texture plays, the same on both engines, and leaves its video playing', async ({ page }) => {
    const ops: AdapterOp[] = [
      { op: 'createTexture', id: 't', source: 'video', spec: { wrap: 'repeat', repeatU: 1, repeatV: 1 } },
      { op: 'createMaterial', id: 'm', spec: { color: [1, 1, 1], metalness: 0, roughness: 1, emissive: [0, 0, 0], emissiveIntensity: 1, opacity: 1, side: 'front', unlit: true }, map: 't' },
      { op: 'createGeometry', id: 'g', spec: { shape: 'plane', width: 100, depth: 100 } },
      { op: 'createMesh', id: 'p', geometry: 'g' },
      { op: 'setPosition', id: 'p', position: [0, 0, -50] },
      { op: 'addRoot', id: 'p' },
      { op: 'setMeshMaterial', mesh: 'p', material: 'm' },
    ];
    const r = await onBoth(page, 128, () =>
      page.evaluate(async (o) => {
        const H = (window as never as { H: Harness }).H;
        const settle = () => new Promise((res) => setTimeout(res, 300));
        const before = H.videoState();
        await H.buildAdapterScene(o);
        await settle();
        H.render();
        const first = H.region(56, 56, 16, 16);
        H.setVideoColour('#4080c0');
        await settle();
        H.render();
        const second = H.region(56, 56, 16, 16);
        const during = H.videoState();
        H.dispose();
        await settle();
        return { before, first, second, during, after: H.videoState() };
      }, ops),
    );
    console.log('video texture', JSON.stringify(r));
    for (const engine of ENGINES) {
      expect(maxDiff(r[engine].first, [0xc0, 0x80, 0x40]), `${engine} first frame ${rgb(r[engine].first)}`).toBeLessThanOrEqual(SAME);
      expect(maxDiff(r[engine].second, [0x40, 0x80, 0xc0]), `${engine} after the video changed ${rgb(r[engine].second)}`).toBeLessThanOrEqual(SAME);
      expect(r[engine].during, `${engine}: the texture left its video as it was`).toEqual(r[engine].before);
      expect(r[engine].after, `${engine}: the teardown left its video playing`).toEqual(r[engine].before);
      expect(r[engine].after.paused, engine).toBe(false);
    }
  });
});

test.describe('conformance: a video texture keeps its wrap (#133)', () => {
  // Babylon.js's VideoTexture sets its own wrap each time its video's picture size changes (a `resize` event,
  // videoTexture.pure.js, _resizeInternalTexture); the adapter puts the texture's own back. Qodo, #163.
  test('a clamp video texture stays clamp after its video resizes, on both engines', async ({ page }) => {
    const r = await onBoth(page, 128, () =>
      page.evaluate(async () => {
        const H = (window as never as { H: Harness }).H;
        await H.buildAdapterScene([
          { op: 'createTexture', id: 't', source: 'video', spec: { wrap: 'clamp', repeatU: 2, repeatV: 2 } },
          { op: 'createMaterial', id: 'm', spec: { color: [1, 1, 1], metalness: 0, roughness: 1, emissive: [0, 0, 0], emissiveIntensity: 1, opacity: 1, side: 'front', unlit: true }, map: 't' },
          { op: 'createGeometry', id: 'g', spec: { shape: 'plane', width: 100, depth: 100 } },
          { op: 'createMesh', id: 'p', geometry: 'g' },
          { op: 'setPosition', id: 'p', position: [0, 0, -50] },
          { op: 'addRoot', id: 'p' },
          { op: 'setMeshMaterial', mesh: 'p', material: 'm' },
          { op: 'render' },
        ]);
        await new Promise((res) => setTimeout(res, 300));
        H.render();
        const before = H.textureWrap('t');
        H.resizeVideo();
        H.render();
        const afterOne = H.textureWrap('t');
        H.resizeVideo();
        H.resizeVideo();
        H.render();
        return { before, afterOne, afterThree: H.textureWrap('t') };
      }),
    );
    console.log('video wrap', JSON.stringify(r));
    for (const engine of ENGINES) expect(r[engine], engine).toEqual({ before: 'clamp', afterOne: 'clamp', afterThree: 'clamp' });
  });
});

test.describe('conformance: lights and shadows beyond the table (#134)', () => {
  const LIT: AdapterOp = { op: 'createMaterial', id: 'lit', spec: { color: [0.7, 0.7, 0.7], metalness: 0, roughness: 1, emissive: [0, 0, 0], emissiveIntensity: 1, opacity: 1, side: 'front', unlit: false } };
  const mesh = (id: string, shape: object, at: V3, cast = false, receive = false): AdapterOp[] => [
    { op: 'createGeometry', id: `${id}_g`, spec: shape as never },
    { op: 'createMesh', id, geometry: `${id}_g` },
    { op: 'setPosition', id, position: at },
    { op: 'addRoot', id },
    { op: 'setMeshMaterial', mesh: id, material: 'lit' },
    { op: 'setShadowCasting', id, cast, receive },
  ];
  const STAGE: AdapterOp[] = [
    LIT,
    { op: 'createShadowCatcher', id: 'c', spec: { width: 300, depth: 300, opacity: 0.8 } },
    { op: 'setPosition', id: 'c', position: [0, 0, -200] },
    { op: 'addRoot', id: 'c' },
    ...mesh('cube', { shape: 'box', width: 50, depth: 50, height: 50 }, [40, 0, -175], true),
  ];
  const GRID: Record<string, [number, number, number, number]> = Object.fromEntries([...Array(64)].map((_, k) => [`g${k % 8}_${(k / 8) | 0}`, [6 + 16 * (k % 8), 6 + 16 * ((k / 8) | 0), 4, 4]]));
  const SUN: LightSpec = { kind: 'directional', color: '#ffffff', intensity: 2, position: [300, 0, 100], target: [0, 0, -200], castShadow: true, shadowMapSize: 1024, shadowBias: -0.0005 };
  const SPOT: LightSpec = { kind: 'spot', color: '#ffffff', intensity: 0.5, position: [150, 0, -50], target: [0, 0, -200], angle: 40, penumbra: 0, castShadow: true, distance: 0 };

  /** Builds `ops` and returns the grid of the frame after them. */
  const grid = (page: Page, ops: AdapterOp[]) =>
    page.evaluate(
      async ([o, g]) => {
        const H = (window as never as { H: Harness }).H;
        await H.buildAdapterScene(o);
        H.render();
        return Object.fromEntries(Object.entries(g).map(([k, [x, y, w, h]]) => [k, H.region(x, y, w, h)]));
      },
      [ops, GRID] as const,
    );
  const largest = (a: Record<string, number[]>, b: Record<string, number[]>) => Math.max(...Object.keys(a).map((k) => Math.max(...a[k].map((v, i) => Math.abs(v - b[k][i])))));

  // Each light change made live on a running scene against the same scene made with it: per engine, and across them.
  const LIVE: Array<[string, LightSpec, LightSpec]> = [
    ['directional position and target', SUN, { ...SUN, position: [-300, 0, 100], target: [20, 0, -200] }],
    ['spot position', SPOT, { ...SPOT, position: [-150, 40, -50] }],
    ['spot angle', SPOT, { ...SPOT, angle: 20 }],
    ['spot penumbra', SPOT, { ...SPOT, penumbra: 0.6 }],
    ['spot distance', SPOT, { ...SPOT, distance: 220 }],
    ['casting off', SUN, { ...SUN, castShadow: false }],
    ['casting on', { ...SUN, castShadow: false }, SUN],
    ['map size', SUN, { ...SUN, shadowMapSize: 512 }],
    ['bias', SUN, { ...SUN, shadowBias: -0.003 }],
  ];
  for (const [what, from, to] of LIVE) {
    test(`live equals fresh: ${what}`, async ({ page }) => {
      const r = await onBoth(page, 128, async () => {
        const live = await grid(page, [...STAGE, { op: 'createLight', id: 'l', spec: from }, { op: 'addRoot', id: 'l' }, { op: 'render' }, { op: 'setLight', id: 'l', spec: to }]);
        const fresh = await grid(page, [...STAGE, { op: 'createLight', id: 'l', spec: to }, { op: 'addRoot', id: 'l' }]);
        return { live, fresh };
      });
      for (const engine of ENGINES) expect(largest(r[engine].live, r[engine].fresh), `${engine}: live against fresh`).toBeLessThanOrEqual(SAME);
      const differ = Object.keys(r.three.live).filter((k) => maxDiff(r.three.live[k], r.babylon.live[k]) > SAME || Math.abs(r.three.live[k][3] - r.babylon.live[k][3]) > SAME);
      console.log('live', what, differ.map((k) => `${k} t${r.three.live[k].map(Math.round)} b${r.babylon.live[k].map(Math.round)}`).join(' | '));
      // Across engines, a grid cell that straddles a shadow's edge can differ by a few levels (measured 5): the table's
      // cases hold the shadows' insides to SAME and their edges to 1 px.
      expect(largest(r.three.live, r.babylon.live), 'three against babylon').toBeLessThanOrEqual(LOOK);
      expect(Object.values(r.three.fresh).some((v) => v[3] > 250), 'something drawn').toBe(true);
    });
  }

  test('live equals fresh: a mesh stops and starts receiving, and the catcher changes size and opacity', async ({ page }) => {
    const base = [...STAGE, { op: 'createLight', id: 'l', spec: SUN } as AdapterOp, { op: 'addRoot', id: 'l' } as AdapterOp, ...mesh('floor', { shape: 'plane', width: 120, depth: 120 }, [-120, 0, -199], false, true)];
    const r = await onBoth(page, 128, async () => {
      const live = await grid(page, [...base, { op: 'render' }, { op: 'setShadowCasting', id: 'floor', cast: false, receive: false }, { op: 'setShadowCatcher', id: 'c', spec: { width: 200, depth: 250, opacity: 0.5 } }]);
      const fresh = await grid(page, [
        LIT,
        { op: 'createShadowCatcher', id: 'c', spec: { width: 200, depth: 250, opacity: 0.5 } },
        { op: 'setPosition', id: 'c', position: [0, 0, -200] },
        { op: 'addRoot', id: 'c' },
        ...mesh('cube', { shape: 'box', width: 50, depth: 50, height: 50 }, [40, 0, -175], true),
        { op: 'createLight', id: 'l', spec: SUN },
        { op: 'addRoot', id: 'l' },
        ...mesh('floor', { shape: 'plane', width: 120, depth: 120 }, [-120, 0, -199], false, false),
      ]);
      return { live, fresh };
    });
    for (const engine of ENGINES) expect(largest(r[engine].live, r[engine].fresh), engine).toBeLessThanOrEqual(SAME);
    expect(largest(r.three.live, r.babylon.live)).toBeLessThanOrEqual(SAME);
  });

  // The ruling on #134: penumbra is common; the cone's outer edge agrees on both engines, the falloff inside the
  // penumbra does not (Three.js smoothstep, Babylon.js's glTF falloff, up to 22 levels apart, as the report measured).
  // The edges are asserted; each engine's profile is pinned (within 1 level), so a change on either shows here.
  test('a spot with penumbra 0.5: the same outer edge; each engine\'s profile pinned', async ({ page }) => {
    const ops: AdapterOp[] = [LIT, { op: 'createLight', id: 'l', spec: { kind: 'spot', color: '#ffffff', intensity: 0.08, position: [0, 0, 0], target: [0, 0, -200], angle: 15, penumbra: 0.5 } }, { op: 'addRoot', id: 'l' }, ...mesh('floor', { shape: 'plane', width: 600, depth: 600 }, [0, 0, -200])];
    const r = await onBoth(page, 128, () =>
      page.evaluate(async (o) => {
        const H = (window as never as { H: Harness }).H;
        await H.buildAdapterScene(o);
        H.render();
        return H.channelRow(64, 0);
      }, ops),
    );
    console.log('penumbra profile', JSON.stringify(r));
    const outer = (row: number[]) => [row.findIndex((v) => v > 4), row.length - 1 - [...row].reverse().findIndex((v) => v > 4)];
    const [t, b] = [outer(r.three), outer(r.babylon)];
    expect(Math.abs(t[0] - b[0]), `outer edge, left: ${t} / ${b}`).toBeLessThanOrEqual(1);
    expect(Math.abs(t[1] - b[1]), `outer edge, right: ${t} / ${b}`).toBeLessThanOrEqual(1);
    // Pinned: the red channel at the centre, and 3 px inside the outer edge, in the penumbra (the profiles differ most
    // there: Three.js 100, Babylon.js 71).
    const at = (row: number[]) => [row[64], row[t[1] - 3]];
    expect(at(r.three)).toEqual(PENUMBRA_PINNED.three.map((v) => expect.closeTo(v, 1)) as never);
    expect(at(r.babylon)).toEqual(PENUMBRA_PINNED.babylon.map((v) => expect.closeTo(v, 1)) as never);
  });

  // The catcher over the camera: the page composites its premultiplied pixels as it does a half-transparent mesh's
  // (#144), on both; a half-transparent sphere standing in the shadow draws over it the same way (two transparent
  // things, the catcher first: it is farther).
  test('the catcher over the page, with a half-transparent sphere in the shadow: the same on both', async ({ page }) => {
    const BG = [0x40, 0x80, 0xc0];
    const ops: AdapterOp[] = [
      ...STAGE,
      { op: 'createLight', id: 'l', spec: SUN },
      { op: 'addRoot', id: 'l' },
      { op: 'createMaterial', id: 'half', spec: { color: [0.75, 0.5, 0.25], metalness: 0, roughness: 1, emissive: [0, 0, 0], emissiveIntensity: 1, opacity: 0.5, side: 'front', unlit: true } },
      { op: 'createGeometry', id: 'sg', spec: { shape: 'sphere', radius: 6, detail: 32 } },
      { op: 'createMesh', id: 'sph', geometry: 'sg' },
      { op: 'setPosition', id: 'sph', position: [-10, -15, -190] },
      { op: 'addRoot', id: 'sph' },
      { op: 'setMeshMaterial', mesh: 'sph', material: 'half' },
    ];
    const spots = { shadow: [56, 62, 6, 3], sphere: [60, 68, 3, 3], none: [20, 62, 4, 4] } as const;
    const r = await onBoth(page, 128, async () => {
      const framebuffer = await page.evaluate(
        async ([o, sp]) => {
          const H = (window as never as { H: Harness }).H;
          await H.buildAdapterScene(o);
          H.render();
          return Object.fromEntries(Object.entries(sp).map(([k, [x, y, w, h]]) => [k, H.region(x, y, w, h)]));
        },
        [ops, spots] as const,
      );
      await page.evaluate((bg) => {
        const back = document.createElement('div');
        back.style.cssText = `position:absolute;left:0;top:0;width:128px;height:128px;background:rgb(${bg.join(',')})`;
        document.body.prepend(back);
        document.querySelector('canvas')!.style.zIndex = '1';
      }, BG);
      await page.evaluate(() => (window as never as { H: Harness }).H.render());
      const screen: Record<string, number[]> = {};
      for (const [k, [x, y, w, h]] of Object.entries(spots)) {
        const png = await page.screenshot({ clip: { x, y, width: w, height: h } });
        screen[k] = await page.evaluate(
          async ([b64, n]) => {
            const img = new Image();
            img.src = `data:image/png;base64,${b64}`;
            await img.decode();
            const c = document.createElement('canvas');
            c.width = img.width;
            c.height = img.height;
            const g = c.getContext('2d')!;
            g.drawImage(img, 0, 0);
            const d = g.getImageData(0, 0, img.width, img.height).data;
            const sum = [0, 0, 0];
            for (let i = 0; i < d.length; i += 4) for (let q = 0; q < 3; q++) sum[q] += d[i + q];
            return sum.map((v) => v / n);
          },
          [png.toString('base64'), w * h] as const,
        );
      }
      return { framebuffer, screen };
    });
    console.log('catcher over the page', JSON.stringify(r));
    const composite = (px: number[]) => [0, 1, 2].map((k) => px[k] + BG[k] * (1 - px[3] / 255));
    for (const engine of ENGINES) {
      expect(r[engine].framebuffer.shadow[3], `${engine}: a shadow`).toBeGreaterThan(150);
      expect(r[engine].framebuffer.none[3], `${engine}: no shadow`).toBeLessThanOrEqual(2);
      for (const k of Object.keys(spots)) expect(maxDiff(r[engine].screen[k], composite(r[engine].framebuffer[k])), `${engine} ${k}`).toBeLessThanOrEqual(SAME);
    }
    for (const k of Object.keys(spots)) {
      expect(maxDiff(r.babylon.framebuffer[k], r.three.framebuffer[k]), `${k} framebuffer: ${r.three.framebuffer[k]} / ${r.babylon.framebuffer[k]}`).toBeLessThanOrEqual(SAME);
      expect(maxDiff(r.babylon.screen[k], r.three.screen[k]), `${k} screen`).toBeLessThanOrEqual(SAME);
    }
  });
});

/** The penumbra's profile, as each engine draws it (#134's ruling): the red channel at the centre and in the penumbra. */
const PENUMBRA_PINNED = { three: [144, 100], babylon: [144, 71] };

test.describe('conformance: textures', () => {
  // The harness's 64 px canvas: top left red, top right green, bottom left blue, bottom right white, an sRGB 128 grey
  // centre; nearest filtering, sRGB colour space on both. Unlit, so the texel comes out as it is.
  const QUADS: Record<string, [number, number, number, number]> = { tl: [20, 20, 8, 8], tr: [100, 20, 8, 8], bl: [20, 100, 8, 8], br: [100, 100, 8, 8], centre: [60, 60, 8, 8] };
  const cases: Array<{ name: string; material: SceneDesc['objects'][number]['material']; expected?: Record<string, number[]> }> = [
    { name: 'an image on a plane: the same orientation and colour space', material: { kind: 'basic', map: 'quadrants' }, expected: { tl: [255, 0, 0], tr: [0, 255, 0], bl: [0, 0, 255], br: [255, 255, 255], centre: [128, 128, 128] } },
    { name: 'repeat 2, wrap repeat', material: { kind: 'basic', map: 'quadrants', repeat: 2, wrap: 'repeat' } },
    { name: 'repeat 2, wrap clamp', material: { kind: 'basic', map: 'quadrants', repeat: 2, wrap: 'clamp' } },
  ];
  for (const c of cases) {
    test(c.name, async ({ page }) => {
      const r = await onBoth(page, 128, () => shoot(page, { size: 128, objects: [{ ...FILL, material: c.material }], lights: [] }, QUADS));
      for (const k of Object.keys(QUADS)) {
        expect(maxDiff(r.babylon[k], r.three[k]), `${k}: ${rgb(r.three[k])} / ${rgb(r.babylon[k])}`).toBeLessThanOrEqual(SAME);
        if (c.expected) expect(maxDiff(r.three[k], c.expected[k]), k).toBeLessThanOrEqual(SAME);
      }
    });
  }

  test('a video texture (a canvas stream, no codec): the frame colour on both', async ({ page }) => {
    const r = await onBoth(page, 128, () =>
      page.evaluate(async (d) => {
        const H = (window as never as { H: Harness }).H;
        await H.build(d);
        // Three.js uploads a video frame when one is ready: render a few times.
        for (let i = 0; i < 10; i++) {
          H.render();
          await new Promise((res) => setTimeout(res, 50));
        }
        return H.region(56, 56, 16, 16);
      }, { size: 128, objects: [{ ...FILL, material: { kind: 'basic', map: 'video' } }], lights: [] } satisfies SceneDesc),
    );
    for (const engine of ENGINES) expect(maxDiff(r[engine], [0xc0, 0x80, 0x40]), `${engine} ${rgb(r[engine])}`).toBeLessThanOrEqual(SAME);
  });

  const SPHERE: Record<string, [number, number, number, number]> = { left: [40, 64, 4, 4], right: [84, 64, 4, 4], top: [62, 40, 4, 4], bottom: [62, 84, 4, 4] };
  const sphere = (material: SceneDesc['objects'][number]['material']): SceneDesc => ({ size: 128, objects: [{ shape: 'sphere', size: 80, position: [0, 0, -70], material }], lights: [] });

  test('sphere UVs as built: not the same (Babylon.js: u half a turn on, v reversed)', async ({ page }) => {
    const r = await onBoth(page, 128, () => shoot(page, sphere({ kind: 'basic', map: 'quadrants' }), SPHERE));
    console.log('sphere uv', JSON.stringify(r));
    expect(rgb(r.three.top)).toEqual([255, 0, 0]);
    expect(rgb(r.babylon.top)).toEqual([255, 255, 255]);
  });

  test('sphere UVs with Babylon.js uOffset 0.5 and vScale −1: the same texels', async ({ page }) => {
    const r = await onBoth(page, 128, (engine) =>
      shoot(page, sphere({ kind: 'basic', map: 'quadrants', ...(engine === 'babylon' ? { babylonUv: { uOffset: 0.5, vScale: -1 } } : {}) }), SPHERE),
    );
    for (const k of Object.keys(SPHERE)) expect(maxDiff(r.babylon[k], r.three[k]), `${k}: ${rgb(r.three[k])} / ${rgb(r.babylon[k])}`).toBeLessThanOrEqual(SAME);
  });
});

test.describe('conformance: shadows (256 px, RGBA over a clear canvas)', () => {
  // A ground plane at −150 mm facing the camera, a 30 mm box at −90 mm casting onto it. Explicit settings at mm scale.
  const EXPLICIT = { mapSize: 1024, extent: 150, near: 1, far: 600, bias: -0.0005 };
  const DIRECTIONAL = { kind: 'directional' as const, intensity: 2, direction: [0.35, -0.35, -0.87] as [number, number, number], position: [0, 0, -120] as [number, number, number] };
  const SPOT = { kind: 'spot' as const, intensity: 200000, position: [-60, 60, 0] as [number, number, number], direction: [0.4, -0.4, -0.82] as [number, number, number], angle: 40, penumbra: 0, falloff: 'gltf' as const, innerAngle: 80, exponent: 0 };
  const REGIONS: Record<string, [number, number, number, number]> = { shadow: [150, 150, 8, 8], lit: [40, 200, 8, 8] };
  const scene = (catcher: SceneDesc['objects'][number]['material'], light: SceneDesc['lights'][number]): SceneDesc => ({
    size: 256,
    objects: [
      { shape: 'plane', size: 400, position: [0, 0, -150], material: catcher, receiveShadow: true },
      { shape: 'box', size: 30, position: [0, 0, -90], material: { kind: 'pbr', color: '#808080' }, castShadow: true },
    ],
    lights: [light],
  });
  const catchers = {
    'ShadowOnlyMaterial (@babylonjs/materials)': { kind: 'shadowOnlyMaterial' as const, opacity: 0.5 },
    'BackgroundMaterial, shadowOnly, primaryColor black (@babylonjs/core)': { kind: 'backgroundShadowOnly' as const, opacity: 0.5, color: '#000000' },
  };
  for (const [name, babylonCatcher] of Object.entries(catchers)) {
    for (const [lname, light] of [['directional', { ...DIRECTIONAL, shadow: EXPLICIT }], ['spot', { ...SPOT, shadow: { mapSize: 1024, near: 10, far: 600, bias: -0.0005 } }]] as const) {
      test(`${lname}: ShadowMaterial against ${name}`, async ({ page }) => {
        const r = await onBoth(page, 256, (engine) => shoot(page, scene(engine === 'three' ? { kind: 'shadowMaterial', opacity: 0.5 } : babylonCatcher, light), REGIONS));
        for (const engine of ENGINES) {
          expect(r[engine].shadow[3], `${engine} shadow alpha`).toBeGreaterThan(0.3 * 255);
          expect(r[engine].lit[3], `${engine} outside alpha`).toBeLessThanOrEqual(2);
        }
        expect(maxDiff(r.babylon.shadow, r.three.shadow)).toBeLessThanOrEqual(SAME);
        expect(Math.abs(r.babylon.shadow[3] - r.three.shadow[3])).toBeLessThanOrEqual(SAME);
      });
    }
  }

  test('BackgroundMaterial shadowOnly with its default primaryColor: the right alpha, a grey shadow', async ({ page }) => {
    await open(page, 'babylon', 256, true);
    const r = await shoot(page, scene({ kind: 'backgroundShadowOnly', opacity: 0.5 }, { ...DIRECTIONAL, shadow: EXPLICIT }), REGIONS);
    expect(r.shadow[3]).toBeCloseTo(160, -1);
    expect(r.shadow[0]).toBeGreaterThan(100); // ShadowMaterial: 25
  });

  test('defaults at mm scale: Three.js shadow camera ±5 mm, map 512; Babylon.js fits its frustum (autoUpdateExtends)', async ({ page }) => {
    const r = await onBoth(page, 256, (engine) =>
      shoot(page, scene(engine === 'three' ? { kind: 'shadowMaterial', opacity: 0.5 } : catchers['BackgroundMaterial, shadowOnly, primaryColor black (@babylonjs/core)'], { ...DIRECTIONAL, shadow: {} }), REGIONS),
    );
    const defaults = await onBoth(page, 64, () => page.evaluate(() => (window as never as { H: Harness }).H.state('shadowDefaults')));
    console.log('shadow defaults', JSON.stringify({ r, defaults }));
    expect(defaults.three).toMatchObject({ mapSize: 512, bias: 0, normalBias: 0, directionalFrustum: [-5, 5, 0.5, 500] });
    expect(defaults.babylon).toMatchObject({ bias: 0.00005, normalBias: 0, autoUpdateExtends: true });
    expect(r.babylon.shadow[3]).toBeCloseTo(160, -1);
    expect(r.three.shadow[3]).toBeLessThan(100); // most of the shadow is outside a ±5 mm frustum
  });
});

test.describe('conformance: environment (an .hdr written by the test, flat scanlines)', () => {
  const REGIONS: Record<string, [number, number, number, number]> = { left: [36, 64, 4, 4], right: [88, 64, 4, 4], top: [62, 36, 4, 4], bottom: [62, 90, 4, 4] };
  /** Two-colour by latitude (top half red), or four bands by longitude (red, green, blue, white). Radiance 0.5. */
  async function shootEnv(page: Page, desc: SceneDesc, layout: 'latitude' | 'longitude') {
    return page.evaluate(
      async ([d, l, rs]) => {
        const w = window as never as { H: Harness; makeHdr(w: number, h: number, f: (u: number, v: number) => number[]): Uint8Array };
        const bands = [[0.5, 0.02, 0.02], [0.02, 0.5, 0.02], [0.02, 0.02, 0.5], [0.5, 0.5, 0.5]];
        const bytes = l === 'longitude' ? w.makeHdr(64, 32, (u) => bands[Math.floor(u * 4)]) : w.makeHdr(64, 32, (_u, v) => (v < 0.5 ? [0.5, 0.02, 0.02] : [0.02, 0.02, 0.5]));
        let bin = '';
        for (const b of bytes) bin += String.fromCharCode(b);
        d.environment!.hdr = btoa(bin);
        await w.H.build(d);
        w.H.render();
        return Object.fromEntries(Object.entries(rs).map(([k, [x, y, ww, hh]]) => [k, w.H.region(x, y, ww, hh)]));
      },
      [desc, layout, REGIONS] as const,
    );
  }
  const sphere = (metalness: number, roughness: number, babylonRotationY = 0): SceneDesc => ({
    size: 128,
    objects: [{ shape: 'sphere', size: 80, position: [0, 0, -70], material: { kind: 'pbr', color: '#ffffff', metalness, roughness } }],
    lights: [],
    environment: { kind: 'hdr', intensity: 1, babylonRotationY },
  });

  test('latitude: up and down agree (engine +Y up on both); a rough sphere within the same-look tolerance', async ({ page }) => {
    const r = await onBoth(page, 128, () => shootEnv(page, sphere(0, 1), 'latitude'));
    const m = await onBoth(page, 128, () => shootEnv(page, sphere(1, 0.05), 'latitude'));
    console.log('env latitude', JSON.stringify({ r, m }));
    for (const engine of ENGINES) {
      expect(m[engine].top[0], `${engine} mirror top is red`).toBeGreaterThan(m[engine].top[2] + 100);
      expect(m[engine].bottom[2], `${engine} mirror bottom is blue`).toBeGreaterThan(m[engine].bottom[0] + 100);
    }
    for (const k of Object.keys(REGIONS)) expect(maxDiff(r.babylon[k], r.three[k]), k).toBeLessThanOrEqual(LOOK);
  });

  // Both scale with environmentIntensity; the residual (a hue difference: Babylon.js slightly redder, less blue) grows
  // with brightness: measured 6, 8 and 10.5 levels at 0.5, 1 and 2. Within look up to 1, beyond it at 2.
  const ENV_RESIDUAL: Record<number, [number, number]> = { 0.5: [0, LOOK], 1: [0, LOOK], 2: [LOOK, 12] };
  for (const intensity of [0.5, 1, 2]) {
    test(`intensity ${intensity}, k = 1: a rough sphere, residual in [${ENV_RESIDUAL[intensity].join(', ')}] levels (channels in 30..225)`, async ({ page }) => {
      const desc = (i: number): SceneDesc => ({ ...sphere(0, 1), environment: { kind: 'hdr', intensity: i } });
      const r = await onBoth(page, 128, () => shootEnv(page, desc(intensity), 'latitude'));
      console.log('env intensity', intensity, JSON.stringify(r));
      let judged = 0;
      let worst = 0;
      for (const k of Object.keys(REGIONS)) {
        for (const ch of [0, 1, 2]) {
          if (r.three[k][ch] < 30 || r.three[k][ch] > 225) continue;
          judged++;
          worst = Math.max(worst, Math.abs(r.babylon[k][ch] - r.three[k][ch]));
        }
      }
      expect(judged).toBeGreaterThanOrEqual(4);
      const [low, high] = ENV_RESIDUAL[intensity];
      expect(worst).toBeGreaterThanOrEqual(low);
      expect(worst).toBeLessThanOrEqual(high);
      if (intensity !== 1) {
        // Control: the intensity changes what Three.js renders, so the comparison is not of two unchanged frames.
        const one = await onBoth(page, 128, () => shootEnv(page, desc(1), 'latitude'));
        for (const engine of ENGINES) expect(Math.abs(r[engine].top[0] - one[engine].top[0]), engine).toBeGreaterThan(LOOK);
      }
    });
  }

  test('longitude as loaded: a quarter turn apart', async ({ page }) => {
    const m = await onBoth(page, 128, () => shootEnv(page, sphere(1, 0.05), 'longitude'));
    console.log('env longitude', JSON.stringify(m));
    expect(maxDiff(m.babylon.left, m.three.left)).toBeGreaterThan(LOOK);
  });

  test('longitude with Babylon.js rotationY 90°: the same bands in the same directions', async ({ page }) => {
    const m = await onBoth(page, 128, (engine) => shootEnv(page, sphere(1, 0.05, engine === 'babylon' ? 90 : 0), 'longitude'));
    console.log('env longitude rotated', JSON.stringify(m));
    for (const k of ['left', 'right']) expect(maxDiff(m.babylon[k], m.three[k]), `${k}: ${rgb(m.three[k])} / ${rgb(m.babylon[k])}`).toBeLessThanOrEqual(LOOK);
  });

  test("Babylon.js's default environment fetches from assets.babylonjs.com: with the network blocked the scene never gets ready", async ({ page }) => {
    const requests: string[] = [];
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith('http') && !url.includes('localhost') && !url.includes('127.0.0.1')) {
        requests.push(url);
        return route.abort();
      }
      return route.continue();
    });
    await open(page, 'babylon', 128, true);
    const desc: SceneDesc = { ...sphere(1, 0.05), environment: { kind: 'default', intensity: 1 } };
    const error = await page.evaluate(async (d) => {
      try {
        await (window as never as { H: Harness }).H.build(d);
        return null;
      } catch (err) {
        return String(err);
      }
    }, desc);
    expect(requests.some((u) => u.includes('assets.babylonjs.com'))).toBe(true);
    expect(error).toContain('not ready'); // it waits for a texture that never arrives
  });
});

/**
 * Fog in the browser (#129, #215): what each engine draws, against the model of tests/unit/conformance/fog-model.ts.
 * Three.js mixes the fog after the sRGB encode (threePixel); Babylon.js PBR mixes in linear, with the fog factor and the
 * fog colour decoded, before its image processing encodes (babylonPbrPixel). The harness gives each engine the fog
 * colour as the engine expects it: Three.js a hex, Babylon.js the sRGB Color3, which BindFogParameters decodes itself.
 * Read at the centre of the harness's symmetric 90° view, 4 × 4 px, where Babylon's radial distance is the depth
 * within 0.1 %. Tolerance: 1 level per channel (the model, not a residual).
 * Since #219 the adapter translates Babylon.js's fog (the StudioFog plugin): these describes open it with
 * fogTranslation false, so they still show Babylon.js's own fog, as #129 and #215 measured it.
 */
const FOG_CENTRE: [number, number, number, number] = [62, 62, 4, 4];
type Fog = NonNullable<SceneDesc['fog']>;
const hexChannels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
/** The fog amount (0..1) each engine computes at distance d on the axis. */
function fogAmount(engine: Engine, fog: Fog, d: number): number {
  if (fog.mode === 'linear') return engine === 'three' ? threeFog.linear(d, fog.near!, fog.far!) : babylonFog.linear(d, fog.near!, fog.far!);
  if (fog.mode === 'exp2') return engine === 'three' ? threeFog.exp2(d, fog.density!) : babylonFog.exp2(d, fog.density!);
  throw new Error('exp: Babylon.js only');
}
/** The model's pixel (8-bit sRGB, RGB) of an unlit object of colour `object` at d mm in `fog`, on each engine. */
function fogModel(engine: Engine, fog: Fog, object: string, d: number): number[] {
  const a = fogAmount(engine, fog, d);
  const f = hexChannels(fog.color);
  return hexChannels(object).map((o, i) => 255 * (engine === 'three' ? threePixel(o, f[i], a) : babylonPbrPixel(o, f[i], 1 - a)));
}
/** An unlit plane filling the view at d mm. */
const fogScene = (d: number, fog: Fog, color = '#000000'): SceneDesc => ({ size: 128, objects: [{ ...FILL, size: 3 * d, position: [0, 0, -d], material: { kind: 'basic', color } }], lights: [], fog });
const fmt = (v: number[]) => v.map((x) => x.toFixed(1)).join('/');
/** Babylon.js without the adapter's fog translation (#219): its own fog. */
const UNTRANSLATED = { fogTranslation: false } as const;
/** Each engine within 1 level of its model on every channel; the measured and model values logged. */
async function expectFogModel(page: Page, label: string, d: number, fog: Fog, color = '#000000') {
  const r = await onBoth(page, 128, () => shoot(page, fogScene(d, fog, color), { c: FOG_CENTRE }), true, UNTRANSLATED);
  for (const engine of ENGINES) {
    const model = fogModel(engine, fog, color, d);
    console.log(`fog ${label} ${engine}: measured ${fmt(rgb(r[engine].c))}, model ${fmt(model)}, alpha ${r[engine].c[3]}`);
    expect(r[engine].c[3], `${engine} drawn`).toBeGreaterThanOrEqual(250);
    for (let i = 0; i < 3; i++) expect(Math.abs(r[engine].c[i] - model[i]), `${engine} channel ${i}: measured ${fmt(rgb(r[engine].c))}, model ${fmt(model)}`).toBeLessThanOrEqual(1);
  }
  return r;
}

const WHITE_LINEAR: Fog = { mode: 'linear', color: '#ffffff', near: 100, far: 1000 };
const WHITE_EXP2: Fog = { mode: 'exp2', color: '#ffffff', density: 0.002 };

test.describe('conformance: fog in the browser (centre of the view)', () => {
  // #129's four cases: a black unlit plane in white fog. #129 measured Babylon.js at 133, 222, 150 and 242 and could not
  // explain it; the model (Babylon PBR decodes the fog factor, fogFragment.js) gives 133.0, 222.1, 149.8 and 242.1.
  const cases: Array<{ name: string; d: number; fog: Fog }> = [
    { name: 'linear 100–1000, 200 mm', d: 200, fog: WHITE_LINEAR },
    { name: 'linear 100–1000, 500 mm', d: 500, fog: WHITE_LINEAR },
    { name: 'exp2 0.002, 200 mm', d: 200, fog: WHITE_EXP2 },
    { name: 'exp2 0.002, 500 mm', d: 500, fog: WHITE_EXP2 },
  ];
  for (const c of cases) {
    test(`${c.name}: each engine follows its model (Three.js after the encode, Babylon.js with the factor decoded); not equivalent`, async ({ page }) => {
      const r = await expectFogModel(page, c.name, c.d, c.fog);
      expect(Math.abs(r.babylon.c[0] - r.three.c[0])).toBeGreaterThan(LOOK);
    });
  }
});

test.describe('conformance: fog, three distances', () => {
  for (const [mode, fog] of [
    ['linear 100–1000', WHITE_LINEAR],
    ['exp2 0.002', WHITE_EXP2],
  ] as const) {
    for (const d of [200, 500, 800]) {
      test(`${mode}, ${d} mm, black in white fog: each engine within 1 level of its model; not equivalent`, async ({ page }) => {
        const r = await expectFogModel(page, `${mode} ${d} mm`, d, fog);
        // Across engines, more than LOOK apart at every distance (the smallest gap, 800 mm: 223 / 250 linear, 235 / 254 exp2).
        expect(maxDiff(r.babylon.c, r.three.c), `${rgb(r.three.c)} / ${rgb(r.babylon.c)}`).toBeGreaterThan(LOOK);
      });
    }
  }

  test('#808080 in #3060c0 fog (linear 100–1000), 500 mm: each engine within 1 level of its model; not equivalent, the difference across engines reported', async ({ page }) => {
    const r = await expectFogModel(page, 'coloured', 500, { mode: 'linear', color: '#3060c0', near: 100, far: 1000 }, '#808080');
    const diff = rgb(r.babylon.c).map((v, i) => v - r.three.c[i]);
    console.log(`fog coloured: Babylon.js − Three.js ${fmt(diff)}`);
    test.info().annotations.push({ type: 'fog coloured, Babylon.js − Three.js', description: fmt(diff) });
    expect(maxDiff(r.babylon.c, r.three.c), `Babylon.js − Three.js ${fmt(diff)}`).toBeGreaterThan(LOOK);
  });

  test('the transparent clear colour stays transparent under fog', async ({ page }) => {
    // A half-transparent #808080 plane covering the centre (500 mm wide at 500 mm: px 32..96) in #3060c0 fog. The
    // fog is mixed into drawn fragments only, so the corner, where nothing is drawn, keeps the clear colour's alpha, and
    // the plane keeps its own (128 at opacity 0.5) on both. A test of the clear colour and of alpha, not of the fog's colour.
    const fog: Fog = { mode: 'linear', color: '#3060c0', near: 100, far: 1000 };
    const desc: SceneDesc = { size: 128, objects: [{ ...FILL, size: 500, position: [0, 0, -500], material: { kind: 'basic', color: '#808080', opacity: 0.5 } }], lights: [], fog };
    const r = await onBoth(page, 128, () => shoot(page, desc, { object: FOG_CENTRE, corner: [0, 0, 16, 16] }), true, UNTRANSLATED);
    for (const engine of ENGINES) {
      console.log(`fog transparent ${engine}: object ${r[engine].object.map((x) => x.toFixed(1)).join('/')}, corner ${r[engine].corner.map((x) => x.toFixed(1)).join('/')}`);
      expect(Math.abs(r[engine].object[3] - 128), `${engine}: the object's alpha ${r[engine].object[3]}, its opacity 0.5`).toBeLessThanOrEqual(SAME);
      expect(r[engine].corner[3], `${engine}: no fog where nothing is drawn`).toBeLessThanOrEqual(2);
    }
  });
});

/**
 * Fog through the adapter (#219; #215's experiment, now the adapter's StudioFog plugin, src/runtime/renderers/babylon-fog.ts).
 * The tone-mapping-off cases are entries of the SceneHandle table; what stays here needs three pages per test: Three.js,
 * Babylon.js as the adapter makes it (the plugin on), and Babylon.js with fogTranslation false, the control: the
 * plugin-on result must be `same` (SAME) as Three.js, or as the ACES model below, the plugin-off one must not, so a case
 * cannot pass because the plugin did nothing.
 * Off-axis: the studio's AR projection (tests/unit/conformance/ar-projection.ts, a 640 × 480 video) on the square
 * canvas, read at the centre, the right edge and the top-right corner, where Babylon.js's radial distance exceeds the
 * view depth by up to 19 % (radialOverDepth). The plane is flat at d, so Three.js's view depth is d at every pixel.
 */
interface FogOpen {
  fogTranslation?: boolean;
  toneMapping?: 'aces';
  projection?: number[];
}
async function openFog(page: Page, engine: Engine, opts: FogOpen) {
  await page.setContent('<!doctype html><title>conformance</title><body style="margin:0">');
  await page.addScriptTag({ content: bundle });
  await page.evaluate(
    async ([e, o]) => {
      const w = window as never as { H: Harness; openConformance(e: string, s: number, o: object): Promise<Harness> };
      w.H = await w.openConformance(e, 128, { exactSrgb: true, ...o });
    },
    [engine, opts] as const,
  );
}
type FogRun = 'three' | 'babylon' | 'babylonOff';
const FOG_RUNS: FogRun[] = ['three', 'babylon', 'babylonOff'];
/** Three.js, Babylon.js with the plugin and Babylon.js without it (fogTranslation false), each in a fresh document (the same page) with `opts`. */
async function fogRuns<T>(page: Page, opts: FogOpen, run: () => Promise<T>): Promise<Record<FogRun, T>> {
  const out = {} as Record<FogRun, T>;
  for (const r of FOG_RUNS) {
    await openFog(page, r === 'three' ? 'three' : 'babylon', { ...opts, fogTranslation: r !== 'babylonOff' });
    out[r] = await run();
  }
  return out;
}
const OFF_AXIS: Record<string, [number, number, number, number]> = { c: FOG_CENTRE, edge: [122, 62, 4, 4], corner: [122, 2, 4, 4] };

/** Every region (all logged first): drawn on all three runs, Babylon.js with the plugin `same` as Three.js, without it not. */
function expectTranslated(label: string, r: Record<FogRun, Record<string, number[]>>) {
  for (const k of Object.keys(r.three)) {
    const on = maxDiff(r.babylon[k], r.three[k]);
    const off = maxDiff(r.babylonOff[k], r.three[k]);
    console.log(`fogT ${label} [${k}]: three ${fmt(rgb(r.three[k]))}, babylon+plugin ${fmt(rgb(r.babylon[k]))} (Δ ${on.toFixed(1)}), babylon ${fmt(rgb(r.babylonOff[k]))} (Δ ${off.toFixed(1)})`);
    test.info().annotations.push({ type: `fogT ${label} [${k}]`, description: `three ${fmt(rgb(r.three[k]))}, plugin ${fmt(rgb(r.babylon[k]))}, off ${fmt(rgb(r.babylonOff[k]))}` });
  }
  for (const k of Object.keys(r.three)) {
    const on = maxDiff(r.babylon[k], r.three[k]);
    const off = maxDiff(r.babylonOff[k], r.three[k]);
    for (const run of FOG_RUNS) expect(r[run][k][3], `${run} drawn at ${k}`).toBeGreaterThanOrEqual(250);
    expect(off, `${k}: control, Babylon.js without the plugin differs from Three.js`).toBeGreaterThan(SAME);
    expect(on, `${k}: Babylon.js with the plugin, ${fmt(rgb(r.babylon[k]))}, against Three.js, ${fmt(rgb(r.three[k]))}`).toBeLessThanOrEqual(SAME);
  }
}

const COLOURED_FOG: Fog = { mode: 'linear', color: '#3060c0', near: 100, far: 1000 };
const TRANSLATED_CASES: Array<{ name: string; d: number; fog: Fog; color: string }> = [
  ...[200, 500, 800].map((d) => ({ name: `linear 100–1000, ${d} mm, black in white`, d, fog: WHITE_LINEAR, color: '#000000' })),
  ...[200, 500, 800].map((d) => ({ name: `exp2 0.002, ${d} mm, black in white`, d, fog: WHITE_EXP2, color: '#000000' })),
  { name: 'linear 100–1000, 500 mm, #808080 in #3060c0', d: 500, fog: COLOURED_FOG, color: '#808080' },
];
const OFF_AXIS_CASES = [TRANSLATED_CASES[1], TRANSLATED_CASES[4], TRANSLATED_CASES[6]];

/** The harness's fog as the adapter's FogSpec (src/core/fog.ts). */
const fogSpecOf = (fog: Fog): FogSpec => ({ mode: fog.mode === 'exp2' ? 'exp2' : 'linear', color: fog.color, start: fog.near ?? 100, end: fog.far ?? 1000, density: fog.density ?? 0.002 });
/** Through the adapter: an unlit plane of side 3d at d mm in `color` (createMaterial and a plane mesh), and `fog` through setFog (none when null). */
const fogPlaneOps = (d: number, fog: Fog | null, color: string): AdapterOp[] => [
  { op: 'createMaterial', id: 'fm', spec: { color: hexChannels(color) as [number, number, number], metalness: 0, roughness: 1, emissive: [0, 0, 0], emissiveIntensity: 1, opacity: 1, side: 'front', unlit: true } },
  { op: 'createGeometry', id: 'fp_g', spec: { shape: 'plane', width: 3 * d, depth: 3 * d } },
  { op: 'createMesh', id: 'fp', geometry: 'fp_g' },
  { op: 'setPosition', id: 'fp', position: [0, 0, -d] },
  { op: 'addRoot', id: 'fp' },
  { op: 'setMeshMaterial', mesh: 'fp', material: 'fm' },
  ...(fog ? [{ op: 'setFog', spec: fogSpecOf(fog) } as AdapterOp] : []),
];
/** Builds `ops` through the adapter, renders once, and returns the RGBA averages of the regions asked for. */
async function shootOps(page: Page, ops: AdapterOp[], regions: Record<string, [number, number, number, number]>): Promise<Record<string, number[]>> {
  return page.evaluate(
    async ([o, r]) => {
      const H = (window as never as { H: Harness }).H;
      await H.buildAdapterScene(o);
      H.render();
      return Object.fromEntries(Object.entries(r).map(([k, [x, y, w, h]]) => [k, H.region(x, y, w, h)]));
    },
    [ops, regions] as const,
  );
}

/**
 * With ACES on, a coloured object is not `same`, and the plugin is not the cause: the two engines' ACES curves differ on
 * the object before the fog (the #808080 plane without fog: Three.js 141, Babylon.js 104), which #137 already treats as
 * two looks the engines do not promise to share. The model, both engines mixing after the encode (threePixel):
 *   Three.js   = T + (F − T)·a,   Babylon.js with the plugin = B + (F − B)·a,
 * with T and B the tone-mapped object without fog, F the fog colour and a the amount (the same on both, Three.js's).
 * So, exactly, Babylon.js = Three.js − (1 − a)·(T − B) per channel. At 500 mm in linear 100–1000, a = smoothstep(0.444)
 * = 0.417: 102 − 0.583 × 37 = 80.4, measured 80 (#215). These cases assert that, with T and B read in the same test.
 * A black object tone maps to black on both, so those cases are `same` with ACES on.
 */
const acesResidual = (c: { color: string }) => c.color !== '#000000';

/** The ACES residual of a coloured object in fog: the model above, per region and channel, within SAME. */
async function expectAcesResidual(page: Page, label: string, c: { d: number; fog: Fog; color: string }, opts: FogOpen, regions: Record<string, [number, number, number, number]>) {
  const r = await fogRuns(page, opts, () => shootOps(page, fogPlaneOps(c.d, c.fog, c.color), regions));
  const nf = await fogRuns(page, opts, () => shootOps(page, fogPlaneOps(c.d, null, c.color), regions));
  const a = fogAmount('three', c.fog, c.d);
  const predicted = (k: string) => [0, 1, 2].map((i) => r.three[k][i] - (1 - a) * (nf.three[k][i] - nf.babylon[k][i]));
  for (const k of Object.keys(regions)) {
    const p = predicted(k);
    console.log(
      `fogT ${label} [${k}]: three ${fmt(rgb(r.three[k]))}, babylon+plugin ${fmt(rgb(r.babylon[k]))}, predicted ${fmt(p)} (a ${a.toFixed(3)}; no fog: three ${fmt(rgb(nf.three[k]))}, babylon ${fmt(rgb(nf.babylon[k]))}), babylon without plugin ${fmt(rgb(r.babylonOff[k]))}`,
    );
    test.info().annotations.push({ type: `fogT ${label} [${k}]`, description: `three ${fmt(rgb(r.three[k]))}, plugin ${fmt(rgb(r.babylon[k]))}, predicted ${fmt(p)}, off ${fmt(rgb(r.babylonOff[k]))}` });
  }
  for (const k of Object.keys(regions)) {
    const p = predicted(k);
    for (const run of FOG_RUNS) expect(r[run][k][3], `${run} drawn at ${k}`).toBeGreaterThanOrEqual(250);
    // The ACES gap itself, without fog: the plugin changes nothing there, and the engines differ.
    expect(maxDiff(nf.babylon[k], nf.babylonOff[k]), `${k}: no fog, the plugin is a no-op`).toBeLessThanOrEqual(0);
    expect(maxDiff(nf.babylon[k], nf.three[k]), `${k}: no fog, the ACES curves differ`).toBeGreaterThan(SAME);
    // Control: without the plugin, Babylon.js is not the model.
    expect(maxDiff(r.babylonOff[k], p), `${k}: control, Babylon.js without the plugin against the model`).toBeGreaterThan(SAME);
    expect(maxDiff(r.babylon[k], p), `${k}: Babylon.js with the plugin, ${fmt(rgb(r.babylon[k]))}, against the model, ${fmt(p)}`).toBeLessThanOrEqual(SAME);
  }
}

test.describe('conformance: fog through the adapter, ACES on (#219)', () => {
  const aces = { toneMapping: 'aces' } as const;
  for (const c of TRANSLATED_CASES) {
    if (acesResidual(c)) {
      test(`fog ${c.name}, centre: with the plugin, Babylon.js is Three.js less (1 − amount) of the ACES gap (#137), without it not`, async ({ page }) => {
        await expectAcesResidual(page, `ACES ${c.name} centre`, c, aces, { c: FOG_CENTRE });
      });
      continue;
    }
    test(`fog ${c.name}, centre: Babylon.js with the plugin the same as Three.js, without it not`, async ({ page }) => {
      const r = await fogRuns(page, aces, () => shootOps(page, fogPlaneOps(c.d, c.fog, c.color), { c: FOG_CENTRE }));
      expectTranslated(`ACES ${c.name} centre`, r);
    });
  }
  for (const c of OFF_AXIS_CASES) {
    const opts = { ...aces, projection: [...AR_PROJECTION] };
    if (acesResidual(c)) {
      test(`fog ${c.name}, off-axis (AR projection: centre, edge, corner): with the plugin, Babylon.js is Three.js less (1 − amount) of the ACES gap (#137), without it not`, async ({ page }) => {
        await expectAcesResidual(page, `ACES ${c.name} off-axis`, c, opts, OFF_AXIS);
      });
      continue;
    }
    test(`fog ${c.name}, off-axis (AR projection: centre, edge, corner): Babylon.js with the plugin the same as Three.js, without it not`, async ({ page }) => {
      const r = await fogRuns(page, opts, () => shootOps(page, fogPlaneOps(c.d, c.fog, c.color), OFF_AXIS));
      // A flat plane: Three.js fogs by view depth, the same at every pixel.
      expect(maxDiff(r.three.corner, r.three.c), 'Three.js: corner as centre').toBeLessThanOrEqual(1);
      expectTranslated(`ACES ${c.name} off-axis`, r);
    });
  }

  test('fog control for ACES: the #808080 plane without fog, Three.js against Babylon.js (the tone curves alone)', async ({ page }) => {
    const r = await fogRuns(page, aces, () => shootOps(page, fogPlaneOps(500, null, '#808080'), { c: FOG_CENTRE }));
    const diff = maxDiff(r.babylon.c, r.three.c);
    console.log(`fogT ACES no fog #808080: three ${fmt(rgb(r.three.c))}, babylon ${fmt(rgb(r.babylon.c))}, babylon without plugin ${fmt(rgb(r.babylonOff.c))} (Δ ${diff.toFixed(1)})`);
    test.info().annotations.push({ type: 'fogT ACES no fog #808080', description: `three ${fmt(rgb(r.three.c))}, babylon ${fmt(rgb(r.babylon.c))}` });
    // Without fog the plugin changes nothing.
    expect(maxDiff(r.babylon.c, r.babylonOff.c)).toBeLessThanOrEqual(0);
    // The engines' ACES curves differ on a mid grey (#137): the gap the fogged ACES cases carry.
    expect(diff).toBeGreaterThan(SAME);
  });
});

test.describe('conformance: fog, what the StudioFog plugin reaches (#219)', () => {
  /** Builds `ops` through the adapter, then returns the centre and the probe of every drawn mesh. */
  const probeRuns = (page: Page, ops: AdapterOp[]) =>
    fogRuns(page, {}, () =>
      page.evaluate(
        async ([o, reg]) => {
          const H = (window as never as { H: Harness }).H;
          await H.buildAdapterScene(o);
          H.render();
          return { c: H.region(...reg), probe: H.fogProbe() };
        },
        [ops, FOG_CENTRE] as const,
      ),
    );

  test('fog through the adapter: a black scene.primitive box (the adapter’s own PBRMaterial) in white linear fog at 500 mm', async ({ page }) => {
    const d = 500;
    const ops: AdapterOp[] = [
      { op: 'createPrimitive', id: 'b', spec: { shape: 'box', size: 3 * d, color: '#000000' } },
      { op: 'setPosition', id: 'b', position: [0, 0, -2.5 * d] },
      { op: 'addRoot', id: 'b' },
      { op: 'setFog', spec: fogSpecOf(WHITE_LINEAR) },
    ];
    const r = await probeRuns(page, ops);
    console.log(`fogT adapter primitive probe: ${JSON.stringify(r.babylon.probe)}; without the plugin: ${JSON.stringify(r.babylonOff.probe)}`);
    expect(r.babylon.probe.length).toBeGreaterThan(0);
    for (const p of r.babylon.probe) expect(p, 'the plugin reached the adapter’s material').toMatchObject({ className: 'PBRMaterial', plugin: true, babylonMix: 0, pluginMarker: true, pluginMix: true });
    expect(r.babylonOff.probe.length).toBeGreaterThan(0);
    for (const p of r.babylonOff.probe) expect(p).toMatchObject({ plugin: false, babylonMix: 1, pluginMarker: false, pluginMix: false });
    expectTranslated('adapter primitive', { three: { c: r.three.c }, babylon: { c: r.babylon.c }, babylonOff: { c: r.babylonOff.c } });
  });

  test('fog through the adapter: a black unlit glTF square (the loader’s materials) in white linear fog at 500 mm', async ({ page }) => {
    const d = 500;
    const ops: AdapterOp[] = [
      { op: 'loadModel', id: 'm', gltf: unlitSquareGltf(1.5 * d) },
      { op: 'setPosition', id: 'm', position: [0, 0, -d] },
      { op: 'addRoot', id: 'm' },
      { op: 'setFog', spec: fogSpecOf(WHITE_LINEAR) },
    ];
    const r = await probeRuns(page, ops);
    console.log(`fogT glTF probe: ${JSON.stringify(r.babylon.probe)}; without the plugin: ${JSON.stringify(r.babylonOff.probe)}`);
    expect(r.babylon.probe.length).toBeGreaterThan(0);
    // Reached by the adapter's registration alone: nothing attaches the plugin to the loader's materials.
    for (const p of r.babylon.probe) expect(p, 'the plugin reached the loader’s material').toMatchObject({ className: 'PBRMaterial', plugin: true, babylonMix: 0, pluginMarker: true, pluginMix: true });
    // The probe's control: without the plugin it finds Babylon.js's own mix, once.
    expect(r.babylonOff.probe.length).toBeGreaterThan(0);
    for (const p of r.babylonOff.probe) expect(p).toMatchObject({ plugin: false, babylonMix: 1, pluginMarker: false, pluginMix: false });
    expectTranslated('glTF unlit', { three: { c: r.three.c }, babylon: { c: r.babylon.c }, babylonOff: { c: r.babylonOff.c } });
  });

  test('fog through the adapter: a black OpenPBR plane (an OpenPBRMaterial the harness makes in the adapter’s scene; Three.js MeshStandardMaterial) in white linear fog at 500 mm', async ({ page }) => {
    const ops: AdapterOp[] = [...fogPlaneOps(500, WHITE_LINEAR, '#000000'), { op: 'setOpenPbrMaterial', mesh: 'fp', color: [0, 0, 0] }];
    const r = await probeRuns(page, ops);
    console.log(`fogT OpenPBR probe: ${JSON.stringify(r.babylon.probe)}; without the plugin: ${JSON.stringify(r.babylonOff.probe)}`);
    expect(r.babylon.probe.length).toBeGreaterThan(0);
    for (const p of r.babylon.probe) expect(p, 'the plugin reached the OpenPBRMaterial').toMatchObject({ className: 'OpenPBRMaterial', plugin: true, babylonMix: 0, pluginMarker: true, pluginMix: true });
    // The probe's control: without the plugin it finds Babylon.js's own mix, once.
    expect(r.babylonOff.probe.length).toBeGreaterThan(0);
    for (const p of r.babylonOff.probe) expect(p).toMatchObject({ className: 'OpenPBRMaterial', plugin: false, babylonMix: 1, pluginMarker: false, pluginMix: false });
    expectTranslated('OpenPBR', { three: { c: r.three.c }, babylon: { c: r.babylon.c }, babylonOff: { c: r.babylonOff.c } });
  });

  test('fog: the plugin’s regex key replaces Babylon.js’s mix in the compiled shader of a PBRMaterial the harness makes in the adapter’s scene', async ({ page }) => {
    await openFog(page, 'babylon', {});
    const probe = await page.evaluate(async ([d]) => {
      const H = (window as never as { H: Harness }).H;
      await H.build(d);
      return H.fogProbe();
    }, [fogScene(500, WHITE_LINEAR)] as const);
    console.log(`fogT harness probe: ${JSON.stringify(probe)}`);
    expect(probe).toHaveLength(1);
    expect(probe[0]).toMatchObject({ className: 'PBRMaterial', plugin: true, babylonMix: 0, pluginMarker: true, pluginMix: true });
  });

  test('fog: the plugin leaves alone a PBRMaterial in a scene the adapter did not make (new Scene(engine)): Babylon.js’s mix there once', async ({ page }) => {
    await openFog(page, 'babylon', {});
    const { own, foreign } = await page.evaluate(
      async ([o]) => {
        const H = (window as never as { H: Harness }).H;
        await H.buildAdapterScene(o);
        const own = H.fogProbe();
        // Last: it draws its own scene into the adapter's canvas.
        const foreign = await H.foreignFogProbe();
        return { own, foreign };
      },
      [fogPlaneOps(500, WHITE_LINEAR, '#000000')] as const,
    );
    console.log(`fogT foreign scene probe: ${JSON.stringify(foreign)}; the adapter's own scene, same engine: ${JSON.stringify(own)}`);
    // The control: on the same engine, the adapter's own scene has the plugin.
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ className: 'PBRMaterial', plugin: true, babylonMix: 0, pluginMarker: true, pluginMix: true });
    expect(foreign).toHaveLength(1);
    expect(foreign[0]).toMatchObject({ className: 'PBRMaterial', plugin: false, babylonMix: 1, pluginMarker: false, pluginMix: false });
  });
});

/** A square of half side `half` in glTF's XZ plane, facing +Y (the camera, once the adapter stands it up), black, KHR_materials_unlit. */
function unlitSquareGltf(half: number): object {
  const g = transparentSquareGltf(half, [0, 0, 0, 1], 1) as { materials: Array<Record<string, unknown>>; extensionsUsed?: string[] };
  g.materials = [{ pbrMetallicRoughness: { baseColorFactor: [0, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1 }, extensions: { KHR_materials_unlit: {} } }];
  g.extensionsUsed = ['KHR_materials_unlit'];
  return g;
}

test.describe('conformance: under the marker anchor (rotated 90° about X, translated)', () => {
  const ANCHOR = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 10, -5, -60, 1];
  const plane = { ...FILL, position: [0, 0, 0] as [number, number, number], rotation: [-90, 0, 0] as [number, number, number], material: { kind: 'pbr' as const, color: '#808080', noSpecular: true } };

  test('a directional light and a plane under the anchor: the same on both', async ({ page }) => {
    const desc: SceneDesc = { size: 128, anchor: ANCHOR, objects: [plane], lights: [{ kind: 'directional', intensity: 3, direction: D45, position: [0, 0, 0] }] };
    const r = await onBoth(page, 128, () => shoot(page, desc, { c: CENTRE }));
    expect(unclipped(r.three.c)).toBe(true);
    expect(maxDiff(r.babylon.c, r.three.c)).toBeLessThanOrEqual(SAME);
  });

  test("a hemisphere light under the anchor: Babylon.js's HemisphericLight ignores its parent (the adapter compensates, babylon-adapter.ts:197)", async ({ page }) => {
    const desc: SceneDesc = { size: 128, anchor: ANCHOR, objects: [plane], lights: [{ kind: 'hemisphere', intensity: 2, direction: [0, 1, 0], ground: '#000000' }], babylonLightScale: 1 / Math.PI };
    const r = await onBoth(page, 128, () => shoot(page, desc, { c: CENTRE }));
    expect(r.three.c[0]).toBeLessThan(10); // the sky turned to face away from the plane
    expect(r.babylon.c[0]).toBeGreaterThan(60); // still lit from the engine's +Y
  });
});

test.describe('conformance: facing', () => {
  // Front faces only; seen from the camera at the origin. A visible object covers the centre (alpha 255).
  const cases: Array<{ name: string; desc: Partial<SceneDesc['objects'][number]>; visible: { three: boolean; babylon: boolean } }> = [
    // Untranslated (raw): what each engine's builder gives.
    { name: 'raw: a plane, as built, faces +Z on Three.js and −Z on Babylon.js', desc: { shape: 'plane', raw: true }, visible: { three: true, babylon: false } },
    { name: 'raw: a plane turned 180° about Y', desc: { shape: 'plane', raw: true, rotation: [0, 180, 0] }, visible: { three: false, babylon: true } },
    { name: 'raw: a custom triangle counter-clockwise from +Z is a front face on Three.js, a back face on Babylon.js', desc: { shape: 'triangle', raw: true }, visible: { three: true, babylon: false } },
    { name: 'raw: a custom triangle clockwise from +Z', desc: { shape: 'triangle', raw: true, clockwise: true }, visible: { three: false, babylon: true } },
    { name: 'raw: an unindexed triangle wound to face the camera on each engine: Babylon.js draws nothing', desc: { shape: 'triangleUnindexed', raw: true }, visible: { three: true, babylon: false } },
    { name: 'raw: an unindexed triangle clockwise from +Z: still nothing on Babylon.js', desc: { shape: 'triangleUnindexed', raw: true, clockwise: true }, visible: { three: false, babylon: false } },
    // Translated (the harness default: Babylon plane BACKSIDE, custom indices reversed).
    { name: 'translated: a plane faces +Z on both', desc: { shape: 'plane' }, visible: { three: true, babylon: true } },
    { name: 'translated: a plane turned 180° about Y is culled on both', desc: { shape: 'plane', rotation: [0, 180, 0] }, visible: { three: false, babylon: false } },
    { name: 'translated: a custom triangle counter-clockwise from +Z shows on both', desc: { shape: 'triangle' }, visible: { three: true, babylon: true } },
    // Built-in solids need no translation.
    { name: 'a box, from outside', desc: { shape: 'box', size: 40 }, visible: { three: true, babylon: true } },
    { name: 'a sphere, from outside', desc: { shape: 'sphere', size: 40 }, visible: { three: true, babylon: true } },
    { name: 'a box mirrored (scale x −1) still shows its outside', desc: { shape: 'box', size: 40, scale: [-1, 1, 1] }, visible: { three: true, babylon: true } },
  ];
  for (const c of cases) {
    test(c.name, async ({ page }) => {
      const r = await onBoth(page, 128, () =>
        shoot(page, { size: 128, objects: [{ ...FILL, size: 60, ...c.desc, material: { kind: 'basic', color: '#ffffff' } } as SceneDesc['objects'][number]], lights: [] }, { c: [60, 60, 8, 8] }),
      );
      for (const engine of ENGINES) expect(r[engine].c[3] > 128, `${engine} alpha ${r[engine].c[3]}`).toBe(c.visible[engine]);
    });
  }
});

// #215 (Phase 5, for geometry.custom from a meshData value, #220): what the custom shapes of "facing" draw with vertex
// colours, RGBA vertex alpha and uvs, unlit (the harness's `basic`: MeshBasicMaterial on Three.js, an unlit PBRMaterial on
// Babylon.js), tone mapping off. Built in the harness with each engine's own classes, translated as "facing" does
// (Babylon.js's indices reversed). Node half: tests/unit/conformance/custom-geometry.test.ts.
test.describe('conformance: custom geometry shown', () => {
  /** sRGB encode, 0..1 to 0..255. */
  const encode = (c: number) => 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
  const COLOUR = [0.5, 0.25, 0.75];
  /** The two readings of (0.5, 0.25, 0.75): taken as linear and encoded for the sRGB output (188, 137, 225); taken as sRGB (128, 64, 191). */
  const AS_LINEAR = COLOUR.map(encode);
  const AS_SRGB = COLOUR.map((c) => 255 * c);
  const triangle = (o: Partial<SceneDesc['objects'][number]>): SceneDesc => ({
    size: 128,
    objects: [{ ...FILL, shape: 'triangle', size: 60, material: { kind: 'basic', color: '#ffffff' }, ...o } as SceneDesc['objects'][number]],
    lights: [],
  });
  const C8: [number, number, number, number] = [60, 60, 8, 8];

  test('vertex colours on an unlit triangle, (0.5, 0.25, 0.75) at every vertex: both engines read them as linear, the same pixels with no translation', async ({ page }) => {
    const desc = triangle({ colors: [0, 1, 2].flatMap(() => COLOUR) });
    const r = await onBoth(page, 128, () => shoot(page, desc, { c: C8 }));
    console.log('custom colours', JSON.stringify({ r, AS_LINEAR, AS_SRGB }));
    for (const e of ENGINES) {
      expect(r[e].c[3], `${e} alpha`).toBeGreaterThanOrEqual(250);
      expect(maxDiff(r[e].c, AS_LINEAR), `${e} ${rgb(r[e].c)} as linear`).toBeLessThanOrEqual(SAME);
      expect(maxDiff(r[e].c, AS_SRGB), `${e} ${rgb(r[e].c)} not as sRGB`).toBeGreaterThan(LOOK);
    }
    expect(maxDiff(r.babylon.c, r.three.c)).toBeLessThanOrEqual(SAME);
  });

  test('RGBA vertex colours, alpha 0.5, with the flags (Three.js transparent, Babylon.js hasVertexAlpha): framebuffer alpha 128 and the same RGBA on both', async ({ page }) => {
    const desc = triangle({ colors: [0, 1, 2].flatMap(() => [...COLOUR, 0.5]), vertexAlpha: true });
    const r = await onBoth(page, 128, () => shoot(page, desc, { c: C8 }));
    console.log('custom alpha', JSON.stringify(r));
    for (const e of ENGINES) {
      expect(Math.abs(r[e].c[3] - 128), `${e} alpha ${r[e].c[3]}`).toBeLessThanOrEqual(SAME);
      // Blended over the transparent clear (0, 0, 0, 0): the framebuffer holds the linear reading × 0.5 (94, 68, 112).
      expect(maxDiff(r[e].c, AS_LINEAR.map((c) => c * 0.5)), `${e} ${rgb(r[e].c)}`).toBeLessThanOrEqual(SAME);
    }
    expect(maxDiff(r.babylon.c, r.three.c)).toBeLessThanOrEqual(SAME);
    expect(Math.abs(r.babylon.c[3] - r.three.c[3])).toBeLessThanOrEqual(SAME);
  });

  test('control: RGBA vertex colours, alpha 0.5, without the flags: both draw opaque (alpha 255), the alpha dropped', async ({ page }) => {
    const desc = triangle({ colors: [0, 1, 2].flatMap(() => [...COLOUR, 0.5]) });
    const r = await onBoth(page, 128, () => shoot(page, desc, { c: C8 }));
    console.log('custom alpha, no flags', JSON.stringify(r));
    for (const e of ENGINES) expect(r[e].c[3], `${e} alpha`).toBeGreaterThanOrEqual(250);
  });

  // The quad (60 mm at −50 mm) covers about x, y 26..102 px; each region is 8 px well inside one quadrant. Screen up is
  // marker +Y, so uv (0, 0) at the (−, −) corner puts texel row 0 (v = 0) at the bottom.
  /** The harness's CHECKER (sRGB bytes, read as sRGB and encoded back), by row then column: red, green; blue, #808080. */
  const CHECKER_TEXELS = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [128, 128, 128]];
  const QUADRANTS: Record<string, [number, number, number, number]> = { bottomLeft: [36, 84, 8, 8], bottomRight: [84, 84, 8, 8], topLeft: [36, 36, 8, 8], topRight: [84, 36, 8, 8] };
  const EXPECTED: Record<string, number[]> = { bottomLeft: CHECKER_TEXELS[0], bottomRight: CHECKER_TEXELS[1], topLeft: CHECKER_TEXELS[2], topRight: CHECKER_TEXELS[3] };
  const quad = (babylonInvertY?: boolean): SceneDesc => ({
    size: 128,
    objects: [{ ...FILL, shape: 'quad', size: 60, uvs: [0, 0, 1, 0, 1, 1, 0, 1], material: { kind: 'basic', color: '#ffffff', dataMap: 'checker', babylonInvertY } }],
    lights: [],
  });

  test('uvs: a quad with a 2 × 2 data texture (four texels): each quadrant shows the texel its uvs name, the same on both with the uvs as given', async ({ page }) => {
    const r = await onBoth(page, 128, () => shoot(page, quad(), QUADRANTS));
    console.log('custom uvs', JSON.stringify(r));
    for (const e of ENGINES)
      for (const [k, want] of Object.entries(EXPECTED)) {
        expect(r[e][k][3], `${e} ${k} alpha`).toBeGreaterThanOrEqual(250);
        expect(maxDiff(r[e][k], want), `${e} ${k} ${rgb(r[e][k])}, want ${want}`).toBeLessThanOrEqual(SAME);
      }
    for (const k of Object.keys(QUADRANTS)) expect(maxDiff(r.babylon[k], r.three[k]), k).toBeLessThanOrEqual(SAME);
  });

  test('control: Babylon.js RawTexture with invertY swaps the top and bottom rows of texels', async ({ page }) => {
    await open(page, 'babylon', 128);
    const r = await shoot(page, quad(true), QUADRANTS);
    console.log('custom uvs, invertY', JSON.stringify(r));
    const swapped: Record<string, string> = { topLeft: 'bottomLeft', topRight: 'bottomRight', bottomLeft: 'topLeft', bottomRight: 'topRight' };
    for (const [k, from] of Object.entries(swapped)) expect(maxDiff(r[k], EXPECTED[from]), `${k} ${rgb(r[k])}, want ${EXPECTED[from]}`).toBeLessThanOrEqual(SAME);
  });
});

test.describe('conformance: material defaults', () => {
  test('a fresh PBR material on each engine', async ({ page }) => {
    const r = await onBoth(page, 64, () => page.evaluate(() => (window as never as { H: Harness }).H.state('materialDefaults')));
    console.log('materialDefaults', JSON.stringify(r));
    expect(r.three).toEqual({ color: 'ffffff', metalness: 0, roughness: 1, emissive: '000000', opacity: 1, side: 'front' });
    expect(r.babylon).toEqual({ color: '#FFFFFF', metalness: null, roughness: null, emissive: '#000000', opacity: 1, backFaceCulling: true });
  });
});

// #137: what each renderer node's options mean on its own engine, through the adapters' setOption. Not a table case:
// the nodes keep their engine's names and meaning, and neither promises the other's look (the node descriptions say so).
test.describe('conformance: renderer options, each engine its own (#137)', () => {
  /** An unlit mid-grey plane filling the centre of the frame (the SceneHandle table's 40 mm at 80 mm). */
  const GREY_PLANE: AdapterOp[] = [
    { op: 'createMaterial', id: 'grey', spec: { color: [0.5, 0.5, 0.5], metalness: 0, roughness: 1, emissive: [0, 0, 0], emissiveIntensity: 1, opacity: 1, side: 'front', unlit: true } },
    { op: 'createGeometry', id: 'p_g', spec: { shape: 'plane', width: 40, depth: 40 } },
    { op: 'createMesh', id: 'p', geometry: 'p_g' },
    { op: 'setPosition', id: 'p', position: [0, 0, -80] },
    { op: 'addRoot', id: 'p' },
    { op: 'setMeshMaterial', mesh: 'p', material: 'grey' },
  ];
  const CENTRE_8: [number, number, number, number] = [60, 60, 8, 8];

  /** The centre's RGBA in each frame the ops capture, and in the final one. */
  async function frames(page: Page, engine: Engine, ops: AdapterOp[]): Promise<Record<string, number[]>> {
    await open(page, engine, 128);
    return page.evaluate(
      async ([o, [x, y, w, h]]) => {
        const H = (window as never as { H: Harness }).H;
        const out: Record<string, number[]> = {};
        await H.buildAdapterScene(o, (frame) => (out[frame] = H.region(x, y, w, h)));
        H.render();
        out.final = H.region(x, y, w, h);
        return out;
      },
      [ops, CENTRE_8] as const,
    );
  }
  const option = (three: Record<string, unknown> | undefined, babylon?: Record<string, unknown>): AdapterOp => ({ op: 'setRendererOption', three, babylon });

  test('Three.js: the exposure does nothing without a tone mapping, and applies under one', async ({ page }) => {
    const r = await frames(page, 'three', [...GREY_PLANE, { op: 'render', capture: 'plain' }, option({ toneMappingExposure: 2 }), { op: 'render', capture: 'exposed' }, option({ toneMapping: 'LinearToneMapping' })]);
    expect(r.plain[3]).toBeGreaterThanOrEqual(250);
    expect(maxDiff(r.plain, [128, 128, 128])).toBeLessThanOrEqual(SAME);
    expect(maxDiff(r.exposed, r.plain), 'exposure 2 with no tone mapping').toBeLessThanOrEqual(SAME);
    // Linear: the linear 0.214 times 2, 0.43, encoded: 174.
    expect(maxDiff(r.final, [174, 174, 174]), 'exposure 2 under Linear').toBeLessThanOrEqual(SAME);
  });

  test('Three.js: the output colour space changes live; linear sRGB leaves the linear value unencoded', async ({ page }) => {
    const r = await frames(page, 'three', [...GREY_PLANE, { op: 'render', capture: 'plain' }, option({ outputColorSpace: 'srgb-linear' })]);
    expect(maxDiff(r.plain, [128, 128, 128])).toBeLessThanOrEqual(SAME);
    // sRGB 0.5 is 0.214 linear, written as it is: 55.
    expect(maxDiff(r.final, [55, 55, 55])).toBeLessThanOrEqual(SAME);
  });

  test('Babylon.js: the image processing applies the exposure with tone mapping off', async ({ page }) => {
    const r = await frames(page, 'babylon', [...GREY_PLANE, { op: 'render', capture: 'plain' }, option(undefined, { exposure: 2 })]);
    expect(r.plain[3]).toBeGreaterThanOrEqual(250);
    expect(maxDiff(r.plain, [128, 128, 128])).toBeLessThanOrEqual(SAME);
    expect(maxDiff(r.final, r.plain), 'exposure 2 with tone mapping off').toBeGreaterThan(LOOK);
  });

  test('Babylon.js: tone mapping turns on and off live', async ({ page }) => {
    const r = await frames(page, 'babylon', [
      ...GREY_PLANE,
      { op: 'render', capture: 'plain' },
      option(undefined, { toneMappingEnabled: true, toneMappingType: 'TONEMAPPING_ACES' }),
      { op: 'render', capture: 'aces' },
      option(undefined, { toneMappingEnabled: false }),
    ]);
    expect(maxDiff(r.aces, r.plain), 'tone mapping on').toBeGreaterThan(LOOK);
    expect(maxDiff(r.final, r.plain), 'tone mapping off again').toBeLessThanOrEqual(SAME);
  });
});

// #215 (Phase 5, for #216's helpers: axes, grid, marker outline, bounds): 1 px lines on both engines, built in the
// harness (SceneDesc `lines`: Three.js LineSegments + LineBasicMaterial, Babylon.js CreateLineSystem), since the
// adapters have no lines yet. Node half: tests/unit/conformance/lines.test.ts. A 1 px line is read through rows and
// columns, never `region`, whose average would mix in the background.
//
// Antialias: the adapters have no default (ThreeRendererOptions.antialias and BabylonRendererOptions.antialias are
// required); the studio's renderer nodes default to true (src/nodes/catalog.ts); the harness opens both with false. Each
// case states which it runs with.
test.describe('conformance: lines', () => {
  // At z −64 mm the 90° view at 128 px is 1 px per mm: column i's centre is x = i + 0.5 − 64, row j's is y = 64 − j − 0.5.
  // The lines lie on pixel centres, off the middle so a mirror would show: the horizontal one on row 43 (y 20.5, x −40..10),
  // the vertical one on column 84 (x 20.5, y −40..30). Row 90 crosses only the vertical one, column 40 only the horizontal.
  const Z = -64;
  const H_ROW = 43;
  const V_COL = 84;
  const READ_ROW = 90;
  const READ_COL = 40;
  const SEGMENTS: Array<[V3, V3]> = [
    [[-40, 20.5, Z], [10, 20.5, Z]],
    [[20.5, -40, Z], [20.5, 30, Z]],
  ];
  const scene = (l: Partial<LinesDesc> = {}): SceneDesc => ({ size: 128, objects: [], lights: [], lines: [{ segments: SEGMENTS, color: '#ffffff', ...l }] });

  interface Frame {
    /** Row READ_ROW, RGBA, one array per channel. */
    row: number[][];
    /** Column READ_COL, alpha. */
    column: number[];
  }
  /** antialias: what the context granted (getContextAttributes), which may differ from what was asked for. */
  type Frames = { first: Frame; second?: Frame; antialias: boolean };
  /** Builds the lines, renders and reads; with `live`, changes their colour, renders and reads again. */
  async function frames(page: Page, engine: Engine, desc: SceneDesc, antialias: boolean, live?: string): Promise<Frames> {
    await page.setContent('<!doctype html><title>conformance</title><body style="margin:0">');
    await page.addScriptTag({ content: bundle });
    return page.evaluate(
      async ([e, d, aa, change, r, c]) => {
        const w = window as never as { H: Harness; openConformance(e: string, s: number, o: object): Promise<Harness> };
        const H = (w.H = await w.openConformance(e, 128, { antialias: aa }));
        await H.build(d);
        const read = () => {
          H.render();
          return { row: [0, 1, 2, 3].map((ch) => H.channelRow(r, ch)), column: H.channelColumn(c, 3) };
        };
        const canvas = document.querySelector('canvas')!;
        const granted = Boolean((canvas.getContext('webgl2') ?? canvas.getContext('webgl'))?.getContextAttributes()?.antialias);
        const first = read();
        if (change === null) return { first, antialias: granted };
        H.setLinesColor(0, change);
        return { first, second: read(), antialias: granted };
      },
      [engine, desc, antialias, live ?? null, READ_ROW, READ_COL] as const,
    );
  }
  async function both(page: Page, desc: SceneDesc, antialias: boolean, live?: string): Promise<Record<Engine, Frames>> {
    const out = {} as Record<Engine, Frames>;
    for (const engine of ENGINES) out[engine] = await frames(page, engine, desc, antialias, live);
    return out;
  }
  /** Where a line of alpha crosses 128, as the table's `edges` rule reads it. */
  const transitions = (a: number[]) => a.flatMap((v, i) => (i > 0 && v > 128 !== a[i - 1] > 128 ? [i] : []));
  /** The RGBA of the line's pixel on row READ_ROW. */
  const linePixel = (f: Frame) => f.row.map((ch) => ch[V_COL]);
  /** The largest alpha of row READ_ROW more than 2 px from the line. */
  const besideAlpha = (f: Frame) => Math.max(...f.row[3].filter((_, i) => Math.abs(i - V_COL) > 2));
  const log = (name: string, r: Record<Engine, Frames>) =>
    console.log(
      name,
      JSON.stringify(
        Object.fromEntries(
          ENGINES.map((e) => [
            e,
            {
              antialias: r[e].antialias,
              rowEdges: transitions(r[e].first.row[3]),
              columnEdges: transitions(r[e].first.column),
              rowAlphaNear: r[e].first.row[3].slice(V_COL - 3, V_COL + 4),
              columnAlphaNear: r[e].first.column.slice(H_ROW - 3, H_ROW + 4),
              pixel: linePixel(r[e].first),
              second: r[e].second && linePixel(r[e].second),
              beside: besideAlpha(r[e].first),
            },
          ]),
        ),
      ),
    );

  test('a horizontal and a vertical 1 px line, antialias off on both: on a row and a column, two edges exactly 1 px apart, each within ±1 px of the expected one and of the other engine; alpha ≥ 250 on the line, ≤ 2 beside it', async ({ page }) => {
    const WIDTH = 1;
    const r = await both(page, scene(), false);
    log('lines 1px', r);
    const edges = (e: Engine) => ({ row: transitions(r[e].first.row[3]), column: transitions(r[e].first.column) });
    for (const e of ENGINES) {
      expect(r[e].antialias, `${e} context antialias`).toBe(false);
      const { row, column } = edges(e);
      expect(row.length, `${e} row ${row}`).toBe(2);
      expect(row[1] - row[0], `${e} row width ${row}`).toBe(WIDTH);
      expect(Math.abs(row[0] - V_COL), `${e} row ${row}`).toBeLessThanOrEqual(1);
      expect(column.length, `${e} column ${column}`).toBe(2);
      expect(column[1] - column[0], `${e} column width ${column}`).toBe(WIDTH);
      expect(Math.abs(column[0] - H_ROW), `${e} column ${column}`).toBeLessThanOrEqual(1);
      expect(linePixel(r[e].first)[3], `${e} line alpha`).toBeGreaterThanOrEqual(250);
      expect(besideAlpha(r[e].first), `${e} beside`).toBeLessThanOrEqual(2);
    }
    // The table's `edges` rule across engines: each edge within ±1 px of the other engine's.
    const three = edges('three');
    const babylon = edges('babylon');
    for (const k of ['row', 'column'] as const)
      for (let i = 0; i < 2; i++) expect(Math.abs(babylon[k][i] - three[k][i]), `${k} edge ${i}: three ${three[k]}, babylon ${babylon[k]}`).toBeLessThanOrEqual(1);
  });

  // Babylon.js has no width to set: LinesMesh and CreateLineSystem take none (@babylonjs/core 9.30.0,
  // Meshes/linesMesh.pure.js, Meshes/Builders/linesBuilder.pure.js), so with this control the conclusion holds on both.
  test('Three.js, antialias off: linewidth 3 draws the same 1 px line as linewidth 1, so a helper cannot offer a width', async ({ page }) => {
    const one = await frames(page, 'three', scene(), false);
    const three = await frames(page, 'three', scene({ linewidth: 3 }), false);
    expect(one.first.row[3][V_COL]).toBeGreaterThanOrEqual(250);
    expect(three.first.row[3]).toEqual(one.first.row[3]);
    expect(three.first.column).toEqual(one.first.column);
  });

  // Pinned from the run (see the #215 report): MSAA granted on both (Chromium 1248, SwiftShader), and a 1 px line on
  // pixel centres keeps every sample of its pixel, so it reads as with antialias off. A line off pixel centres is not
  // measured here.
  const ANTIALIAS_PIN = { rowEdges: [V_COL, V_COL + 1], columnEdges: [H_ROW, H_ROW + 1], alpha: 255 };
  test('antialias on on both (the studio default), granted: a pixel-centred line keeps the same edges and alpha 255', async ({ page }) => {
    const r = await both(page, scene(), true);
    log('lines antialias', r);
    for (const e of ENGINES) {
      expect(r[e].antialias, `${e} context antialias granted`).toBe(true);
      expect(transitions(r[e].first.row[3]), `${e} row`).toEqual(ANTIALIAS_PIN.rowEdges);
      expect(transitions(r[e].first.column), `${e} column`).toEqual(ANTIALIAS_PIN.columnEdges);
      expect(Math.abs(linePixel(r[e].first)[3] - ANTIALIAS_PIN.alpha), `${e} line alpha ${linePixel(r[e].first)[3]}`).toBeLessThanOrEqual(SAME);
    }
  });

  test('#8040c0, antialias off: Three.js converts the hex to linear and encodes it back; Babylon.js given the hex as is draws the same pixels', async ({ page }) => {
    const r = await both(page, scene({ color: '#8040c0', babylonColor: 'srgb' }), false);
    log('lines colour srgb', r);
    const three = linePixel(r.three.first);
    const babylon = linePixel(r.babylon.first);
    expect(three[3]).toBeGreaterThanOrEqual(250);
    expect(babylon[3]).toBeGreaterThanOrEqual(250);
    expect(maxDiff(three, [0x80, 0x40, 0xc0]), `three ${three}`).toBeLessThanOrEqual(SAME);
    expect(maxDiff(babylon, three), `babylon ${babylon}`).toBeLessThanOrEqual(SAME);
  });

  test('control, antialias off: Babylon.js given the linear colour draws it unencoded, darker than Three.js by more than same', async ({ page }) => {
    const r = await both(page, scene({ color: '#8040c0', babylonColor: 'linear' }), false);
    log('lines colour linear', r);
    const three = linePixel(r.three.first);
    const babylon = linePixel(r.babylon.first);
    expect(babylon[3]).toBeGreaterThanOrEqual(250);
    expect(maxDiff(babylon, three), `babylon ${babylon}`).toBeGreaterThan(SAME);
    // The linear values written as they are: 0.216, 0.0513, 0.527 → 55, 13, 134.
    expect(maxDiff(babylon, [55, 13, 134]), `babylon ${babylon}`).toBeLessThanOrEqual(SAME);
  });

  test('colour changed live (#20a040 to #8040c0), antialias off: each engine changed from its first frame, then the same across engines', async ({ page }) => {
    const r = await both(page, scene({ color: '#20a040', babylonColor: 'srgb' }), false, '#8040c0');
    log('lines live', r);
    for (const e of ENGINES) {
      const before = linePixel(r[e].first);
      const after = linePixel(r[e].second!);
      expect(before[3], `${e} first alpha`).toBeGreaterThanOrEqual(250);
      expect(after[3], `${e} second alpha`).toBeGreaterThanOrEqual(250);
      expect(maxDiff(after, before), `${e} ${before} → ${after}`).toBeGreaterThan(LOOK);
    }
    expect(maxDiff(linePixel(r.babylon.second!), linePixel(r.three.second!))).toBeLessThanOrEqual(SAME);
    expect(maxDiff(linePixel(r.three.second!), [0x80, 0x40, 0xc0])).toBeLessThanOrEqual(SAME);
  });

  for (const useVertexAlpha of [true, false]) {
    test(`alpha over a transparent clear, antialias off: the line's pixels at alpha 255 on both (Babylon.js useVertexAlpha ${useVertexAlpha})`, async ({ page }) => {
      const r = await both(page, scene({ color: '#8040c0', babylonUseVertexAlpha: useVertexAlpha }), false);
      log(`lines alpha useVertexAlpha ${useVertexAlpha}`, r);
      for (const e of ENGINES) {
        expect(linePixel(r[e].first)[3], `${e} line alpha`).toBe(255);
        expect(besideAlpha(r[e].first), `${e} beside`).toBeLessThanOrEqual(2);
      }
      expect(maxDiff(linePixel(r.babylon.first), linePixel(r.three.first))).toBeLessThanOrEqual(SAME);
    });
  }
});

