import { Link, useParams } from "react-router";
import { Sparkles } from "lucide-react";
import Plane from "./plane/Plane";
import Space from "./space/Space";
import Visuals from "./visuals/Visuals";
import SettingsTab from "./SettingsTab";
import { localizeText, useLanguage } from "../../i18n/LanguageProvider";

/* -------------------------------------------------------------------------
 * Fractal Lab: one app, four tabs, each its own page (registry `modes`):
 *   /app/fractal-lab            2D   the Mandelbrot set, GPU while float holds, CPU deeper
 *   /app/fractal-lab/3d         3D   the Mandelbulb, and the show's 3D scenes to fly
 *   /app/fractal-lab/visuales        the show that follows the music (Trance Lab's 🌀)
 *   /app/fractal-lab/ajustes         what the tabs share (settings.js)
 * It was /app/mandelbrot: charts/agu-spa redirects there.
 * ---------------------------------------------------------------------- */

const TABS = [
  { mode: undefined, label: { es: "2D", en: "2D", pt: "2D", fr: "2D" }, Tab: Plane },
  { mode: "3d", label: { es: "3D", en: "3D", pt: "3D", fr: "3D" }, Tab: Space },
  { mode: "visuales", label: { es: "Visuales", en: "Visuals", pt: "Visuais", fr: "Visuels" }, Tab: Visuals },
  { mode: "ajustes", label: { es: "Ajustes", en: "Settings", pt: "Ajustes", fr: "Réglages" }, Tab: SettingsTab },
];

const SUBTITLE = {
  "2d": { es: "Mandelbrot · z <- z^2 + c · zoom hasta el limite del double", en: "Mandelbrot · z <- z^2 + c · zoom until double precision limits", pt: "Mandelbrot · z <- z^2 + c · zoom até o limite do double", fr: "Mandelbrot · z <- z^2 + c · zoom jusqu'à la limite du double" },
  "3d": { es: "raymarching en la GPU · Mandelbulb y escenas para volar", en: "raymarched on the GPU · the Mandelbulb and scenes to fly through", pt: "raymarching na GPU · Mandelbulb e cenas para voar", fr: "raymarching sur le GPU · le Mandelbulb et des scènes à survoler" },
  visuales: { es: "fractales y texturas que siguen la musica", en: "fractals and textures that follow the music", pt: "fractais e texturas que seguem a música", fr: "fractales et textures qui suivent la musique" },
  ajustes: { es: "lo que comparten las pestañas", en: "what the tabs share", pt: "o que as abas compartilham", fr: "ce que partagent les onglets" },
};

const tabPath = (mode) => (mode ? `/app/fractal-lab/${mode}` : "/app/fractal-lab");

export default function FractalLab() {
  const { language } = useLanguage();
  const { mode } = useParams();
  const { Tab } = TABS.find((t) => t.mode === mode) ?? TABS[0];

  return (
    <div className="w-full min-h-full bg-slate-950 p-4 font-sans text-slate-100 sm:p-6">
      <div className="mx-auto max-w-6xl">
        <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="rounded-lg border border-slate-800 bg-slate-900 p-2">
              <Sparkles size={20} style={{ color: "#c026d3" }} />
            </div>
            <div>
              <h1 className="text-lg font-semibold tracking-tight sm:text-xl">Fractal Lab</h1>
              <p className="font-mono text-xs text-slate-500">{localizeText(SUBTITLE[mode ?? "2d"], language)}</p>
            </div>
          </div>
          <nav className="flex rounded-xl border border-slate-800 bg-slate-900 p-1 text-sm">
            {TABS.map((t) => {
              const active = t.mode === mode;
              return (
                <Link
                  key={t.mode ?? "2d"}
                  to={tabPath(t.mode)}
                  aria-current={active ? "page" : undefined}
                  className={`rounded-lg px-3 py-1.5 transition-colors ${
                    active ? "bg-fuchsia-500/20 text-fuchsia-200" : "text-slate-400 hover:text-slate-100"
                  }`}
                >
                  {localizeText(t.label, language)}
                </Link>
              );
            })}
          </nav>
        </header>
        <Tab key={mode ?? "2d"} />
      </div>
    </div>
  );
}
