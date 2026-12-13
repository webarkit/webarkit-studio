/**
 * Renderer conformance, fog (#129, Phase 5): the formulas each engine's shaders use at these versions, read from
 * the packages' shader sources (so an engine update that changes them fails here), and what they give for the
 * same parameters: at the centre of the view, and off-axis with the studio's AR projection, where Three.js's view
 * depth and Babylon.js's radial distance part. The browser check is tests/e2e/conformance.spec.ts ("fog").
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { ShaderStore } from '@babylonjs/core/Engines/shaderStore';
import '@babylonjs/core/Shaders/ShadersInclude/fogFragment';
import { threeFog, babylonFog, radialOverDepth, srgbDecode, srgbEncode, threePixel, babylonPbrPixel } from './fog-model';
import { STUDIO_FOG_MIX_KEY } from '../../../src/runtime/renderers/babylon-fog';

const read = (path: string) => readFileSync(path, 'utf8');
const THREE_FOG = 'node_modules/three/src/renderers/shaders/ShaderChunk/fog_fragment.glsl.js';
const THREE_FOG_VERTEX = 'node_modules/three/src/renderers/shaders/ShaderChunk/fog_vertex.glsl.js';
const THREE_PHYSICAL = 'node_modules/three/src/renderers/shaders/ShaderLib/meshphysical.glsl.js';
const BABYLON_FOG = 'node_modules/@babylonjs/core/Shaders/ShadersInclude/fogFragmentDeclaration.js';
const BABYLON_PBR = 'node_modules/@babylonjs/core/Shaders/pbr.fragment.js';
const BABYLON_FOG_FRAGMENT = 'node_modules/@babylonjs/core/Shaders/ShadersInclude/fogFragment.js';
const BABYLON_HELPERS = 'node_modules/@babylonjs/core/Shaders/ShadersInclude/helperFunctions.js';
const BABYLON_MATERIAL_HELPER = 'node_modules/@babylonjs/core/Materials/materialHelper.functions.js';
const BABYLON_PBR_MATERIAL = 'node_modules/@babylonjs/core/Materials/PBR/pbrBaseMaterial.pure.js';
const BABYLON_OPENPBR = 'node_modules/@babylonjs/core/Shaders/openpbr.fragment.js';
const BABYLON_OPENPBR_MATERIAL = 'node_modules/@babylonjs/core/Materials/PBR/openpbrMaterial.pure.js';
const BABYLON_COLOR ='node_modules/@babylonjs/core/Shaders/color.fragment.js';

describe('fog conformance: the formulas in the shader sources', () => {
  test('Three.js: linear is smoothstep(near, far, depth), exp2 is 1 − exp(−ρ²d²)', () => {
    const src = read(THREE_FOG);
    expect(src).toContain('float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );');
    expect(src).toContain('float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );');
    expect(src).not.toMatch(/exp\(\s*-\s*fogDensity\s*\*\s*vFogDepth\s*\)/); // no plain exponential mode
  });

  test('Three.js: the depth is the view-space depth, not the distance', () => {
    expect(read(THREE_FOG_VERTEX)).toContain('vFogDepth = - mvPosition.z;');
  });

  test('Babylon.js: linear, exp and exp2 on the radial distance', () => {
    const src = read(BABYLON_FOG);
    expect(src).toContain('float fogDistance=length(vFogDistance)');
    expect(src).toContain('fogCoeff=(fogEnd-fogDistance)/(fogEnd-fogStart)');
    expect(src).toContain('fogCoeff=1.0/pow(E,fogDistance*fogDensity)');
    expect(src).toContain('fogCoeff=1.0/pow(E,fogDistance*fogDistance*fogDensity*fogDensity)');
  });

  test('Three.js mixes fog after tone mapping and the colour-space encode; Babylon.js PBR before image processing', () => {
    const three = read(THREE_PHYSICAL);
    expect(three.indexOf('#include <colorspace_fragment>')).toBeLessThan(three.indexOf('#include <fog_fragment>'));
    expect(three.indexOf('#include <tonemapping_fragment>')).toBeLessThan(three.indexOf('#include <fog_fragment>'));
    const babylon = read(BABYLON_PBR);
    expect(babylon.indexOf('#include<fogFragment>')).toBeGreaterThan(-1);
    expect(babylon.indexOf('#include<fogFragment>')).toBeLessThan(babylon.indexOf('#include<pbrBlockImageProcessing>'));
  });
});

/** Largest difference of the fog amount over depths 0..2·far (or 0..4/ρ), for each engine's formula. */
function worst(f: (d: number) => number, g: (d: number) => number, max: number): number {
  let w = 0;
  for (let i = 0; i <= 4000; i++) {
    const d = (max * i) / 4000;
    w = Math.max(w, Math.abs(f(d) - g(d)));
  }
  return w;
}

describe('fog conformance: the same parameters on both', () => {
  test('linear, centre of the view: not equivalent, smoothstep against a straight ramp (up to 0.0962 of the fog)', () => {
    const w = worst((d) => threeFog.linear(d, 100, 1000), (d) => babylonFog.linear(d, 100, 1000), 1100);
    expect(w).toBeCloseTo(0.0962, 3);
    expect(w * 255).toBeGreaterThan(3); // above the "same formula" tolerance of 3/255 at full contrast
  });

  test('exp2, centre of the view: the same formula with the same density', () => {
    for (const density of [0.001, 0.003, 0.01]) {
      expect(worst((d) => threeFog.exp2(d, density), (d) => babylonFog.exp2(d, density), 4 / density)).toBeLessThan(1e-12);
    }
  });

  test('exp2, off-axis with the AR projection: Babylon.js sees more fog at the edge and the corner', () => {
    const edge = Math.max(radialOverDepth(1, 0), radialOverDepth(-1, 0));
    const corner = Math.max(...[[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([x, y]) => radialOverDepth(x, y)));
    // The distance is k times the depth; the residual's maximum does not depend on the density.
    const residual = (k: number) => worst((d) => threeFog.exp2(d, 0.01), (d) => babylonFog.exp2(k * d, 0.01), 400);
    expect(edge).toBeCloseTo(1.1321, 3);
    expect(corner).toBeCloseTo(1.1995, 3);
    // As a fog amount (0..1): 0.0911 at the edge is 23/255 at full contrast, 0.1331 at the corner 34/255.
    expect(residual(edge)).toBeCloseTo(0.0911, 3);
    expect(residual(corner)).toBeCloseTo(0.1331, 3);
    // So not a fixed, parameter-independent mapping: equivalent at the centre only.
    expect(residual(edge) * 255).toBeGreaterThan(3);
  });

  test('exp: Babylon.js only (FOGMODE_EXP); Three.js has no plain exponential fog', () => {
    expect(babylonFog.exp(100, 0.01)).toBeCloseTo(1 - Math.exp(-1), 12);
    expect('exp' in threeFog).toBe(false);
  });
});

describe('fog conformance: why Babylon.js shows more fog (shader sources, @babylonjs/core 9.30.0)', () => {
  test('Babylon.js PBR decodes the fog factor: fogFragment has "#ifdef PBR / fog=toLinearSpace(fog)"', () => {
    const src = read(BABYLON_FOG_FRAGMENT);
    expect(src).toContain('float fog=CalcFogFactor();\n#ifdef PBR\nfog=toLinearSpace(fog);\n#endif\ncolor.rgb=mix(vFogColor,color.rgb,fog);');
  });

  test('toLinearSpace(float) is the exact sRGB decode under USE_EXACT_SRGB_CONVERSIONS', () => {
    const src = read(BABYLON_HELPERS);
    const start = src.indexOf('float toLinearSpace(float color)');
    const body = src.slice(start, src.indexOf('vec3 toLinearSpace(vec3 color)'));
    expect(start).toBeGreaterThan(-1);
    expect(body).toContain('#if USE_EXACT_SRGB_CONVERSIONS\n');
    expect(body).toContain('float nearZeroSection=0.0773993808*color;float remainingSection=pow(0.947867299*(color+0.055),2.4);return color<=0.04045 ? nearZeroSection : remainingSection;');
    expect(body).toContain('#else\nreturn pow(color,LinearEncodePowerApprox);');
  });

  test('Babylon.js PBR binds the fog colour in linear: scene.fogColor is given in sRGB', () => {
    const helper = read(BABYLON_MATERIAL_HELPER);
    const bind = helper.slice(helper.indexOf('export function BindFogParameters'));
    expect(bind).toContain('if (linearSpace) {');
    expect(bind).toContain('scene.fogColor.toLinearSpaceToRef(TempFogColor, scene.getEngine().useExactSrgbConversions);');
    expect(read(BABYLON_PBR_MATERIAL)).toContain('BindFogParameters(scene, mesh, this._activeEffect, true);');
  });

  // A shader that defines PBR matches this; the control below shows that it can.
  const DEFINES_PBR = /#define\s+PBR\b/;

  test('the line shader (color.fragment) includes fogFragment without PBR, so lines are not decoded', () => {
    const src = read(BABYLON_COLOR);
    expect(src).toContain('#include<fogFragment>(color,gl_FragColor)');
    expect(src).not.toMatch(DEFINES_PBR);
  });

  test('control: the PBR define pattern matches a shader that defines PBR', () => {
    expect('#define PBR\n').toMatch(DEFINES_PBR);
  });
});

describe("fog conformance: the StudioFog plugin's hooks in the shader sources (#219, @babylonjs/core 9.30.0)", () => {
  // The include as PBR expands it: ShaderProcessor replaces each `color` of the include's text with `finalColor`
  // (shaderProcessor.js: new RegExp(source, "g")), and the plugin's `!` key runs on that expanded code.
  const expanded = () => ShaderStore.IncludesShadersStore.fogFragment.replace(/color/g, 'finalColor');

  test('PBR includes the fog as #include<fogFragment>(color,finalColor)', () => {
    expect(read(BABYLON_PBR)).toContain('#include<fogFragment>(color,finalColor)\n');
  });

  test("the key matches Babylon.js's mix in the expanded include exactly once, on finalColor", () => {
    expect(expanded()).toContain('finalColor.rgb=mix(vFogColor,finalColor.rgb,fog);');
    expect(STUDIO_FOG_MIX_KEY.startsWith('!')).toBe(true);
    const matches = [...expanded().matchAll(new RegExp(STUDIO_FOG_MIX_KEY.slice(1), 'g'))];
    expect(matches).toHaveLength(1);
    expect(matches[0][1]).toBe('finalColor');
  });

  test('pbr.fragment has CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR after #include<pbrBlockImageProcessing>', () => {
    const src = read(BABYLON_PBR);
    const processing = src.indexOf('#include<pbrBlockImageProcessing>');
    expect(processing).toBeGreaterThan(-1);
    expect(src.indexOf('#define CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR')).toBeGreaterThan(processing);
  });

  // OpenPBRMaterial is a PushMaterial, not a PBRBaseMaterial: the plugin reaches it by class name. Its fragment shader
  // has the same three lines as PBR's, on the same variable, so the same key and mix apply.
  test('OpenPBR: openpbr.fragment includes the fog as #include<fogFragment>(color,finalColor), the key matches it', () => {
    const src = read(BABYLON_OPENPBR);
    expect(src).toContain('#include<fogFragment>(color,finalColor)\n');
    // finalColor is declared before the include, as the plugin's mix reads it.
    expect(src.indexOf('vec4 finalColor=')).toBeGreaterThan(-1);
    expect(src.indexOf('vec4 finalColor=')).toBeLessThan(src.indexOf('#include<fogFragment>(color,finalColor)'));
    const matches = [...expanded().matchAll(new RegExp(STUDIO_FOG_MIX_KEY.slice(1), 'g'))];
    expect(matches).toHaveLength(1);
    expect(matches[0][1]).toBe('finalColor');
  });

  test('OpenPBR: openpbr.fragment has CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR after #include<pbrBlockImageProcessing>, after the fog', () => {
    const src = read(BABYLON_OPENPBR);
    const fog = src.indexOf('#include<fogFragment>(color,finalColor)');
    const processing = src.indexOf('#include<pbrBlockImageProcessing>');
    expect(fog).toBeGreaterThan(-1);
    expect(processing).toBeGreaterThan(fog);
    expect(src.indexOf('#define CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR')).toBeGreaterThan(processing);
  });

  test("OpenPBR: the material passes the plugins' code as processCodeAfterIncludes and binds the fog in linear, as PBR", () => {
    const src = read(BABYLON_OPENPBR_MATERIAL);
    expect(src).toContain('processCodeAfterIncludes: this._eventInfo.customCode,');
    expect(src).toContain('BindFogParameters(scene, mesh, this._activeEffect, true);');
    expect(src).toContain('getClassName() {\n                return "OpenPBRMaterial";');
    // It does not define PBR: its own fog factor is not decoded, which the plugin keeps for FOGMODE_EXP only.
    expect(src).not.toMatch(/this\.PBR\s*=\s*true/);
  });
});

describe('fog conformance: the pixel model reproduces #129 (black object, white fog)', () => {
  // The browser measures of #129 ('conformance: fog in the browser' of tests/e2e/conformance.spec.ts).
  const MEASURED = [
    { name: 'linear 100–1000, 200 mm', d: 200, keep: 1 - babylonFog.linear(200, 100, 1000), level: 133 },
    { name: 'linear 100–1000, 500 mm', d: 500, keep: 1 - babylonFog.linear(500, 100, 1000), level: 222 },
    { name: 'exp2 0.002, 200 mm', d: 200, keep: 1 - babylonFog.exp2(200, 0.002), level: 150 },
    { name: 'exp2 0.002, 500 mm', d: 500, keep: 1 - babylonFog.exp2(500, 0.002), level: 242 },
  ];

  test('Babylon.js PBR: encode(1 − decode(keep)) gives 133, 222, 150, 242 within 1 level', () => {
    for (const m of MEASURED) {
      expect(Math.abs(255 * babylonPbrPixel(0, 1, m.keep) - m.level), m.name).toBeLessThanOrEqual(1);
    }
  });

  // A check of the model's own algebra (black in white, and the encode undoing the decode), not of Three.js.
  test('the model itself: threePixel of black in white fog is the fog amount, and srgbEncode undoes srgbDecode', () => {
    expect(255 * threePixel(0, 1, threeFog.exp2(500, 0.002))).toBeCloseTo(255 * (1 - Math.exp(-1)), 9);
    expect(srgbEncode(srgbDecode(0.5))).toBeCloseTo(0.5, 12);
  });
});

describe('fog conformance: a coloured object in coloured fog, on the models (#808080 in #3060c0)', () => {
  /** "same" across engines, 3/255 (tests/e2e/conformance.spec.ts). */
  const SAME = 3;
  const ch = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const OBJ = ch('#808080');
  const FOG = ch('#3060c0');
  /** Largest channel difference, in levels, between Three.js at `amount` and Babylon.js PBR keeping `keep`. */
  const gap = (amount: number, keep: number) =>
    Math.max(...OBJ.map((o, i) => 255 * Math.abs(threePixel(o, FOG[i], amount) - babylonPbrPixel(o, FOG[i], keep))));

  // This shows that equal parameters (the same fog amount) do not give the same pixel for this pair of colours. The
  // search below asks whether another single fog amount on Babylon.js would.
  test('the two models differ by more than 3/255 at the same fog amount (21.3/255 at 0.417, the amount at 500 mm)', () => {
    let worstDiff = 0;
    for (const amount of [0.1, 0.3, 0.5, 0.7, 0.9]) worstDiff = Math.max(worstDiff, gap(amount, 1 - amount));
    expect(worstDiff).toBeGreaterThan(SAME);
    const at500 = threeFog.linear(500, 100, 1000);
    expect(at500).toBeCloseTo(0.417, 3);
    expect(gap(at500, 1 - at500)).toBeCloseTo(21.3, 1);
  });

  // The best single Babylon.js fog amount for Three.js's linear 100–1000 fog at d: the share kept searched over 0..1 in
  // steps of 1e-5, the largest channel residual minimised. Within SAME at 200 mm (0.87/255), above it at 500 mm
  // (6.62/255): a change of the params alone matches the pixel at 200 mm, not at 500 mm. The models only, not a run.
  test.each([
    [200, 0.87, true],
    [500, 6.62, false],
  ] as const)('the best single Babylon.js fog amount, linear 100–1000 at %i mm: residual %f/255, within SAME: %s', (d, residual, within) => {
    const amount = threeFog.linear(d, 100, 1000);
    let best = Infinity;
    for (let i = 0; i <= 100000; i++) best = Math.min(best, gap(amount, i / 100000));
    expect(best).toBeCloseTo(residual, 1);
    if (within) expect(best).toBeLessThanOrEqual(SAME);
    else expect(best).toBeGreaterThan(SAME);
  });
});
