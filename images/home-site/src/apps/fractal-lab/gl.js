// WebGL2 for the 2D and 3D explorers: each draws one full-screen fragment
// shader. (The show has its own pipeline, visuals/renderer.js.)

const VERTEX = `#version 300 es
in vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

/**
 * A WebGL2 context on `canvas` running `fragment`, or null where there is no
 * WebGL2. `set(uniforms)` takes numbers (float), { int } and arrays (vec2-4,
 * mat3); `draw()` covers the bound framebuffer's viewport. `onLost`/`onBack`
 * follow the context being lost and restored (the program is rebuilt).
 */
export function createGl(canvas, fragment, { preserve = false, onLost, onBack } = {}) {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: preserve,
    powerPreference: "high-performance",
  });
  if (!gl) return null;
  let program = null;
  let locations = new Map();
  let lost = false;
  let destroyed = false; // a loss we asked for: nothing to report

  function build() {
    const shader = (type, source) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      return s;
    };
    const vs = shader(gl.VERTEX_SHADER, VERTEX);
    const fs = shader(gl.FRAGMENT_SHADER, fragment);
    program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.bindAttribLocation(program, 0, "aPos");
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(program));
    }
    locations = new Map();
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.useProgram(program);
  }

  try {
    build();
  } catch (error) {
    console.error(error);
    return null;
  }
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    lost = true;
    if (!destroyed) onLost?.();
  });
  canvas.addEventListener("webglcontextrestored", () => {
    build();
    lost = false;
    onBack?.();
  });

  const locate = (name) => {
    if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name));
    return locations.get(name);
  };

  return {
    gl,
    lost: () => lost,
    set(uniforms) {
      for (const [name, value] of Object.entries(uniforms)) {
        const loc = locate(name);
        if (loc === null) continue;
        if (typeof value === "number") gl.uniform1f(loc, value);
        else if (typeof value?.int === "number") gl.uniform1i(loc, value.int);
        else if (value.length === 9) gl.uniformMatrix3fv(loc, false, value);
        else gl[`uniform${value.length}fv`](loc, value);
      }
    },
    draw() {
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    destroy() {
      destroyed = true;
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

/**
 * A canvas of its own for one mount, filling box under whatever else is
 * there: a context lost on unmount never comes back on the same canvas.
 */
export function mountCanvas(box) {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute;inset:0;display:block;width:100%;height:100%";
  box.prepend(canvas);
  return canvas;
}

/** The uniforms of a cosine palette from mandelbrot.js PALETTES, under `prefix`. */
export const paletteUniforms = (p, prefix = "uPal") => ({ [`${prefix}A`]: p.a, [`${prefix}B`]: p.b, [`${prefix}C`]: p.c, [`${prefix}D`]: p.d });
