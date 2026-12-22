import { useEffect, useRef, useState } from "react";
import { Gauge, RotateCcw, Shuffle } from "lucide-react";
import { lookAround } from "./camera";
import { PALETTES } from "../plane/mandelbrot";
import { mountCanvas, paletteUniforms } from "../gl";
import { QUALITIES, stillFor, useSettings } from "../settings";
import { Card, IconBtn, PalettePicker, Slider } from "../ui";
import { useLanguage } from "../../../i18n/LanguageProvider";

// A flight through one of the show's 3D scenes (visuals/shaders.js), with
// no music: the viewer sets the speed and looks around (the shader's
// uLook), in the app's palette. The tunnels (kifs, gyroid) go both ways down
// their path; the reef's flight (flight.js) steers through its gaps, forward.

// How far each scene flies per second at speed 1: the show's pace at about 0.5.
const PACE = { kifs: 1.2, gyroid: 1, coral: 2 };
const WHEEL_STEP = 0.1;

const TEXT = {
  es: {
    speed: "Velocidad",
    speedHint: "La rueda también la cambia; en los túneles, por debajo de 0 vas para atrás.",
    flight: "Vuelo",
    variant: "Otra variante",
    look: "Mirar al frente",
    help: "Arrastrá para mirar alrededor · rueda para acelerar o frenar · doble clic para mirar al frente",
    noWebgl: "Este navegador no tiene WebGL2: el 3D no puede correr acá.",
  },
  en: {
    speed: "Speed",
    speedHint: "The wheel changes it too; in the tunnels, below 0 you fly backwards.",
    flight: "Flight",
    variant: "Another variant",
    look: "Look ahead",
    help: "Drag to look around · wheel to speed up or slow down · double click to look ahead",
    noWebgl: "This browser has no WebGL2: the 3D cannot run here.",
  },
  pt: {
    speed: "Velocidade",
    speedHint: "A roda também muda; nos túneis, abaixo de 0 você vai para trás.",
    flight: "Voo",
    variant: "Outra variante",
    look: "Olhar para a frente",
    help: "Arraste para olhar em volta · roda para acelerar ou frear · duplo clique para olhar para a frente",
    noWebgl: "Este navegador não tem WebGL2: o 3D não roda aqui.",
  },
  fr: {
    speed: "Vitesse",
    speedHint: "La molette la change aussi ; dans les tunnels, sous 0 tu recules.",
    flight: "Vol",
    variant: "Autre variante",
    look: "Regarder devant",
    help: "Glisse pour regarder autour · molette pour accélérer ou freiner · double-clic pour regarder devant",
    noWebgl: "Ce navigateur n'a pas WebGL2 : la 3D ne peut pas tourner ici.",
  },
};

const randomVars = () => [Math.random(), Math.random(), Math.random(), Math.random()];
const clampSpeed = (id, v) => Math.round(Math.min(2, Math.max(id === "coral" ? 0 : -2, v)) * 100) / 100;

export default function FlightView({ id }) {
  const { language } = useLanguage();
  const txt = TEXT[language];
  const [settings, update] = useSettings();
  const [speed, setSpeed] = useState(0.5);
  const [noGl, setNoGl] = useState(false);
  const boxRef = useRef(null); // takes the pointer; the canvas is one per mount
  // What the frame loop reads: changed by the controls without restarting it.
  const live = useRef({ speed, look: { yaw: 0, pitch: 0 }, vars: randomVars(), palette: settings.palette });
  useEffect(() => {
    live.current.speed = speed;
    live.current.palette = settings.palette;
  }, [speed, settings.palette]);

  useEffect(() => {
    let raf = 0;
    let renderer = null;
    let cancelled = false;
    const canvas = mountCanvas(boxRef.current);
    Promise.all([import("../visuals/renderer.js"), import("../visuals/flight.js")]).then(([{ createRenderer }, { createFlight }]) => {
      if (cancelled) return;
      renderer = createRenderer(canvas, { sceneIds: [id], level: QUALITIES[settings.quality] });
      if (!renderer) return setNoGl(true);
      const flight = id === "coral" ? createFlight({ turns: !stillFor(settings.motion) }) : null;
      let time = 0;
      let travel = 0;
      let prev = performance.now();
      const loop = (now) => {
        raf = requestAnimationFrame(loop);
        const dt = Math.min(100, now - prev);
        prev = now;
        const { speed: v, look, vars, palette } = live.current;
        const seconds = dt / 1000;
        time += seconds * 0.6;
        travel += seconds * v * PACE[id];
        const fl = flight?.({ time: now, energy: 0.35, playing: false, hits: [], layers: new Set(), bar: 0 }, seconds * v * PACE[id], 0, vars);
        renderer.render({
          uniforms: {
            uTime: time,
            uBeats: time * 2,
            uBeat: (time * 2) % 1,
            uBar: ((time * 2) / 4) % 1,
            uEnergy: 0.35,
            // No music: the glows the lead, the hats and the beat light in the
            // show burn steady instead, or the gyroid and the reef go dark.
            uMusic: 1,
            uLead: 0.3,
            uPerc: 0.3,
            uLow: [0.2, 0.2, 0.2],
            uShake: [0, 0, 0],
            uEye: fl?.eye ?? [0, 0, 0],
            uAhead: fl?.ahead ?? [0, 0, 1],
            uReach: fl?.reach ?? [0, 0, 1],
            uLook: [look.yaw, look.pitch, 1, travel],
            ...paletteUniforms(PALETTES[palette]),
          },
          scene: { id, palette: -1, vars },
          previous: null,
          seconds,
          post: { uMix: 1, uStrobe: 0, uInvert: 0, uTrails: 0.25, uHaze: 0.3, uGrain: 0.04 },
        });
        renderer.adapt(dt);
      };
      raf = requestAnimationFrame(loop);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      renderer?.destroy();
      canvas.remove();
    };
  }, [id, settings.quality, settings.motion]);

  // Drag looks around; the wheel speeds up and slows down.
  const drag = useRef(null);
  const onPointerDown = (e) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerMove = (e) => {
    const d = drag.current;
    if (!d) return;
    const h = e.currentTarget.clientHeight || 1;
    live.current.look = lookAround(live.current.look, (e.clientX - d.x) / h, (e.clientY - d.y) / h);
    d.x = e.clientX;
    d.y = e.clientY;
  };
  const onPointerUp = () => {
    drag.current = null;
  };
  const ahead = () => {
    live.current.look = { yaw: 0, pitch: 0 };
  };

  useEffect(() => {
    const box = boxRef.current;
    const onWheel = (e) => {
      e.preventDefault();
      setSpeed((v) => clampSpeed(id, v + (e.deltaY < 0 ? WHEEL_STEP : -WHEEL_STEP)));
    };
    box.addEventListener("wheel", onWheel, { passive: false });
    return () => box.removeEventListener("wheel", onWheel);
  }, [id]);

  return (
    <>
      <section className="lg:order-2 lg:col-span-8">
        <div className="overflow-hidden rounded-xl border border-slate-800 bg-black">
          <div className="relative h-[58vh] w-full sm:h-[66vh]">
            <div
              ref={boxRef}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onDoubleClick={ahead}
              className="absolute inset-0 cursor-grab select-none active:cursor-grabbing"
              style={{ touchAction: "none" }}
            />
            {noGl && <p className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-slate-400">{txt.noWebgl}</p>}
            <div className="absolute bottom-3 right-3 flex flex-col gap-2">
              <IconBtn onClick={ahead} title={txt.look}><RotateCcw size={16} /></IconBtn>
            </div>
          </div>
          <p className="border-t border-slate-800 px-3 py-2 text-center text-[11px] text-slate-500">{txt.help}</p>
        </div>
      </section>

      <section className="space-y-4 lg:order-1 lg:col-span-4">
        <Card title={txt.flight} icon={<Gauge size={15} />}>
          <Slider
            label={txt.speed}
            value={speed}
            shown={speed.toFixed(2)}
            min={id === "coral" ? 0 : -2}
            max={2}
            step={0.05}
            onChange={(v) => setSpeed(clampSpeed(id, v))}
            hint={txt.speedHint}
          />
          <button
            type="button"
            onClick={() => {
              live.current.vars = randomVars();
            }}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-md border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-300 transition-colors hover:border-slate-600 hover:bg-slate-800"
          >
            <Shuffle size={14} />
            {txt.variant}
          </button>
        </Card>
        <PalettePicker value={settings.palette} onChange={(palette) => update({ palette })} />
      </section>
    </>
  );
}
