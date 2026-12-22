import { useSyncExternalStore } from "react";
import { Gauge, Move, RotateCcw, Zap } from "lucide-react";
import { DEFAULTS, MOTIONS, QUALITIES, useSettings } from "./settings";
import { loadSettings as loadShow, saveSettings as saveShow } from "./visuals/showSettings";
import { Card, Choice, PalettePicker, Slider } from "./ui";
import { useLanguage } from "../../i18n/LanguageProvider";

// The Ajustes tab: what the other three share. Changes apply at once and
// persist in this browser.

const showStorage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

// The strobe is the show's (showSettings.js), read through a store so the
// prerender (full strobe) and the browser's stored level never clash.
const strobeListeners = new Set();
const subscribeStrobe = (fn) => {
  strobeListeners.add(fn);
  return () => strobeListeners.delete(fn);
};
const readStrobe = () => loadShow(showStorage()).strobe;
function writeStrobe(value) {
  saveShow(showStorage(), { ...loadShow(showStorage()), strobe: value });
  for (const fn of strobeListeners) fn();
}

const TEXT = {
  es: {
    quality: "Calidad del 3D",
    qualities: { high: "Alta", medium: "Media", low: "Baja" },
    qualityHint: "La resolución con la que el 3D refina cada vista. Bajala si el equipo sufre.",
    motion: "Movimiento",
    motions: { system: "Como el sistema", calm: "Reducido", full: "Completo" },
    motionHint: "Reducido saca el temblor de cámara de los visuales y los giros del vuelo.",
    strobe: "Estrobo de los visuales",
    strobeHint: "Los visuales destellan en los drops: a 0 no destellan nunca.",
    reset: "Volver a los valores de fábrica",
  },
  en: {
    quality: "3D quality",
    qualities: { high: "High", medium: "Medium", low: "Low" },
    qualityHint: "The resolution the 3D refines each view at. Turn it down if the device struggles.",
    motion: "Motion",
    motions: { system: "As the system", calm: "Reduced", full: "Full" },
    motionHint: "Reduced removes the visuals' camera shake and the flight's turns.",
    strobe: "Visuals strobe",
    strobeHint: "The visuals flash on the drops: at 0 they never flash.",
    reset: "Back to the defaults",
  },
  pt: {
    quality: "Qualidade do 3D",
    qualities: { high: "Alta", medium: "Média", low: "Baixa" },
    qualityHint: "A resolução com que o 3D refina cada visão. Baixe se o aparelho sofrer.",
    motion: "Movimento",
    motions: { system: "Como o sistema", calm: "Reduzido", full: "Completo" },
    motionHint: "Reduzido tira o tremor de câmera dos visuais e as curvas do voo.",
    strobe: "Estrobo dos visuais",
    strobeHint: "Os visuais piscam nos drops: em 0 nunca piscam.",
    reset: "Voltar aos valores de fábrica",
  },
  fr: {
    quality: "Qualité de la 3D",
    qualities: { high: "Haute", medium: "Moyenne", low: "Basse" },
    qualityHint: "La résolution à laquelle la 3D affine chaque vue. Baisse-la si l'appareil peine.",
    motion: "Mouvement",
    motions: { system: "Comme le système", calm: "Réduit", full: "Complet" },
    motionHint: "Réduit enlève le tremblement de caméra des visuels et les virages du vol.",
    strobe: "Stroboscope des visuels",
    strobeHint: "Les visuels clignotent sur les drops : à 0 ils ne clignotent jamais.",
    reset: "Revenir aux réglages d'usine",
  },
};

export default function SettingsTab() {
  const { language } = useLanguage();
  const txt = TEXT[language];
  const [settings, update] = useSettings();
  const strobe = useSyncExternalStore(subscribeStrobe, readStrobe, () => 1);
  const changeStrobe = (pct) => writeStrobe(pct / 100);

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <PalettePicker value={settings.palette} onChange={(palette) => update({ palette })} />
      <div className="space-y-4">
        <Card title={txt.quality} icon={<Gauge size={15} />}>
          <div className="grid grid-cols-3 gap-2 pt-2">
            {Object.keys(QUALITIES).map((q) => (
              <Choice key={q} active={settings.quality === q} onClick={() => update({ quality: q })}>
                {txt.qualities[q]}
              </Choice>
            ))}
          </div>
          <p className="mt-2 text-[10px] leading-relaxed text-slate-600">{txt.qualityHint}</p>
        </Card>
        <Card title={txt.motion} icon={<Move size={15} />}>
          <div className="grid grid-cols-3 gap-2 pt-2">
            {MOTIONS.map((m) => (
              <Choice key={m} active={settings.motion === m} onClick={() => update({ motion: m })}>
                {txt.motions[m]}
              </Choice>
            ))}
          </div>
          <p className="mt-2 text-[10px] leading-relaxed text-slate-600">{txt.motionHint}</p>
        </Card>
        <Card title={txt.strobe} icon={<Zap size={15} />}>
          <Slider
            label={txt.strobe}
            value={Math.round(strobe * 100)}
            shown={`${Math.round(strobe * 100)}%`}
            min={0}
            max={100}
            step={5}
            onChange={changeStrobe}
            hint={txt.strobeHint}
          />
        </Card>
        <button
          type="button"
          onClick={() => {
            update(DEFAULTS);
            changeStrobe(100);
          }}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900 px-4 py-3 text-sm text-slate-300 transition-colors hover:border-slate-600 hover:text-slate-100"
        >
          <RotateCcw size={15} />
          {txt.reset}
        </button>
      </div>
    </div>
  );
}
