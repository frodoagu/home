import { useEffect, useRef } from "react";
import { Keyboard, Maximize, Mic, Music } from "lucide-react";
import { VISUALS_TEXT } from "./i18n";
import { stillFor, useSettings } from "../settings";
import { Card } from "../ui";
import { useLanguage } from "../../../i18n/LanguageProvider";

// The Visuales tab: the show (show.js, loaded only here). Opened by Trance
// Lab's 🌀 it takes the whole window and follows the sampler (openerSource);
// opened any other way it plays in the page, at rest until 🎤 lets it hear
// the room.

const TEXT = {
  es: {
    fullscreen: "Pantalla completa",
    mic: ["🎤 Micrófono", "Tocá 🎤 en el show (o la tecla M) y sigue la música que suena donde estés: el bombo, los hats, el tempo y los drops."],
    sampler: ["🎛 Trance Lab", "En Trance Lab, 🌀 abre esta página en una ventana propia que sigue al sampler al golpe exacto: escenas por sección, cortes en cada drop y estrobo. Arrastrala al TV o al proyector."],
    keys: "Teclas",
  },
  en: {
    fullscreen: "Full screen",
    mic: ["🎤 Microphone", "Tap 🎤 in the show (or the M key) and it follows the music playing wherever you are: the kick, the hats, the tempo and the drops."],
    sampler: ["🎛 Trance Lab", "In Trance Lab, 🌀 opens this page in a window of its own that follows the sampler to the exact beat: scenes by section, cuts on every drop and the strobe. Drag it onto the TV or the projector."],
    keys: "Keys",
  },
  pt: {
    fullscreen: "Tela cheia",
    mic: ["🎤 Microfone", "Toque 🎤 no show (ou a tecla M) e ele segue a música que toca onde você estiver: o bumbo, os hats, o tempo e os drops."],
    sampler: ["🎛 Trance Lab", "No Trance Lab, 🌀 abre esta página numa janela própria que segue o sampler no tempo exato: cenas por seção, cortes em cada drop e estrobo. Arraste-a para a TV ou o projetor."],
    keys: "Teclas",
  },
  fr: {
    fullscreen: "Plein écran",
    mic: ["🎤 Microphone", "Touche 🎤 dans le show (ou la touche M) et il suit la musique qui joue autour de toi : le kick, les hats, le tempo et les drops."],
    sampler: ["🎛 Trance Lab", "Dans Trance Lab, 🌀 ouvre cette page dans sa propre fenêtre qui suit le sampler au temps près : scènes par section, coupes à chaque drop et stroboscope. Glisse-la sur la télé ou le projecteur."],
    keys: "Touches",
  },
};

const storage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

export default function Visuals() {
  const { language } = useLanguage();
  const txt = TEXT[language];
  const [settings] = useSettings();
  const box = useRef(null);
  const show = useRef(null);

  useEffect(() => {
    let cancelled = false;
    let leaving = false; // closed by the page (a re-mount), not by the viewer
    let mounted = null;
    Promise.all([import("./show.js"), import("./sources.js")]).then(([{ mountShow }, { idleSource, openerSource }]) => {
      if (cancelled) return;
      const tx = VISUALS_TEXT[language];
      const still = stillFor(settings.motion);
      const opener = openerSource();
      mounted = opener
        ? mountShow({ root: document.body, source: opener, tx, storage: storage(), still, onClose: () => leaving || window.close() })
        : mountShow({ root: box.current, source: idleSource(), tx, storage: storage(), still, inline: true, canClose: false });
      show.current = mounted;
    });
    return () => {
      cancelled = true;
      leaving = true;
      mounted?.close();
      show.current = null;
    };
  }, [language, settings.motion]);

  return (
    <div className="space-y-4">
      <div className="relative h-[62vh] overflow-hidden rounded-xl border border-slate-800 bg-black sm:h-[70vh]" ref={box} />
      <div className="grid gap-4 md:grid-cols-3">
        {[txt.sampler, txt.mic].map(([title, text]) => (
          <Card key={title} title={title} icon={title === txt.mic[0] ? <Mic size={15} /> : <Music size={15} />}>
            <p className="pt-2 text-sm leading-relaxed text-slate-400">{text}</p>
          </Card>
        ))}
        <Card title={txt.keys} icon={<Keyboard size={15} />}>
          <p className="pt-2 text-sm leading-relaxed text-slate-400">{VISUALS_TEXT[language].keys}</p>
          <button
            type="button"
            onClick={() => show.current?.fullscreen()}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-md border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-300 transition-colors hover:border-slate-600 hover:bg-slate-800"
          >
            <Maximize size={14} />
            {txt.fullscreen}
          </button>
        </Card>
      </div>
    </div>
  );
}
