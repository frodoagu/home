// Cameras for the 3D tab. The Mandelbulb's orbits a target: yaw around the
// z axis (the bulb's pole), pitch above its equator, at a distance. The
// flights through the show's scenes look around off the path's heading.
// Drags move the world under the finger, not the camera.

export const MIN_DIST = 2e-3; // ~1300× from HOME: closer in, float32 (the GPU) turns the surface to grain
export const MAX_DIST = 8;
const MAX_PITCH = 1.5; // just short of the pole, where yaw stops meaning anything
const MAX_LOOK = 1.2;
const DRAG = Math.PI; // radians per screen height dragged

export const HOME = { target: [0, 0, 0], yaw: 0.6, pitch: 0.35, dist: 2.6 };

const add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a) => {
  const l = Math.hypot(...a) || 1;
  return a.map((v) => v / l);
};
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function eyeOf({ target, yaw, pitch, dist }) {
  const c = Math.cos(pitch);
  return add(target, [c * Math.cos(yaw), c * Math.sin(yaw), Math.sin(pitch)], dist);
}

/** The camera's eye and unit axes (forward, right, up) for an orbit, z up. */
export function cameraOf(orbit) {
  const eye = eyeOf(orbit);
  const forward = norm(add(orbit.target, eye, -1));
  const right = norm(cross(forward, [0, 0, 1]));
  const up = cross(right, forward);
  return { eye, forward, right, up };
}

/** An orbit turned by a drag of (dx, dy) screen heights. */
export const rotate = (orbit, dx, dy) => ({
  ...orbit,
  yaw: orbit.yaw - dx * DRAG,
  pitch: clamp(orbit.pitch + dy * DRAG, -MAX_PITCH, MAX_PITCH),
});

/** An orbit `factor` times as far from its target (< 1 comes closer). */
export const zoom = (orbit, factor) => ({ ...orbit, dist: clamp(orbit.dist * factor, MIN_DIST, MAX_DIST) });

/** An orbit whose target slid with a drag of (dx, dy) screen heights, at `focal`. */
export function pan(orbit, dx, dy, focal = 1) {
  const { right, up } = cameraOf(orbit);
  const k = orbit.dist / focal; // one screen height at the target's distance
  return { ...orbit, target: add(add(orbit.target, right, -dx * k), up, dy * k) };
}

/** The same eye, now orbiting `point`: double-click a spot to circle and zoom into it. */
export function retarget(orbit, point) {
  const eye = eyeOf(orbit);
  const d = add(eye, point, -1);
  const dist = clamp(Math.hypot(...d), MIN_DIST, MAX_DIST);
  return {
    target: point,
    yaw: Math.atan2(d[1], d[0]),
    pitch: clamp(Math.asin(clamp(d[2] / dist, -1, 1)), -MAX_PITCH, MAX_PITCH),
    dist,
  };
}

/**
 * The ray through a screen point (fx, fy in 0..1, y down) for a camera with
 * `focal` length on the screen's height and `aspect` width/height: as the
 * shader does it, so a click picks what it shows.
 */
export function rayAt(cam, focal, fx, fy, aspect) {
  const u = (fx - 0.5) * aspect;
  const v = 0.5 - fy;
  return norm(add(add(cam.forward.map((c) => c * focal), cam.right, u), cam.up, v));
}

/** A flight's look turned by a drag of (dx, dy) screen heights: yaw free, pitch held. */
export const lookAround = (look, dx, dy) => ({
  yaw: look.yaw - dx * DRAG,
  pitch: clamp(look.pitch + dy * DRAG, -MAX_LOOK, MAX_LOOK),
});

export { dot };
