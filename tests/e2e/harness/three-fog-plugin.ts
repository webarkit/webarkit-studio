/**
 * #215 (Phase 5, for #219's scene.fog): an experiment, in the test harness only. A Babylon.js material plugin that makes
 * a PBRMaterial's fog follow Three.js's formula, so one set of fog params gives one picture on both engines.
 *
 * The approach: mix after the image processing, with Babylon.js's own mix removed by a regex key. Babylon.js's FOG
 * define stays on, so its fog varying (vFogDistance, the view-space position: fogVertex.js) and uniforms (vFogInfos,
 * vFogColor: fogFragmentDeclaration.js) stay declared and bound. Two keys:
 * - a `!` regex key that replaces Babylon.js's own mix (fogFragment.js:9, `color.rgb=mix(vFogColor,color.rgb,fog);`,
 *   included by pbr.fragment.js:623 as `#include<fogFragment>(color,finalColor)`). Plugin code runs as the effect's
 *   processCodeAfterIncludes (pbrBaseMaterial.pure.js:1194, shaderProcessor.js:33), so the key sees the expanded line,
 *   `finalColor.rgb=mix(vFogColor,finalColor.rgb,fog);`. The replacement keeps the mix for FOGMODE_EXP only, which
 *   Three.js does not have.
 * - CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR (pbr.fragment.js:625), after the image processing (tone mapping, then the sRGB
 *   encode) as in Three.js (meshphysical.glsl.js: tonemapping, colorspace, then fog): Three.js's amount on the view
 *   depth (fog_fragment.glsl.js: smoothstep(near, far, depth) for linear, 1 − exp(−ρ²d²) for exp2), mixed in sRGB with
 *   the fog colour, which BindFogParameters(…, true) bound decoded to linear (materialHelper.functions.js:39-46) and the
 *   plugin encodes again with the same curve.
 */
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase';
import { RegisterMaterialPlugin } from '@babylonjs/core/Materials/materialPluginManager';
import { PBRBaseMaterial } from '@babylonjs/core/Materials/PBR/pbrBaseMaterial';
import type { Material } from '@babylonjs/core/Materials/material';

export const THREE_FOG_PLUGIN = 'ThreeFog';

/** The regex key: Babylon.js's fog mix, as the include expands it (any colour variable). */
export const THREE_FOG_MIX_KEY = '!(\\w+)\\.rgb=mix\\(vFogColor,\\1\\.rgb,fog\\);';

/** What the key's match becomes: Babylon.js's own mix for FOGMODE_EXP only. */
const KEEP_EXP_ONLY = '/* ThreeFog: mixed after the image processing */ if (FOGMODE_EXP==vFogInfos.x) {$1.rgb=mix(vFogColor,$1.rgb,fog);}';

const THREE_FOG_MIX = `#ifdef FOG
{
float threeFogDepth=-vFogDistance.z;
float threeFogAmount=0.0;
if (FOGMODE_LINEAR==vFogInfos.x) threeFogAmount=smoothstep(vFogInfos.y,vFogInfos.z,threeFogDepth);
else if (FOGMODE_EXP2==vFogInfos.x) threeFogAmount=1.0-exp(-vFogInfos.w*vFogInfos.w*threeFogDepth*threeFogDepth);
vec3 threeFogColor=toGammaSpace(vFogColor);
#ifdef PREMULTIPLYALPHA
threeFogColor*=finalColor.a;
#endif
if (FOGMODE_EXP!=vFogInfos.x) finalColor.rgb=mix(finalColor.rgb,threeFogColor,threeFogAmount);
}
#endif
`;

export class ThreeFogPlugin extends MaterialPluginBase {
  constructor(material: Material) {
    super(material, THREE_FOG_PLUGIN, 200, undefined, true, true);
  }

  override getClassName(): string {
    return 'ThreeFogPlugin';
  }

  override getCustomCode(shaderType: string): { [pointName: string]: string } | null {
    if (shaderType !== 'fragment') return null;
    return { [THREE_FOG_MIX_KEY]: KEEP_EXP_ONLY, CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: THREE_FOG_MIX };
  }
}

/**
 * Registers the plugin for every PBR material created from now on (RegisterMaterialPlugin: a factory called on each
 * material's Created event), the adapter's and the glTF loader's included. Nothing attaches it per material, so a
 * material it reaches is one the global registration reached.
 */
export function registerThreeFog(): void {
  RegisterMaterialPlugin(THREE_FOG_PLUGIN, (material) => (material instanceof PBRBaseMaterial ? new ThreeFogPlugin(material) : null));
}
