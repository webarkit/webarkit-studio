/**
 * The renderer conformance harness (#129; #130 extends it): both real adapters in a page, a scene described as plain
 * data built on either engine, one render with a fixed projection, then a read-back of the framebuffer and of the
 * engine's state. Bundled and injected by tests/e2e/conformance.spec.ts, never part of the studio's build.
 *
 * The adapters create the renderer, the scene, the camera and the projection. What Phase 4 adds and the adapters do
 * not have yet (PBR on Babylon.js, point and spot lights, textures, shadows, environment, fog) is built here with
 * each engine's own classes on the adapter's scene, so src/ does not change: the settings used are the ones the
 * report (docs/proposals/scene-nodes-equivalence.md) asks the Phase 4 issues to reproduce.
 */
import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Scene as BScene } from '@babylonjs/core/scene';
import { Scene as BabylonScene } from '@babylonjs/core/scene';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { CreateLineSystem } from '@babylonjs/core/Meshes/Builders/linesBuilder';
import type { LinesMesh } from '@babylonjs/core/Meshes/linesMesh';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
// The non-pure module: importing it runs RegisterOpenpbrMaterial() (#219, the OpenPBR fog case).
import { OpenPBRMaterial } from '@babylonjs/core/Materials/PBR/openpbrMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { BackgroundMaterial } from '@babylonjs/core/Materials/Background/backgroundMaterial';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Constants } from '@babylonjs/core/Engines/constants';
// RawTexture uploads through the engine's raw-texture extension, which a side-effect import registers (#135).
import '@babylonjs/core/Engines/Extensions/engine.rawTexture';
import { VideoTexture } from '@babylonjs/core/Materials/Textures/videoTexture';
import { HDRCubeTexture } from '@babylonjs/core/Materials/Textures/hdrCubeTexture';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import { SpotLight } from '@babylonjs/core/Lights/spotLight';
import { Light } from '@babylonjs/core/Lights/light';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import '@babylonjs/core/Helpers/sceneHelpers';
// VideoTexture needs the engine's dynamic-texture extension, which a side-effect import registers.
import '@babylonjs/core/Engines/Extensions/engine.dynamicTexture';
import '@babylonjs/core/Engines/Extensions/engine.videoTexture';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Material as BMaterial } from '@babylonjs/core/Materials/material';
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture';
import { ShadowOnlyMaterial } from '@babylonjs/materials/shadowOnly/shadowOnlyMaterial';
import { createBabylonAdapter } from '../../../src/runtime/renderers/babylon-adapter';
import { createThreeAdapter } from '../../../src/runtime/renderers/three-adapter';
import type { GeometryObject, LightSpec, MaterialObject, RendererAdapter, SceneHandle, SceneObject, TextureObject } from '../../../src/runtime/renderers/adapter';
import { boxSegments, HELPER_DEFAULTS, type LineSpec } from '../../../src/core/helpers';
import type { MaterialSpec, TextureSpec } from '../../../src/core/material';
import type { ShadowCatcherSpec } from '../../../src/core/light';
import type { EnvironmentSpec } from '../../../src/core/environment';
import type { GeometrySpec } from '../../../src/core/geometry';
import { createPrimitive, type PrimitiveSpec } from '../../helpers/primitive';
import type { FogSpec } from '../../../src/core/fog';
import { STUDIO_FOG_PLUGIN } from '../../../src/runtime/renderers/babylon-fog';

/** Looking down −Z from the origin, 90° field of view, near 0.1: the animation harness's projection. */
export const PROJECTION = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -0.2, 0];

export type Engine = 'three' | 'babylon';
export type V3 = [number, number, number];

export interface MaterialDesc {
  /** pbr: MeshStandardMaterial / PBRMaterial; basic: unlit; legacy: the adapter's current material on Babylon (StandardMaterial). */
  kind: 'pbr' | 'basic' | 'legacy' | 'shadowMaterial' | 'backgroundShadowOnly' | 'shadowOnlyMaterial';
  color?: string;
  metalness?: number;
  roughness?: number;
  emissive?: string;
  opacity?: number;
  side?: 'front' | 'back' | 'double';
  /** No specular reflection: Three.js MeshPhysicalMaterial specularIntensity 0, Babylon.js metallicF0Factor 0. */
  noSpecular?: boolean;
  /** Babylon.js only: the colour given as Color3.FromHexString, unconverted (what the adapter does today). */
  rawHex?: boolean;
  /** Babylon.js only: PBRMaterial.twoSidedLighting (a back face lit with its own normal, as Three.js does for DoubleSide). */
  twoSidedLighting?: boolean;
  /** A texture from the page's texture registry. */
  map?: string;
  /** Babylon.js only: offsets and scales on the texture, to test a UV translation. */
  babylonUv?: { uOffset?: number; vOffset?: number; uScale?: number; vScale?: number };
  repeat?: number;
  wrap?: 'repeat' | 'clamp';
  /**
   * #215: a 2 × 2 data texture, nearest, no mipmaps (Three.js DataTexture, Babylon.js RawTexture), its first row of data
   * at v = 0 on both (Three.js flipY false, Babylon.js invertY false). CHECKER's texels, by row then column.
   * babylonInvertY: Babylon.js's RawTexture invertY (default false), to see what a flip does. `map`, `wrap`, `repeat` and
   * `babylonUv` are ignored with a dataMap (clamp, no repeat, no offset).
   */
  dataMap?: 'checker';
  babylonInvertY?: boolean;
}

/**
 * #215: the 2 × 2 "checker", four distinct texels (a two-colour checker would look the same turned 180° or transposed),
 * as sRGB bytes; a channel at 128 would show a colour space read differently (both engines read it as sRGB here).
 * Row 0 (v = 0): red, green; row 1 (v = 1): blue, mid grey #808080.
 */
export const CHECKER: number[][] = [
  [255, 0, 0, 255],
  [0, 255, 0, 255],
  [0, 0, 255, 255],
  [128, 128, 128, 255],
];

export interface ObjectDesc {
  shape: 'plane' | 'sphere' | 'box' | 'cylinder' | 'triangle' | 'triangleUnindexed' | 'quad';
  /** plane: width = height = size; sphere: diameter; box: edge; cylinder: diameter and height. */
  size: number;
  position: V3;
  /** Degrees, applied X then Y then Z, as src/core/math.ts transformMatrix. */
  rotation?: V3;
  scale?: V3;
  material: MaterialDesc;
  /**
   * Babylon.js only. By default the harness applies the translations the report asks for: a plane built with
   * sideOrientation BACKSIDE (Babylon's plane faces −Z, Three.js's +Z), and a custom triangle's indices reversed
   * (Babylon's right-handed scene shows clockwise faces). raw: build as the engine does, untranslated.
   */
  raw?: boolean;
  /** Both engines: the custom triangle wound the other way (clockwise seen from +Z). Ignored for `quad`. */
  clockwise?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
  /**
   * #215, custom shapes (triangle, quad) only: per-vertex colours, flat, 3 or 4 numbers a vertex (from the length),
   * linear or not as the case says, given to both engines as they are. Three.js: a `color` attribute of that item size
   * and vertexColors on the material; Babylon.js: VertexData.colors as given, with no padding of RGB to RGBA.
   */
  colors?: number[];
  /** #215, custom shapes only: per-vertex uvs, flat, as given to both (Three.js `uv`, Babylon.js VertexData.uvs). */
  uvs?: number[];
  /**
   * #215: what RGBA vertex colours need for their alpha to show (tests/unit/conformance/custom-geometry.test.ts):
   * Three.js material.transparent, Babylon.js mesh.hasVertexAlpha.
   */
  vertexAlpha?: boolean;
}

export interface LightDesc {
  kind: 'directional' | 'hemisphere' | 'ambient' | 'point' | 'spot';
  color?: string;
  intensity: number;
  /** directional: the direction the light travels; spot: where it points. */
  direction?: V3;
  position?: V3;
  ground?: string;
  /** Three.js distance / Babylon.js range, in mm; 0 or absent: unlimited. */
  distance?: number;
  decay?: number;
  /** Babylon.js falloff: physical (default), gltf, standard. */
  falloff?: 'physical' | 'gltf' | 'standard';
  /** Three.js half-angle in degrees; Babylon.js takes the full cone (the harness passes 2 × angle unless babylonAngle is set). */
  angle?: number;
  babylonAngle?: number;
  penumbra?: number;
  exponent?: number;
  innerAngle?: number;
  /** Babylon.js only: the light's specular black (a hemispheric light has a white one by default). */
  specularBlack?: boolean;
  shadow?: { mapSize?: number; bias?: number; normalBias?: number; extent?: number; near?: number; far?: number };
}

/**
 * #215 (Phase 5, for #216's helpers): a list of segments drawn as 1 px lines, built as tests/unit/conformance/lines.test.ts
 * does: Three.js LineSegments + LineBasicMaterial (its colour set from the hex, so converted to linear), Babylon.js
 * CreateLineSystem, whose LinesMesh.color is used as given.
 */
export interface LinesDesc {
  segments: Array<[V3, V3]>;
  /** sRGB hex. */
  color: string;
  /** Three.js only: LineBasicMaterial.linewidth. */
  linewidth?: number;
  /** Babylon.js only: the hex as is (Color3.FromHexString, the default) or converted to linear with the exact curve. */
  babylonColor?: 'srgb' | 'linear';
  /** Babylon.js only: CreateLineSystem's useVertexAlpha (the engine's default: true). */
  babylonUseVertexAlpha?: boolean;
}

export interface SceneDesc {
  size: number;
  objects: ObjectDesc[];
  /** #215: line lists, kept apart from `objects` (bounds(i) indexes those). */
  lines?: LinesDesc[];
  lights: LightDesc[];
  /** Everything under one group with this column-major matrix, as the marker's anchor. */
  anchor?: number[];
  fog?: { mode: 'linear' | 'exp' | 'exp2'; color: string; near?: number; far?: number; density?: number };
  /** babylonRotationY: degrees about the engine's Y, applied to Babylon.js's environment (EnvCubeTexture.rotationY). */
  environment?: { kind: 'room' | 'hdr' | 'default'; hdr?: string; intensity?: number; babylonRotationY?: number };
  /** Babylon.js only: scale every light's intensity by this (the k under test). */
  babylonLightScale?: number;
}

/**
 * One SceneHandle call, as plain data (it crosses page.evaluate: JSON only). A scene is an ordered list of them, run on
 * the real adapter as the studio's nodes would call it, so "hidden, then shown again" is two operations, not a flag.
 * Objects are named by `id`. A new adapter method enters the suite as one more operation here (#130): its specs go
 * through to the adapter as they are.
 */
export type AdapterOp =
  | { op: 'createPrimitive'; id: string; spec: PrimitiveSpec }
  /** #132: a geometry (its own id space: it is not a scene object), a live change of it, and a mesh of it. */
  | { op: 'createGeometry'; id: string; spec: GeometrySpec }
  | { op: 'setGeometry'; id: string; spec: GeometrySpec }
  | { op: 'createMesh'; id: string; geometry: string }
  /** A glTF 2.0 JSON document (buffers as data: URIs), loaded through SceneHandle.loadModel as a .gltf file. */
  | { op: 'loadModel'; id: string; gltf: object }
  | { op: 'createGroup'; id: string }
  | { op: 'createLight'; id: string; spec: LightSpec }
  | { op: 'addRoot'; id: string }
  | { op: 'addChild'; parent: string; child: string }
  | { op: 'setPosition'; id: string; position: V3 }
  /** Column-major, 16 numbers. */
  | { op: 'setMatrix'; id: string; matrix: number[] }
  | { op: 'setVisible'; id: string; visible: boolean }
  /** [r, g, b, a], sRGB 0–1. */
  | { op: 'setColor'; id: string; color: number[] }
  | { op: 'setIntensity'; id: string; intensity: number }
  /**
   * #133: a material and a texture (each its own id space), a live change of each, and a mesh given a material (null:
   * its own again). A texture shows one of the page's sources: `quadrants`, `alphaQuadrants` (the same, its right half
   * at alpha 0.5), `cutout` (white, its centre half transparent, #220), or `video`. `map` names a texture.
   */
  | { op: 'createMaterial'; id: string; spec: MaterialSpec; map?: string | null }
  | { op: 'setMaterial'; id: string; spec: MaterialSpec; map?: string | null }
  | { op: 'createTexture'; id: string; source: 'quadrants' | 'alphaQuadrants' | 'cutout' | 'video'; spec: TextureSpec }
  | { op: 'setTexture'; id: string; spec: TextureSpec }
  | { op: 'setMeshMaterial'; mesh: string; material: string | null }
  /** #134: a light's live change, a mesh's or model's shadow casting, and the shadow catcher (an object, made and changed). */
  | { op: 'setLight'; id: string; spec: LightSpec }
  | { op: 'setShadowCasting'; id: string; cast: boolean; receive: boolean }
  | { op: 'createShadowCatcher'; id: string; spec: ShadowCatcherSpec }
  | { op: 'setShadowCatcher'; id: string; spec: ShadowCatcherSpec }
  /**
   * #135: the scene's environment (an object) and its live change. `hdr` names a file the page writes: `bands`, four
   * bands by longitude (red, green, blue, white), or `latitude`, red above the horizon and blue below (radiance 0.5).
   */
  | { op: 'createEnvironment'; id: string; spec: EnvironmentSpec; hdr?: EnvironmentHdr }
  | { op: 'setEnvironment'; id: string; spec: EnvironmentSpec; hdr?: EnvironmentHdr }
  /**
   * A frame drawn between two operations. With `capture`, the frame is read back and `onCapture(capture)` is called, so
   * a case can check it; otherwise what is read back is the frame after the last operation.
   */
  | { op: 'render'; capture?: string }
  /**
   * #137: live options of the renderer (RendererAdapter.setOption), each engine with its own names, so a case states
   * both: the renderer nodes have no common option layer. The engine's own map is applied, in order.
   */
  | { op: 'setRendererOption'; three?: Record<string, unknown>; babylon?: Record<string, unknown> }
  /**
   * #216: line segments (SceneHandle.createLines) and a live change of them (setLines). `bounds` makes the box of the
   * object `id` (SceneHandle.bounds, in its parent's frame) and draws it as lines (boxSegments, the helpers' bounds
   * colour) under the object `into`, which must be the parent of `id`; they are named `<id>.bounds`.
   */
  | { op: 'createLines'; id: string; spec: LineSpec }
  | { op: 'setLines'; id: string; spec: LineSpec }
  | { op: 'bounds'; id: string; into: string }
  /** #219: the scene's fog (SceneHandle.setFog; null removes it), then renders until Babylon.js's shaders are ready again. */
  | { op: 'setFog'; spec: FogSpec | null }
  /**
   * #219: a mesh given a material the harness makes itself, outside the adapter: on Babylon.js an OpenPBRMaterial (glTF's
   * KHR_materials_openpbr material class) in the adapter's scene, on Three.js a MeshStandardMaterial. Rough, not metallic,
   * no specular on OpenPBR; `color` in sRGB 0–1.
   */
  | { op: 'setOpenPbrMaterial'; mesh: string; color: [number, number, number] };

const DEG = Math.PI / 180;

/** #215: a square of side s in the XY plane, counter-clockwise seen from +Z: (−,−), (+,−), (+,+), (−,+). */
const QUAD_CORNERS = (s: number) => [-s / 2, -s / 2, 0, s / 2, -s / 2, 0, s / 2, s / 2, 0, -s / 2, s / 2, 0];
const QUAD_INDICES = [0, 1, 2, 0, 2, 3];

/**
 * sRGB hex to Babylon's linear Color3 with the exact sRGB curve, as Three.js's ColorManagement converts a hex string.
 * Color3.toLinearSpace() without `true` uses pow(x, 2.2), which leaves a dark colour a few levels off.
 */
function linearColor3(hex: string): Color3 {
  return Color3.FromHexString(hex).toLinearSpace(true);
}

/** A tiny Radiance (.hdr) file, flat scanlines, from a function of the direction's longitude and latitude (u, v in 0..1). */
export function makeHdr(width: number, height: number, radiance: (u: number, v: number) => V3): Uint8Array {
  const header = `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`;
  const out = new Uint8Array(header.length + width * height * 4);
  for (let i = 0; i < header.length; i++) out[i] = header.charCodeAt(i);
  let o = header.length;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [r, g, b] = radiance((x + 0.5) / width, (y + 0.5) / height);
      const m = Math.max(r, g, b);
      if (m < 1e-32) {
        o += 4;
        continue;
      }
      const e = Math.ceil(Math.log2(m) + 1e-9);
      const f = 256 / 2 ** e;
      out[o++] = Math.min(255, Math.floor(r * f));
      out[o++] = Math.min(255, Math.floor(g * f));
      out[o++] = Math.min(255, Math.floor(b * f));
      out[o++] = e + 128;
    }
  return out;
}

export type EnvironmentHdr = 'bands' | 'latitude';
/** The .hdr files a case can name (#135), as the report's environment tests write them. */
function environmentHdr(name: EnvironmentHdr): ArrayBuffer {
  const bands: V3[] = [[0.5, 0.02, 0.02], [0.02, 0.5, 0.02], [0.02, 0.02, 0.5], [0.5, 0.5, 0.5]];
  const bytes = name === 'bands' ? makeHdr(64, 32, (u) => bands[Math.floor(u * 4)]) : makeHdr(64, 32, (_u, v) => (v < 0.5 ? [0.5, 0.02, 0.02] : [0.02, 0.02, 0.5]));
  return bytes.buffer.slice(0) as ArrayBuffer;
}

/** The textures a scene can name: made in the page, so no file and no codec. */
const textures = new Map<string, { canvas: HTMLCanvasElement } | { video: HTMLVideoElement }>();

/** Four quadrants (top left red, top right green, bottom left blue, bottom right white) and an sRGB 128 grey centre. */
function quadrantCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const fill = (x: number, y: number, w: number, h: number, colour: string) => {
    g.fillStyle = colour;
    g.fillRect(x, y, w, h);
  };
  fill(0, 0, 32, 32, '#ff0000');
  fill(32, 0, 32, 32, '#00ff00');
  fill(0, 32, 32, 32, '#0000ff');
  fill(32, 32, 32, 32, '#ffffff');
  fill(24, 24, 16, 16, '#808080');
  return c;
}

/** The quadrants, with their right half (green, white, half the grey) at alpha 0.5. */
function alphaQuadrantCanvas(): HTMLCanvasElement {
  const c = quadrantCanvas();
  const g = c.getContext('2d')!;
  const right = g.getImageData(32, 0, 32, 64);
  for (let i = 3; i < right.data.length; i += 4) right.data[i] = 128;
  g.putImageData(right, 32, 0);
  return c;
}

/** White, with its centre half (16..48 both ways) cut out: alpha 0 (#220). */
function cutoutCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 64, 64);
  g.clearRect(16, 16, 32, 32);
  return c;
}

async function videoOf(colour: string): Promise<HTMLVideoElement> {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d')!;
  const paint = () => {
    g.fillStyle = colour;
    g.fillRect(0, 0, 32, 32);
  };
  paint();
  const timer = setInterval(paint, 30);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = c.captureStream(30);
  await video.play();
  while (video.readyState < 2 || video.videoWidth === 0) await new Promise((r) => setTimeout(r, 20));
  (video as unknown as { stopPaint(): void }).stopPaint = () => clearInterval(timer);
  // #133: a video that changes, so a texture stuck on its first frame shows.
  (video as unknown as { setColour(c: string): void }).setColour = (c: string) => void (colour = c);
  return video;
}

export interface Harness {
  engine: Engine;
  /** #133: the `video` texture source repaints in this colour from now on. */
  setVideoColour(colour: string): void;
  /** #133: a `resize` event on the `video` source element, as the browser sends when its picture size changes. */
  resizeVideo(): void;
  /** #133: a texture's wrap as its engine holds it now (clamp, repeat, mirror, or the engine's own value). */
  textureWrap(id: string): string;
  /** #133: the `video` source element's state, which a texture must leave as its source node set it. */
  videoState(): { paused: boolean; loop: boolean; autoplay: boolean; muted: boolean };
  /** Builds the scene (replacing the previous one); resolves when its textures and environment are ready. */
  build(desc: SceneDesc): Promise<void>;
  /**
   * The adapter's own mesh (a box, as tests/helpers/primitive.ts builds it) and scene.light lights, as the studio builds them. lightsMatrix: the
   * lights go under a group with this column-major matrix (an adopted hemisphere follows its parent). Babylon.js only:
   * babylonSpecularBlack sets each light's specular to black after the adapter made it.
   */
  buildWithAdapter(desc: { size: number; color: string; position: V3; lights: LightSpec[]; lightsMatrix?: number[]; babylonSpecularBlack?: boolean }): Promise<void>;
  /**
   * A #808080 box facing the camera and a hemisphere (sky black) adopted by a group, itself inside an anchor group when
   * `nested`; the outer group's matrix goes from identity to turned 180 degrees about X between two frames, the inner
   * group's never changes. Returns the red channel at the centre once settled (two renders) and on the one frame right
   * after the change. Babylon.js's light specular is black, so only the ground shows.
   */
  hemisphereAfterChange(nested: boolean): Promise<{ settled: number; afterChange: number; secondFrame: number }>;
  /**
   * Runs the operations on the adapter's scene (replacing the previous one), through SceneHandle only, then renders
   * until Babylon.js's shaders are ready; throws if they are not after 2 s, so a blank frame is never measured.
   */
  buildAdapterScene(ops: AdapterOp[], onCapture?: (frame: string) => void): Promise<void>;
  /**
   * World-space bounds of a mesh made by buildAdapterScene, by its id: the mesh alone, without children (Three.js's
   * Box3.setFromObject would include them, Babylon.js's bounding info does not), so give it a mesh with none.
   */
  adapterBounds(id: string): { min: V3; max: V3 };
  render(): void;
  /** Framebuffer RGBA averaged over a w × h block, top-left origin, straight after a render. */
  region(x: number, y: number, w: number, h: number): number[];
  /** One row of the red channel, after a render. */
  row(y: number): number[];
  /** One row of the alpha channel, after a render. */
  alphaRow(y: number): number[];
  /** #134: one channel (0 red, 1 green, 2 blue, 3 alpha) of a row of the last frame read. */
  channelRow(y: number, channel: number): number[];
  /** #215: one channel of a column of the last frame read, top to bottom. */
  channelColumn(x: number, channel: number): number[];
  /** #215: the colour (sRGB hex) of line list i of the last build, changed live, as SceneDesc's `lines` set it. */
  setLinesColor(i: number, color: string): void;
  /**
   * #215, #219, fog, Babylon.js only (Three.js: []): each drawn mesh's material, its class, whether the adapter's StudioFog
   * plugin (src/runtime/renderers/babylon-fog.ts) is attached, and in its compiled fragment shader whether Babylon.js's
   * fog mix (`mix(vFogColor,`) is still there unguarded and whether the plugin's code is.
   */
  fogProbe(): FogProbe[];
  /**
   * #219, fog, Babylon.js only (Three.js: []): the same probe on a PBRMaterial plane in a scene the adapter did not make
   * (`new Scene(engine)` on the adapter's engine), in linear fog: the plugin must leave it alone. The scene is disposed after.
   */
  foreignFogProbe(): Promise<FogProbe[]>;
  /** Two renders of the same frame give the same bytes. */
  repeatIdentical(): boolean;
  /** Renderer state that decides colours: output colour space, tone mapping, exposure, alpha. */
  calibration(): Record<string, unknown>;
  /** World-space bounding box of object i. */
  bounds(i: number): { min: V3; max: V3 };
  /** A per-engine value read from the scene, by name (defaults of a fresh material or light, shadow settings). */
  state(name: string): unknown;
  dispose(): void;
}

/** One drawn mesh's fog, read from its material and its compiled fragment shader (Harness.fogProbe). */
export interface FogProbe {
  mesh: string;
  material: string;
  className: string;
  plugin: boolean;
  babylonMix: number;
  pluginMarker: boolean;
  pluginMix: boolean;
}

/**
 * The Three.js renderer, which the adapter does not expose: WebGLRenderer.render is an instance method (no prototype
 * to patch), so it is captured through Scene.onBeforeRender, which render() calls with the renderer.
 */
let threeRenderer: THREE.WebGLRenderer | null = null;

export interface OpenOptions {
  /**
   * Babylon.js only: the engine's useExactSrgbConversions (abstractEngine.pure.js:1187) forced on or off. Left out, the
   * adapter's own: on since #131. Off, Babylon encodes its output with pow(x, 1/2.2) instead of the sRGB curve
   * (helperFunctions.js, toGammaSpace).
   */
  exactSrgb?: boolean;
  /**
   * #215: the renderer's antialias, passed to the adapter (ThreeRendererOptions / BabylonRendererOptions.antialias,
   * which have no default of their own). Left out, false, as every case before #215 ran. The studio's renderer nodes
   * default to true (src/nodes/catalog.ts, three.renderer and babylon.renderer).
   */
  antialias?: boolean;
  /**
   * #219, fog: Babylon.js only, passed to the adapter (BabylonRendererOptions.fogTranslation). Left out, the adapter's
   * own: on, its scenes' PBR materials get the StudioFog plugin. False: Babylon.js draws its own fog, the control that
   * shows what #215 found without the translation.
   */
  fogTranslation?: boolean;
  /**
   * #215, fog: ACES tone mapping through each adapter's own options (Three.js toneMapping ACESFilmicToneMapping;
   * Babylon.js toneMappingEnabled with TONEMAPPING_ACES). Left out, none: the studio's default.
   */
  toneMapping?: 'aces';
  /** #215, fog: the projection every render uses (column-major). Left out, PROJECTION. */
  projection?: number[];
}

async function open(engine: Engine, size: number, options: OpenOptions = {}): Promise<Harness> {
  textures.set('quadrants', { canvas: quadrantCanvas() });
  textures.set('alphaQuadrants', { canvas: alphaQuadrantCanvas() });
  textures.set('cutout', { canvas: cutoutCanvas() });
  textures.set('video', { video: await videoOf('#c08040') });

  const projection = options.projection ?? PROJECTION;
  const aces = options.toneMapping === 'aces';
  const renderer: RendererAdapter =
    engine === 'three'
      ? createThreeAdapter({ antialias: options.antialias ?? false, ...(aces ? { toneMapping: 'ACESFilmicToneMapping' } : {}) })
      : createBabylonAdapter({
          antialias: options.antialias ?? false,
          ...(aces ? { toneMappingEnabled: true, toneMappingType: 'TONEMAPPING_ACES' } : {}),
          ...(options.fogTranslation !== undefined ? { fogTranslation: options.fogTranslation } : {}),
        });
  document.body.appendChild(renderer.canvas);
  renderer.canvas.style.cssText = `position:absolute;left:0;top:0;width:${size}px;height:${size}px`;
  renderer.setSize(size, size);
  const handle: SceneHandle = renderer.createScene({ defaultLights: false });
  const gl = (renderer.canvas.getContext('webgl2') ?? renderer.canvas.getContext('webgl')) as WebGL2RenderingContext;

  let built: Array<THREE.Object3D | TransformNode> = [];
  let extras: Array<{ dispose(): void }> = [];
  let objects: Array<THREE.Mesh | AbstractMesh> = [];
  let adapterObjects: SceneObject[] = [];
  /** #215: the line lists of the last build, with how their colour is given. */
  let lines: Array<{ native: THREE.LineSegments | LinesMesh; desc: LinesDesc }> = [];
  /** The objects of buildAdapterScene, by id. */
  const named = new Map<string, SceneObject>();
  /** The geometries of buildAdapterScene, by id (#132). */
  const geometries = new Map<string, GeometryObject>();
  const materials = new Map<string, MaterialObject>();
  const adapterTextures = new Map<string, TextureObject>();
  /**
   * Renders until Babylon.js's shaders are ready; throws after 10 s, so a blank frame is never measured. The wait ends as
   * soon as the scene is ready: the bound only matters for a slow first compile (#219: OpenPBRMaterial's, cold, in a full
   * run, took more than 2 s).
   */
  async function babylonReady() {
    if (engine !== 'babylon') return;
    const scene = babylonScene();
    for (let i = 0; i < 1000 && !scene.isReady(); i++) {
      handle.render(projection);
      await new Promise((r) => setTimeout(r, 10));
    }
    if (!scene.isReady()) throw new Error('the Babylon.js scene is not ready after 10 s');
  }
  const probe: SceneObject = handle.createGroup();
  handle.addRoot(probe);
  if (engine === 'babylon' && options.exactSrgb !== undefined) {
    // Typed read-only; a plain property the engine reads whenever it compiles shader defines (thinEngine.pure.js:1665).
    ((probe.native as TransformNode).getScene().getEngine() as unknown as { useExactSrgbConversions: boolean }).useExactSrgbConversions = options.exactSrgb;
  }

  const threeScene = () => {
    let o = probe.native as THREE.Object3D;
    while (o.parent) o = o.parent;
    return o as THREE.Scene;
  };
  const babylonScene = () => (probe.native as TransformNode).getScene() as BScene;

  /** The scene's fog (#129, #215) on each engine's own scene; none when `fog` is left out. */
  function applyFog(fog: SceneDesc['fog']) {
    if (engine === 'three') {
      const scene = threeScene();
      if (!fog) scene.fog = null;
      else if (fog.mode === 'linear') scene.fog = new THREE.Fog(fog.color, fog.near, fog.far);
      else if (fog.mode === 'exp2') scene.fog = new THREE.FogExp2(fog.color, fog.density);
      else throw new Error('Three.js has no plain exponential fog');
      return;
    }
    const scene = babylonScene();
    if (fog) {
      scene.fogMode = fog.mode === 'linear' ? BabylonScene.FOGMODE_LINEAR : fog.mode === 'exp' ? BabylonScene.FOGMODE_EXP : BabylonScene.FOGMODE_EXP2;
      // In sRGB, as given: PBRMaterial binds it with BindFogParameters(…, true), which decodes it to linear itself
      // (materialHelper.functions.js:39-46). Converting it here too decoded it twice (#215).
      scene.fogColor = Color3.FromHexString(fog.color);
      if (fog.near !== undefined) scene.fogStart = fog.near;
      if (fog.far !== undefined) scene.fogEnd = fog.far;
      if (fog.density !== undefined) scene.fogDensity = fog.density;
    } else scene.fogMode = BabylonScene.FOGMODE_NONE;
  }

  /** The fog of each drawn mesh of a Babylon.js scene, from its material and its compiled fragment shader. */
  function probeFog(scene: BScene): FogProbe[] {
    return scene.meshes
      .filter((m) => m.material && m.isEnabled() && m.isVisible && m.subMeshes?.length)
      .map((m) => {
        const mat = m.material!;
        const code = m.subMeshes[0].effect?.fragmentSourceCode ?? '';
        return {
          mesh: m.name,
          material: mat.name,
          className: mat.getClassName(),
          plugin: !!(mat as unknown as { pluginManager?: { getPlugin(n: string): unknown } }).pluginManager?.getPlugin(STUDIO_FOG_PLUGIN),
          // Babylon.js's own mix, outside the plugin's FOGMODE_EXP guard.
          babylonMix: (code.match(/(?<![{\w])\w+\.rgb\s*=\s*mix\(vFogColor,/g) ?? []).length,
          pluginMarker: code.includes('StudioFog: mixed after the image processing'),
          pluginMix: code.includes('studioFogAmount'),
        };
      });
  }

  // ---------------------------------------------------------------- Three.js builders
  function threeMaterial(m: MaterialDesc, o?: ObjectDesc): THREE.Material {
    const side = m.side === 'back' ? THREE.BackSide : m.side === 'double' ? THREE.DoubleSide : THREE.FrontSide;
    const common = { side, transparent: (m.opacity ?? 1) < 1 || !!o?.vertexAlpha, opacity: m.opacity ?? 1, vertexColors: !!o?.colors };
    let map: THREE.Texture | null = null;
    if (m.dataMap) {
      const data = new THREE.DataTexture(new Uint8Array(CHECKER.flat()), 2, 2, THREE.RGBAFormat, THREE.UnsignedByteType);
      data.colorSpace = THREE.SRGBColorSpace;
      data.flipY = false;
      data.magFilter = THREE.NearestFilter;
      data.minFilter = THREE.NearestFilter;
      data.generateMipmaps = false;
      data.needsUpdate = true;
      map = data;
      extras.push(data);
    } else if (m.map) {
      const t = textures.get(m.map)!;
      map = 'canvas' in t ? new THREE.CanvasTexture(t.canvas) : new THREE.VideoTexture(t.video);
      map.colorSpace = THREE.SRGBColorSpace;
      const wrap = m.wrap === 'clamp' ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
      map.wrapS = map.wrapT = wrap;
      map.repeat.set(m.repeat ?? 1, m.repeat ?? 1);
      map.magFilter = THREE.NearestFilter;
      map.minFilter = THREE.NearestFilter;
      map.generateMipmaps = false;
      extras.push(map);
    }
    switch (m.kind) {
      case 'basic':
        return new THREE.MeshBasicMaterial({ ...common, color: m.color ?? '#ffffff', map });
      case 'shadowMaterial':
        return new THREE.ShadowMaterial({ opacity: m.opacity ?? 0.5 });
      case 'pbr':
      case 'legacy': {
        const params = { ...common, color: m.color ?? '#ffffff', metalness: m.metalness ?? 0, roughness: m.roughness ?? 1, emissive: m.emissive ?? '#000000', map };
        return m.noSpecular ? new THREE.MeshPhysicalMaterial({ ...params, specularIntensity: 0 }) : new THREE.MeshStandardMaterial(params);
      }
      default:
        throw new Error(`no Three.js material ${m.kind}`);
    }
  }

  function threeGeometry(o: ObjectDesc): THREE.BufferGeometry {
    const s = o.size;
    switch (o.shape) {
      case 'plane':
        return new THREE.PlaneGeometry(s, s);
      case 'sphere':
        return new THREE.SphereGeometry(s / 2, 64, 32);
      case 'box':
        return new THREE.BoxGeometry(s, s, s);
      case 'cylinder':
        return new THREE.CylinderGeometry(s / 2, s / 2, s, 64);
      case 'triangle':
      case 'triangleUnindexed':
      case 'quad': {
        const g = new THREE.BufferGeometry();
        const corners = o.shape === 'quad' ? QUAD_CORNERS(s) : [-s / 2, -s / 2, 0, s / 2, -s / 2, 0, 0, s / 2, 0];
        // Clockwise: the second and third corners swapped, so an unindexed geometry is wound that way too.
        if (o.clockwise && o.shape !== 'quad') corners.splice(3, 6, 0, s / 2, 0, s / 2, -s / 2, 0);
        g.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
        if (o.shape === 'triangle') g.setIndex([0, 1, 2]);
        if (o.shape === 'quad') g.setIndex(QUAD_INDICES);
        const n = corners.length / 3;
        if (o.colors) g.setAttribute('color', new THREE.Float32BufferAttribute(o.colors, o.colors.length / n));
        if (o.uvs) g.setAttribute('uv', new THREE.Float32BufferAttribute(o.uvs, 2));
        g.computeVertexNormals();
        return g;
      }
    }
  }

  function threeLight(l: LightDesc): THREE.Light[] {
    const colour = l.color ?? '#ffffff';
    switch (l.kind) {
      case 'directional': {
        const light = new THREE.DirectionalLight(colour, l.intensity);
        const d = l.direction ?? [0, 0, -1];
        const at = l.position ?? [0, 0, -50];
        light.position.set(at[0] - d[0] * 200, at[1] - d[1] * 200, at[2] - d[2] * 200);
        light.target.position.set(...at);
        if (l.shadow) {
          light.castShadow = true;
          const s = l.shadow;
          if (s.mapSize) light.shadow.mapSize.set(s.mapSize, s.mapSize);
          if (s.bias !== undefined) light.shadow.bias = s.bias;
          if (s.normalBias !== undefined) light.shadow.normalBias = s.normalBias;
          const cam = light.shadow.camera;
          if (s.extent) Object.assign(cam, { left: -s.extent, right: s.extent, top: s.extent, bottom: -s.extent });
          if (s.near !== undefined) cam.near = s.near;
          if (s.far !== undefined) cam.far = s.far;
          cam.updateProjectionMatrix();
        }
        return [light, light.target as unknown as THREE.Light];
      }
      case 'hemisphere': {
        // Three.js's sky direction is the light's position (Babylon.js takes it as a direction).
        const h = new THREE.HemisphereLight(colour, l.ground ?? '#444444', l.intensity);
        h.position.set(...(l.direction ?? [0, 1, 0]));
        return [h];
      }
      case 'ambient':
        return [new THREE.AmbientLight(colour, l.intensity)];
      case 'point': {
        const light = new THREE.PointLight(colour, l.intensity, l.distance ?? 0, l.decay ?? 2);
        light.position.set(...(l.position ?? [0, 0, 0]));
        return [light];
      }
      case 'spot': {
        const light = new THREE.SpotLight(colour, l.intensity, l.distance ?? 0, (l.angle ?? 30) * DEG, l.penumbra ?? 0, l.decay ?? 2);
        const p = l.position ?? [0, 0, 0];
        const d = l.direction ?? [0, 0, -1];
        light.position.set(...p);
        light.target.position.set(p[0] + d[0], p[1] + d[1], p[2] + d[2]);
        if (l.shadow) {
          light.castShadow = true;
          const s = l.shadow;
          if (s.mapSize) light.shadow.mapSize.set(s.mapSize, s.mapSize);
          if (s.bias !== undefined) light.shadow.bias = s.bias;
          if (s.normalBias !== undefined) light.shadow.normalBias = s.normalBias;
          if (s.near !== undefined) light.shadow.camera.near = s.near;
          if (s.far !== undefined) light.shadow.camera.far = s.far;
        }
        return [light, light.target as unknown as THREE.Light];
      }
    }
  }

  async function buildThree(desc: SceneDesc) {
    const scene = threeScene();
    scene.onBeforeRender = (r) => void (threeRenderer = r);
    const root = new THREE.Group();
    if (desc.anchor) {
      root.matrixAutoUpdate = false;
      root.matrix.fromArray(desc.anchor);
    }
    scene.add(root);
    built.push(root);
    let shadows = false;
    for (const o of desc.objects) {
      const mesh = new THREE.Mesh(threeGeometry(o), threeMaterial(o.material, o));
      mesh.position.set(...o.position);
      if (o.rotation) mesh.rotation.set(o.rotation[0] * DEG, o.rotation[1] * DEG, o.rotation[2] * DEG, 'XYZ');
      if (o.scale) mesh.scale.set(...o.scale);
      mesh.castShadow = !!o.castShadow;
      mesh.receiveShadow = !!o.receiveShadow;
      root.add(mesh);
      objects.push(mesh);
      extras.push(mesh.geometry, mesh.material as THREE.Material);
    }
    for (const d of desc.lines ?? []) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(d.segments.flat(2), 3));
      const m = new THREE.LineBasicMaterial({ color: d.color, linewidth: d.linewidth ?? 1 });
      const line = new THREE.LineSegments(g, m);
      root.add(line);
      lines.push({ native: line, desc: d });
      extras.push(g, m);
    }
    for (const l of desc.lights) {
      for (const light of threeLight(l)) root.add(light);
      if (l.shadow) shadows = true;
    }
    applyFog(desc.fog);
    // The renderer exists once the adapter has rendered.
    handle.render(projection);
    const r = threeRenderer!;
    r.shadowMap.enabled = shadows;
    r.shadowMap.type = THREE.PCFShadowMap;
    if (desc.environment) {
      const env = desc.environment;
      const pmrem = new THREE.PMREMGenerator(r);
      let texture: THREE.Texture;
      if (env.kind === 'room') texture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      else if (env.kind === 'hdr') {
        const data = Uint8Array.from(atob(env.hdr!), (c) => c.charCodeAt(0));
        const hdr = new HDRLoader().parse(data.buffer as ArrayBuffer);
        const equirect = new THREE.DataTexture(hdr.data, hdr.width, hdr.height, THREE.RGBAFormat, hdr.type);
        equirect.mapping = THREE.EquirectangularReflectionMapping;
        equirect.colorSpace = THREE.LinearSRGBColorSpace;
        // As HDRLoader.load() sets it (DataTextureLoader): a Radiance file's first row is the top.
        equirect.flipY = true;
        equirect.needsUpdate = true;
        texture = pmrem.fromEquirectangular(equirect).texture;
        extras.push(equirect);
      } else throw new Error('Three.js has no default environment helper');
      scene.environment = texture;
      scene.environmentIntensity = env.intensity ?? 1;
      extras.push(texture, pmrem);
    } else scene.environment = null;
    scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m) m.needsUpdate = true;
    });
  }

  // ---------------------------------------------------------------- Babylon.js builders
  function babylonMaterial(m: MaterialDesc, scene: BScene): Promise<BMaterial> {
    const colour = (hex: string) => (m.rawHex ? Color3.FromHexString(hex) : linearColor3(hex));
    let mapTexture: Promise<BaseTexture | null> = Promise.resolve(null);
    if (m.dataMap) {
      const raw = new RawTexture(new Uint8Array(CHECKER.flat()), 2, 2, Constants.TEXTUREFORMAT_RGBA, scene, false, m.babylonInvertY ?? false, Texture.NEAREST_SAMPLINGMODE);
      raw.wrapU = raw.wrapV = Texture.CLAMP_ADDRESSMODE;
      extras.push(raw);
      mapTexture = Promise.resolve(raw);
    } else if (m.map) {
      const t = textures.get(m.map)!;
      mapTexture = new Promise((resolve) => {
        let tex: Texture;
        if ('canvas' in t) {
          tex = new Texture(t.canvas.toDataURL(), scene, { noMipmap: true, samplingMode: Texture.NEAREST_SAMPLINGMODE, onLoad: () => resolve(tex) });
        } else {
          tex = new VideoTexture('video', t.video, scene, false, false, Texture.NEAREST_SAMPLINGMODE);
          resolve(tex);
        }
        tex.wrapU = tex.wrapV = m.wrap === 'clamp' ? Texture.CLAMP_ADDRESSMODE : Texture.WRAP_ADDRESSMODE;
        tex.uScale = tex.vScale = m.repeat ?? 1;
        if (m.babylonUv) Object.assign(tex, m.babylonUv);
        extras.push(tex);
      });
    }
    return mapTexture.then((map) => {
      let material: BMaterial;
      switch (m.kind) {
        case 'basic':
        case 'pbr': {
          const p = new PBRMaterial(`pbr-${m.kind}`, scene);
          p.albedoColor = colour(m.color ?? '#ffffff');
          p.metallic = m.metalness ?? 0;
          p.roughness = m.roughness ?? 1;
          p.emissiveColor = colour(m.emissive ?? '#000000');
          p.alpha = m.opacity ?? 1;
          if (m.noSpecular) p.metallicF0Factor = 0;
          if (m.twoSidedLighting) p.twoSidedLighting = true;
          if (m.kind === 'basic') p.unlit = true;
          if (map) p.albedoTexture = map;
          material = p;
          break;
        }
        case 'legacy': {
          const s = new StandardMaterial('legacy', scene);
          s.diffuseColor = Color3.FromHexString(m.color ?? '#ffffff');
          s.specularColor = new Color3(0.2, 0.2, 0.2); // as babylon-adapter.ts:135
          s.alpha = m.opacity ?? 1;
          material = s;
          break;
        }
        case 'backgroundShadowOnly': {
          const b = new BackgroundMaterial('catcher', scene);
          b.shadowOnly = true;
          b.alpha = m.opacity ?? 1;
          if (m.color) b.primaryColor = Color3.FromHexString(m.color);
          material = b;
          break;
        }
        case 'shadowOnlyMaterial': {
          const s = new ShadowOnlyMaterial('catcher', scene);
          s.alpha = m.opacity ?? 0.5;
          material = s;
          break;
        }
        default:
          throw new Error(`no Babylon.js material ${m.kind}`);
      }
      material.backFaceCulling = m.side !== 'double';
      if (m.side === 'back') material.cullBackFaces = false;
      extras.push(material);
      return material;
    });
  }

  function babylonMesh(o: ObjectDesc, scene: BScene): Mesh {
    const s = o.size;
    switch (o.shape) {
      case 'plane':
        return CreatePlane('plane', { size: s, sideOrientation: o.raw ? Mesh.DEFAULTSIDE : Mesh.BACKSIDE }, scene);
      case 'sphere':
        return CreateSphere('sphere', { diameter: s, segments: 32 }, scene);
      case 'box':
        return CreateBox('box', { size: s }, scene);
      case 'cylinder':
        return CreateCylinder('cylinder', { diameter: s, height: s, tessellation: 64 }, scene);
      case 'triangle':
      case 'triangleUnindexed':
      case 'quad': {
        const mesh = new Mesh(o.shape, scene);
        const v = new VertexData();
        v.positions = o.shape === 'quad' ? QUAD_CORNERS(s) : [-s / 2, -s / 2, 0, s / 2, -s / 2, 0, 0, s / 2, 0];
        if (o.clockwise && o.shape !== 'quad') v.positions.splice(3, 6, 0, s / 2, 0, s / 2, -s / 2, 0);
        if (o.shape === 'triangle') v.indices = o.raw ? [0, 1, 2] : [0, 2, 1];
        // Each triangle's last two corners swapped, as the triangle's (Babylon.js's right-handed scene shows clockwise faces).
        if (o.shape === 'quad') v.indices = o.raw ? QUAD_INDICES : [0, 2, 1, 0, 3, 2];
        const n = v.positions.length / 3;
        v.normals = Array.from({ length: n }, () => [0, 0, 1]).flat();
        // As given, 3 or 4 numbers a vertex: Babylon.js infers the stride from the count (no padding of RGB to RGBA).
        if (o.colors) v.colors = o.colors;
        if (o.uvs) v.uvs = o.uvs;
        v.applyToMesh(mesh);
        if (o.vertexAlpha) mesh.hasVertexAlpha = true;
        return mesh;
      }
    }
  }

  async function buildBabylon(desc: SceneDesc) {
    const scene = babylonScene();
    const root = new TransformNode('root', scene);
    if (desc.anchor) {
      const sc = new Vector3();
      const r = new Quaternion();
      const t = new Vector3();
      Matrix.FromArray(desc.anchor).decompose(sc, r, t);
      root.scaling = sc;
      root.rotationQuaternion = r;
      root.position = t;
    }
    built.push(root);
    const k = desc.babylonLightScale ?? 1;
    const casters: AbstractMesh[] = [];
    for (const o of desc.objects) {
      const mesh = babylonMesh(o, scene);
      mesh.material = await babylonMaterial(o.material, scene);
      mesh.position.set(...o.position);
      if (o.rotation) {
        // X, then Y, then Z about the fixed axes, as Three.js's 'XYZ' order: q = qZ · qY · qX.
        const q = Quaternion.RotationAxis(new Vector3(0, 0, 1), o.rotation[2] * DEG)
          .multiply(Quaternion.RotationAxis(new Vector3(0, 1, 0), o.rotation[1] * DEG))
          .multiply(Quaternion.RotationAxis(new Vector3(1, 0, 0), o.rotation[0] * DEG));
        mesh.rotationQuaternion = q;
      }
      if (o.scale) mesh.scaling.set(...o.scale);
      mesh.receiveShadows = !!o.receiveShadow;
      if (o.castShadow) casters.push(mesh);
      mesh.parent = root;
      objects.push(mesh);
      extras.push(mesh);
    }
    for (const d of desc.lines ?? []) {
      const mesh = CreateLineSystem('lines', { lines: d.segments.map((s) => s.map((p) => new Vector3(...p))), useVertexAlpha: d.babylonUseVertexAlpha ?? true }, scene);
      mesh.color = d.babylonColor === 'linear' ? linearColor3(d.color) : Color3.FromHexString(d.color);
      mesh.parent = root;
      lines.push({ native: mesh, desc: d });
      extras.push(mesh);
    }
    for (const l of desc.lights) {
      const colour = linearColor3(l.color ?? '#ffffff');
      let light: Light;
      switch (l.kind) {
        case 'directional': {
          const d = new Vector3(...(l.direction ?? [0, 0, -1]));
          const dl = new DirectionalLight('directional', d, scene);
          const at = l.position ?? [0, 0, -50];
          dl.position = new Vector3(at[0] - d.x * 200, at[1] - d.y * 200, at[2] - d.z * 200);
          light = dl;
          if (l.shadow?.extent) {
            // The library as it is: shadowOrthoScale keeps its 0.1, so this camera is ±1.2 × extent, not ±extent as on
            // Three.js. The adapter sets it to 0 (#169).
            dl.autoUpdateExtends = false;
            Object.assign(dl, { orthoLeft: -l.shadow.extent, orthoRight: l.shadow.extent, orthoTop: l.shadow.extent, orthoBottom: -l.shadow.extent });
          }
          break;
        }
        case 'hemisphere':
        case 'ambient': {
          const h = new HemisphericLight(l.kind, new Vector3(...(l.direction ?? [0, 1, 0])), scene);
          h.groundColor = l.kind === 'ambient' ? colour.clone() : linearColor3(l.ground ?? '#444444');
          if (l.kind === 'ambient') h.specular = Color3.Black();
          light = h;
          break;
        }
        case 'point': {
          const p = new PointLight('point', new Vector3(...(l.position ?? [0, 0, 0])), scene);
          if (l.distance) p.range = l.distance;
          light = p;
          break;
        }
        case 'spot': {
          const s = new SpotLight('spot', new Vector3(...(l.position ?? [0, 0, 0])), new Vector3(...(l.direction ?? [0, 0, -1])), (l.babylonAngle ?? 2 * (l.angle ?? 30)) * DEG, l.exponent ?? 2, scene);
          if (l.distance) s.range = l.distance;
          if (l.innerAngle !== undefined) s.innerAngle = l.innerAngle * DEG;
          light = s;
          break;
        }
      }
      light.diffuse = colour;
      light.specular = l.kind === 'ambient' || l.specularBlack ? Color3.Black() : colour;
      light.intensity = l.intensity * k;
      if (l.falloff) light.falloffType = l.falloff === 'gltf' ? Light.FALLOFF_GLTF : l.falloff === 'standard' ? Light.FALLOFF_STANDARD : Light.FALLOFF_PHYSICAL;
      if (l.shadow) {
        const s = l.shadow;
        if (s.near !== undefined) (light as DirectionalLight).shadowMinZ = s.near;
        if (s.far !== undefined) (light as DirectionalLight).shadowMaxZ = s.far;
        const gen = new ShadowGenerator(s.mapSize ?? 1024, light as DirectionalLight);
        if (s.bias !== undefined) gen.bias = s.bias;
        if (s.normalBias !== undefined) gen.normalBias = s.normalBias;
        for (const c of casters) gen.addShadowCaster(c);
        extras.push(gen);
      }
      light.parent = root;
    }
    applyFog(desc.fog);
    if (desc.environment) {
      const env = desc.environment;
      if (env.kind === 'hdr') {
        const data = Uint8Array.from(atob(env.hdr!), (c) => c.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([data]));
        const tex = await new Promise<HDRCubeTexture>((resolve, reject) => {
          const t: HDRCubeTexture = new HDRCubeTexture(url, scene, 64, false, true, false, true, () => resolve(t), (m) => reject(new Error(String(m))));
        });
        URL.revokeObjectURL(url);
        tex.rotationY = (env.babylonRotationY ?? 0) * DEG;
        scene.environmentTexture = tex;
        extras.push(tex);
      } else if (env.kind === 'default') {
        const helper = scene.createDefaultEnvironment({ createGround: false, createSkybox: false });
        if (helper) extras.push(helper);
      } else throw new Error('Babylon.js has no RoomEnvironment');
      scene.environmentIntensity = env.intensity ?? 1;
    } else scene.environmentTexture = null;
    // Shaders compile asynchronously: render until every material is ready.
    for (let i = 0; i < 200 && !scene.isReady(); i++) {
      handle.render(projection);
      await new Promise((r) => setTimeout(r, 10));
    }
    // A frame read before the shaders are ready is blank: fail loudly rather than measure it.
    if (!scene.isReady()) throw new Error('the Babylon.js scene is not ready after 2 s');
  }

  function clear() {
    for (const o of adapterObjects) handle.release(o);
    adapterObjects = [];
    for (const n of built) (n as { dispose?(): void }).dispose?.();
    if (engine === 'three') for (const n of built) (n as THREE.Object3D).removeFromParent();
    for (const e of extras) e.dispose();
    built = [];
    extras = [];
    objects = [];
    lines = [];
  }

  function readAll(): Uint8Array {
    const px = new Uint8Array(size * size * 4);
    gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return px;
  }
  let last: Uint8Array = new Uint8Array(size * size * 4);

  return {
    engine,
    async build(desc) {
      clear();
      if (engine === 'three') await buildThree(desc);
      else await buildBabylon(desc);
    },
    async buildWithAdapter(desc) {
      clear();
      const box = createPrimitive(handle, { shape: 'box', size: desc.size, color: desc.color });
      handle.setPosition(box, ...desc.position);
      handle.addRoot(box);
      adapterObjects.push(box);
      let parent: SceneObject | null = null;
      if (desc.lightsMatrix) {
        parent = handle.createGroup();
        handle.setMatrix(parent, desc.lightsMatrix);
        handle.addRoot(parent);
        adapterObjects.push(parent);
      }
      for (const l of desc.lights) {
        const light = handle.createLight(l);
        if (engine === 'babylon' && desc.babylonSpecularBlack) (light.native as Light).specular = Color3.Black();
        // As scene.light does (src/runtime/nodes/scene.ts:61): in the root first, then adopted by its parent.
        handle.addRoot(light);
        if (parent) handle.addChild(parent, light);
        adapterObjects.push(light);
      }
      if (engine === 'babylon') {
        const scene = babylonScene();
        for (let i = 0; i < 200 && !scene.isReady(); i++) {
          handle.render(projection);
          await new Promise((r) => setTimeout(r, 10));
        }
      }
    },
    async hemisphereAfterChange(nested) {
      clear();
      const box = createPrimitive(handle, { shape: 'box', size: 40, color: '#808080' });
      handle.setPosition(box, 0, 0, -60);
      handle.addRoot(box);
      const outer = handle.createGroup();
      handle.addRoot(outer);
      let parent = outer;
      if (nested) {
        parent = handle.createGroup();
        handle.addChild(outer, parent);
      }
      const light = handle.createLight({ kind: 'hemisphere', color: '#000000', intensity: 1 });
      if (engine === 'babylon') (light.native as Light).specular = Color3.Black();
      handle.addRoot(light);
      handle.addChild(parent, light);
      adapterObjects.push(box, light, outer);
      if (parent !== outer) adapterObjects.push(parent);
      const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
      const RX180 = [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1];
      handle.setMatrix(outer, I);
      if (engine === 'babylon') {
        const scene = babylonScene();
        for (let i = 0; i < 200 && !scene.isReady(); i++) {
          handle.render(projection);
          await new Promise((r) => setTimeout(r, 10));
        }
      }
      const red = () => {
        handle.render(projection);
        last = readAll();
        let sum = 0;
        for (let j = 60; j < 68; j++) for (let i = 60; i < 68; i++) sum += last[((size - 1 - j) * size + i) * 4];
        return Math.round(sum / 64);
      };
      red();
      const settled = red();
      handle.setMatrix(outer, RX180);
      const afterChange = red();
      const secondFrame = red();
      return { settled, afterChange, secondFrame };
    },
    async buildAdapterScene(ops, onCapture) {
      clear();
      named.clear();
      geometries.clear();
      materials.clear();
      adapterTextures.clear();
      const materialNamed = (id: string) => {
        const m = materials.get(id);
        if (!m) throw new Error(`no material "${id}"`);
        return m;
      };
      const textureNamed = (id: string) => {
        const t = adapterTextures.get(id);
        if (!t) throw new Error(`no texture "${id}"`);
        return t;
      };
      const mapOf = (id: string | null | undefined) => (id ? textureNamed(id) : null);
      const geometryNamed = (id: string) => {
        const g = geometries.get(id);
        if (!g) throw new Error(`no geometry "${id}"`);
        return g;
      };
      const get = (id: string) => {
        const o = named.get(id);
        if (!o) throw new Error(`no object "${id}" (create it before using it)`);
        return o;
      };
      const create = (id: string, o: SceneObject) => {
        if (named.has(id)) throw new Error(`object "${id}" created twice`);
        named.set(id, o);
        adapterObjects.push(o);
      };
      for (const step of ops) {
        switch (step.op) {
          case 'createPrimitive':
            create(step.id, createPrimitive(handle, step.spec));
            break;
          case 'createGeometry':
            if (geometries.has(step.id)) throw new Error(`geometry "${step.id}" created twice`);
            geometries.set(step.id, handle.createGeometry(step.spec));
            break;
          case 'setGeometry':
            handle.setGeometry(geometryNamed(step.id), step.spec);
            break;
          case 'createMesh':
            create(step.id, handle.createMesh(geometryNamed(step.geometry)));
            break;
          case 'loadModel': {
            const data = new TextEncoder().encode(JSON.stringify(step.gltf));
            create(step.id, await handle.loadModel({ data: data.buffer as ArrayBuffer, url: 'conformance/model.gltf', binary: false }));
            break;
          }
          case 'createGroup':
            create(step.id, handle.createGroup());
            break;
          case 'createLight':
            create(step.id, handle.createLight(step.spec));
            break;
          case 'addRoot':
            handle.addRoot(get(step.id));
            break;
          case 'addChild':
            handle.addChild(get(step.parent), get(step.child));
            break;
          case 'setPosition':
            handle.setPosition(get(step.id), ...step.position);
            break;
          case 'setMatrix':
            handle.setMatrix(get(step.id), step.matrix);
            break;
          case 'setVisible':
            handle.setVisible(get(step.id), step.visible);
            break;
          case 'setColor':
            handle.setColor(get(step.id), step.color);
            break;
          case 'setIntensity':
            handle.setIntensity(get(step.id), step.intensity);
            break;
          case 'createMaterial':
            if (materials.has(step.id)) throw new Error(`material "${step.id}" created twice`);
            materials.set(step.id, handle.createMaterial({ ...step.spec, map: mapOf(step.map) }));
            break;
          case 'setMaterial':
            handle.setMaterial(materialNamed(step.id), { ...step.spec, map: mapOf(step.map) });
            break;
          case 'createTexture': {
            if (adapterTextures.has(step.id)) throw new Error(`texture "${step.id}" created twice`);
            const t = textures.get(step.source);
            if (!t) throw new Error(`no texture source "${step.source}"`);
            const source = 'canvas' in t ? ({ kind: 'image', element: t.canvas } as const) : ({ kind: 'video', element: t.video } as const);
            adapterTextures.set(step.id, await handle.createTexture(source, step.spec));
            break;
          }
          case 'setTexture':
            handle.setTexture(textureNamed(step.id), step.spec);
            break;
          case 'setMeshMaterial':
            handle.setMeshMaterial(get(step.mesh), step.material === null ? null : materialNamed(step.material));
            break;
          case 'setLight':
            handle.setLight(get(step.id), step.spec);
            break;
          case 'setShadowCasting':
            handle.setShadowCasting(get(step.id), step.cast, step.receive);
            break;
          case 'createShadowCatcher':
            create(step.id, handle.createShadowCatcher(step.spec));
            break;
          case 'setShadowCatcher':
            handle.setShadowCatcher(get(step.id), step.spec);
            break;
          case 'createEnvironment':
            create(step.id, await handle.createEnvironment(step.spec, step.hdr && environmentHdr(step.hdr)));
            break;
          case 'setEnvironment':
            await handle.setEnvironment(get(step.id), step.spec, step.hdr && environmentHdr(step.hdr));
            break;
          case 'setRendererOption':
            for (const [key, value] of Object.entries(step[engine] ?? {})) renderer.setOption(key, value);
            break;
          case 'render':
            // Babylon.js skips a mesh whose shaders are not compiled yet: an intermediate frame counts only once ready.
            await babylonReady();
            handle.render(projection);
            if (step.capture !== undefined) {
              last = readAll();
              onCapture?.(step.capture);
            }
            break;
          case 'createLines':
            create(step.id, handle.createLines(step.spec));
            break;
          case 'setLines':
            handle.setLines(get(step.id), step.spec);
            break;
          case 'setFog':
            handle.setFog(step.spec);
            // A change of fog mode recompiles Babylon.js's shaders.
            await babylonReady();
            break;
          case 'setOpenPbrMaterial': {
            const [r, g, b] = step.color;
            if (engine === 'three') {
              const color = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
              (get(step.mesh).native as THREE.Mesh).material = new THREE.MeshStandardMaterial({ color, roughness: 1, metalness: 0 });
            } else {
              // In the adapter's scene, so the StudioFog factory sees it when it is created.
              const m = new OpenPBRMaterial(`openpbr-${step.mesh}`, babylonScene());
              m.baseColor = new Color3(r, g, b).toLinearSpace(true);
              m.baseMetalness = 0;
              m.specularWeight = 0;
              m.specularRoughness = 1;
              (get(step.mesh).native as AbstractMesh).material = m;
            }
            break;
          }
          case 'bounds': {
            const box = handle.bounds(get(step.id));
            if (!box) throw new Error(`bounds of "${step.id}": no mesh`);
            const lines = handle.createLines({ segments: boxSegments(box), color: HELPER_DEFAULTS.bounds });
            create(`${step.id}.bounds`, lines);
            handle.addChild(get(step.into), lines);
            break;
          }
          default:
            throw new Error(`unknown operation ${JSON.stringify(step)}`);
        }
      }
      await babylonReady();
    },
    adapterBounds(id) {
      const o = named.get(id);
      if (!o) throw new Error(`no object "${id}"`);
      if (engine === 'babylon' && !('getBoundingInfo' in (o.native as object))) throw new Error(`bounds of "${id}": not a mesh`);
      if (engine === 'three' && !(o.native as THREE.Mesh).isMesh) throw new Error(`bounds of "${id}": not a mesh`);
      if (engine === 'three') {
        // From the root, as WebGLRenderer.render does: a group whose matrixAutoUpdate is off is forced only from above.
        threeScene().updateMatrixWorld();
        const box = new THREE.Box3().setFromObject(o.native as THREE.Object3D);
        return { min: box.min.toArray() as V3, max: box.max.toArray() as V3 };
      }
      const m = o.native as AbstractMesh;
      let top: TransformNode = m;
      while (top.parent) top = top.parent as TransformNode;
      top.computeWorldMatrix(true);
      m.computeWorldMatrix(true);
      const b = m.getBoundingInfo().boundingBox;
      return { min: b.minimumWorld.asArray() as V3, max: b.maximumWorld.asArray() as V3 };
    },
    render() {
      handle.render(projection);
      last = readAll();
    },
    region(x, y, w, h) {
      const sum = [0, 0, 0, 0];
      for (let j = y; j < y + h; j++)
        for (let i = x; i < x + w; i++) {
          const o = ((size - 1 - j) * size + i) * 4; // readPixels is bottom-up
          for (let c = 0; c < 4; c++) sum[c] += last[o + c];
        }
      return sum.map((v) => v / (w * h));
    },
    row(y) {
      const out: number[] = [];
      for (let i = 0; i < size; i++) out.push(last[((size - 1 - y) * size + i) * 4]);
      return out;
    },
    alphaRow(y) {
      const out: number[] = [];
      for (let i = 0; i < size; i++) out.push(last[((size - 1 - y) * size + i) * 4 + 3]);
      return out;
    },
    channelRow(y, channel) {
      const out: number[] = [];
      for (let i = 0; i < size; i++) out.push(last[((size - 1 - y) * size + i) * 4 + channel]);
      return out;
    },
    channelColumn(x, channel) {
      const out: number[] = [];
      for (let j = 0; j < size; j++) out.push(last[((size - 1 - j) * size + x) * 4 + channel]);
      return out;
    },
    setLinesColor(i, color) {
      const l = lines[i];
      if (!l) throw new Error(`no line list ${i}`);
      if (engine === 'three') ((l.native as THREE.LineSegments).material as THREE.LineBasicMaterial).color.set(color);
      else (l.native as LinesMesh).color = l.desc.babylonColor === 'linear' ? linearColor3(color) : Color3.FromHexString(color);
    },
    fogProbe() {
      if (engine === 'three') return [];
      handle.render(projection);
      return probeFog(babylonScene());
    },
    async foreignFogProbe() {
      if (engine === 'three') return [];
      // A scene the adapter did not make, on its engine: the StudioFog factory returns null for its materials.
      const scene = new BabylonScene(babylonScene().getEngine());
      try {
        const mesh = CreatePlane('foreign', { size: 100 }, scene);
        mesh.material = new PBRMaterial('foreign', scene);
        scene.fogMode = BabylonScene.FOGMODE_LINEAR;
        scene.fogStart = 1;
        scene.fogEnd = 1000;
        scene.createDefaultCamera(false);
        await scene.whenReadyAsync();
        scene.render();
        return probeFog(scene);
      } finally {
        scene.dispose();
      }
    },
    repeatIdentical() {
      handle.render(projection);
      const a = readAll();
      handle.render(projection);
      const b = readAll();
      return a.every((v, i) => v === b[i]);
    },
    calibration() {
      const common = { userAgent: navigator.userAgent, glRenderer: gl.getParameter(gl.RENDERER), contextAlpha: gl.getContextAttributes()?.alpha, premultipliedAlpha: gl.getContextAttributes()?.premultipliedAlpha };
      if (engine === 'three') {
        handle.render(projection);
        const r = threeRenderer!;
        return { ...common, outputColorSpace: r.outputColorSpace, toneMapping: r.toneMapping, toneMappingExposure: r.toneMappingExposure, clearAlpha: r.getClearAlpha() };
      }
      const s = babylonScene();
      const ip = s.imageProcessingConfiguration;
      return { ...common, toneMappingEnabled: ip.toneMappingEnabled, exposure: ip.exposure, contrast: ip.contrast, isEnabled: ip.isEnabled, clearColor: s.clearColor.asArray() };
    },
    bounds(i) {
      const o = objects[i];
      if (engine === 'three') {
        const box = new THREE.Box3().setFromObject(o as THREE.Mesh);
        return { min: box.min.toArray() as V3, max: box.max.toArray() as V3 };
      }
      const m = o as AbstractMesh;
      m.computeWorldMatrix(true);
      const b = m.getBoundingInfo().boundingBox;
      return { min: b.minimumWorld.asArray() as V3, max: b.maximumWorld.asArray() as V3 };
    },
    state(name) {
      if (engine === 'three') {
        switch (name) {
          case 'materialDefaults': {
            const m = new THREE.MeshStandardMaterial();
            return { color: m.color.getHexString(), metalness: m.metalness, roughness: m.roughness, emissive: m.emissive.getHexString(), opacity: m.opacity, side: m.side === THREE.FrontSide ? 'front' : m.side };
          }
          case 'shadowDefaults': {
            const l = new THREE.DirectionalLight();
            const s = new THREE.SpotLight();
            return { mapSize: l.shadow.mapSize.x, bias: l.shadow.bias, normalBias: l.shadow.normalBias, directionalFrustum: [l.shadow.camera.left, l.shadow.camera.right, l.shadow.camera.near, l.shadow.camera.far], spotNearFar: [s.shadow.camera.near, s.shadow.camera.far] };
          }
          case 'lightDefaults': {
            const p = new THREE.PointLight();
            const s = new THREE.SpotLight();
            return { pointDistance: p.distance, pointDecay: p.decay, spotAngleDeg: (s.angle / DEG), spotPenumbra: s.penumbra, spotDecay: s.decay };
          }
        }
      } else {
        const scene = babylonScene();
        switch (name) {
          case 'materialDefaults': {
            const m = new PBRMaterial('defaults', scene);
            const out = { color: m.albedoColor.toHexString(), metalness: m.metallic, roughness: m.roughness, emissive: m.emissiveColor.toHexString(), opacity: m.alpha, backFaceCulling: m.backFaceCulling };
            m.dispose();
            return out;
          }
          case 'shadowDefaults': {
            const l = new DirectionalLight('d', new Vector3(0, 0, -1), scene);
            const g = new ShadowGenerator(1024, l);
            const out = { bias: g.bias, normalBias: g.normalBias, shadowMinZ: l.shadowMinZ, shadowMaxZ: l.shadowMaxZ, autoUpdateExtends: l.autoUpdateExtends };
            g.dispose();
            l.dispose();
            return out;
          }
          case 'lightDefaults': {
            const p = new PointLight('p', Vector3.Zero(), scene);
            const out = { pointRange: p.range, falloffType: p.falloffType, FALLOFF_PHYSICAL: Light.FALLOFF_PHYSICAL };
            p.dispose();
            return out;
          }
        }
      }
      throw new Error(`no state ${name}`);
    },
    dispose() {
      clear();
      renderer.dispose();
      renderer.canvas.remove();
    },
    resizeVideo() {
      const t = textures.get('video');
      if (t && 'video' in t) t.video.dispatchEvent(new Event('resize'));
    },
    textureWrap(id) {
      const t = adapterTextures.get(id);
      if (!t) throw new Error(`no texture "${id}"`);
      if (engine === 'three') {
        const n = t.native as THREE.Texture;
        const name = { [THREE.ClampToEdgeWrapping]: 'clamp', [THREE.RepeatWrapping]: 'repeat', [THREE.MirroredRepeatWrapping]: 'mirror' } as Record<number, string>;
        return n.wrapS === n.wrapT ? (name[n.wrapS] ?? String(n.wrapS)) : `${n.wrapS}/${n.wrapT}`;
      }
      const n = t.native as Texture;
      const name = { [Texture.CLAMP_ADDRESSMODE]: 'clamp', [Texture.WRAP_ADDRESSMODE]: 'repeat', [Texture.MIRROR_ADDRESSMODE]: 'mirror' } as Record<number, string>;
      return n.wrapU === n.wrapV ? (name[n.wrapU] ?? String(n.wrapU)) : `${n.wrapU}/${n.wrapV}`;
    },
    setVideoColour(colour) {
      const t = textures.get('video');
      if (t && 'video' in t) (t.video as unknown as { setColour(c: string): void }).setColour(colour);
    },
    videoState() {
      const t = textures.get('video');
      if (!t || !('video' in t)) throw new Error('no video source');
      const { paused, loop, autoplay, muted } = t.video;
      return { paused, loop, autoplay, muted };
    },
  };
}

(window as unknown as { openConformance: typeof open; makeHdr: typeof makeHdr; Color4: typeof Color4 }).openConformance = open;
(window as unknown as { makeHdr: typeof makeHdr }).makeHdr = makeHdr;
