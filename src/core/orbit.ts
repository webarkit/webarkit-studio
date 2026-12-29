/**
 * The scene view's orbit camera (#217), on plain numbers: no engine types, no DOM. Every function returns a new
 * value and never changes its arguments.
 *
 * Conventions:
 *  - marker space: millimetres, the marker on the XY plane (its origin is its corner), +Z up;
 *  - `yaw` and `pitch` are in degrees; `target` is a point of marker space;
 *  - camera position = `target + distance * (cos(pitch) * sin(yaw), -cos(pitch) * cos(yaw), sin(pitch))`: yaw 0
 *    puts the camera on the marker's -Y side, yaw 90 on its +X side, pitch 90 straight above (+Z);
 *  - `orbitView` is the look-at matrix (marker space to camera space, column-major) of that camera looking at
 *    `target` with up +Z: camera x = normalize(cross(forward, up)), camera y = cross(x, forward), the camera
 *    looks down -Z. It is the pose the scene anchor receives (marker to camera);
 *  - a non-finite input never throws: `clampOrbit` falls back on the previous state, or on defaults.
 */

import { cross, dot, normalize, type Vec3 } from './math';

export interface OrbitState {
  /** Degrees, wrapped into (-180, 180]. */
  yaw: number;
  /** Degrees, within +-ORBIT_MAX_PITCH. */
  pitch: number;
  /** Millimetres from the target. */
  distance: number;
  /** Marker space, millimetres. */
  target: Vec3;
}

export interface OrbitLimits {
  minDistance: number;
  maxDistance: number;
}

export interface MarkerSize {
  widthMM: number;
  heightMM: number;
}

export const ORBIT_DEFAULT_PITCH = 35;
/** Degrees of rotation per pixel of drag. */
export const ORBIT_DEG_PER_PX = 0.4;
/** The pitch is held below +-90 degrees, where the look-at up vector degenerates. */
export const ORBIT_MAX_PITCH = 89;

const RAD = Math.PI / 180;
const FALLBACK_LIMITS: OrbitLimits = { minDistance: 20, maxDistance: 5000 };
const FALLBACK_SIZE = 100;
const FALLBACK_FOV_Y = 45;

/**
 * Distance limits for the projection's planes. For a valid pair (finite, `0 < near < far`): `max(2 * near, 20)` to
 * `far / 2` when that range is not empty; when the planes are so tight that it is, the range inside the frustum from
 * 10% to 90% of the way between them, so the camera never sits behind the far plane. The fallback 20 to 5000 is for
 * an invalid pair only.
 */
export function orbitLimits(near: number, far: number): OrbitLimits {
  if (!Number.isFinite(near) || !Number.isFinite(far) || near <= 0 || far <= near) return { ...FALLBACK_LIMITS };
  const minDistance = Math.max(2 * near, 20);
  const maxDistance = far / 2;
  if (Number.isFinite(minDistance) && Number.isFinite(maxDistance) && maxDistance > minDistance) return { minDistance, maxDistance };
  const span = far - near;
  return { minDistance: near + 0.1 * span, maxDistance: far - 0.1 * span };
}

/**
 * The state a scene view opens with: the target is the marker's centre, yaw 0, `ORBIT_DEFAULT_PITCH`, at the
 * distance that frames the larger side at 1.4x. A non-finite or non-positive size counts as 100 mm; an invalid
 * `fovY` (not finite, <= 0 or >= 180) uses 45.
 */
export function defaultOrbit(marker: MarkerSize, fovY: number): OrbitState {
  const size = (v: number) => (Number.isFinite(v) && v > 0 ? v : FALLBACK_SIZE);
  const w = size(marker.widthMM);
  const h = size(marker.heightMM);
  const fov = Number.isFinite(fovY) && fovY > 0 && fovY < 180 ? fovY : FALLBACK_FOV_Y;
  return {
    yaw: 0,
    pitch: ORBIT_DEFAULT_PITCH,
    distance: (1.4 * Math.max(w, h)) / 2 / Math.tan((fov * RAD) / 2),
    target: [w / 2, h / 2, 0],
  };
}

/** The camera's position, in marker space. */
export function orbitPosition(state: OrbitState): Vec3 {
  const yaw = state.yaw * RAD;
  const pitch = state.pitch * RAD;
  const [tx, ty, tz] = state.target;
  const d = state.distance;
  return [tx + d * Math.cos(pitch) * Math.sin(yaw), ty - d * Math.cos(pitch) * Math.cos(yaw), tz + d * Math.sin(pitch)];
}

/** The view matrix, marker space to camera space, column-major. */
export function orbitView(state: OrbitState): number[] {
  const pos = orbitPosition(state);
  const forward = normalize([state.target[0] - pos[0], state.target[1] - pos[1], state.target[2] - pos[2]]);
  const x = normalize(cross(forward, [0, 0, 1]));
  const y = cross(x, forward);
  // prettier-ignore
  return [
    x[0], y[0], -forward[0], 0,
    x[1], y[1], -forward[1], 0,
    x[2], y[2], -forward[2], 0,
    -dot(x, pos), -dot(y, pos), dot(forward, pos), 1,
  ];
}

const wrapYaw = (yaw: number): number => yaw - 360 * Math.ceil((yaw - 180) / 360);

/**
 * `state` with the pitch within +-`ORBIT_MAX_PITCH`, the distance within `limits` and the yaw wrapped into
 * (-180, 180]. If a field (or a target component) is not finite, the result is `previous` as an unchanged copy
 * when it is given, else `state` with its invalid fields taken from `defaultOrbit` of a 100 mm marker at 45 degrees.
 */
export function clampOrbit(state: OrbitState, limits: OrbitLimits, previous?: OrbitState): OrbitState {
  const finite =
    Number.isFinite(state.yaw) &&
    Number.isFinite(state.pitch) &&
    Number.isFinite(state.distance) &&
    state.target.length >= 3 &&
    state.target.slice(0, 3).every(Number.isFinite);
  if (!finite) {
    if (previous) return { ...previous, target: [previous.target[0], previous.target[1], previous.target[2]] };
    const d = defaultOrbit({ widthMM: FALLBACK_SIZE, heightMM: FALLBACK_SIZE }, FALLBACK_FOV_Y);
    const pick = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);
    return clampOrbit(
      {
        yaw: pick(state.yaw, d.yaw),
        pitch: pick(state.pitch, d.pitch),
        distance: pick(state.distance, d.distance),
        target: [pick(state.target[0], d.target[0]), pick(state.target[1], d.target[1]), pick(state.target[2], d.target[2])],
      },
      limits,
    );
  }
  return {
    yaw: wrapYaw(state.yaw),
    pitch: Math.min(ORBIT_MAX_PITCH, Math.max(-ORBIT_MAX_PITCH, state.pitch)),
    distance: Math.min(limits.maxDistance, Math.max(limits.minDistance, state.distance)),
    target: [state.target[0], state.target[1], state.target[2]],
  };
}

/** A drag of (`dx`, `dy`) pixels: right turns the marker to the right, down raises the camera. */
export function orbitDrag(state: OrbitState, dx: number, dy: number, limits: OrbitLimits): OrbitState {
  return clampOrbit(
    { ...state, yaw: state.yaw - dx * ORBIT_DEG_PER_PX, pitch: state.pitch + dy * ORBIT_DEG_PER_PX },
    limits,
    state,
  );
}

/** A pinch: `ratio` is the new finger distance over the old one. A ratio that is not finite or <= 0 changes nothing. */
export function orbitPinch(state: OrbitState, ratio: number, limits: OrbitLimits): OrbitState {
  if (!Number.isFinite(ratio) || ratio <= 0) return clampOrbit(state, limits, state);
  return clampOrbit({ ...state, distance: Math.min(state.distance / ratio, Number.MAX_VALUE) }, limits, state);
}

/** A wheel step: positive `deltaY` (wheel down) moves away. A `deltaY` that is not finite changes nothing. */
export function orbitWheel(state: OrbitState, deltaY: number, limits: OrbitLimits): OrbitState {
  if (!Number.isFinite(deltaY)) return clampOrbit(state, limits, state);
  return clampOrbit({ ...state, distance: state.distance * Math.exp(Math.max(-50, Math.min(50, deltaY * 0.001))) }, limits, state);
}
