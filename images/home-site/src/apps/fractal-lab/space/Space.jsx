import { useState } from "react";
import BulbView from "./BulbView";
import FlightView from "./FlightView";
import { VISUALS_TEXT } from "../visuals/i18n";
import { Choice } from "../ui";
import { localizeText, useLanguage } from "../../../i18n/LanguageProvider";

// The 3D tab: the Mandelbulb to explore, or one of the show's 3D scenes to
// fly through (named as the show names them).

const SCENES = ["bulb", "kifs", "gyroid", "coral"];
const BULB = { es: "Mandelbulb (explorar)", en: "Mandelbulb (explore)", pt: "Mandelbulb (explorar)", fr: "Mandelbulb (explorer)" };

export default function Space() {
  const { language } = useLanguage();
  const [scene, setScene] = useState("bulb");
  const name = (id) => (id === "bulb" ? localizeText(BULB, language) : VISUALS_TEXT[language].scenes[id]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {SCENES.map((id) => (
          <Choice key={id} active={scene === id} onClick={() => setScene(id)} className="text-sm">
            {name(id)}
          </Choice>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-12">
        {scene === "bulb" ? <BulbView /> : <FlightView key={scene} id={scene} />}
      </div>
    </div>
  );
}
