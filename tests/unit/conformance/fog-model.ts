/**
 * Model of the fog each engine draws (#129, #215 Phase 5): plain functions, no test framework, used by fog.test.ts
 * and by the browser cases of tests/e2e/conformance.spec.ts. Colours are channels 0..1.
 */
import { AR_PROJECTION } from './ar-projection';

/** Fog amount (0: none, 1: fog colour only) as each engine computes it. */
export const threeFog = {
  linear: (d: number, near: number, far: number) => {
    const t = Math.min(1, Math.max(0, (d - near) / (far - near)));
    return t * t * (3 - 2 * t); // GLSL smoothstep
  },
  exp2: (d: number, density: number) => 1 - Math.exp(-density * density * d * d),
};
export const babylonFog = {
  linear: (d: number, start: number, end: number) => 1 - Math.min(1, Math.max(0, (end - d) / (end - start))),
  exp: (d: number, density: number) => 1 - Math.min(1, Math.max(0, Math.exp(-d * density))),
  exp2: (d: number, density: number) => 1 - Math.min(1, Math.max(0, Math.exp(-d * d * density * density))),
};

/** Radial distance over view depth for the ray through a point in normalised device coordinates. */
export function radialOverDepth(ndcX: number, ndcY: number, p: readonly number[] = AR_PROJECTION): number {
  // clip.x = p0·x + p8·z and w = -z, so x / -z = (ndcX + p8) / p0; likewise y.
  const tx = (ndcX + p[8]) / p[0];
  const ty = (ndcY + p[9]) / p[5];
  return Math.hypot(1, tx, ty);
}

/** Exact sRGB decode (the curve of helperFunctions.js:44-51 under USE_EXACT_SRGB_CONVERSIONS, and of Three.js). */
export const srgbDecode = (x: number): number => (x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4));
/** Exact sRGB encode. */
export const srgbEncode = (x: number): number => (x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);

/**
 * Three.js pixel, per channel: the fog is mixed in sRGB after the encode (meshphysical.glsl.js:221-223,
 * colorspace_fragment then fog_fragment): objS + (fogS - objS) * amount.
 */
export const threePixel = (objS: number, fogS: number, amount: number): number => objS + (fogS - objS) * amount;

/**
 * Babylon.js PBR pixel, per channel: fogFragment.js:4-9 mixes in linear (mix(fog, colour, factor)) with the factor
 * decoded (toLinearSpace(float), helperFunctions.js:44-51), before the image processing encodes (pbr.fragment.js:623-624).
 * `keep` is the share of the object kept (CalcFogFactor). Result in sRGB.
 */
export const babylonPbrPixel = (objS: number, fogS: number, keep: number): number => {
  const k = srgbDecode(keep);
  const f = srgbDecode(fogS);
  const o = srgbDecode(objS);
  return srgbEncode(f * (1 - k) + o * k);
};
