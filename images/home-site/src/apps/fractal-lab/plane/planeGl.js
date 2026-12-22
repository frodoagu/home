// The 2D set on the GPU: the same escape time, smooth colouring and palette
// as computeRows() (mandelbrot.js), in float32, so only while gpuFits() says
// the view is shallow enough; Plane.jsx hands deeper views to the CPU.

import { createGl, paletteUniforms } from "../gl";
import { COLOR_CYCLE, ESCAPE2, INTERIOR } from "./mandelbrot";

export const MAX_GPU_ITER = 4096;

// Rows grow downwards on the canvas (row 0 is the lowest im), as in computeRows.
const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uRes, uCenter;
uniform float uPixel;
uniform int uIter;
uniform vec3 uPalA, uPalB, uPalC, uPalD;
out vec4 outColor;
#define TAU 6.28318531

void main() {
  vec2 c = uCenter + vec2(gl_FragCoord.x - 0.5 * uRes.x, 0.5 * uRes.y - gl_FragCoord.y) * uPixel;
  float zx = 0.0, zy = 0.0, zx2 = 0.0, zy2 = 0.0;
  int n = 0;
  for (int i = 0; i < ${MAX_GPU_ITER}; i++) {
    if (n >= uIter || zx2 + zy2 > ${ESCAPE2.toFixed(1)}) break;
    zy = 2.0 * zx * zy + c.y;
    zx = zx2 - zy2 + c.x;
    zx2 = zx * zx;
    zy2 = zy * zy;
    n++;
  }
  if (n >= uIter) {
    outColor = vec4(vec3(${INTERIOR.map((v) => (v / 255).toFixed(5)).join(", ")}), 1.0);
    return;
  }
  float nu = log2(log2(zx2 + zy2) * 0.5);
  float t = (float(n) + 1.0 - nu) * ${COLOR_CYCLE};
  outColor = vec4(clamp(uPalA + uPalB * cos(TAU * (uPalC * t + uPalD)), 0.0, 1.0), 1.0);
}`;

/** null where there is no WebGL2. draw() renders a view at the canvas's size. */
export function createPlaneGl(canvas, { onLost } = {}) {
  const ctx = createGl(canvas, FRAGMENT, { onLost });
  if (!ctx) return null;
  const { gl } = ctx;
  return {
    lost: ctx.lost,
    draw({ view, iter, palette }) {
      if (ctx.lost()) return;
      const { width: w, height: h } = canvas;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      ctx.set({
        uRes: [w, h],
        uCenter: [view.cx, view.cy],
        uPixel: view.span / w,
        uIter: { int: Math.min(iter, MAX_GPU_ITER) },
        ...paletteUniforms(palette),
      });
      ctx.draw();
    },
    destroy: ctx.destroy,
  };
}
