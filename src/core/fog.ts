/**
 * scene.fog (#219): the fog of a scene, made safe once here. Both renderer adapters and the source export take what
 * normalizeFog(fogSpec(...)) gives, so the same graph is fogged the same way on both engines.
 *
 * Pure: no engine types. Distances are in millimetres (marker space), `density` is per millimetre, the colour is a
 * `#rrggbb` string in sRGB.
 */
import { isRgba, rgbaToHex } from './color';

export const FOG_MODES = ['linear', 'exp2'] as const;
export type FogMode = (typeof FOG_MODES)[number];

export interface FogSpec {
  /** `linear`: smoothstep(start, end, depth); `exp2`: 1 − exp(−(density·depth)²). */
  mode: FogMode;
  /** `#rrggbb`, sRGB. */
  color: string;
  /** Linear fog: the depth where it begins (mm). */
  start: number;
  /** Linear fog: the depth where it is complete (mm). */
  end: number;
  /** Exp2 fog (1/mm). */
  density: number;
}

export const FOG_DEFAULTS: FogSpec = { mode: 'linear', color: '#ffffff', start: 100, end: 1000, density: 0.002 };

/** The message for a second fog on a scene (validateGraph() words it with the nodes). */
export const ONE_FOG = 'one fog per scene';

const MODE_SET: Record<string, true> = Object.fromEntries(FOG_MODES.map((m) => [m, true]));
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const HEX = /^#[0-9a-fA-F]{6}$/;

/** A mode both adapters know, or `linear` (the param's default) for anything else (#110). */
const fogMode = (v: unknown): FogMode => (typeof v === 'string' && Object.hasOwn(MODE_SET, v) ? (v as FogMode) : 'linear');

/**
 * scene.fog's params as a spec, with its inputs (when given) winning over the param of the same name while they hold a
 * valid value (AGENTS.md, "Inputs override params"). Anything invalid falls back to the param, then to the default.
 */
export function fogSpec(params: Record<string, unknown>, inputs: Record<string, unknown> = {}): FogSpec {
  const number = (key: 'start' | 'end' | 'density'): number => (finite(inputs[key]) ? inputs[key] : finite(params[key]) ? params[key] : FOG_DEFAULTS[key]);
  const color = isRgba(inputs.color) ? rgbaToHex(inputs.color) : typeof params.color === 'string' && HEX.test(params.color) ? params.color : FOG_DEFAULTS.color;
  return { mode: fogMode(params.mode), color, start: number('start'), end: number('end'), density: number('density') };
}

/** The catalog's maxima (scene.fog's params): start and end in mm, density in 1/mm. */
const MAX_DISTANCE = 100000;
const MAX_DENSITY = 1;

/**
 * The spec both engines are given: a `#rrggbb` colour (white otherwise), start and end between 0 and 100000 mm, density
 * between 0 and 1 /mm (the catalog's limits, so a value far above them cannot reach float32 as Infinity or make two
 * edges equal), and `end > start`. GLSL's smoothstep is undefined when its edges are equal or reversed, so end ≤ start
 * gives end = start + 1 (mm), a defined, near-hard edge; the note says so in linear mode only, the one that uses it.
 * `changed` names each adjustment, for the node's report.
 */
export function normalizeFog(spec: FogSpec): { spec: FogSpec; changed: string[] } {
  const changed: string[] = [];
  const clamped = (v: number, fallback: number, name: string, max: number): number => {
    if (!finite(v)) return fallback;
    if (v < 0) {
      changed.push(`${name} ${v} raised to 0`);
      return 0;
    }
    if (v > max) {
      changed.push(`${name} ${v} lowered to ${max}`);
      return max;
    }
    return v;
  };
  const start = clamped(spec.start, FOG_DEFAULTS.start, 'start', MAX_DISTANCE);
  let end = clamped(spec.end, FOG_DEFAULTS.end, 'end', MAX_DISTANCE);
  const density = clamped(spec.density, FOG_DEFAULTS.density, 'density', MAX_DENSITY);
  // Compared as the GPU holds them (float32): two edges ordered in float64 can be equal there, near the top of the range.
  if (Math.fround(end) <= Math.fround(start)) {
    end = start + 1;
    if (fogMode(spec.mode) === 'linear') changed.push(`end must be above start: end set to ${end}`);
  }
  // A spec built by hand may hold anything as its colour; the adapters and the export write it as it is.
  let color = spec.color;
  if (typeof color !== 'string' || !HEX.test(color)) {
    color = FOG_DEFAULTS.color;
    changed.push(`color is not #rrggbb: ${FOG_DEFAULTS.color} used`);
  }
  return { spec: { mode: fogMode(spec.mode), color, start, end, density }, changed };
}

/** What the node reports it used: `linear 100–1000 mm` or `exp2 0.002 /mm`. */
export function fogText(spec: FogSpec): string {
  return spec.mode === 'exp2' ? `exp2 ${spec.density} /mm` : `linear ${spec.start}–${spec.end} mm`;
}
