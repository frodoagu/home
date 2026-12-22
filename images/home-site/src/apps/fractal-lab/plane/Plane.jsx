import { useCallback, useEffect, useRef, useState } from "react";
import { Cpu, Loader2, MapPin, Minus, Plus, RotateCcw, Sparkles, Zap } from "lucide-react";
import {
  INITIAL_SPAN,
  MIN_SPAN,
  MAX_INTERNAL,
  PREVIEW_MAX,
  PALETTES,
  PRESETS,
  computeRows,
  exportDims,
  gpuFits,
  zoomView,
  panView,
} from "./mandelbrot";
import { createPlaneGl } from "./planeGl";
import { mountCanvas } from "../gl";
import { useSettings } from "../settings";
import { Card, Choice, ExportButton, IconBtn, PalettePicker, Slider } from "../ui";
import { exportTab } from "../exportTab";
import { localizeText, useLanguage } from "../../../i18n/LanguageProvider";

/* -------------------------------------------------------------------------
 * La pestaña 2D: el conjunto de Mandelbrot con dos motores.
 * - GPU (planeGl.js, float32): toda la vista en cada cuadro, fluida, mientras
 *   gpuFits() diga que el float alcanza.
 * - CPU (computeRows, double): más hondo. Render progresivo y cancelable:
 *   primero un preview de baja resolución (instantáneo) y luego refina a
 *   resolución completa por franjas, sin bloquear la UI.
 * - Interacción unificada mouse + touch (pointer events): clic/tap para acercar,
 *   arrastrar para desplazar, rueda para zoom; botones +/− para mobile.
 * - La exportación 4K va siempre por la CPU: sirve a cualquier profundidad.
 * ---------------------------------------------------------------------- */

export default function Plane() {
  const { language } = useLanguage();
  const [settings, update] = useSettings();
  const palIdx = settings.palette;
  const [view, setView] = useState({ cx: -0.5, cy: 0, span: INITIAL_SPAN });
  const [maxIter, setMaxIter] = useState(200);
  const [rendering, setRendering] = useState(false);
  const [engine, setEngine] = useState("cpu"); // el que dibujó la vista actual
  const [presetLabel, setPresetLabel] = useState(PRESETS[0].label);
  const [exportPct, setExportPct] = useState(null); // null = no exportando

  const boxRef = useRef(null); // recibe el puntero
  const canvasRef = useRef(null); // CPU (2D)
  const glCanvasRef = useRef(null); // GPU (WebGL2), encima; uno por montaje
  const glRef = useRef(null);
  const offRef = useRef(null); // canvas offscreen para el preview escalado
  const sizeRef = useRef({ cw: 1, ch: 1 }); // resolución interna actual
  const renderToken = useRef(0); // cancela renders full obsoletos
  // Espejo de los parámetros para los handlers de puntero sin recrear listeners.
  // Declarado antes que los efectos que renderizan, así corre primero.
  const stateRef = useRef({ view, maxIter, palIdx });
  useEffect(() => {
    stateRef.current = { view, maxIter, palIdx };
  });

  // Preview de baja resolución, síncrono e instantáneo: da feedback inmediato.
  const renderPreview = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { cw, ch } = sizeRef.current;
    const { view: v, maxIter: mi, palIdx: pi } = stateRef.current;
    // Tamaño fijo (lado mayor ≈ PREVIEW_MAX), independiente de la resolución full.
    const q = Math.min(1, PREVIEW_MAX / Math.max(cw, ch));
    const rw = Math.max(1, Math.round(cw * q));
    const rh = Math.max(1, Math.round(ch * q));
    const off = (offRef.current ??= document.createElement("canvas"));
    off.width = rw;
    off.height = rh;
    const octx = off.getContext("2d");
    const img = octx.createImageData(rw, rh);
    computeRows(img.data, rw, rh, v.cx, v.cy, v.span, Math.min(mi, 140), PALETTES[pi], 0, rh);
    octx.putImageData(img, 0, 0);
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(off, 0, 0, cw, ch);
  }, []);

  // Render completo, progresivo (por franjas con presupuesto de tiempo) y
  // cancelable. Dibuja encima del preview refinando de arriba hacia abajo.
  const renderFull = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const id = ++renderToken.current;
    const { cw, ch } = sizeRef.current;
    const { view: v, maxIter: mi, palIdx: pi } = stateRef.current;
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(cw, ch);
    const data = img.data;
    let py = 0;
    setRendering(true);
    const chunk = () => {
      if (id !== renderToken.current) return; // cancelado por un render más nuevo
      const start = performance.now();
      const from = py;
      while (py < ch && performance.now() - start < 14) {
        const next = Math.min(ch, py + 8);
        computeRows(data, cw, ch, v.cx, v.cy, v.span, mi, PALETTES[pi], py, next);
        py = next;
      }
      // Sólo blitea las filas recién calculadas (deja el preview debajo del resto).
      ctx.putImageData(img, 0, 0, 0, from, cw, py - from);
      if (py < ch) requestAnimationFrame(chunk);
      else setRendering(false);
    };
    requestAnimationFrame(chunk);
  }, []);

  // La vista actual con el motor que le toca: la GPU mientras el float
  // alcance, si no la CPU.
  const render = useCallback(() => {
    const { view: v, maxIter: mi, palIdx: pi } = stateRef.current;
    const gl = glRef.current;
    if (gl && !gl.lost() && gpuFits(v, sizeRef.current.cw)) {
      renderToken.current++; // corta un render de CPU en curso
      setRendering(false);
      gl.draw({ view: v, iter: mi, palette: PALETTES[pi] });
      glCanvasRef.current.style.visibility = "visible";
      setEngine("gpu");
      return;
    }
    if (glCanvasRef.current) glCanvasRef.current.style.visibility = "hidden";
    setEngine("cpu");
    renderPreview();
    renderFull();
  }, [renderPreview, renderFull]);

  // Ajusta la resolución interna de los dos lienzos a su tamaño en pantalla (con tope).
  const resize = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return false;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return false;
    // Renderizar a la densidad real del display (cap a 2x) para que se vea
    // nítido en pantallas HiDPI; el cap por MAX_INTERNAL evita lienzos gigantes.
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let cw = Math.round(rect.width * dpr);
    let ch = Math.round(rect.height * dpr);
    const longest = Math.max(cw, ch);
    if (longest > MAX_INTERNAL) {
      const k = MAX_INTERNAL / longest;
      cw = Math.round(cw * k);
      ch = Math.round(ch * k);
    }
    if (cw === sizeRef.current.cw && ch === sizeRef.current.ch) return false;
    sizeRef.current = { cw, ch };
    for (const c of [canvas, glCanvasRef.current]) {
      if (!c) continue;
      c.width = cw;
      c.height = ch;
    }
    return true;
  }, []);

  // Re-render ante cualquier cambio de parámetros (vista, iteraciones, paleta).
  useEffect(() => {
    render();
  }, [view, maxIter, palIdx, render]);

  // GPU (si hay WebGL2), tamaño inicial + ResizeObserver.
  useEffect(() => {
    const glCanvas = mountCanvas(boxRef.current);
    canvasRef.current.after(glCanvas);
    glCanvasRef.current = glCanvas;
    glRef.current = createPlaneGl(glCanvas, { onLost: () => render() });
    sizeRef.current = { cw: 1, ch: 1 }; // el lienzo nuevo empieza sin tamaño
    resize();
    render();
    const ro = new ResizeObserver(() => {
      if (resize()) render();
    });
    if (canvasRef.current) ro.observe(canvasRef.current);
    const token = renderToken;
    return () => {
      ro.disconnect();
      token.current++; // corta un render de CPU en curso
      glRef.current?.destroy();
      glRef.current = null;
      glCanvas.remove();
      glCanvasRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Zoom manteniendo fijo el punto (px, py) en coordenadas de pantalla.
  const zoomAt = useCallback((px, py, factor) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const aspect = rect.height / rect.width;
    setView((v) => zoomView(v, px / rect.width, py / rect.height, aspect, factor));
  }, []);

  // Rueda del mouse: zoom hacia el cursor (listener nativo para poder cancelar el scroll).
  useEffect(() => {
    const canvas = boxRef.current;
    if (!canvas) return;
    const onWheel = (e) => {
      e.preventDefault();
      const rect = canvas.getBoundingClientRect();
      zoomAt(e.clientX - rect.left, e.clientY - rect.top, e.deltaY > 0 ? 1.22 : 1 / 1.22);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  // Puntero: arrastrar = desplazar; clic/tap corto = acercar (shift/alt = alejar).
  const drag = useRef(null);
  const onPointerDown = (e) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false };
  };
  const onPointerMove = (e) => {
    const d = drag.current;
    if (!d) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const dxp = e.clientX - d.x;
    const dyp = e.clientY - d.y;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 4) d.moved = true;
    if (!d.moved) return;
    d.x = e.clientX;
    d.y = e.clientY;
    setView((v) => panView(v, dxp / rect.width, dyp / rect.height, rect.height / rect.width));
  };
  const onPointerUp = (e) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved) {
      const rect = e.currentTarget.getBoundingClientRect();
      const out = e.shiftKey || e.altKey;
      zoomAt(e.clientX - rect.left, e.clientY - rect.top, out ? 2 : 0.5);
    }
  };

  const applyPreset = (pr) => {
    setPresetLabel(pr.label);
    setMaxIter(pr.iter);
    setView({ cx: pr.cx, cy: pr.cy, span: pr.span });
  };
  const reset = () => applyPreset(PRESETS[0]);
  const zoomCenter = (factor) => {
    const c = canvasRef.current?.getBoundingClientRect();
    if (c) zoomAt(c.width / 2, c.height / 2, factor);
  };

  // Renderiza la vista actual a 4K (offscreen, progresivo, en la CPU) y la
  // abre como JPG en una pestaña nueva.
  const exportHighRes = useCallback(() => {
    if (exportPct !== null) return; // ya hay una exportación en curso
    const { cw, ch } = sizeRef.current;
    const { view: v, maxIter: mi, palIdx: pi } = stateRef.current;
    const { W, H } = exportDims(cw, ch, 3840);
    const tab = exportTab("Mandelbrot 4K", W, H);

    const off = document.createElement("canvas");
    off.width = W;
    off.height = H;
    const octx = off.getContext("2d");
    const img = octx.createImageData(W, H);
    const data = img.data;
    let py = 0;
    setExportPct(0);

    const step = () => {
      const start = performance.now();
      while (py < H && performance.now() - start < 24) {
        const next = Math.min(H, py + 4);
        computeRows(data, W, H, v.cx, v.cy, v.span, mi, PALETTES[pi], py, next);
        py = next;
      }
      setExportPct(Math.round((py / H) * 100));
      if (py < H) {
        requestAnimationFrame(step);
        return;
      }
      octx.putImageData(img, 0, 0);
      tab.show(off, () => setExportPct(null));
    };
    requestAnimationFrame(step);
  }, [exportPct]);

  const zoomLevel = INITIAL_SPAN / view.span;
  const fmtZoom = zoomLevel >= 1000
    ? `${(zoomLevel / 1000).toFixed(1)}k×`
    : `${zoomLevel.toFixed(zoomLevel < 10 ? 1 : 0)}×`;
  const nearLimit = view.span <= MIN_SPAN * 50;

  const txt = {
    es: {
      zoomIn: "Acercar",
      zoomOut: "Alejar",
      resetView: "Reiniciar vista",
      canvasHelp1: "Toca/clic para acercar · arrastra para mover · rueda para zoom ·",
      canvasHelp2: "shift+clic",
      canvasHelp3: "para alejar",
      spots: "Lugares",
      detail: "Detalle",
      iterations: "Iteraciones",
      iterHint: "Mas iteraciones = mas detalle en lo profundo (y render mas lento).",
      coords: "Coordenadas",
      engine: "Motor",
      gpu: "GPU, en tiempo real",
      cpu: "CPU, zoom profundo",
      engineHint: "La GPU dibuja toda la vista en cada cuadro mientras le alcanza la precision; mas hondo sigue la CPU, en double.",
      limitWarn: "Cerca del limite de precision (double): mas zoom se ve pixelado.",
    },
    en: {
      zoomIn: "Zoom in",
      zoomOut: "Zoom out",
      resetView: "Reset view",
      canvasHelp1: "Tap/click to zoom in · drag to pan · wheel to zoom ·",
      canvasHelp2: "shift+click",
      canvasHelp3: "to zoom out",
      spots: "Spots",
      detail: "Detail",
      iterations: "Iterations",
      iterHint: "More iterations = more detail in deep zones (and slower render).",
      coords: "Coordinates",
      engine: "Engine",
      gpu: "GPU, real time",
      cpu: "CPU, deep zoom",
      engineHint: "The GPU draws the whole view every frame while its precision holds; deeper, the CPU takes over in double.",
      limitWarn: "Near floating-point precision limits: extra zoom may look pixelated.",
    },
    pt: {
      zoomIn: "Aproximar",
      zoomOut: "Afastar",
      resetView: "Reiniciar visão",
      canvasHelp1: "Toque/clique para aproximar · arraste para mover · roda para zoom ·",
      canvasHelp2: "shift+clique",
      canvasHelp3: "para afastar",
      spots: "Lugares",
      detail: "Detalhe",
      iterations: "Iterações",
      iterHint: "Mais iterações = mais detalhe nas profundezas (e render mais lento).",
      coords: "Coordenadas",
      engine: "Motor",
      gpu: "GPU, em tempo real",
      cpu: "CPU, zoom profundo",
      engineHint: "A GPU desenha a visão inteira a cada quadro enquanto a precisão aguenta; mais fundo, a CPU assume em double.",
      limitWarn: "Perto do limite de precisão (double): mais zoom fica pixelado.",
    },
    fr: {
      zoomIn: "Zoom avant",
      zoomOut: "Zoom arrière",
      resetView: "Réinitialiser la vue",
      canvasHelp1: "Touche/clique pour zoomer · glisse pour déplacer · molette pour zoomer ·",
      canvasHelp2: "maj+clic",
      canvasHelp3: "pour dézoomer",
      spots: "Lieux",
      detail: "Détail",
      iterations: "Itérations",
      iterHint: "Plus d'itérations = plus de détail en profondeur (et un rendu plus lent).",
      coords: "Coordonnées",
      engine: "Moteur",
      gpu: "GPU, en temps réel",
      cpu: "CPU, zoom profond",
      engineHint: "Le GPU dessine toute la vue à chaque image tant que sa précision suffit ; plus profond, le CPU prend le relais en double.",
      limitWarn: "Près de la limite de précision (double) : un zoom de plus devient pixelisé.",
    },
  }[language];

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      {/* Lienzo (primero en mobile, a la derecha en desktop) */}
      <section className="lg:order-2 lg:col-span-8">
        <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
          <div className="relative h-[58vh] w-full sm:h-[66vh]">
            <div
              ref={boxRef}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              className="absolute inset-0 cursor-crosshair select-none"
              style={{ touchAction: "none" }}
            >
              <canvas ref={canvasRef} className="absolute inset-0 block h-full w-full" />
            </div>
            <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-2 rounded-full border border-fuchsia-500/40 bg-slate-950/70 px-3 py-1.5 text-xs font-medium text-fuchsia-300 backdrop-blur">
              {rendering ? <Loader2 size={14} className="animate-spin" /> : engine === "gpu" ? <Zap size={14} /> : <Cpu size={14} />}
              {fmtZoom}
            </div>
            {/* Controles flotantes de zoom (cómodos en mobile) */}
            <div className="absolute bottom-3 right-3 flex flex-col gap-2">
              <IconBtn onClick={() => zoomCenter(0.5)} title={txt.zoomIn}><Plus size={18} /></IconBtn>
              <IconBtn onClick={() => zoomCenter(2)} title={txt.zoomOut}><Minus size={18} /></IconBtn>
              <IconBtn onClick={reset} title={txt.resetView}><RotateCcw size={16} /></IconBtn>
            </div>
          </div>
          <p className="border-t border-slate-800 px-3 py-2 text-center text-[11px] text-slate-500">
            {txt.canvasHelp1}
            <span className="text-slate-400"> {txt.canvasHelp2}</span> {txt.canvasHelp3}
          </p>
        </div>
      </section>

      {/* Controles */}
      <section className="space-y-4 lg:order-1 lg:col-span-4">
        <ExportButton pct={exportPct} onClick={exportHighRes} />

        <Card title={txt.spots} icon={<MapPin size={15} />}>
          <div className="grid grid-cols-2 gap-2 pt-1">
            {PRESETS.map((pr) => (
              <Choice key={pr.label.es} active={pr.label === presetLabel} onClick={() => applyPreset(pr)}>
                {localizeText(pr.label, language)}
              </Choice>
            ))}
          </div>
        </Card>

        <PalettePicker value={palIdx} onChange={(palette) => update({ palette })} />

        <Card title={txt.detail} icon={<Sparkles size={15} />}>
          <Slider label={txt.iterations} value={maxIter} min={50} max={1200} step={50} onChange={setMaxIter} hint={txt.iterHint} />
        </Card>

        <Card title={txt.coords} icon={<MapPin size={15} />}>
          <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 pt-1 font-mono text-[11px]">
            <dt className="text-slate-500">re</dt>
            <dd className="truncate text-right text-slate-300">{view.cx.toPrecision(10)}</dd>
            <dt className="text-slate-500">im</dt>
            <dd className="truncate text-right text-slate-300">{view.cy.toPrecision(10)}</dd>
            <dt className="text-slate-500">zoom</dt>
            <dd className="text-right text-fuchsia-300">{fmtZoom}</dd>
            <dt className="text-slate-500">{txt.engine}</dt>
            <dd className="text-right text-slate-300">{engine === "gpu" ? txt.gpu : txt.cpu}</dd>
          </dl>
          <p className="mt-2 text-[10px] leading-relaxed text-slate-600">{txt.engineHint}</p>
          {nearLimit && (
            <p className="mt-2 text-[10px] leading-relaxed text-amber-400/80">
              {txt.limitWarn}
            </p>
          )}
        </Card>
      </section>
    </div>
  );
}
