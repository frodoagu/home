// The viewer's settings for the show: the strobe level and whether the
// photosensitivity warning was seen. Edited by the show's HUD and by the
// Ajustes tab, which must not load the show to do it.

export const SETTINGS_KEY = "fractal-lab:visuales";

/** Stored settings: { strobe: 0..1, warned }, full strobe until changed. */
export function loadSettings(storage) {
  try {
    const raw = JSON.parse(storage?.getItem(SETTINGS_KEY) ?? "{}");
    const strobe = Number(raw?.strobe);
    return { strobe: Number.isFinite(strobe) ? Math.min(1, Math.max(0, strobe)) : 1, warned: raw?.warned === true };
  } catch {
    return { strobe: 1, warned: false };
  }
}

export function saveSettings(storage, settings) {
  try {
    storage?.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Private mode: the settings last this visit.
  }
}

