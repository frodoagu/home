// 🌀: the visuals in a window of their own, on Fractal Lab (feed.js keeps
// them in step), to drag onto a TV or a projector.
import { el } from "../ui/dom.js";
import { VISUALS_URL } from "./feed.js";

export const WINDOW = "psy-visuals";

let opened = null;

// Not noopener: the visuals need window.opener to say hello to this tab. A
// window still open is reused as it is: opening it by name again reloads it.
export function openWindow(open = (...args) => window.open(...args)) {
  if (!opened || opened.closed) opened = open(VISUALS_URL, WINDOW, "popup,width=1280,height=720");
  return opened;
}

export function visualsButton(tx) {
  const button = el("button", { type: "button", class: "ghost", "data-action": "visuals", text: tx.button, title: tx.buttonTitle });
  button.addEventListener("click", () => openWindow()?.focus());
  return button;
}
