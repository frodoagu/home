// The Mandelbulb on the GPU. A raymarched frame with shadows can take
// longer than a browser lets one draw call run, so the sharp frame and the
// 4K export are drawn in strips, one a frame, into a target texture: only
// the shader's gl_FragCoord changes. While the view moves, preview() draws
// the whole frame small and quick, scaled up onto the canvas.

import { createGl, paletteUniforms } from "../gl";
import { BULB_FRAGMENT, FOCAL } from "./mandelbulb";

const STRIP_PIXELS = 1 << 17; // a strip's share of the work
const STEPS = { preview: 110, sharp: 320, export: 480 };

export const stripRows = (width) => Math.max(8, Math.floor(STRIP_PIXELS / Math.max(1, width)));

/** null where there is no WebGL2. */
export function createBulbGl(canvas, { onLost } = {}) {
  const ctx = createGl(canvas, BULB_FRAGMENT, { preserve: true, onLost });
  if (!ctx) return null;
  const { gl } = ctx;
  const targets = {};

  function target(name, w, h) {
    const old = targets[name];
    if (old && old.w === w && old.h === h) return old;
    if (old) {
      gl.deleteTexture(old.texture);
      gl.deleteFramebuffer(old.fb);
    }
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return (targets[name] = { texture, fb, w, h });
  }

  // Rows [y0, y1) of `t` (GL rows: 0 at the bottom) for a view.
  function paint(t, view, y0, y1, steps, shadows) {
    const { camera, power, iter, detail, palette } = view;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.viewport(0, 0, t.w, t.h);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, y0, t.w, y1 - y0);
    ctx.set({
      uRes: [t.w, t.h],
      uEye: camera.eye,
      uForward: camera.forward,
      uRight: camera.right,
      uUp: camera.up,
      uFocal: FOCAL,
      uPower: power,
      uPixel: detail / (t.h * FOCAL),
      uShadows: shadows ? 1 : 0,
      uIter: { int: iter },
      uSteps: { int: steps },
      ...paletteUniforms(palette),
    });
    ctx.draw();
    gl.disable(gl.SCISSOR_TEST);
  }

  // Rows [y0, y1) of `t`, scaled onto the same share of the canvas.
  function show(t, y0, y1) {
    const k = canvas.height / t.h;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.fb);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, y0, t.w, y1, 0, Math.round(y0 * k), canvas.width, Math.round(y1 * k), gl.COLOR_BUFFER_BIT, gl.LINEAR);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  }

  const sized = (scale) => [Math.max(1, Math.round(canvas.width * scale)), Math.max(1, Math.round(canvas.height * scale))];

  return {
    lost: ctx.lost,
    /** The whole view at `scale` of the canvas, at once. */
    preview(view, scale) {
      if (ctx.lost()) return;
      const t = target("preview", ...sized(scale));
      paint(t, view, 0, t.h, STEPS.preview, false);
      show(t, 0, t.h);
    },
    /** The view sharp, with shadows, at `scale`: step() once a frame until it returns true. */
    sharpen(view, scale) {
      const t = target("sharp", ...sized(scale));
      const rows = stripRows(t.w);
      let y = t.h; // from the top down
      return {
        step() {
          if (ctx.lost()) return true;
          const y0 = Math.max(0, y - rows);
          paint(t, view, y0, y, STEPS.sharp, true);
          show(t, y0, y);
          y = y0;
          return y === 0;
        },
      };
    },
    /**
     * The view at w×h into a 2D canvas, a strip a frame: step() returns the
     * share done, 0..1, and the canvas once finished.
     */
    exporter(view, w, h) {
      const max = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      const k = Math.min(1, max / Math.max(w, h));
      [w, h] = [Math.floor(w * k), Math.floor(h * k)];
      const t = target("export", w, h);
      const rows = stripRows(w);
      const pixels = new Uint8Array(w * h * 4);
      let y = 0;
      return {
        step() {
          if (ctx.lost()) return { done: 1, canvas: null };
          const y1 = Math.min(h, y + rows);
          paint(t, view, y, y1, STEPS.export, true);
          gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
          gl.readPixels(0, y, w, y1 - y, gl.RGBA, gl.UNSIGNED_BYTE, pixels.subarray(y * w * 4, y1 * w * 4));
          y = y1;
          if (y < h) return { done: y / h, canvas: null };
          const out = document.createElement("canvas");
          out.width = w;
          out.height = h;
          const c2d = out.getContext("2d");
          const img = c2d.createImageData(w, h);
          // GL rows run bottom up, an image's top down.
          for (let row = 0; row < h; row++) {
            img.data.set(pixels.subarray((h - 1 - row) * w * 4, (h - row) * w * 4), row * w * 4);
          }
          c2d.putImageData(img, 0, 0);
          gl.deleteTexture(t.texture);
          gl.deleteFramebuffer(t.fb);
          delete targets.export;
          return { done: 1, canvas: out };
        },
      };
    },
    destroy: ctx.destroy,
  };
}
