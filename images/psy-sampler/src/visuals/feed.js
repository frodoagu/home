// The sampler's side of the visuals. They live in Fractal Lab on agu.com.ar
// (VISUALS_URL): 🌀 opens them in a window of their own (launch.js), and
// this feed sends that window the engine's events over postMessage, so the
// show hits on the kick itself, not on an FFT guess, and knows a build from
// a drop. Times travel as wall-clock ms (timeOrigin + the performance.now()
// time they are heard), since each window's performance.now() starts at its
// own zero.
//
// The window says hello to its opener every 1.5 s while it is open; the feed
// only posts to windows that did lately, only to the visuals' origin, and
// answers each hello with what is playing, so a window opened mid-song picks
// up the lanes, the bar grid and a build.

export const VISUALS_URL = import.meta.env?.VITE_VISUALS_URL || "https://agu.com.ar/app/fractal-lab/visuales";
const LISTENING_MS = 4000; // a hello keeps the feed posting to that window this long
const LEVELS_MS = 33;
const TIMED = ["time", "end"];
// The bands the show's levels are made of (its listen.js measures the same).
const BANDS = { low: [35, 150], mid: [150, 2000], high: [4000, 12000] };

/** Mean of each band of `freq` (getByteFrequencyData), 0..1. */
export function bandsOf(freq, sampleRate) {
  const hz = sampleRate / 2 / freq.length;
  const out = {};
  for (const [name, [lo, hi]] of Object.entries(BANDS)) {
    const from = Math.max(0, Math.floor(lo / hz));
    const to = Math.min(freq.length, Math.max(from + 1, Math.ceil(hi / hz)));
    let sum = 0;
    for (let i = from; i < to; i++) sum += freq[i];
    out[name] = sum / (to - from) / 255;
  }
  return out;
}

/** `event` with its audio times as wall-clock ms, through `perfTimeOf`. */
export function toWall(event, perfTimeOf, origin) {
  const out = { ...event };
  for (const key of TIMED) if (typeof out[key] === "number") out[key] = origin + perfTimeOf(out[key]);
  return out;
}

export function createFeed(
  engine,
  { target = globalThis, visualsOrigin = new URL(VISUALS_URL).origin, origin = performance.timeOrigin, now = () => performance.now() } = {},
) {
  if (!target?.addEventListener) return { stop() {} };
  const windows = new Map(); // a visuals window -> posting to it until this performance.now()
  let batch = [];
  let held = { lanes: null, bar: null, build: null, frenzy: null, brake: null }; // the latest of each, in wall ms
  let levelsTimer = null;
  let freq = null;

  const post = (message) => {
    for (const [win, until] of windows) {
      if (now() >= until || win.closed) windows.delete(win);
      else win.postMessage(message, visualsOrigin);
    }
  };
  const flush = () => {
    if (batch.length) post({ type: "events", events: batch });
    batch = [];
  };

  const unlisten = engine.listen((event) => {
    const wall = toWall(event, engine.perfTimeOf, origin);
    if (["lanes", "bar", "build", "frenzy", "brake"].includes(event.kind)) held[event.kind] = wall;
    if (event.kind === "drop" || event.kind === "stop") held.build = null;
    if (event.kind === "stop") held = { lanes: null, bar: null, build: null, frenzy: null, brake: held.brake };
    if (!windows.size) return;
    if (!batch.length) queueMicrotask(flush);
    batch.push(wall);
  });

  function postLevels() {
    if (!windows.size) {
      clearInterval(levelsTimer);
      levelsTimer = null;
      return;
    }
    const analyser = engine.levels();
    if (!analyser) return;
    freq ??= new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(freq);
    post({ type: "levels", ...bandsOf(freq, analyser.context.sampleRate) });
  }

  const onMessage = ({ origin: from, source, data }) => {
    if (from !== visualsOrigin || data?.type !== "hello" || !source) return;
    windows.set(source, now() + LISTENING_MS);
    const playing = Object.values(held).filter(Boolean);
    source.postMessage({ type: "events", events: playing, playing: engine.isRunning(), bpm: engine.bpm() }, visualsOrigin);
    levelsTimer ??= setInterval(postLevels, LEVELS_MS);
  };
  target.addEventListener("message", onMessage);

  return {
    stop() {
      unlisten();
      clearInterval(levelsTimer);
      target.removeEventListener("message", onMessage);
    },
  };
}
