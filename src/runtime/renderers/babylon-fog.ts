/**
 * scene.fog on Babylon.js (#219): a material plugin that makes a PBR material's fog follow Three.js's formula, so one
 * FogSpec gives one picture on both engines. Moved from #215's experiment in the conformance harness (its copy removed
 * by #219), with the same key, replacement and mix.
 *
 * The approach: mix after the image processing, with Babylon.js's own mix removed by a regex key. Babylon.js's FOG
 * define stays on, so its fog varying (vFogDistance, the view-space position: fogVertex.js) and uniforms (vFogInfos,
 * vFogColor: fogFragmentDeclaration.js) stay declared and bound. Without fog (FOGMODE_NONE), FOG is not defined and the
 * compiled shader has neither mix: a scene with no fog renders as before.
 *
 * What it depends on, in @babylonjs/core 9.30.0 (checked by tests/unit/conformance/fog.test.ts):
 * - the fog include, `#ifdef PBR` / `fog=toLinearSpace(fog);` then `color.rgb=mix(vFogColor,color.rgb,fog);`
 *   (Shaders/ShadersInclude/fogFragment.js:4–10), which PBR includes as `#include<fogFragment>(color,finalColor)`
 *   (Shaders/pbr.fragment.js:623): the expanded line, `finalColor.rgb=mix(vFogColor,finalColor.rgb,fog);`, is what the
 *   `!` key matches. The replacement keeps the mix for FOGMODE_EXP only, which Three.js does not have;
 * - CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR comes after pbrBlockImageProcessing (tone mapping, then the encode)
 *   (Shaders/pbr.fragment.js:624–625), as Three.js mixes its fog after tonemapping and colorspace (meshphysical.glsl.js);
 * - a plugin's code runs as the effect's processCodeAfterIncludes, so the key sees the expanded include
 *   (Materials/PBR/pbrBaseMaterial.pure.js:1194, Engines/Processors/shaderProcessor.js:33–34, :46–47);
 * - PBR binds the fog with linearSpace true (pbrBaseMaterial.pure.js:1763, Materials/materialHelper.functions.js:39–48):
 *   scene.fogColor is given in sRGB, bound decoded to linear, and the mix encodes it again with the same curve;
 *   BindFogParameters skips a mesh whose applyFog is false (materialHelper.functions.js:40);
 * - BackgroundMaterial (the shadow catcher) has no processCodeAfterIncludes and keeps Babylon.js's own fog
 *   (Materials/Background/backgroundMaterial.pure.js:778, Shaders/background.fragment.js:216): the adapter sets its
 *   mesh's applyFog to false instead;
 * - RegisterMaterialPlugin registers by name: called again with the same name it replaces the factory and adds no
 *   second one (Materials/materialPluginManager.pure.js:390–405). When the last engine is disposed, Babylon.js
 *   unregisters every plugin (EngineStore.OnEnginesDisposedObservable → UnregisterAllMaterialPlugins, :379–381,
 *   :425–430), so every adapter registers it again;
 * - a factory runs on each material's Created event, after material._scene is set (Materials/material.pure.js:743–757):
 *   it can read material.getScene();
 * - setting scene.fogMode marks every material dirty (a recompile); start, end, density and colour are uniforms
 *   (scene.pure.js:490–496).
 *
 * OpenPBRMaterial (glTF's KHR_materials_openpbr) is reached too, by its class name: a PushMaterial, not a PBRBaseMaterial,
 * whose shader has the same three lines (Shaders/openpbr.fragment.js:290–292), which passes the plugins' code as
 * processCodeAfterIncludes and binds the fog with linearSpace true (Materials/PBR/openpbrMaterial.pure.js:2696). It does
 * not define PBR, so its own fog factor is not decoded: that changes only the mix kept for FOGMODE_EXP.
 *
 * Not reached: any other material (Node Material: its graph decides), and any material of a scene the adapter did not
 * make (a user's own Babylon.js code, another engine's scene).
 */
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase';
import { RegisterMaterialPlugin } from '@babylonjs/core/Materials/materialPluginManager';
import { PBRBaseMaterial } from '@babylonjs/core/Materials/PBR/pbrBaseMaterial';
import type { Material } from '@babylonjs/core/Materials/material';
import type { Scene } from '@babylonjs/core/scene';

export const STUDIO_FOG_PLUGIN = 'StudioFog';

/** The regex key: Babylon.js's fog mix, as the include expands it (any colour variable). */
export const STUDIO_FOG_MIX_KEY = '!(\\w+)\\.rgb=mix\\(vFogColor,\\1\\.rgb,fog\\);';

/** What the key's match becomes: Babylon.js's own mix for FOGMODE_EXP only. */
const KEEP_EXP_ONLY = '/* StudioFog: mixed after the image processing */ if (FOGMODE_EXP==vFogInfos.x) {$1.rgb=mix(vFogColor,$1.rgb,fog);}';

/** Three.js's amount on the view depth (fog_fragment.glsl.js), mixed in sRGB with the fog colour encoded again. */
const STUDIO_FOG_MIX = `#ifdef FOG
{
float studioFogDepth=-vFogDistance.z;
float studioFogAmount=0.0;
if (FOGMODE_LINEAR==vFogInfos.x) studioFogAmount=smoothstep(vFogInfos.y,vFogInfos.z,studioFogDepth);
else if (FOGMODE_EXP2==vFogInfos.x) studioFogAmount=1.0-exp(-vFogInfos.w*vFogInfos.w*studioFogDepth*studioFogDepth);
vec3 studioFogColor=toGammaSpace(vFogColor);
#ifdef PREMULTIPLYALPHA
studioFogColor*=finalColor.a;
#endif
if (FOGMODE_EXP!=vFogInfos.x) finalColor.rgb=mix(finalColor.rgb,studioFogColor,studioFogAmount);
}
#endif
`;

export class StudioFogPlugin extends MaterialPluginBase {
  constructor(material: Material) {
    super(material, STUDIO_FOG_PLUGIN, 200, undefined, true, true);
  }

  override getClassName(): string {
    return 'StudioFogPlugin';
  }

  override getCustomCode(shaderType: string): { [pointName: string]: string } | null {
    if (shaderType !== 'fragment') return null;
    return { [STUDIO_FOG_MIX_KEY]: KEEP_EXP_ONLY, CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: STUDIO_FOG_MIX };
  }
}

/** The scenes whose fog is translated: the adapter's own, held weakly (a disposed scene's materials are gone). */
const TRANSLATED = new WeakSet<Scene>();

/** Marks a scene the adapter made, before anything is made in it: its PBR materials get the plugin. */
export function translateFog(scene: Scene): void {
  TRANSLATED.add(scene);
}

/**
 * The materials the plugin translates: PBR, and OpenPBR (glTF's KHR_materials_openpbr), a PushMaterial with the same
 * fog include, image processing and hook. OpenPBR by class name: importing its class would put it in the adapter's bundle.
 */
const translatable = (material: Material): boolean => material instanceof PBRBaseMaterial || material.getClassName() === 'OpenPBRMaterial';

const factory = (material: Material): StudioFogPlugin | null =>
  translatable(material) && TRANSLATED.has(material.getScene()) ? new StudioFogPlugin(material) : null;

/**
 * Registers the plugin for every material created from now on; the factory attaches it only to a PBR material of a
 * translated scene. Called by every createBabylonAdapter(), before it makes a scene: a second call replaces the factory
 * with the same one, and after Babylon.js dropped every plugin (the last engine disposed) it registers it again. Never
 * unregistered here: another live adapter may still need it.
 */
export function registerStudioFog(): void {
  RegisterMaterialPlugin(STUDIO_FOG_PLUGIN, factory);
}
