/**
 * scene.fog (#219): SceneHandle.setFog on both adapters, and the Babylon.js StudioFog plugin's lifetime. Node: a
 * WebGLRenderer that draws nothing, Babylon's NullEngine, a minimal document (as tests/unit/conformance/lines-adapter.test.ts);
 * the stored values are read from the engines' own objects. The pixels are tests/e2e/conformance.spec.ts ("fog").
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as THREE from 'three';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Scene as BabylonScene } from '@babylonjs/core/scene';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import { OpenPBRMaterial } from '@babylonjs/core/Materials/PBR/openpbrMaterial';
import { EngineStore } from '@babylonjs/core/Engines/engineStore';
import type { Material as BabylonMaterial } from '@babylonjs/core/Materials/material';
import type { Mesh as BabylonMesh } from '@babylonjs/core/Meshes/mesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { createThreeAdapter } from '../../src/runtime/renderers/three-adapter';
import { createBabylonAdapter, type BabylonRendererOptions } from '../../src/runtime/renderers/babylon-adapter';
import { STUDIO_FOG_PLUGIN } from '../../src/runtime/renderers/babylon-fog';
import type { MaterialSetup, SceneHandle } from '../../src/runtime/renderers/adapter';
import { materialSpec } from '../../src/core/material';
import type { FogSpec } from '../../src/core/fog';

const { FakeRenderer } = vi.hoisted(() => ({
  FakeRenderer: class {
    setSize() {}
    setPixelRatio() {}
    render() {}
    dispose() {}
  },
}));
vi.mock('three', async (importOriginal) => ({ ...(await importOriginal<typeof import('three')>()), WebGLRenderer: FakeRenderer }));
vi.mock('@babylonjs/core/Engines/engine', async () => {
  const { NullEngine } = await import('@babylonjs/core/Engines/nullEngine');
  return { Engine: class extends NullEngine {} };
});

const g = globalThis as Record<string, unknown>;
beforeEach(() => {
  g.document = { createElement: () => ({ style: {} }), addEventListener() {}, removeEventListener() {} };
  g.window = { devicePixelRatio: 1, addEventListener() {}, removeEventListener() {} };
});
afterEach(() => {
  delete g.document;
  delete g.window;
});

const LINEAR: FogSpec = { mode: 'linear', color: '#3060c0', start: 100, end: 1000, density: 0.002 };
const EXP2: FogSpec = { mode: 'exp2', color: '#808080', start: 100, end: 1000, density: 0.004 };
const CATCHER = { width: 200, depth: 200, opacity: 0.5 };
const setup = (): MaterialSetup => ({
  ...materialSpec({ color: '#808080', metalness: 0, roughness: 1, emissive: '#000000', emissiveIntensity: 1, opacity: 1, side: 'front', unlit: false }),
  map: null,
});

function threeScene(): { scene: SceneHandle; native: THREE.Scene; dispose(): void } {
  const adapter = createThreeAdapter({ antialias: false });
  const scene = adapter.createScene({ defaultLights: false });
  const probe = scene.createGroup();
  scene.addRoot(probe);
  return { scene, native: (probe.native as THREE.Object3D).parent as THREE.Scene, dispose: () => adapter.dispose() };
}

function babylonScene(opts: Partial<BabylonRendererOptions> = {}): { scene: SceneHandle; native: BabylonScene; dispose(): void } {
  const adapter = createBabylonAdapter({ antialias: false, ...opts });
  const scene = adapter.createScene({ defaultLights: false });
  const native = (scene.createGroup().native as TransformNode).getScene() as never as BabylonScene;
  return { scene, native, dispose: () => adapter.dispose() };
}

const hasStudioFog = (material: unknown) => !!(material as BabylonMaterial).pluginManager?.getPlugin(STUDIO_FOG_PLUGIN);

describe('setFog on Three.js', () => {
  test('linear: a THREE.Fog with the colour in sRGB, start and end', () => {
    const { scene, native, dispose } = threeScene();
    scene.setFog(LINEAR);
    expect(native.fog).toBeInstanceOf(THREE.Fog);
    const fog = native.fog as THREE.Fog;
    expect(fog.color.getHexString(THREE.SRGBColorSpace)).toBe('3060c0');
    expect([fog.near, fog.far]).toEqual([100, 1000]);
    dispose();
  });

  test('exp2: a THREE.FogExp2 with the colour and the density', () => {
    const { scene, native, dispose } = threeScene();
    scene.setFog(EXP2);
    expect(native.fog).toBeInstanceOf(THREE.FogExp2);
    const fog = native.fog as THREE.FogExp2;
    expect(fog.color.getHexString(THREE.SRGBColorSpace)).toBe('808080');
    expect(fog.density).toBe(0.004);
    dispose();
  });

  test('the same mode updates the fog in place; a mode change replaces it', () => {
    const { scene, native, dispose } = threeScene();
    scene.setFog(LINEAR);
    const first = native.fog;
    scene.setFog({ ...LINEAR, color: '#ff0000', start: 50, end: 500 });
    expect(native.fog).toBe(first);
    expect((native.fog as THREE.Fog).color.getHexString(THREE.SRGBColorSpace)).toBe('ff0000');
    expect([(native.fog as THREE.Fog).near, (native.fog as THREE.Fog).far]).toEqual([50, 500]);
    scene.setFog(EXP2);
    expect(native.fog).not.toBe(first);
    expect(native.fog).toBeInstanceOf(THREE.FogExp2);
    const second = native.fog;
    scene.setFog({ ...EXP2, density: 0.01 });
    expect(native.fog).toBe(second);
    expect((native.fog as THREE.FogExp2).density).toBe(0.01);
    scene.setFog(LINEAR);
    expect(native.fog).toBeInstanceOf(THREE.Fog);
    expect(native.fog).not.toBeInstanceOf(THREE.FogExp2);
    dispose();
  });

  test('null removes the fog', () => {
    const { scene, native, dispose } = threeScene();
    scene.setFog(LINEAR);
    scene.setFog(null);
    expect(native.fog).toBeNull();
    dispose();
  });

  test('the spec is normalised again: end <= start gives end = start + 1, a negative density 0', () => {
    const { scene, native, dispose } = threeScene();
    scene.setFog({ ...LINEAR, start: 300, end: 200 });
    expect([(native.fog as THREE.Fog).near, (native.fog as THREE.Fog).far]).toEqual([300, 301]);
    scene.setFog({ ...EXP2, density: -1 });
    expect((native.fog as THREE.FogExp2).density).toBe(0);
    dispose();
  });

  test("the shadow catcher's ShadowMaterial is not fogged", () => {
    const { scene, dispose } = threeScene();
    const catcher = scene.createShadowCatcher(CATCHER);
    expect(((catcher.native as THREE.Mesh).material as THREE.ShadowMaterial).fog).toBe(false);
    dispose();
  });
});

describe('setFog on Babylon.js', () => {
  test('linear: FOGMODE_LINEAR, the colour as given (sRGB, not linearised), start and end', () => {
    const { scene, native, dispose } = babylonScene();
    scene.setFog(LINEAR);
    expect(native.fogMode).toBe(BabylonScene.FOGMODE_LINEAR);
    expect(native.fogColor.equals(Color3.FromHexString('#3060c0'))).toBe(true);
    expect([native.fogStart, native.fogEnd]).toEqual([100, 1000]);
    dispose();
  });

  test('exp2: FOGMODE_EXP2, the colour and the density', () => {
    const { scene, native, dispose } = babylonScene();
    scene.setFog(EXP2);
    expect(native.fogMode).toBe(BabylonScene.FOGMODE_EXP2);
    expect(native.fogColor.equals(Color3.FromHexString('#808080'))).toBe(true);
    expect(native.fogDensity).toBe(0.004);
    dispose();
  });

  test('null gives FOGMODE_NONE', () => {
    const { scene, native, dispose } = babylonScene();
    scene.setFog(LINEAR);
    scene.setFog(null);
    expect(native.fogMode).toBe(BabylonScene.FOGMODE_NONE);
    dispose();
  });

  test('the spec is normalised again: end <= start gives end = start + 1, a negative density 0', () => {
    const { scene, native, dispose } = babylonScene();
    scene.setFog({ ...LINEAR, start: 300, end: 200 });
    expect([native.fogStart, native.fogEnd]).toEqual([300, 301]);
    scene.setFog({ ...EXP2, density: -1 });
    expect(native.fogDensity).toBe(0);
    dispose();
  });

  test("the shadow catcher's mesh is not fogged", () => {
    const { scene, dispose } = babylonScene();
    const catcher = scene.createShadowCatcher(CATCHER);
    expect((catcher.native as BabylonMesh).applyFog).toBe(false);
    dispose();
  });
});

describe('the StudioFog plugin (Babylon.js)', () => {
  test("an adapter material and a mesh's own PBRMaterial have it", () => {
    const { scene, dispose } = babylonScene();
    const material = scene.createMaterial(setup());
    expect(material.native).toBeInstanceOf(PBRMaterial);
    expect(hasStudioFog(material.native)).toBe(true);
    const mesh = scene.createMesh(scene.createGeometry({ shape: 'box', width: 10, height: 10, depth: 10 } as never));
    const own = (mesh.native as BabylonMesh).material;
    expect(own).toBeInstanceOf(PBRMaterial);
    expect(hasStudioFog(own)).toBe(true);
    dispose();
  });

  test('a PBRMaterial in a scene the adapter did not make, on the same engine, has none', () => {
    const { native, dispose } = babylonScene();
    const other = new BabylonScene(native.getEngine());
    const material = new PBRMaterial('not-the-studio', other);
    expect(hasStudioFog(material)).toBe(false);
    dispose();
  });

  test('OpenPBR: an OpenPBRMaterial in the adapter scene has it; one in a scene the adapter did not make has none', () => {
    const { native, dispose } = babylonScene();
    const own = new OpenPBRMaterial('openpbr-studio', native);
    expect(own.getClassName()).toBe('OpenPBRMaterial');
    expect(hasStudioFog(own)).toBe(true);
    const other = new BabylonScene(native.getEngine());
    expect(hasStudioFog(new OpenPBRMaterial('openpbr-foreign', other))).toBe(false);
    dispose();
  });

  test('OpenPBR: with fogTranslation false, an OpenPBRMaterial in the adapter scene has none', () => {
    const { native, dispose } = babylonScene({ fogTranslation: false });
    expect(hasStudioFog(new OpenPBRMaterial('openpbr-off', native))).toBe(false);
    dispose();
  });

  test('with fogTranslation false, the adapter materials have none', () => {
    const { scene, dispose } = babylonScene({ fogTranslation: false });
    expect(hasStudioFog(scene.createMaterial(setup()).native)).toBe(false);
    dispose();
  });
});

describe('the StudioFog plugin after every engine was disposed', () => {
  test('a new adapter registers it again: a new material has it', () => {
    // Babylon.js unregisters every plugin when the last engine goes (EngineStore.OnEnginesDisposedObservable), and its
    // EngineStore is module state: dispose every engine this file made, then one more adapter's, before relying on it.
    for (const engine of [...EngineStore.Instances]) engine.dispose();
    babylonScene().dispose();
    expect(EngineStore.Instances.length).toBe(0);
    const { scene, dispose } = babylonScene();
    expect(hasStudioFog(scene.createMaterial(setup()).native)).toBe(true);
    dispose();
  });
});
