import { useCallback, useSyncExternalStore } from "react";
import { PALETTES } from "./plane/mandelbrot";

// What the viewer sets once for the whole app (the Ajustes tab, and the
// palette pickers of 2D and 3D): the palette they share, the 3D's render
// quality and calm motion. The show's strobe lives in show.js's own key.

export const SETTINGS_KEY = "fractal-lab:ajustes";
export const QUALITIES = { high: 1, medium: 0.75, low: 0.5 }; // the 3D's share of the screen's pixels
export const MOTIONS = ["system", "calm", "full"];
export const DEFAULTS = { palette: 0, quality: "high", motion: "system" };

/** Stored settings, every field checked: whatever is off falls back to DEFAULTS. */
export function loadSettings(storage) {
  let raw = {};
  try {
    raw = JSON.parse(storage?.getItem(SETTINGS_KEY) ?? "{}") ?? {};
  } catch {
    // Not JSON: the defaults.
  }
  const palette = Number.isInteger(raw.palette) && raw.palette >= 0 && raw.palette < PALETTES.length ? raw.palette : DEFAULTS.palette;
  const quality = Object.hasOwn(QUALITIES, raw.quality) ? raw.quality : DEFAULTS.quality;
  const motion = MOTIONS.includes(raw.motion) ? raw.motion : DEFAULTS.motion;
  return { palette, quality, motion };
}

export function saveSettings(storage, settings) {
  try {
    storage?.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Private mode: the settings last this visit.
  }
}

/** Calm motion (no shake, no turns) for a `motion` setting: "system" asks the browser. */
export function stillFor(motion) {
  if (motion === "calm") return true;
  if (motion === "full") return false;
  return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

const storage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

// One store for every tab mounted, so a change in one shows in the others.
let current = null;
const listeners = new Set();
const snapshot = () => (current ??= loadSettings(storage()));
const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** [settings, update(patch)]; the prerender gets the defaults. */
export function useSettings() {
  const settings = useSyncExternalStore(subscribe, snapshot, () => DEFAULTS);
  const update = useCallback((patch) => {
    current = { ...snapshot(), ...patch };
    saveSettings(storage(), current);
    for (const fn of listeners) fn();
  }, []);
  return [settings, update];
}
