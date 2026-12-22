import { Image, Loader2, Palette } from "lucide-react";
import { PALETTES, paletteGradient } from "./plane/mandelbrot";
import { localizeText, useLanguage } from "../../i18n/LanguageProvider";

// The pieces every tab shares: side cards, the canvas's floating buttons,
// the palette picker (one palette for 2D and 3D) and the 4K export button.

export function Card({ title, icon, children }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
      <div className="flex items-center gap-2 text-xs font-medium text-slate-400">
        {icon}
        <span className="uppercase tracking-wide">{title}</span>
      </div>
      {children}
    </div>
  );
}

export function IconBtn({ onClick, title, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 bg-slate-900/80 text-slate-200 backdrop-blur transition-colors hover:border-fuchsia-500/50 hover:text-fuchsia-300"
    >
      {children}
    </button>
  );
}

export function Choice({ active, onClick, children, className = "" }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-md border px-2 py-2 text-xs transition-colors ${
        active
          ? "border-fuchsia-500/50 bg-fuchsia-500/15 text-fuchsia-200"
          : "border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-600 hover:bg-slate-800"
      } ${className}`}
    >
      {children}
    </button>
  );
}

export function Slider({ label, value, shown = value, min, max, step, onChange, hint }) {
  return (
    <label className="block pt-1">
      <span className="mb-1.5 flex items-center justify-between">
        <span className="text-sm text-slate-300">{label}</span>
        <span className="font-mono text-sm font-semibold tabular-nums text-fuchsia-300">{shown}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full cursor-pointer"
        style={{ accentColor: "#c026d3" }}
      />
      {hint && <span className="mt-1 block text-[10px] leading-relaxed text-slate-600">{hint}</span>}
    </label>
  );
}

const PALETTE_TITLE = { es: "Paleta", en: "Palette", pt: "Paleta", fr: "Palette" };

export function PalettePicker({ value, onChange }) {
  const { language } = useLanguage();
  return (
    <Card title={localizeText(PALETTE_TITLE, language)} icon={<Palette size={15} />}>
      <div className="space-y-2 pt-1">
        {PALETTES.map((p, i) => (
          <button
            type="button"
            key={p.name.es}
            onClick={() => onChange(i)}
            aria-pressed={i === value}
            className={`flex w-full items-center gap-3 rounded-md border px-2 py-1.5 text-xs transition-colors ${
              i === value
                ? "border-fuchsia-500/50 text-slate-100"
                : "border-slate-800 text-slate-400 hover:border-slate-600 hover:text-slate-200"
            }`}
          >
            <span className="h-4 w-16 flex-none rounded" style={{ background: paletteGradient(p) }} />
            {localizeText(p.name, language)}
          </button>
        ))}
      </div>
    </Card>
  );
}

const EXPORT_TEXT = {
  es: { idle: "Exportar vista en 4K (JPG)", busy: "Renderizando 4K..." },
  en: { idle: "Export current view in 4K (JPG)", busy: "Rendering 4K..." },
  pt: { idle: "Exportar visão em 4K (JPG)", busy: "Renderizando 4K..." },
  fr: { idle: "Exporter la vue en 4K (JPG)", busy: "Rendu 4K..." },
};

/** `pct` is null while idle, else the export's progress 0..100. */
export function ExportButton({ pct, onClick }) {
  const { language } = useLanguage();
  const txt = EXPORT_TEXT[language];
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={pct !== null}
      className="flex w-full items-center justify-center gap-2 rounded-xl border border-fuchsia-500/50 bg-fuchsia-500/15 px-4 py-3 text-sm font-medium text-fuchsia-200 transition-colors hover:bg-fuchsia-500/25 disabled:cursor-not-allowed disabled:opacity-70"
    >
      {pct !== null ? (
        <>
          <Loader2 size={16} className="animate-spin" />
          {txt.busy} {pct}%
        </>
      ) : (
        <>
          <Image size={16} />
          {txt.idle}
        </>
      )}
    </button>
  );
}
