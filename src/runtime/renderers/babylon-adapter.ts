/**
 * Babylon.js adapter. Loaded with a dynamic import by the babylon.renderer
 * node, so Babylon is downloaded only by graphs that use it.
 *
 * Scenes use Babylon's right-handed mode so ARToolKit poses (OpenGL
 * convention) apply unchanged; Babylon matrices share the WebGL memory layout,
 * so the tracker matrices are passed through Matrix.FromArray as they are.
 */
// Deep imports keep the lazily-loaded Babylon chunk to what is used.
import { Engine } from '@babylonjs/core/Engines/engine';
import { ImageProcessingConfiguration } from '@babylonjs/core/Materials/imageProcessingConfiguration';
import { Scene } from '@babylonjs/core/scene';
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import { SpotLight } from '@babylonjs/core/Lights/spotLight';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
// The scene's shadow pass is a scene component, registered by this import for its side effect: without it a
// ShadowGenerator renders nothing (AGENTS.md lists Babylon.js's side-effect imports).
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import { BackgroundMaterial } from '@babylonjs/core/Materials/Background/backgroundMaterial';
import { Light } from '@babylonjs/core/Lights/light';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial';
import type { Material } from '@babylonjs/core/Materials/material';
import { Constants } from '@babylonjs/core/Engines/constants';
// For its side effect: it registers Scene.DefaultMaterialFactory, which scene.defaultMaterial needs for a mesh with no
// material (scene.pure.js). Primitives no longer use StandardMaterial (#131), but that import used to register it.
import '@babylonjs/core/Materials/standardMaterial';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Node as BabylonNode } from '@babylonjs/core/node';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { InstancedMesh } from '@babylonjs/core/Meshes/instancedMesh';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import type { Vec3 } from '../../core/math';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { CreateLineSystem } from '@babylonjs/core/Meshes/Builders/linesBuilder';
import { LinesMesh } from '@babylonjs/core/Meshes/linesMesh';
import type { LineSpec } from '../../core/helpers';
import { boxInFrame, type MeshBox } from '../../core/bounds';
import { Geometry } from '@babylonjs/core/Meshes/geometry';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
// Three.js's own geometry generators, imported from their files so this chunk carries them and not the rest of three
// (#162): both engines build every shape from them (three-shapes.ts).
import { BoxGeometry } from 'three/src/geometries/BoxGeometry.js';
import { SphereGeometry } from 'three/src/geometries/SphereGeometry.js';
import { CylinderGeometry } from 'three/src/geometries/CylinderGeometry.js';
import { PlaneGeometry } from 'three/src/geometries/PlaneGeometry.js';
import { TorusGeometry } from 'three/src/geometries/TorusGeometry.js';
import { TorusKnotGeometry } from 'three/src/geometries/TorusKnotGeometry.js';
import { CapsuleGeometry } from 'three/src/geometries/CapsuleGeometry.js';
// For custom data (#220): the classes those generators are built on, so the chunk carries nothing more.
import { BufferGeometry } from 'three/src/core/BufferGeometry.js';
import { Float32BufferAttribute } from 'three/src/core/BufferAttribute.js';
import type { GeometrySpec } from '../../core/geometry';
import { threeShape } from './three-shapes';
import { normalizeMaterial, normalizeTexture, type TextureSpec, type TextureWrap } from '../../core/material';
import {
  DIRECTIONAL_SHADOW_NEAR,
  directionalShadowFar,
  engineIntensity,
  normalizeIntensity,
  catcherSize,
  normalizeLight,
  normalizeShadowCatcher,
  SHADOW_EXTENT,
  SPOT_SHADOW_NEAR,
  SPOT_SHADOW_FAR,
  type LightKind,
  type NormalLight,
} from '../../core/light';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { HDRCubeTexture } from '@babylonjs/core/Materials/Textures/hdrCubeTexture';
// HDRCubeTexture uploads its faces with createRawCubeTextureFromUrl, which exists only once this extension is imported
// (#135; without it the texture never loads).
import '@babylonjs/core/Engines/Extensions/engine.rawTexture';
import { HDRFiltering } from '@babylonjs/core/Materials/Textures/Filtering/hdrFiltering';
import { environmentRotation, neutralRoomHdr, normalizeEnvironment, ONE_ENVIRONMENT, type EnvironmentSpec } from '../../core/environment';
import { VideoTexture } from '@babylonjs/core/Materials/Textures/videoTexture';
// VideoTexture calls engine methods its extensions add: imported for their side effects (AGENTS.md).
import '@babylonjs/core/Engines/Extensions/engine.dynamicTexture';
import '@babylonjs/core/Engines/Extensions/engine.videoTexture';
import { LoadAssetContainerAsync } from '@babylonjs/core/Loading/sceneLoader';
import type { AnimationGroup } from '@babylonjs/core/Animations/animationGroup';
import {
  assertOwned,
  checkAnimationSpeed,
  gltfClipNames,
  Y_UP_TO_Z_UP,
  type AnimationOptions,
  type LightSpec,
  type GeometryObject,
  type MaterialObject,
  type MaterialSetup,
  type TextureObject,
  type TextureSource,
  type ModelSpec,
  exposureOf,
  pixelRatioCap,
  powerPreferenceOf,
  type RendererAdapter,
  type SceneHandle,
  type SceneObject,
} from './adapter';
import { readContextInfo, type RendererFrameStats } from './renderer-info';
import { registerStudioFog, translateFog } from './babylon-fog';
import { normalizeFog } from '../../core/fog';

/**
 * Light intensities are authored on the Three.js scale (the graph is engine-agnostic). On PBRMaterial, Babylon.js's
 * directional light matches Three.js's at the same intensity, while its hemispheric light (hemisphere and ambient) adds
 * mix(ground, sky, NdotL) with no division by π: k = 1/π (docs/proposals/scene-nodes-equivalence.md, "Lights", #131).
 */
const intensityScale = (kind: LightKind) => (kind === 'hemisphere' || kind === 'ambient' ? 1 / Math.PI : engineIntensity(kind, 1));

/**
 * Lights a material takes (#134). Babylon.js's materials take 4 by default (pbrBaseMaterial.pure.js,
 * _maxSimultaneousLights) and leave out the rest; Three.js takes every light.
 */
const MAX_LIGHTS = 16;
const DEG = Math.PI / 180;

/**
 * Colours are sRGB in the graph (`#rrggbb`, or 0–1). Three.js converts them to linear; Babylon.js takes Color3 values
 * as linear, so they are converted here, with the exact curve (`toLinearSpace(true)`).
 */
const linearHex = (hex: string) => Color3.FromHexString(hex).toLinearSpace(true);
const linearRgb = (r: number, g: number, b: number) => new Color3(r, g, b).toLinearSpace(true);

/**
 * Blends a transparent material as Three.js's NormalBlending does (#155): colour (SRC_ALPHA, ONE_MINUS_SRC_ALPHA), alpha
 * (ONE, ONE_MINUS_SRC_ALPHA). Babylon's default, ALPHA_COMBINE, adds the alpha channel up (ONE, ONE), so two objects at
 * 0.5 left alpha 1 where they overlap, and the page showed none of the camera there, against 0.75 on Three.js.
 * ALPHA_LAYER_ACCUMULATE has exactly Three.js's factors (AlphaState.setAlphaMode, States/alphaCullingState.js,
 * @babylonjs/core 9.30.0); its name is from its use in order-independent transparency. The colour is the same, and one
 * object over the clear canvas too (alpha a); only an overlap differs. An opaque material does not blend, so it is
 * unaffected. Every material this adapter makes or loads goes through it (the catcher and scene.material too, #133, #134).
 */
const blendLikeThree = (material: Material) => {
  material.alphaMode = Constants.ALPHA_LAYER_ACCUMULATE;
};
const WRAPS: Record<TextureWrap, number> = { clamp: Texture.CLAMP_ADDRESSMODE, repeat: Texture.WRAP_ADDRESSMODE, mirror: Texture.MIRROR_ADDRESSMODE };

/** Wrap and repeat, normalised: Babylon.js's uScale / vScale are Three.js's repeat. */
function applyTexture(texture: Texture, given: TextureSpec) {
  const spec = normalizeTexture(given);
  // Three.js's anisotropy is 1 unless set; Babylon.js's default level is 4 (baseTexture.pure.js).
  texture.anisotropicFilteringLevel = 1;
  texture.wrapU = texture.wrapV = WRAPS[spec.wrap];
  texture.uScale = spec.repeatU;
  texture.vScale = spec.repeatV;
}

/**
 * The PBRMaterial every material of this adapter starts as: Three.js's MeshStandardMaterial in the Three.js adapter
 * (metalness 0, roughness 1; Babylon's are null, its engine's own defaults apply unless set), emissive black. No
 * specular or radiance over alpha: on Three.js a highlight does not make a half-transparent mesh more opaque (#153).
 * Blended as Three.js does (#155).
 */
function threeLikePbr(name: string, scene: Scene): PBRMaterial {
  const material = new PBRMaterial(name, scene);
  material.albedoColor = linearHex('#ffffff');
  material.metallic = 0;
  material.roughness = 1;
  material.useSpecularOverAlpha = false;
  material.useRadianceOverAlpha = false;
  material.maxSimultaneousLights = MAX_LIGHTS;
  blendLikeThree(material);
  return material;
}

/** Three.js's HemisphereLight ground colour in the Three.js adapter. */
const HEMISPHERE_GROUND = '#444444';

const GENERATORS = { BoxGeometry, SphereGeometry, CylinderGeometry, PlaneGeometry, TorusGeometry, TorusKnotGeometry, CapsuleGeometry, BufferGeometry, Float32BufferAttribute };

/**
 * A core shape as Babylon.js vertex data, in marker space (#162): built with Three.js's generators (three-shapes.ts),
 * so Babylon.js draws the Three.js adapter's mesh: the same positions, normals, texture coordinates and triangles.
 *
 * Only the order of each triangle's corners differs. Three.js's front faces wind counter-clockwise; a mesh in a
 * right-handed Babylon.js scene takes clockwise ones as its front (sideOrientation 0, mesh.pure.js, the Mesh
 * constructor), as its own builders wind them (tests/unit/conformance/geometry.test.ts). Each triangle's last two
 * corners are swapped, so the faces Three.js shows are the ones Babylon.js shows; the normals stay Three.js's.
 */
export function babylonVertexData(spec: GeometrySpec): VertexData {
  const geometry = threeShape(spec, GENERATORS);
  const data = babylonVertexDataFrom(geometry);
  geometry.dispose();
  return data;
}

/**
 * A Three.js geometry as Babylon.js vertex data (babylonVertexData above): the core shapes, the catcher's plane and custom
 * data (#220) all go through it. Texture coordinates and vertex colours only when the geometry has them; colours keep
 * their own stride (RGB stays RGB: Babylon.js infers the stride from the length), and are copied as they are.
 */
export function babylonVertexDataFrom(geometry: BufferGeometry): VertexData {
  const data = new VertexData();
  // Typed arrays, copied: Babylon.js takes them as they are (no number[] round trip on every live change).
  data.positions = new Float32Array(geometry.getAttribute('position').array);
  data.normals = new Float32Array(geometry.getAttribute('normal').array);
  const uv = geometry.getAttribute('uv');
  if (uv) data.uvs = new Float32Array(uv.array);
  const color = geometry.getAttribute('color');
  if (color) data.colors = new Float32Array(color.array);
  const index = geometry.getIndex();
  const corners = index ? new Uint32Array(index.array) : Uint32Array.from({ length: data.positions.length / 3 }, (_, i) => i);
  for (let t = 0; t + 2 < corners.length; t += 3) [corners[t + 1], corners[t + 2]] = [corners[t + 2], corners[t + 1]];
  data.indices = corners;
  return data;
}

/** The raw local box of a skinned or morphed mesh, computed once (#216), by the mesh that holds the vertex data. */
const rawBoxes = new WeakMap<AbstractMesh, { min: Vec3; max: Vec3 }>();

/**
 * The local box of a skinned mesh or a mesh with position morph targets (#216), as Three.js gives it from the geometry.
 * The box of the raw positions, the bind pose: the glTF loader's own box applies the skeleton (refreshBoundingInfo with
 * applySkeleton), the pose at load. Then, with targets, as BufferGeometry.computeBoundingBox with relative targets: per
 * target, on the box as it stands, widened to take min + the delta's min and max + the delta's max, every target at full
 * weight whatever its weight. Babylon.js stores a target's positions absolute: the delta is the target's position minus
 * the base's; a target with no positions widens nothing. Null for a mesh (or an instance's source) with neither a
 * skeleton nor targets: getBoundingInfo() stands, and setGeometry is followed.
 */
function rawLocalBox(mesh: AbstractMesh): { min: Vec3; max: Vec3 } | null {
  // glTF never instances a mesh with targets (the Babylon.js loader skips it); another path that does keys on its source.
  const source = mesh.isAnInstance ? (mesh as InstancedMesh).sourceMesh : mesh;
  const manager = source.morphTargetManager;
  const targets = manager ? manager.numTargets : 0;
  if (!source.skeleton && targets === 0) return null;
  const cached = rawBoxes.get(source);
  if (cached) return cached;
  const base = source.getVerticesData(VertexBuffer.PositionKind);
  if (!base || base.length < 3) return null;
  const extent = (read: (i: number) => number): { min: Vec3; max: Vec3 } => {
    const min: Vec3 = [Infinity, Infinity, Infinity];
    const max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i + 2 < base.length; i += 3) {
      for (let a = 0; a < 3; a++) {
        const v = read(i + a);
        if (v < min[a]) min[a] = v;
        if (v > max[a]) max[a] = v;
      }
    }
    return { min, max };
  };
  const box = extent((i) => base[i]);
  for (let t = 0; t < targets; t++) {
    const positions = manager!.getTarget(t).getPositions();
    if (!positions || positions.length !== base.length) continue;
    const delta = extent((i) => positions[i] - base[i]);
    // expandByPoint(min + delta.min), then expandByPoint(max + delta.max) on the box as the first left it (three.js).
    for (const corner of ['min', 'max'] as const) {
      const p = box[corner].map((v, a) => v + delta[corner][a]);
      for (let a = 0; a < 3; a++) {
        box.min[a] = Math.min(box.min[a], p[a]);
        box.max[a] = Math.max(box.max[a], p[a]);
      }
    }
  }
  if (![...box.min, ...box.max].every(Number.isFinite)) return null;
  rawBoxes.set(source, box);
  return box;
}

/** A model's clips, by the index of `names`, and the one it holds. */
interface ModelClips {
  names: string[];
  groups: AnimationGroup[];
  current: { name: string; group: AnimationGroup; state: 'running' | 'stopped' | 'ended' } | null;
  /** Puts back the bind pose of everything the clips animate. */
  restoreBindPose: () => void;
}

/** A value as it is now, and how to put it back; Three.js's mixer does this on its own when a clip stops. */
function bindPoseOf(groups: AnimationGroup[]): () => void {
  const saved = groups.flatMap((group) =>
    group.targetedAnimations.map(({ target, animation }) => {
      const property = animation.targetProperty;
      const value = target[property];
      return { target, property, value: value?.clone ? value.clone() : value };
    }),
  );
  return () => {
    for (const { target, property, value } of saved) target[property] = value?.clone ? value.clone() : value;
  };
}

/** Seconds per frame of an animation group's own timeline (the loader's frame rate, not a constant here). */
const secondsPerFrame = (group: AnimationGroup) => 1 / (group.targetedAnimations[0]?.animation.framePerSecond ?? 60);

/**
 * babylon.renderer's params (#137), with Babylon.js's names. Left out, Babylon.js 9.30.0's defaults (stencil true,
 * abstractEngine.pure.js:1181; powerPreference "high-performance" and preserveDrawingBuffer false, thinEngine.pure.js:137,
 * 196; the image processing's tone mapping off, type TONEMAPPING_STANDARD, exposure 1), so a graph from before #137
 * renders as it did. No colour space: the encode is the exact sRGB #131 always sets (the ruling on #137), and no
 * adaptToDeviceRatio (the ruling on the pixel ratio cap): the engine is created as before.
 */
export interface BabylonRendererOptions {
  antialias: boolean;
  powerPreference?: string;
  preserveDrawingBuffer?: boolean;
  stencil?: boolean;
  maxPixelRatio?: number;
  toneMappingEnabled?: boolean;
  toneMappingType?: string;
  exposure?: number;
  /**
   * #219: false leaves the adapter's scenes out of the StudioFog plugin (babylon-fog.ts), so Babylon.js draws its own
   * fog. It exists for the conformance tests only, to show the picture without the translation: never read from a node
   * param, never in the catalog. Default true.
   */
  fogTranslation?: boolean;
}

/** The node's tone mapping type names, Babylon.js's constants (imageProcessingConfiguration.pure.js). */
const TONE_MAPPING_TYPES: Record<string, number> = {
  TONEMAPPING_STANDARD: ImageProcessingConfiguration.TONEMAPPING_STANDARD,
  TONEMAPPING_ACES: ImageProcessingConfiguration.TONEMAPPING_ACES,
  TONEMAPPING_KHR_PBR_NEUTRAL: ImageProcessingConfiguration.TONEMAPPING_KHR_PBR_NEUTRAL,
};

/** What the adapter shares with its scenes (#137): the image processing to apply to each, and the last render's numbers. */
interface BabylonShared {
  imaging(scene: Scene): void;
  last: RendererFrameStats;
  /** The engine's live scenes: a live option reaches each. */
  scenes: Set<Scene>;
}

export function createBabylonAdapter(opts: BabylonRendererOptions): RendererAdapter {
  const canvas = document.createElement('canvas');
  // The framebuffer holds colour × alpha, as Three.js's does, so the page must composite it as premultiplied: with
  // premultipliedAlpha false it multiplied by alpha a second time, and a half-transparent object looked darker over the
  // camera than on Three.js (#144). True is Babylon.js's default; it is written out here for that reason.
  // useExactSrgbConversions: the output is encoded with the sRGB curve, as Three.js does, not pow(x, 1/2.2), which is up
  // to 4 levels brighter in the darks (#131). alpha stays fixed: the camera video is under the canvas.
  const engine = new Engine(
    canvas,
    opts.antialias,
    {
      alpha: true,
      premultipliedAlpha: true,
      useExactSrgbConversions: true,
      powerPreference: powerPreferenceOf(opts.powerPreference, 'high-performance'),
      preserveDrawingBuffer: opts.preserveDrawingBuffer ?? false,
      stencil: opts.stencil ?? true,
    },
    true,
  );
  let maxPixelRatio = pixelRatioCap(opts.maxPixelRatio);
  const image = { toneMappingEnabled: false, toneMappingType: ImageProcessingConfiguration.TONEMAPPING_STANDARD, exposure: 1 };
  // Each setter of the configuration marks the materials that use it for a rebuild of their defines (_updateParameters):
  // a live change needs nothing more. The image processing stays enabled (its default; the calibration of the report):
  // it applies the exposure with tone mapping on or off (prepareDefines, EXPOSURE is exposure !== 1).
  const shared: BabylonShared = {
    imaging(scene) {
      Object.assign(scene.imageProcessingConfiguration, image);
    },
    last: { drawCalls: 0, triangles: 0 },
    scenes: new Set(),
  };
  const setOption = (key: string, value: unknown) => {
    if (key === 'maxPixelRatio') maxPixelRatio = pixelRatioCap(value);
    else if (key === 'toneMappingEnabled') image.toneMappingEnabled = value === true;
    else if (key === 'toneMappingType')
      image.toneMappingType = typeof value === 'string' && Object.hasOwn(TONE_MAPPING_TYPES, value) ? TONE_MAPPING_TYPES[value] : ImageProcessingConfiguration.TONEMAPPING_STANDARD;
    else if (key === 'exposure') image.exposure = exposureOf(value);
    else return;
    for (const scene of shared.scenes) shared.imaging(scene);
  };
  setOption('toneMappingEnabled', opts.toneMappingEnabled ?? false);
  setOption('toneMappingType', opts.toneMappingType ?? 'TONEMAPPING_STANDARD');
  setOption('exposure', opts.exposure ?? 1);
  // The engine's own context (a NullEngine in Node tests has none).
  const info = readContextInfo((engine as { _gl?: WebGL2RenderingContext })._gl);
  // On every adapter, before any scene: Babylon.js drops every plugin when its last engine is disposed (a graph restart),
  // and registering again under the same name only replaces the factory (babylon-fog.ts).
  registerStudioFog();
  const fogTranslation = opts.fogTranslation !== false;

  const adapter: RendererAdapter = {
    kind: 'Babylon.js',
    canvas,
    createScene: (options) => createBabylonScene(adapter, engine, options.defaultLights, shared, fogTranslation),
    setSize: (w, h) => engine.setSize(w, h),
    get maxPixelRatio() {
      return maxPixelRatio;
    },
    setOption,
    info,
    lastFrame: () => ({ ...shared.last }),
    dispose: () => engine.dispose(), // also disposes its scenes
  };
  return adapter;
}

/**
 * A Babylon.js scene's handle, with what only Babylon.js has (#138): babylon.* nodes reach it after checking the
 * renderer's kind. Not part of SceneHandle: the Three.js adapter has no counterpart, and no common node calls it.
 */
export interface BabylonSceneHandle extends SceneHandle {
  /**
   * A Node Material from the .json the Node Material Editor saves, made in this scene: a material that setMeshMaterial
   * gives a mesh, as createMaterial's. Fails, naming them, on block types Babylon.js does not know (never a material
   * with holes), and on a texture the file names by URL. The scene's teardown frees it.
   */
  loadNodeMaterial(json: unknown, name: string): Promise<{ material: MaterialObject; blocks: number }>;
}

function createBabylonScene(adapter: RendererAdapter, engine: Engine, defaultLights: boolean, shared: BabylonShared, fogTranslation: boolean): BabylonSceneHandle {
  const scene = new Scene(engine);
  // Before anything is made in it: its PBR materials get the StudioFog plugin as they are created (#219).
  if (fogTranslation) translateFog(scene);
  scene.useRightHandedSystem = true;
  scene.clearColor = new Color4(0, 0, 0, 0);
  shared.imaging(scene);
  shared.scenes.add(scene);
  scene.onDisposeObservable.addOnce(() => shared.scenes.delete(scene));

  // Camera at the origin looking down -Z: identity view matrix, as in OpenGL.
  const camera = new FreeCamera('ar-camera', Vector3.Zero(), scene);
  camera.setTarget(new Vector3(0, 0, -1));
  camera.inputs.clear();

  const wrap = (native: BabylonNode): SceneObject => {
    // In Babylon every node belongs to the scene as soon as it exists, so objects
    // start disabled and become visible once wired to the scene or to a parent.
    // Lights are the exception: they act on the whole scene once added as roots.
    native.setEnabled(false);
    return { scene: handle, native };
  };
  const node = (o: SceneObject) => (assertOwned(handle, o), o.native as BabylonNode);
  const geometryOf = (g: GeometryObject) => (assertOwned(handle, g), g.native as Geometry);
  /**
   * The objects createLines made (#216): each TransformNode and the LinesMesh it holds now. A bounds query leaves them
   * out, setLines acts on these only. The mesh is replaced when the segment count changes: the node stays.
   */
  const linesObjects = new WeakMap<BabylonNode, LinesMesh>();
  const buildLines = (parent: TransformNode, spec: LineSpec, instance?: LinesMesh): LinesMesh => {
    // CreateLineSystem, never CreateLines (which strings the points into one polyline). Raw sRGB, never fogged, and no
    // vertex alpha, so the line is opaque. `instance` keeps only the original count of segments (setLines checks it).
    const lines = CreateLineSystem(
      'lines',
      { lines: spec.segments.map(([a, b]) => [new Vector3(a[0], a[1], a[2]), new Vector3(b[0], b[1], b[2])]), useVertexAlpha: false, updatable: true, instance },
      scene,
    );
    lines.color = Color3.FromHexString(spec.color);
    lines.applyFog = false;
    lines.isPickable = false;
    lines.parent = parent;
    return lines;
  };
  /** The geometries createGeometry made: a release never disposes one, the scene's teardown does (#132). */
  const sharedGeometries = new WeakSet<Geometry>();
  /** Each light's kind (setLight keeps it), its shadow generator if it casts, and the meshes that cast (#134). */
  const lightKinds = new WeakMap<Light, LightKind>();
  const generators = new Map<Light, ShadowGenerator>();
  const casters = new Set<AbstractMesh>();
  /** The shadow catchers and their size (setShadowCatcher rebuilds the plane only when it changes); setShadowCasting
   * leaves them as they are (they receive, never cast). */
  const catchers = new WeakMap<BabylonNode, string>();
  /**
   * The scene's environment (#135), one per scene: the object that places it, the spec last asked for, and the texture
   * shown. `wanted` is the source (and file) the latest load moves to, `shown` the one on screen; `load` counts the
   * loads, so a live change that lands after a newer one is dropped (neutral, hdr, neutral ends on neutral).
   */
  type Shown = { source: EnvironmentSpec['source']; hdr?: ArrayBuffer };
  type EnvironmentState = { pivot: TransformNode; spec: EnvironmentSpec; texture: HDRCubeTexture | null; hdr?: ArrayBuffer; wanted: Shown; shown: Shown; load: number };
  let environment: EnvironmentState | null = null;
  const [environmentMatrix, inverseRotation, reflectionMatrix] = [new Matrix(), new Matrix(), new Matrix()];
  /** Babylon.js's equirectangular mapping is a quarter turn about Y from Three.js's (the report, "Around the vertical"). */
  const QUARTER_TURN = Matrix.RotationY(Math.PI / 2);
  /**
   * Whether this engine prefilters an environment. The adapter reads Babylon.js's own check: envCubeTexture.pure.js
   * gates its prefiltering block on it, and HDRFiltering.prefilter() throws when it is false, so the adapter prefilters
   * exactly where Babylon.js did. The field is internal (marked `@internal` in abstractEngine.pure.d.ts) but declared,
   * so a rename breaks the typecheck.
   */
  const canPrefilter = () => engine._features.allowTexturePrefiltering === true;
  /**
   * The source as a prefiltered cube: the uploaded .hdr, or the neutral room the studio writes itself (never
   * createDefaultEnvironment, which fetches from assets.babylonjs.com: the ruling on #135). From a blob URL, as the
   * report's tests load theirs. The adapter prefilters, not the texture (prefilterOnLoad false, #188): Babylon.js's own
   * prefiltering lets a failure escape, and its texture then never calls onLoad or onError, so the load never settled.
   * So the texture's onLoadObservable now fires before the prefiltering: wait on this promise, never on that observable.
   */
  const environmentTexture = (spec: EnvironmentSpec, hdr: ArrayBuffer | undefined) =>
    new Promise<HDRCubeTexture>((resolve, reject) => {
      if (spec.source === 'hdr' && !hdr) throw new Error('the environment source is HDR, but no .hdr file was given');
      const url = URL.createObjectURL(new Blob([spec.source === 'hdr' ? hdr! : (neutralRoomHdr() as BlobPart)]));
      let revoked = false;
      const done = () => {
        if (!revoked) URL.revokeObjectURL(url);
        revoked = true;
      };
      /** Set once the texture is disposed (a Stop, or a failure below): its promise is settled, and nothing more is done. */
      let disposed = false;
      /**
       * Where it prefilters, the scene waits from here, before the texture is made, until the prefiltering ends, as
       * Babylon.js's own block made it (its token was added before the raw load). The raw load stops waiting just
       * before onLoad, so a token added only then would leave a gap where the scene reports it has loaded (#188).
       * Removed after the prefiltering, on a read error, on a Stop and when the texture cannot be made; removing it
       * twice does nothing.
       */
      const waiting = canPrefilter() ? {} : null;
      if (waiting) scene.addPendingData(waiting);
      const stopWaiting = () => {
        if (waiting) scene.removePendingData(waiting);
      };
      /**
       * Loaded: prefilter it where Babylon.js would, then resolve. A prefiltering that fails rejects and frees the
       * texture, as a read error does. Nothing throws out of this block, and after a Stop (the dispose handler already
       * rejected) it neither resolves nor disposes again. A prefiltering that throws keeps its effect until the engine is
       * disposed (HDRFiltering.prefilter() frees it only on success), as it did when Babylon.js prefiltered.
       */
      const prefilterThenResolve = async () => {
        try {
          if (disposed) return;
          if (waiting) await new HDRFiltering(engine).prefilter(texture);
          if (!disposed) resolve(texture);
        } catch (error) {
          if (disposed) return;
          reject(new Error(`could not prefilter the environment: ${error instanceof Error ? error.message : String(error)}`));
          try {
            texture.dispose();
          } catch {
            // The rejection above is the error reported.
          }
        } finally {
          stopWaiting();
        }
      };
      let texture: HDRCubeTexture;
      try {
        texture = new HDRCubeTexture(
          url, scene, 256, false, true, false, /* prefilterOnLoad */ false,
          () => (done(), void prefilterThenResolve()),
          (message) => {
            done();
            stopWaiting();
            // Reject first, then free the texture that failed (#185): a scene keeps every texture it was given, so one
            // that never loaded stays in `scene.textures` until it is disposed. The dispose handler below then rejects a
            // promise already settled, which does nothing, so the read error is the one reported. Without
            // prefilterOnLoad, Babylon.js passes its message; 'unknown error' stays as a guard.
            reject(new Error(`could not read the environment's .hdr: ${message ?? 'unknown error'}`));
            texture.dispose();
          },
        );
      } catch (error) {
        // A texture that could not be made: the scene must not wait on it forever. The promise rejects with the error.
        stopWaiting();
        done();
        throw error;
      }
      // Disposed before it loaded (a Stop) or after it failed to (above): the promise settles, as createTexture's does,
      // and a settled one ignores this.
      texture.onDisposeObservable.addOnce(() => {
        disposed = true;
        done();
        stopWaiting();
        reject(new Error('the scene was torn down while the environment loaded'));
      });
    });
  /** A texture that loaded after the scene was torn down is freed, and the load refused, as when it is disposed first. */
  const afterTeardown = (texture: HDRCubeTexture) => {
    if (!scene.isDisposed) return;
    texture.dispose();
    throw new Error('the scene was torn down while the environment loaded');
  };
  const writeEnvironment = (texture: HDRCubeTexture, spec: EnvironmentSpec) => {
    // Lights and reflects only: no skybox, the camera video is the background.
    scene.environmentTexture = texture;
    scene.environmentIntensity = spec.intensity;
  };
  /** The meshes of a node and its descendants. */
  const meshesOf = (n: BabylonNode) => [n, ...n.getDescendants(false)].filter((m): m is AbstractMesh => 'receiveShadows' in m && !catchers.has(m));
  /**
   * A light's live values written in, with the report's translations (#134): a spot's full cone is twice Three.js's
   * half-angle, its penumbra the inner cone, no exponent, the glTF falloff (Three.js's window by distance), decay 2; no
   * distance is the largest range. A casting light gets a ShadowGenerator with every caster, its camera set for mm.
   * Like Three.js, it draws the casters' back faces into the map (forceBackFacesOnly; Three.js renders the side opposite
   * to the material's, WebGLShadowMap.js, shadowSide).
   */
  const writeLight = (light: Light, spec: NormalLight) => {
    const position = new Vector3(...spec.position);
    const toward = new Vector3(...spec.target).subtract(position);
    const range = spec.distance > 0 ? spec.distance : Number.MAX_VALUE;
    if (light instanceof DirectionalLight) {
      light.position = position;
      light.direction = toward.normalize();
      light.autoUpdateExtends = false;
      // Babylon.js widens even explicit extents by shadowOrthoScale, 0.1 a side by default (directionalLight.pure.js,
      // 9.30.0): without this its camera is ±300 mm, not Three.js's ±250 mm (#169).
      light.shadowOrthoScale = 0;
      Object.assign(light, { orthoLeft: -SHADOW_EXTENT, orthoRight: SHADOW_EXTENT, orthoTop: SHADOW_EXTENT, orthoBottom: -SHADOW_EXTENT });
      light.shadowMinZ = DIRECTIONAL_SHADOW_NEAR;
      light.shadowMaxZ = directionalShadowFar(spec);
    } else if (light instanceof SpotLight) {
      light.position = position;
      light.direction = toward.normalize();
      light.angle = 2 * spec.angle * DEG;
      light.innerAngle = 2 * spec.angle * (1 - spec.penumbra) * DEG;
      light.exponent = 0;
      light.range = range;
      light.falloffType = Light.FALLOFF_GLTF;
      light.shadowMinZ = SPOT_SHADOW_NEAR;
      light.shadowMaxZ = SPOT_SHADOW_FAR;
    } else if (light instanceof PointLight) {
      light.position = position;
      light.range = range;
      light.falloffType = Light.FALLOFF_GLTF;
    }
    if (!(light instanceof DirectionalLight || light instanceof SpotLight)) return;
    let generator = generators.get(light);
    // No shadow any more, or a map of another size (a generator's size is set when it is made): the old one is freed.
    if (generator && (!spec.castShadow || generator.getShadowMap()!.getSize().width !== spec.shadowMapSize)) {
      generator.dispose();
      generators.delete(light);
      generator = undefined;
    }
    if (!spec.castShadow) return;
    if (!generator) {
      generator = new ShadowGenerator(spec.shadowMapSize, light);
      generator.forceBackFacesOnly = true;
      for (const mesh of casters) generator.addShadowCaster(mesh, false);
      generators.set(light, generator);
    }
    // Three.js adds its bias to the receiver's depth (shadowmap_pars_fragment, `shadowCoord.z += shadowBias`: negative
    // keeps a lit face out of its own shadow); Babylon.js adds its own to the caster's depth in the map
    // (shadowMapVertexMetric, `+ biasAndScaleSM.x`: positive does). Both on the depth normalised over the shadow camera's
    // near..far, linear for a directional light: the same offset, the other way.
    generator.bias = -spec.shadowBias;
    generator.normalBias = 0;
  };
  /** Each mesh's own material (createMesh): setColor colours it, and setMeshMaterial(mesh, null) gives it back (#133). */
  const ownMaterial = new WeakMap<BabylonNode, PBRMaterial>();
  // A createMaterial material is a PBRMaterial, and only those reach setMaterial; a Node Material (#138) reaches
  // setMeshMaterial only, which assigns it as any Material.
  const materialOf = (m: MaterialObject) => (assertOwned(handle, m), m.native as PBRMaterial);
  const textureOf = (t: TextureObject) => (assertOwned(handle, t), t.native as Texture);
  /** Video textures: updated in render(), since they do not follow their element's events (independentVideoSource). */
  const videoTextures = new Set<VideoTexture>();
  /** A video texture's wrap and repeat, kept for when it builds its internal texture (it sets its own then). */
  const videoSpecs = new WeakMap<Texture, TextureSpec>();
  /** A setup written into a PBRMaterial, with the report's translations ("Materials"). */
  const writeMaterial = (material: PBRMaterial, setup: MaterialSetup) => {
    const spec = normalizeMaterial(setup);
    const map = setup.map ? textureOf(setup.map) : null;
    material.albedoColor = linearRgb(...spec.color);
    material.metallic = spec.metalness;
    material.roughness = spec.roughness;
    // Unlit: Three.js's MeshBasicMaterial has no emissive, while an unlit PBRMaterial adds it (measured, #133).
    material.emissiveColor = spec.unlit ? Color3.Black() : linearRgb(...spec.emissive);
    material.emissiveIntensity = spec.emissiveIntensity;
    material.unlit = spec.unlit;
    material.albedoTexture = map;
    // Transparent, Three.js multiplies by the map's alpha; opaque, it ignores it. Babylon.js reads a map's alpha only with
    // useAlphaFromAlbedoTexture, and an image texture has hasAlpha (below), which with no transparency mode would turn
    // alpha testing on (pbrBaseMaterial.pure.js, needAlphaTesting): the mode is set per material, so a texture shared by
    // an opaque and a transparent material is right for both.
    const transparent = spec.opacity < 1;
    material.transparencyMode = transparent ? PBRMaterial.PBRMATERIAL_ALPHABLEND : PBRMaterial.PBRMATERIAL_OPAQUE;
    material.useAlphaFromAlbedoTexture = transparent;
    // front: back faces culled; back: front faces culled; double: none, and a back face lit as its own side.
    material.backFaceCulling = spec.side !== 'double';
    material.cullBackFaces = spec.side !== 'back';
    material.twoSidedLighting = spec.side === 'double';
    material.alpha = spec.opacity; // below 1, Babylon draws the mesh in its transparent pass
  };
  /** The setup each createMaterial material was last written with: its per-mesh copies are written with it (#220). */
  const setups = new WeakMap<PBRMaterial, MaterialSetup>();
  /** The createMaterial material each mesh was given (setMeshMaterial), while it draws with a copy of it or with it. */
  const sharedOf = new WeakMap<AbstractMesh, PBRMaterial>();
  /**
   * Vertex alpha (#220; docs/proposals/phase5-equivalence.md, item 4): Babylon.js reads RGB vertex colours by itself (useVertexColors, true by default), but
   * blends RGBA only with mesh.hasVertexAlpha and a material whose transparencyMode blends, and writeMaterial sets that
   * mode per material on every setMaterial. So, as on Three.js, each mesh of createMesh gets its flags from its geometry:
   * hasVertexAlpha, and PBRMATERIAL_ALPHABLEND on its own material (null otherwise: no mode, as threeLikePbr makes it, so
   * setColor's alpha below 1 still blends). A shared createMaterial material is replaced, on a mesh whose geometry has
   * colours, by a copy of its own written with the shared one's setup on every setMaterial, then ALPHABLEND, and the map's
   * alpha (useAlphaFromAlbedoTexture), when RGBA;
   * a mesh without colours keeps the shared material itself. A copy is disposed (never its textures, the texture node's)
   * when the mesh leaves the shared material, loses its colours or is released.
   */
  const copies = new Map<AbstractMesh, PBRMaterial>();
  const dropCopy = (mesh: AbstractMesh) => {
    const copy = copies.get(mesh);
    if (!copy) return;
    copies.delete(mesh);
    if (mesh.material === copy) mesh.material = sharedOf.get(mesh) ?? ownMaterial.get(mesh) ?? null;
    copy.dispose(false, false);
  };
  /** The flags of a createMesh mesh from its geometry, at createMesh, setGeometry, setMeshMaterial and setMaterial. */
  const applyVertexFlags = (mesh: AbstractMesh) => {
    const own = ownMaterial.get(mesh);
    if (!own) return; // a model's mesh is left as its loader made it
    const color = (mesh as Mesh).getVertexBuffer(VertexBuffer.ColorKind);
    const colors = !!color;
    const alpha = colors && color.getSize() === 4;
    mesh.hasVertexAlpha = alpha;
    own.transparencyMode = alpha ? PBRMaterial.PBRMATERIAL_ALPHABLEND : null;
    // Blending, Three.js multiplies a map's alpha in (#220): with RGBA vertex colours, as below opacity 1. The mesh's own
    // material has no map, as no writeMaterial reaches it; set for symmetry with its copy.
    own.useAlphaFromAlbedoTexture = alpha;
    const shared = sharedOf.get(mesh);
    if (!shared || !colors) {
      dropCopy(mesh);
      if (shared) mesh.material = shared;
      return;
    }
    let copy = copies.get(mesh);
    if (!copy) {
      copy = threeLikePbr(`${mesh.name}-material`, scene);
      copies.set(mesh, copy);
    }
    writeMaterial(copy, setups.get(shared)!);
    if (alpha) {
      // Set on the copy only, never on the shared material, which other meshes draw with as it is.
      copy.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
      copy.useAlphaFromAlbedoTexture = true;
    }
    mesh.material = copy;
  };
  const transform = (o: SceneObject) => node(o) as TransformNode;
  /** Wired to the scene or to a parent, and made invisible: an object shows when it is the first and not the second. */
  const wired = new WeakSet<BabylonNode>();
  const hidden = new WeakSet<BabylonNode>();
  const applyVisibility = (n: BabylonNode) => n.setEnabled(wired.has(n) && !hidden.has(n));
  const wire = (n: BabylonNode) => {
    wired.add(n);
    applyVisibility(n);
  };
  const scratch = { s: new Vector3(), r: new Quaternion(), t: new Vector3() };
  /** Hemispheric lights standing in for ambient ones: their ground follows their colour. */
  const ambients = new WeakSet<Light>();
  /** Each light's intensity scale (intensityScale), for setIntensity. */
  const scales = new WeakMap<Light, number>();
  /** Hemispheric lights with a parent, and their direction in the parent's space. */
  const adoptedHemis = new Map<HemisphericLight, Vector3>();
  const modelClips = new WeakMap<BabylonNode, ModelClips>();

  const handle: BabylonSceneHandle = {
    renderer: adapter,

    createGeometry(spec) {
      // Updatable: setGeometry replaces the vertex data, whose length a live param can change.
      const geometry = new Geometry(`geometry-${spec.shape}`, scene, babylonVertexData(spec), true);
      sharedGeometries.add(geometry);
      return { scene: handle, native: geometry, kind: 'geometry' };
    },
    setGeometry(g, spec) {
      // Each vertex buffer replaced through setVerticesBuffer, which rebuilds every sharing mesh's bounding info and
      // submeshes (geometry.js): culling follows the new vertices.
      const geometry = geometryOf(g);
      const data = babylonVertexData(spec);
      // setAllVerticesData writes the kinds the data has and leaves the others (mesh.vertexData.js, _applyTo): custom data
      // (#220) may have no uvs or no colours, so a kind it lacks is removed first, or the last data's would stay drawn.
      if (!data.uvs) geometry.removeVerticesData(VertexBuffer.UVKind);
      if (!data.colors) geometry.removeVerticesData(VertexBuffer.ColorKind);
      geometry.setAllVerticesData(data, true);
      for (const mesh of geometry.meshes) applyVertexFlags(mesh); // custom data may gain or lose its colours (#220)
    },
    createMesh(g) {
      const geometry = geometryOf(g);
      const mesh = new Mesh(`mesh-${geometry.id}`, scene);
      geometry.applyToMesh(mesh);
      const material = threeLikePbr(`${mesh.name}-material`, scene);
      mesh.material = material;
      ownMaterial.set(mesh, material);
      applyVertexFlags(mesh);
      return wrap(mesh);
    },
    async loadNodeMaterial(json, name) {
      // The block registration comes with this module, loaded only by graphs that use a Node Material.
      const { parseNodeMaterial } = await import('./babylon-node-material');
      if (scene.isDisposed) throw new Error('the scene was torn down while the Node Material loaded');
      const { material, blocks } = parseNodeMaterial(json, name, scene);
      return { material: { scene: handle, native: material, kind: 'material' }, blocks };
    },
    createMaterial(setup) {
      const material = threeLikePbr('material', scene);
      writeMaterial(material, setup);
      setups.set(material, setup);
      return { scene: handle, native: material, kind: 'material' };
    },
    setMaterial(m, setup) {
      const material = materialOf(m);
      writeMaterial(material, setup);
      setups.set(material, setup);
      // Its copies written again, ALPHABLEND kept where RGBA (#220).
      for (const mesh of [...copies.keys()]) if (sharedOf.get(mesh) === material) applyVertexFlags(mesh);
    },
    createTexture(source: TextureSource, spec) {
      if (source.kind === 'video') {
        // independentVideoSource: the texture leaves the element alone (autoplay, loop, muted, its listeners) and its
        // dispose() does not pause it: the video's source node owns it (videoTexture.pure.js). No mipmaps, as on
        // Three.js's VideoTexture; invertY true, as Three.js's flipY.
        const texture = new VideoTexture('video', source.element, scene, false, true, Texture.BILINEAR_SAMPLINGMODE, {
          independentVideoSource: true,
          autoPlay: false,
          autoUpdateTexture: true,
        });
        // Once the video can play, VideoTexture builds its internal texture and sets its own wrap
        // (_resizeInternalTexture): ours goes back on. Its dispose() leaves that element's resize listener when the
        // source is independent: removed here.
        videoSpecs.set(texture, spec);
        // It sets its own wrap again on each resize of its video (_resizeInternalTexture, its own resize listener): ours
        // goes back on from a listener that runs after it. Babylon.js adds its listener once the video can play, so ours
        // moves to the end then (onLoadObservable fires after), and runs after Babylon.js's on every later resize.
        const rewrap = () => applyTexture(texture, videoSpecs.get(texture) ?? spec);
        source.element.addEventListener('resize', rewrap);
        texture.onLoadObservable.add(() => {
          source.element.removeEventListener('resize', rewrap);
          source.element.addEventListener('resize', rewrap);
          rewrap();
        });
        const resize = (texture as unknown as { _resizeInternalTexture?: () => void })._resizeInternalTexture;
        texture.onDisposeObservable.add(() => {
          if (resize) source.element.removeEventListener('resize', resize);
          source.element.removeEventListener('resize', rewrap);
          videoTextures.delete(texture);
        });
        applyTexture(texture, spec);
        videoTextures.add(texture);
        return Promise.resolve({ scene: handle, native: texture as Texture, kind: 'texture' as const });
      }
      // An image by its URL (a canvas as a data URL): Babylon.js loads it again, from the browser's cache. Mipmaps and
      // trilinear filtering, as on Three.js; invertY (Babylon's default), the same way up as Three.js's flipY (the report).
      const element = source.element;
      const url = 'toDataURL' in element ? element.toDataURL() : element.src;
      return new Promise<TextureObject>((resolve, reject) => {
        // useSRGBBuffer: decoded to linear by the GPU before filtering, as Three.js's SRGBColorSpace texture is (an
        // SRGB8_ALPHA8 upload); filtered as sRGB values, a minified texture differed by up to 27 levels (measured, #133).
        let texture: Texture | undefined;
        const options = {
          noMipmap: false,
          invertY: true,
          samplingMode: Texture.TRILINEAR_SAMPLINGMODE,
          useSRGBBuffer: true,
          onLoad: () => {
            const loaded = texture!;
            applyTexture(loaded, spec);
            // Its alpha is read by a transparent material only (writeMaterial sets each material's transparency mode).
            loaded.hasAlpha = true;
            resolve({ scene: handle, native: loaded, kind: 'texture' });
          },
          onError: (message?: string) => {
            reject(new Error(`could not make a texture of ${url.slice(0, 80)}: ${message ?? 'unknown error'}`));
            // A texture that failed to load stays in scene.textures until disposed (#185). Not assigned yet when the
            // engine throws at once: caught below. (Babylon.js also calls this at once, without throwing, where there is
            // no HTMLImageElement: never in a browser.)
            texture?.dispose();
          },
        };
        // The constructor calls onError and then rethrows (texture.pure.js), so it never returns for a texture that
        // fails at once, and the half-built texture is already in scene.textures: caught as the scene adds it (the first
        // texture the scene adds is this one: its own constructor adds it before anything else).
        let made: Texture | undefined;
        const added = scene.onNewTextureAddedObservable.addOnce((t) => (made = t as Texture));
        try {
          texture = new Texture(url, scene, options);
        } catch (err) {
          made?.dispose();
          // onError has already rejected with the real error, and this does nothing; a throw that did not go through it
          // still rejects, as it did before.
          reject(err);
          return;
        } finally {
          scene.onNewTextureAddedObservable.remove(added);
        }
        // Disposed before it loaded (the scene torn down by a Stop): dispose() clears the load callbacks, so the
        // promise would never settle and the node's init would wait forever. A settled promise ignores this.
        texture.onDisposeObservable.addOnce(() => reject(new Error('the scene was torn down while the texture loaded')));
      });
    },
    setTexture(t, spec) {
      const texture = textureOf(t);
      if (videoSpecs.has(texture)) videoSpecs.set(texture, spec);
      applyTexture(texture, spec);
    },
    setMeshMaterial(o, m) {
      const mesh = node(o) as AbstractMesh;
      const material = m ? materialOf(m) : null;
      dropCopy(mesh); // a copy is of the material the mesh leaves
      // Only a createMaterial material has a setup to copy; a Node Material (#138) is assigned as it is.
      if (material && setups.has(material)) sharedOf.set(mesh, material);
      else sharedOf.delete(mesh);
      mesh.material = material ?? ownMaterial.get(mesh) ?? mesh.material;
      applyVertexFlags(mesh);
    },
    async loadModel(spec: ModelSpec) {
      // Registers the glTF 2.0 loader; loaded on demand, so graphs without glTF models do not download it.
      await import('@babylonjs/loaders/glTF/2.0/index.js');
      // Bytes always go to the GLB parser: a JSON .gltf is passed as a data: string instead.
      const source = spec.binary ? new Uint8Array(spec.data) : `data:${new TextDecoder().decode(spec.data)}`;
      const container = await LoadAssetContainerAsync(source, scene, {
        pluginExtension: spec.binary ? '.glb' : '.gltf',
        rootUrl: spec.url.slice(0, spec.url.lastIndexOf('/') + 1),
        // Nothing starts on its own: playAnimation() starts a clip, as on Three.js.
        // transparencyAsCoverage: the loader then turns specular and radiance over alpha off on each material
        // (pbrMaterialLoadingAdapter.js), as on the adapter's primitives: on Three.js a highlight does not make a
        // half-transparent material more opaque (#153; by default alpha went from 128 to 168 at a highlight). Only
        // blended materials read those flags. An OpenPBR material (KHR_materials_openpbr, or useOpenPBR) ignores the
        // option (openpbrMaterialLoadingAdapter.js): such a model would still grow more opaque under a highlight.
        pluginOptions: {
          gltf: {
            animationStartMode: 0 /* GLTFLoaderAnimationStartMode.NONE */,
            transparencyAsCoverage: true,
          },
        },
      });
      for (const material of container.materials) {
        blendLikeThree(material);
        if ('maxSimultaneousLights' in material) (material as PBRMaterial).maxSimultaneousLights = MAX_LIGHTS;
      }
      container.addAllToScene();
      // The scene is right-handed, so the loader adds no handedness conversion: only glTF's Y-up remains.
      const upright = new TransformNode('gltf-upright', scene);
      Matrix.FromArray(Array.from(Y_UP_TO_Z_UP)).decompose(upright.scaling, (upright.rotationQuaternion = new Quaternion()), upright.position);
      for (const root of container.rootNodes) root.parent = upright;
      const model = new TransformNode('gltf', scene);
      upright.parent = model;
      if (container.animationGroups.length) {
        const clips: ModelClips = { names: gltfClipNames(spec), groups: container.animationGroups, current: null, restoreBindPose: bindPoseOf(container.animationGroups) };
        modelClips.set(model, clips);
        for (const group of clips.groups) {
          // A one-shot clip reached its end. The adapter's own stops skip this.
          group.onAnimationGroupEndObservable.add(() => {
            if (clips.current?.group === group) clips.current.state = 'ended';
          });
        }
      }
      return wrap(model);
    },
    createGroup: () => wrap(new TransformNode('group', scene)),
    createLines(spec) {
      const root = new TransformNode('lines', scene);
      linesObjects.set(root, buildLines(root, spec));
      return wrap(root);
    },
    setLines(o, spec) {
      const root = node(o);
      const current = linesObjects.get(root);
      // Not a lines object: left as it is (a no-op, never a throw).
      if (!current || !(root instanceof TransformNode)) return;
      if (current.getTotalVertices() === spec.segments.length * 2) {
        // Same count: updated in place through instance.
        buildLines(root, spec, current);
      } else {
        // instance drops the segments beyond the original count: a new mesh draws a different count, the node stays.
        linesObjects.set(root, buildLines(root, spec));
        current.dispose(false, true);
      }
    },
    bounds(o) {
      const root = node(o);
      // World matrices from the top down, forced: a setMatrix since the last render is seen (a child reads its parent's
      // matrix without forcing it).
      const ancestors: TransformNode[] = [];
      for (let p = root.parent; p; p = p.parent) if (p instanceof TransformNode) ancestors.unshift(p);
      for (const a of ancestors) a.computeWorldMatrix(true);
      const nodes = [root, ...root.getDescendants(false)];
      const meshes: MeshBox[] = [];
      for (const n of nodes) {
        if (n instanceof TransformNode) n.computeWorldMatrix(true);
        // Lines (a LinesMesh under a lines node) are left out; so is anything that is not a mesh or has no vertices.
        if (n instanceof LinesMesh || typeof (n as AbstractMesh).getBoundingInfo !== 'function') continue;
        const mesh = n as AbstractMesh;
        if (mesh.getTotalVertices() === 0) continue;
        // A skinned mesh in its bind pose, position morph targets at full weight, as on Three.js; else the mesh's own box.
        const raw = rawLocalBox(mesh);
        const world = Array.from(mesh.getWorldMatrix().m);
        if (raw) {
          meshes.push({ min: [...raw.min], max: [...raw.max], world });
          continue;
        }
        const { minimum, maximum } = mesh.getBoundingInfo();
        meshes.push({ min: [minimum.x, minimum.y, minimum.z], max: [maximum.x, maximum.y, maximum.z], world });
      }
      // A root object has no parent: its frame is the world.
      const parent = root.parent instanceof TransformNode ? Array.from(root.parent.getWorldMatrix().m) : null;
      return boxInFrame(parent, meshes);
    },
    // Detached and disposed with its descendants, their materials and textures: the same as Three.js's release.
    release: (o) => {
      const n = node(o);
      n.parent = null;
      // A mesh of a createGeometry geometry, or one under the released node, leaves it first (#132): Mesh.dispose
      // would release it with shouldDispose, which disposes the geometry with its last mesh (geometry.js,
      // releaseForMesh), and a geometry node keeps building on it. The scene's teardown frees it.
      // A released light's generator goes with it; a released caster leaves every generator (#134).
      for (const m of [n, ...n.getDescendants(false)]) {
        // The environment leaves the scene with its node (#135).
        if (environment && m === environment.pivot) {
          environment.texture?.dispose();
          scene.environmentTexture = null;
          environment = null;
        }
        if (m instanceof Light) {
          generators.get(m)?.dispose();
          generators.delete(m);
        }
        if (casters.delete(m as AbstractMesh)) for (const generator of generators.values()) generator.removeShadowCaster(m as AbstractMesh, false);
        const geometry = (m as Mesh).geometry;
        if (geometry && sharedGeometries.has(geometry)) geometry.releaseForMesh(m as Mesh, false);
        // A mesh with a shared material (#133) goes with its own: dispose(false, true) would dispose the shared one and
        // its map, which other meshes still draw with. The scene's teardown frees them.
        // Its copy (#220) is disposed here, without the shared map.
        dropCopy(m as AbstractMesh);
        sharedOf.delete(m as AbstractMesh);
        const own = ownMaterial.get(m);
        if (own) (m as AbstractMesh).material = own;
      }
      n.dispose(false, true);
    },
    createLight(given: LightSpec) {
      const spec = normalizeLight(given);
      let light: Light;
      switch (spec.kind) {
        case 'point':
          light = new PointLight('point', Vector3.Zero(), scene);
          break;
        case 'spot':
          light = new SpotLight('spot', Vector3.Zero(), new Vector3(0, 0, -1), Math.PI / 3, 0, scene);
          break;
        case 'hemisphere':
        case 'ambient':
          light = new HemisphericLight(spec.kind, new Vector3(0, 0, 1), scene);
          break;
        default:
          light = new DirectionalLight('directional', new Vector3(0, 0, -1), scene);
      }
      lightKinds.set(light, spec.kind);
      writeLight(light, spec);
      light.diffuse = linearHex(spec.color);
      light.specular = light.diffuse.clone();
      scales.set(light, intensityScale(spec.kind));
      light.intensity = spec.intensity * intensityScale(spec.kind);
      if (light instanceof HemisphericLight) {
        // Three.js's HemisphereLight and AmbientLight have no specular term; PBRMaterial adds one for a hemispheric light.
        light.specular = Color3.Black();
        // Babylon has no ambient light: a hemisphere with equal sky / ground colour is equivalent.
        light.groundColor = spec.kind === 'ambient' ? light.diffuse.clone() : linearHex(HEMISPHERE_GROUND);
        if (spec.kind === 'ambient') ambients.add(light);
      }
      return wrap(light);
    },
    setLight(o, given) {
      const light = node(o) as Light;
      writeLight(light, normalizeLight({ ...given, kind: lightKinds.get(light) ?? given.kind }));
    },
    setShadowCasting(o, cast, receive) {
      for (const mesh of meshesOf(node(o))) {
        mesh.receiveShadows = receive;
        if (cast && !casters.has(mesh)) {
          casters.add(mesh);
          for (const generator of generators.values()) generator.addShadowCaster(mesh, false);
        } else if (!cast && casters.delete(mesh)) {
          for (const generator of generators.values()) generator.removeShadowCaster(mesh, false);
        }
      }
    },
    createShadowCatcher(given) {
      const spec = normalizeShadowCatcher(given);
      const mesh = new Mesh('shadow-catcher', scene);
      babylonVertexData({ shape: 'plane', width: spec.width, depth: spec.depth }).applyToMesh(mesh, true);
      // The report's translation: BackgroundMaterial with shadowOnly draws only the shadows, once its primaryColor is
      // black (a grey shadow otherwise); alpha is how dark a full one is. Blended as Three.js does (#155).
      const material = new BackgroundMaterial('shadow-catcher', scene);
      material.shadowOnly = true;
      material.primaryColor = Color3.Black();
      material.alpha = spec.opacity;
      material.maxSimultaneousLights = MAX_LIGHTS;
      blendLikeThree(material);
      mesh.material = material;
      mesh.receiveShadows = true;
      // Never fogged (#219): BackgroundMaterial keeps Babylon.js's own fog, and BindFogParameters skips this mesh.
      mesh.applyFog = false;
      catchers.set(mesh, catcherSize(spec));
      return wrap(mesh);
    },
    async createEnvironment(given, hdr) {
      if (environment) throw new Error(ONE_ENVIRONMENT);
      const spec = normalizeEnvironment(given);
      const pivot = new TransformNode('environment', scene);
      const shown: Shown = { source: spec.source, hdr: spec.source === 'hdr' ? hdr : undefined };
      const state: EnvironmentState = { pivot, spec, texture: null, hdr, wanted: shown, shown, load: 0 };
      environment = state; // claimed before the await: a second one made meanwhile is refused too
      let texture: HDRCubeTexture;
      try {
        texture = await environmentTexture(spec, hdr);
        afterTeardown(texture);
      } catch (err) {
        if (environment === state) environment = null;
        if (!scene.isDisposed) pivot.dispose(); // nothing is left in the scene by a load that failed
        throw err;
      }
      state.texture = texture;
      if (environment === state) writeEnvironment(texture, state.spec);
      return wrap(pivot);
    },
    async setEnvironment(o, given, hdr) {
      const pivot = node(o);
      const state = environment;
      if (!state || state.pivot !== pivot) return;
      const spec = normalizeEnvironment(given);
      const bytes = hdr ?? state.hdr;
      state.spec = spec;
      state.hdr = bytes;
      const want: Shown = { source: spec.source, hdr: spec.source === 'hdr' ? bytes : undefined };
      if (want.source !== state.wanted.source || want.hdr !== state.wanted.hdr) {
        const load = ++state.load;
        state.wanted = want;
        let texture: HDRCubeTexture;
        try {
          texture = await environmentTexture(spec, bytes);
          afterTeardown(texture);
        } catch (err) {
          if (environment === state && state.load === load) state.wanted = state.shown; // still showing the old one
          // The rest of this call (its intensity, its rotation) still applies to the texture shown: with Source on HDR and
          // no file, an Intensity edit would otherwise do nothing.
          if (environment === state && state.texture && !scene.isDisposed) writeEnvironment(state.texture, state.spec);
          throw err;
        }
        // Removed meanwhile, or a newer change is loading: this one is dropped.
        if (environment !== state || state.load !== load) {
          texture.dispose();
          return;
        }
        state.texture?.dispose();
        state.texture = texture;
        state.shown = want;
      }
      if (state.texture) writeEnvironment(state.texture, state.spec);
    },
    setFog(given) {
      if (!given) {
        scene.fogMode = Scene.FOGMODE_NONE;
        return;
      }
      const { spec } = normalizeFog(given);
      // Setting fogMode marks the materials dirty only when it changes; the rest are uniforms. The colour in sRGB, as
      // given: PBR binds it decoded to linear itself (BindFogParameters(…, true)), and the plugin encodes it again.
      scene.fogMode = spec.mode === 'exp2' ? Scene.FOGMODE_EXP2 : Scene.FOGMODE_LINEAR;
      scene.fogColor = Color3.FromHexString(spec.color);
      scene.fogStart = spec.start;
      scene.fogEnd = spec.end;
      scene.fogDensity = spec.density;
    },
    setShadowCatcher(o, given) {
      const spec = normalizeShadowCatcher(given);
      const mesh = node(o) as Mesh;
      if (catchers.get(mesh) !== catcherSize(spec)) {
        babylonVertexData({ shape: 'plane', width: spec.width, depth: spec.depth }).applyToMesh(mesh, true);
        catchers.set(mesh, catcherSize(spec));
      }
      (mesh.material as BackgroundMaterial).alpha = spec.opacity;
    },
    addChild(parent, child) {
      const c = node(child);
      c.parent = node(parent);
      wire(c);
      // HemisphericLight ignores its parent's transform (identity world matrix),
      // so its direction is re-oriented from the parent each frame in render().
      if (c instanceof HemisphericLight) adoptedHemis.set(c, c.direction.clone());
    },
    addRoot: (o) => wire(node(o)),

    setPosition: (o, x, y, z) => void transform(o).position.set(x, y, z),
    setMatrix(o, m) {
      const n = transform(o);
      Matrix.FromArray(Array.from(m)).decompose(scratch.s, scratch.r, scratch.t);
      n.scaling.copyFrom(scratch.s);
      n.rotationQuaternion = (n.rotationQuaternion ?? new Quaternion()).copyFrom(scratch.r);
      n.position.copyFrom(scratch.t);
    },
    setVisible(o, v) {
      const n = node(o);
      if (v) hidden.delete(n);
      else hidden.add(n);
      applyVisibility(n);
    },
    setColor(o, [r, g, b, a]) {
      const n = node(o);
      // sRGB values, as the params' hex colours are: converted to linear, as Three.js does.
      if (n instanceof Light) {
        n.diffuse = linearRgb(r, g, b);
        // A hemispheric light keeps its black specular; a directional light's follows its colour.
        if (!(n instanceof HemisphericLight)) n.specular = n.diffuse.clone();
        // An ambient light has one colour (sky = ground); a hemisphere keeps its fixed ground.
        if (ambients.has(n)) (n as HemisphericLight).groundColor = n.diffuse.clone();
        return;
      }
      // A mesh's own material, even while it draws with a shared one (#133).
      const material = ownMaterial.get(n) ?? (n as AbstractMesh).material;
      if (!(material instanceof PBRMaterial)) return;
      material.albedoColor = linearRgb(r, g, b);
      material.alpha = a; // below 1, Babylon draws the mesh in its transparent pass
    },
    setIntensity(o, i) {
      const light = node(o) as Light;
      // Every light comes from createLight, which records its scale: the fallback is never reached.
      light.intensity = normalizeIntensity(i) * (scales.get(light) ?? 1);
    },

    animations: (o) => [...(modelClips.get(node(o))?.names ?? [])],
    playAnimation(o, clip, { loop = true, speed = 1 }: AnimationOptions = {}) {
      const model = modelClips.get(node(o));
      const index = model?.names.indexOf(clip) ?? -1;
      if (!model || index < 0) throw new Error(`this model has no clip "${clip}" (clips: ${model?.names.join(', ') || 'none'})`);
      checkAnimationSpeed(speed);
      const { current } = model;
      if (current?.name === clip && current.state === 'running') {
        const { group } = current;
        if (group.loopAnimation && !loop) {
          // Past its first cycle, a group that stops looping would count as past its end: start it over at the same frame.
          const frame = group.getCurrentFrame();
          group.stop(true);
          group.start(false, speed, group.from, group.to);
          group.goToFrame(frame);
          return;
        }
        group.loopAnimation = loop;
        group.speedRatio = speed;
        if (!group.isPlaying) group.play(loop);
        return;
      }
      if (current) {
        current.group.stop(true);
        model.restoreBindPose();
      }
      const group = model.groups[index];
      // A clip with no length shows its pose and is over at once.
      const hasLength = group.to > group.from;
      model.current = { name: clip, group, state: hasLength ? 'running' : 'ended' };
      group.start(loop && hasLength, speed, group.from, group.to);
    },
    pauseAnimation(o) {
      const current = modelClips.get(node(o))?.current;
      if (current?.state === 'running') current.group.pause();
    },
    stopAnimation(o) {
      const current = modelClips.get(node(o))?.current;
      if (!current) return;
      // A stopped group would leave the node where it is: this one holds the first frame, paused.
      const { group } = current;
      group.stop(true);
      group.start(false, 1, group.from, group.to);
      group.pause();
      group.goToFrame(group.from);
      current.state = 'stopped';
    },
    animationState(o) {
      const current = modelClips.get(node(o))?.current;
      if (!current) return null;
      const { group, name, state } = current;
      // No length, as a group with no channels, which keeps its unset range: from is above to.
      const atStart = state === 'stopped' || group.to <= group.from;
      const time = atStart ? 0 : ((state === 'ended' ? group.to : group.getCurrentFrame()) - group.from) * secondsPerFrame(group);
      return { clip: name, time, playing: state === 'running' && Boolean(group.isPlaying) };
    },

    render(projection) {
      if (projection) camera.freezeProjectionMatrix(Matrix.FromArray(Array.from(projection)));
      if (environment?.texture) {
        // Under an anchor it turns with the anchor's world matrix (#135); at the root, in camera space. Babylon's
        // matrix arrays are laid out as Three.js's column-major ones, so FromArray gives the same rotation R; the
        // shader samples reflectionMatrix · n, for the irradiance and the reflections alike (pbrBlockReflection),
        // with R's inverse (its transpose) first, then the quarter turn.
        const parent = environment.pivot.parent;
        Matrix.FromArrayToRef(environmentRotation(environment.spec.rotation, parent ? parent.computeWorldMatrix(true).m : null), 0, environmentMatrix);
        environmentMatrix.transposeToRef(inverseRotation);
        inverseRotation.multiplyToRef(QUARTER_TURN, reflectionMatrix);
        environment.texture.setReflectionTextureMatrix(reflectionMatrix);
      }
      for (const [hemi, localDirection] of adoptedHemis) {
        const parent = hemi.parent as TransformNode | null;
        if (parent) Vector3.TransformNormalToRef(localDirection, parent.computeWorldMatrix(true), hemi.direction);
      }
      for (const texture of videoTextures) texture.update();
      // The draw calls of this render (#137), read as a difference: the engine's counter only adds up
      // (abstractEngine.pure.js, _reportDrawCall), and only a SceneInstrumentation resets it (fetchNewFrame, before the
      // scene's animations). Reading never resets it, so a script's own instrumentation counts as it would alone; if it
      // reset the counter during this render, what it counted since is this render's.
      const drawCalls = engine._drawCalls;
      const before = drawCalls?.current ?? 0;
      scene.render();
      const after = drawCalls?.current ?? 0;
      // The active meshes' indices, which the scene itself starts again at each render: triangles, for triangle lists.
      shared.last = { drawCalls: after >= before ? after - before : after, triangles: Math.floor(scene.getActiveIndices() / 3) };
    },
  };

  if (defaultLights) {
    // The Three.js adapter's default lights.
    handle.addRoot(handle.createLight({ kind: 'hemisphere', color: '#ffffff', intensity: 2.5 }));
    handle.addRoot(handle.createLight({ kind: 'directional', color: '#ffffff', intensity: 1.5 }));
  }
  return handle;
}
