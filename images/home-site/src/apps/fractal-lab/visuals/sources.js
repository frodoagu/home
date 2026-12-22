// Where the show hears the music from. Each source hands over stage events
// (stage.js) on this page's performance.now() clock: poll(now) once a frame
// returns what came in since the last one. quiet() says nothing plays there
// right now, and withIdle() fills those stretches with the idle metronome.
//
//   openerSource  Trance Lab, in the window that opened this one (its 🌀)
//   micSource     the room, through the microphone (listen.js)
//   idleSource    nothing: a metronome so the show still moves

import { bandsOf, createListener } from "./listen.js";
import { IDLE_BPM } from "./stage.js";

export const HELLO_MS = 1500; // Trance Lab's feed posts while hellos keep coming
const SILENT_MS = 4000; // the sampler counts as gone after this long without a word
const TIMED = ["time", "end"];

// Trance Lab and its pull-request previews; any localhost while developing.
const SAMPLER = /^https:\/\/(?:pr-\d+-)?psy\.agu\.com\.ar$/;
const LOCAL = /^http:\/\/localhost:\d+$/;
export const isSampler = (origin, dev = Boolean(import.meta.env?.DEV)) => SAMPLER.test(origin) || (dev && LOCAL.test(origin));

/** `event` with its wall-clock ms (the sampler sends them so) on this page's performance.now(). */
export function fromWall(event, origin) {
  const out = { ...event };
  for (const key of TIMED) if (typeof out[key] === "number") out[key] -= origin;
  return out;
}

/**
 * The sampler that opened this window, or null when nothing did. It says
 * hello to its opener every HELLO_MS, and takes events only from that
 * window and only from a sampler's origin: anyone may open this page.
 */
export function openerSource({ opener = globalThis.opener, target = globalThis, origin = performance.timeOrigin, trusted = isSampler } = {}) {
  if (!opener) return null;
  let inbox = [];
  let heard = -Infinity;
  let playing = false;
  const onMessage = ({ source, origin: from, data }) => {
    if (source !== opener || !trusted(from)) return;
    heard = performance.now();
    if (data?.type === "events" && Array.isArray(data.events)) {
      if (typeof data.playing === "boolean") playing = data.playing;
      for (const e of data.events) {
        if (typeof e?.kind !== "string") continue;
        if (e.kind === "hit" || e.kind === "bar") playing = true;
        if (e.kind === "stop") playing = false;
        inbox.push(fromWall(e, origin));
      }
    } else if (data?.type === "levels") {
      inbox.push({ kind: "levels", low: +data.low || 0, mid: +data.mid || 0, high: +data.high || 0 });
    }
  };
  target.addEventListener("message", onMessage);
  // A hello carries nothing, so it may go to whatever origin opened us.
  const hello = () => opener.postMessage({ type: "hello" }, "*");
  hello();
  const timer = setInterval(hello, HELLO_MS);
  return {
    kind: "window",
    poll() {
      const out = inbox;
      inbox = [];
      return out;
    },
    live: () => performance.now() - heard < SILENT_MS,
    quiet: () => !playing || performance.now() - heard >= SILENT_MS,
    stop() {
      clearInterval(timer);
      target.removeEventListener("message", onMessage);
    },
  };
}

/** Resolves to a source, or rejects when the microphone is refused. */
export async function micSource({ media = navigator.mediaDevices, createContext = () => new AudioContext() } = {}) {
  const stream = await media.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  const ctx = createContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.2;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const freq = new Uint8Array(analyser.frequencyBinCount);
  const hear = createListener();
  return {
    kind: "mic",
    poll(now) {
      analyser.getByteFrequencyData(freq);
      return hear(now, bandsOf(freq, ctx.sampleRate));
    },
    live: () => true,
    stop() {
      for (const track of stream.getTracks()) track.stop();
      ctx.close();
    },
  };
}

// Bar lines at IDLE_BPM and nothing else while nothing plays: the bulb keeps
// drifting, but no hit means nothing pulses on the beat.
// They are `rest` bars: the stage does not count them as music.
export function idleSource({ bpm = IDLE_BPM, now = performance.now() } = {}) {
  const barMs = (4 * 60000) / bpm;
  let next = 0; // next bar to send
  return {
    kind: "idle",
    poll(t) {
      const out = [];
      while (now + next * barMs <= t + 100) {
        out.push({ kind: "bar", time: now + next * barMs, bar: next, bpm, rest: true });
        next++;
      }
      return out;
    },
    live: () => true,
    stop() {},
  };
}

/** `source`, with the idle metronome playing whenever it is quiet. */
export function withIdle(source) {
  let idle = null;
  return {
    ...source,
    poll(now) {
      const out = source.poll(now);
      if (!source.quiet?.()) idle = null;
      else {
        idle ??= idleSource({ now });
        out.push(...idle.poll(now));
      }
      return out;
    },
  };
}
