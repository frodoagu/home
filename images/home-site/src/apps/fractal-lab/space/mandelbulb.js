// The Mandelbulb: z -> z^n + c in spherical coordinates (White and Nylander),
// the pole on the z axis. bulbDE() and march() are the shader's distance
// estimate and march in JS (double), for what a click points at; BULB_FRAGMENT
// draws it (bulbGl.js). Keep the two in step.
//
// The power is whole: a fractional one tears the set along atan's seam.

import { dot } from "./camera";

export const POWER = { min: 2, max: 16, start: 8 };
export const ITER = { min: 4, max: 24, start: 10 };
export const RADIUS = 2; // every power's set fits in it: past 2, z^n + c only grows
export const FOCAL = 1; // the camera's focal length, on the screen's height
// Detail: a hit is a distance under this many pixels' worth of the ray.
export const DETAILS = { fine: 0.5, normal: 1, fast: 2 };

/** The distance estimate at `p`: ≤ 0 inside, about the distance to the surface outside. */
export function bulbDE(p, power, iter) {
  let [x, y, z] = p;
  let dr = 1;
  let r = 0;
  for (let i = 0; i < iter; i++) {
    r = Math.hypot(x, y, z);
    if (r > 2) break;
    if (r < 1e-12) return 0;
    const th = Math.acos(Math.max(-1, Math.min(1, z / r))) * power;
    const ph = Math.atan2(y, x) * power;
    dr = r ** (power - 1) * power * dr + 1;
    const zr = r ** power;
    x = zr * Math.sin(th) * Math.cos(ph) + p[0];
    y = zr * Math.sin(th) * Math.sin(ph) + p[1];
    z = zr * Math.cos(th) + p[2];
  }
  return (0.5 * Math.log(Math.max(r, 1e-12)) * r) / dr;
}

/**
 * How far along `rd` (unit) from `ro` the ray meets the bulb, or null: a hit
 * is closer than `pixel` per unit travelled (the shader's cone).
 */
export function march(ro, rd, { power, iter, pixel = 1e-3, steps = 800 }) {
  const b = dot(ro, rd);
  const h = b * b - (dot(ro, ro) - RADIUS * RADIUS);
  if (h < 0) return null;
  const far = -b + Math.sqrt(h);
  let t = Math.max(-b - Math.sqrt(h), 0);
  for (let i = 0; i < steps && t <= far; i++) {
    const d = bulbDE([ro[0] + rd[0] * t, ro[1] + rd[1] * t, ro[2] + rd[2] * t], power, iter);
    if (d < Math.max(pixel * t, 1e-7)) return t;
    t += d * 0.95;
  }
  return null;
}

// Drawn at uRes (a strip of it at a time: the shader only reads gl_FragCoord),
// lit by a light over the camera's shoulder, coloured by an orbit trap.
// uShadows adds soft shadows (the refined frame and the export only).
export const BULB_FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform vec3 uEye, uForward, uRight, uUp;
uniform float uFocal, uPower, uPixel, uShadows;
uniform int uIter, uSteps;
uniform vec3 uPalA, uPalB, uPalC, uPalD;
out vec4 outColor;
#define TAU 6.28318531

vec3 pal(float t) {
  return clamp(uPalA + uPalB * cos(TAU * (uPalC * t + uPalD)), 0.0, 1.0);
}

float de(vec3 p, out float trap) {
  vec3 z = p;
  float dr = 1.0, r = 0.0;
  trap = 1e9;
  for (int i = 0; i < ${ITER.max}; i++) {
    if (i >= uIter) break;
    r = length(z);
    if (r > 2.0) break;
    if (r < 1e-12) return 0.0;
    float th = acos(clamp(z.z / r, -1.0, 1.0)) * uPower;
    float ph = atan(z.y, z.x) * uPower;
    dr = pow(r, uPower - 1.0) * uPower * dr + 1.0;
    z = pow(r, uPower) * vec3(sin(th) * cos(ph), sin(th) * sin(ph), cos(th)) + p;
    trap = min(trap, dot(z, z));
  }
  return 0.5 * log(max(r, 1e-12)) * r / dr;
}

float deOnly(vec3 p) {
  float t;
  return de(p, t);
}

vec3 normalAt(vec3 p, float e) {
  vec2 k = vec2(1.0, -1.0);
  return normalize(k.xyy * deOnly(p + k.xyy * e) + k.yyx * deOnly(p + k.yyx * e) + k.yxy * deOnly(p + k.yxy * e) + k.xxx * deOnly(p + k.xxx * e));
}

// iq's soft shadow, with steps no shorter than the hit size e.
float shadow(vec3 ro, vec3 rd, float e) {
  float res = 1.0, t = 4.0 * e;
  for (int i = 0; i < 64; i++) {
    float h = deOnly(ro + rd * t);
    if (h < 0.5 * e) return 0.0;
    res = min(res, 10.0 * h / t);
    t += max(h, e);
    if (t > 4.0) break;
  }
  return clamp(res, 0.0, 1.0);
}

vec3 sky(vec3 rd, vec2 uv) {
  float r = length(uv);
  return mix(vec3(0.05, 0.03, 0.09), vec3(0.01, 0.01, 0.02), clamp(r * 1.4, 0.0, 1.0)) + pal(0.65 + 0.2 * rd.z) * 0.04;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  vec3 rd = normalize(uForward * uFocal + uRight * uv.x + uUp * uv.y);
  vec3 ro = uEye;
  vec3 col = sky(rd, uv);
  float b = dot(ro, rd), h = b * b - (dot(ro, ro) - ${RADIUS.toFixed(1)} * ${RADIUS.toFixed(1)});
  if (h < 0.0) {
    outColor = vec4(col, 1.0);
    return;
  }
  h = sqrt(h);
  float t = max(-b - h, 0.0), far = -b + h;
  float trap = 0.0, d = 1.0, glow = 0.0;
  bool hit = false;
  int i;
  for (i = 0; i < 1024; i++) {
    if (i >= uSteps) break;
    d = de(ro + rd * t, trap);
    float e = max(uPixel * t, 1e-7);
    glow += exp(-d / (40.0 * e)) * 0.01;
    if (d < e) {
      hit = true;
      break;
    }
    t += d * 0.95;
    if (t > far) break;
  }
  if (!hit) {
    outColor = vec4(col + pal(0.8) * min(glow, 1.0) * 0.35, 1.0);
    return;
  }
  vec3 p = ro + rd * t;
  float e = max(uPixel * t, 1e-7);
  vec3 n = normalAt(p, 0.5 * e);
  vec3 light = normalize(-uForward + 0.9 * uUp + 0.5 * uRight);
  float dif = max(dot(n, light), 0.0);
  float sh = uShadows > 0.5 && dif > 0.0 ? shadow(p + n * 2.0 * e, light, e) : 1.0;
  float ao = pow(1.0 - float(i) / float(uSteps), 1.5);
  vec3 base = pal(0.12 * log(trap + 1e-6) + 0.55);
  float spec = pow(max(dot(reflect(-light, n), -rd), 0.0), 24.0) * sh;
  float rim = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
  col = base * (0.1 + 1.15 * dif * sh) * (0.35 + 0.65 * ao);
  col += spec * 0.35 + base * rim * 0.4 * ao;
  col = 1.0 - exp(-col * 1.5);
  outColor = vec4(col, 1.0);
}`;
