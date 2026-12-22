import { useCallback, useEffect, useRef, useState } from "react";
import { Crosshair, Minus, Plus, RotateCcw, Sparkles } from "lucide-react";
import { HOME, cameraOf, pan, rayAt, retarget, rotate, zoom } from "./camera";
import { DETAILS, FOCAL, ITER, POWER, march } from "./mandelbulb";
import { createBulbGl } from "./bulbGl";
import { mountCanvas } from "../gl";
import { PALETTES, exportDims } from "../plane/mandelbrot";
import { QUALITIES, useSettings } from "../settings";
import { Card, Choice, ExportButton, IconBtn, PalettePicker, Slider } from "../ui";
import { exportTab } from "../exportTab";
import { useLanguage } from "../../../i18n/LanguageProvider";

// The Mandelbulb explorer: drag to turn it, wheel or pinch to come closer,
// right-drag (or shift, or two fingers) to slide, double-click a spot to
// circle it. Every change draws a quick preview at once; once the view holds
// still for SETTLE_MS it sharpens, strip by strip (bulbGl.js).

const SETTLE_MS = 160;
const PREVIEW = 0.4; // the preview's share of the sharp frame's size
const WHEEL = 1.18;

const TEXT = {
  es: {
    zoomIn: "Acercar",
    zoomOut: "Alejar",
    reset: "Volver al principio",
    help: "Arrastrá para girar · rueda o pellizco para acercarte · clic derecho, shift o dos dedos para mover · doble clic en un punto para orbitarlo",
    shape: "Forma",
    power: "Potencia",
    powerHint: "El exponente de z^n + c: 8 es el Mandelbulb clásico.",
    iter: "Iteraciones",
    iterHint: "Más iteraciones = más detalle en la superficie (y más lento).",
    detail: "Nitidez",
    details: { fine: "Fina", normal: "Normal", fast: "Rápida" },
    where: "Cámara",
    target: "mira a",
    dist: "distancia",
    noWebgl: "Este navegador no tiene WebGL2: el 3D no puede correr acá.",
  },
  en: {
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    reset: "Back to the start",
    help: "Drag to turn · wheel or pinch to come closer · right click, shift or two fingers to slide · double click a spot to orbit it",
    shape: "Shape",
    power: "Power",
    powerHint: "The exponent of z^n + c: 8 is the classic Mandelbulb.",
    iter: "Iterations",
    iterHint: "More iterations = more detail on the surface (and slower).",
    detail: "Sharpness",
    details: { fine: "Fine", normal: "Normal", fast: "Fast" },
    where: "Camera",
    target: "looks at",
    dist: "distance",
    noWebgl: "This browser has no WebGL2: the 3D cannot run here.",
  },
  pt: {
    zoomIn: "Aproximar",
    zoomOut: "Afastar",
    reset: "Voltar ao início",
    help: "Arraste para girar · roda ou pinça para chegar perto · clique direito, shift ou dois dedos para mover · duplo clique num ponto para orbitá-lo",
    shape: "Forma",
    power: "Potência",
    powerHint: "O expoente de z^n + c: 8 é o Mandelbulb clássico.",
    iter: "Iterações",
    iterHint: "Mais iterações = mais detalhe na superfície (e mais lento).",
    detail: "Nitidez",
    details: { fine: "Fina", normal: "Normal", fast: "Rápida" },
    where: "Câmera",
    target: "olha para",
    dist: "distância",
    noWebgl: "Este navegador não tem WebGL2: o 3D não roda aqui.",
  },
  fr: {
    zoomIn: "Zoom avant",
    zoomOut: "Zoom arrière",
    reset: "Revenir au début",
    help: "Glisse pour tourner · molette ou pincement pour t'approcher · clic droit, maj ou deux doigts pour déplacer · double-clic sur un point pour orbiter autour",
    shape: "Forme",
    power: "Puissance",
    powerHint: "L'exposant de z^n + c : 8 est le Mandelbulb classique.",
    iter: "Itérations",
    iterHint: "Plus d'itérations = plus de détail en surface (et plus lent).",
    detail: "Netteté",
    details: { fine: "Fine", normal: "Normale", fast: "Rapide" },
    where: "Caméra",
    target: "vise",
    dist: "distance",
    noWebgl: "Ce navigateur n'a pas WebGL2 : la 3D ne peut pas tourner ici.",
  },
};

export default function BulbView() {
  const { language } = useLanguage();
  const txt = TEXT[language];
  const [settings, update] = useSettings();
  const [orbit, setOrbit] = useState(HOME);
  const [power, setPower] = useState(POWER.start);
  const [iter, setIter] = useState(ITER.start);
  const [detail, setDetail] = useState("normal");
  const [exportPct, setExportPct] = useState(null);
  const [noGl, setNoGl] = useState(false);

  const boxRef = useRef(null); // takes the pointer
  const canvasRef = useRef(null); // one per mount (mountCanvas)
  const glRef = useRef(null);
  const frame = useRef(0); // the pending animation frame
  const settle = useRef(0); // the timer that starts sharpening
  const job = useRef(null); // the sharpening in progress
  const viewRef = useRef(null);
  const quality = QUALITIES[settings.quality];

  const viewOf = useCallback(
    () => ({ camera: cameraOf(orbit), power, iter, detail: DETAILS[detail], palette: PALETTES[settings.palette] }),
    [orbit, power, iter, detail, settings.palette],
  );

  // A change: the preview on the next frame, sharpening once it holds still.
  const draw = useCallback(() => {
    const gl = glRef.current;
    if (!gl) return;
    job.current = null;
    clearTimeout(settle.current);
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      gl.preview(viewRef.current, PREVIEW * quality);
      settle.current = setTimeout(() => {
        job.current = gl.sharpen(viewRef.current, quality);
        function step() {
          frame.current = 0;
          if (!job.current) return;
          if (job.current.step()) job.current = null;
          else frame.current = requestAnimationFrame(step);
        }
        frame.current = requestAnimationFrame(step);
      }, SETTLE_MS);
    });
  }, [quality]);

  const drawRef = useRef(draw);
  useEffect(() => {
    drawRef.current = draw;
    viewRef.current = viewOf();
    draw();
  }, [viewOf, draw]);

  // The canvas at the screen's pixels (2x at most), redrawn on a resize.
  useEffect(() => {
    const canvas = mountCanvas(boxRef.current);
    canvasRef.current = canvas;
    const gl = createBulbGl(canvas, { onLost: () => setNoGl(true) });
    glRef.current = gl;
    if (!gl) {
      setNoGl(true);
      return () => canvas.remove();
    }
    const fit = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width === w && canvas.height === h) return;
      canvas.width = w;
      canvas.height = h;
      drawRef.current();
    };
    fit();
    drawRef.current();
    const ro = new ResizeObserver(fit);
    ro.observe(canvas);
    return () => {
      ro.disconnect();
      clearTimeout(settle.current);
      cancelAnimationFrame(frame.current);
      job.current = null;
      gl.destroy();
      glRef.current = null;
      canvas.remove();
    };
  }, []);

  // Pointers: one turns (or slides, with the right button or shift), two pinch and slide.
  const pointers = useRef(new Map());
  const onPointerDown = (e) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY, slide: e.button === 2 || e.shiftKey });
  };
  const onPointerMove = (e) => {
    const all = pointers.current;
    const p = all.get(e.pointerId);
    if (!p) return;
    const h = e.currentTarget.clientHeight || 1;
    if (all.size === 1) {
      const dx = (e.clientX - p.x) / h;
      const dy = (e.clientY - p.y) / h;
      setOrbit((o) => (p.slide ? pan(o, dx, dy, FOCAL) : rotate(o, dx, dy)));
    } else if (all.size === 2) {
      const [a, b] = [...all.values()];
      const other = a === p ? b : a;
      const before = Math.hypot(p.x - other.x, p.y - other.y);
      const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      const dx = (e.clientX - p.x) / (2 * h);
      const dy = (e.clientY - p.y) / (2 * h);
      setOrbit((o) => pan(zoom(o, before / Math.max(after, 1)), dx, dy, FOCAL));
    }
    p.x = e.clientX;
    p.y = e.clientY;
  };
  const onPointerUp = (e) => pointers.current.delete(e.pointerId);

  useEffect(() => {
    const box = boxRef.current;
    const onWheel = (e) => {
      e.preventDefault();
      setOrbit((o) => zoom(o, e.deltaY > 0 ? WHEEL : 1 / WHEEL));
    };
    box.addEventListener("wheel", onWheel, { passive: false });
    return () => box.removeEventListener("wheel", onWheel);
  }, []);

  // Double-click: the same eye, now circling the spot under the cursor.
  const onDoubleClick = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const camera = cameraOf(orbit);
    const rd = rayAt(camera, FOCAL, (e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height, rect.width / rect.height);
    const pixel = DETAILS[detail] / (rect.height * FOCAL);
    const t = march(camera.eye, rd, { power, iter, pixel });
    if (t !== null) setOrbit((o) => retarget(o, camera.eye.map((v, i) => v + rd[i] * t)));
  };

  const exportHighRes = () => {
    const gl = glRef.current;
    if (!gl || exportPct !== null) return;
    const canvas = canvasRef.current;
    const { W, H } = exportDims(canvas.width, canvas.height, 3840);
    const tab = exportTab("Mandelbulb 4K", W, H);
    const run = gl.exporter(viewRef.current, W, H);
    setExportPct(0);
    const step = () => {
      const { done, canvas: out } = run.step();
      setExportPct(Math.round(done * 100));
      if (done < 1) return void requestAnimationFrame(step);
      if (out) tab.show(out, () => setExportPct(null));
      else setExportPct(null);
      drawRef.current(); // the export used the GPU's state: put the view back
    };
    requestAnimationFrame(step);
  };

  const fmt = (v) => v.toFixed(Math.max(3, Math.min(8, Math.ceil(-Math.log10(orbit.dist)) + 3)));

  return (
    <>
      <section className="lg:order-2 lg:col-span-8">
        <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900">
          <div className="relative h-[58vh] w-full sm:h-[66vh]">
            <div
              ref={boxRef}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onDoubleClick={onDoubleClick}
              onContextMenu={(e) => e.preventDefault()}
              className="absolute inset-0 cursor-grab select-none active:cursor-grabbing"
              style={{ touchAction: "none" }}
            />
            {noGl && <p className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-slate-400">{txt.noWebgl}</p>}
            <div className="absolute bottom-3 right-3 flex flex-col gap-2">
              <IconBtn onClick={() => setOrbit((o) => zoom(o, 0.5))} title={txt.zoomIn}><Plus size={18} /></IconBtn>
              <IconBtn onClick={() => setOrbit((o) => zoom(o, 2))} title={txt.zoomOut}><Minus size={18} /></IconBtn>
              <IconBtn onClick={() => setOrbit(HOME)} title={txt.reset}><RotateCcw size={16} /></IconBtn>
            </div>
          </div>
          <p className="border-t border-slate-800 px-3 py-2 text-center text-[11px] text-slate-500">{txt.help}</p>
        </div>
      </section>

      <section className="space-y-4 lg:order-1 lg:col-span-4">
        <ExportButton pct={exportPct} onClick={exportHighRes} />
        <Card title={txt.shape} icon={<Sparkles size={15} />}>
          <Slider label={txt.power} value={power} min={POWER.min} max={POWER.max} step={1} onChange={setPower} hint={txt.powerHint} />
          <Slider label={txt.iter} value={iter} min={ITER.min} max={ITER.max} step={1} onChange={setIter} hint={txt.iterHint} />
          <p className="pt-3 text-sm text-slate-300">{txt.detail}</p>
          <div className="grid grid-cols-3 gap-2 pt-1.5">
            {Object.keys(DETAILS).map((d) => (
              <Choice key={d} active={detail === d} onClick={() => setDetail(d)}>
                {txt.details[d]}
              </Choice>
            ))}
          </div>
        </Card>
        <PalettePicker value={settings.palette} onChange={(palette) => update({ palette })} />
        <Card title={txt.where} icon={<Crosshair size={15} />}>
          <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1 pt-1 font-mono text-[11px]">
            <dt className="text-slate-500">{txt.target}</dt>
            <dd className="truncate text-right text-slate-300">{orbit.target.map(fmt).join(", ")}</dd>
            <dt className="text-slate-500">{txt.dist}</dt>
            <dd className="text-right text-slate-300">{orbit.dist.toPrecision(3)}</dd>
            <dt className="text-slate-500">zoom</dt>
            <dd className="text-right text-fuchsia-300">{(HOME.dist / orbit.dist).toPrecision(3)}×</dd>
          </dl>
        </Card>
      </section>
    </>
  );
}
