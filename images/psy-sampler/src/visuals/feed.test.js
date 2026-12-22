import { describe, expect, it, vi } from "vitest";
import { VISUALS_URL, bandsOf, createFeed, toWall } from "./feed.js";

const VISUALS = new URL(VISUALS_URL).origin;

// This tab as postMessage sees it, and a visuals window that says hello to it.
function fakeTab() {
  const listeners = new Set();
  return {
    addEventListener: (type, fn) => listeners.add(fn),
    removeEventListener: (type, fn) => listeners.delete(fn),
    deliver: (data, source, origin = VISUALS) => listeners.forEach((fn) => fn({ data, source, origin })),
  };
}

function fakeWindow() {
  const win = { closed: false, inbox: [] };
  win.postMessage = (data, targetOrigin) => win.inbox.push({ data: structuredClone(data), targetOrigin });
  return win;
}

function fakeEngine() {
  const listeners = new Set();
  return {
    listen: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    emit: (e) => listeners.forEach((fn) => fn(e)),
    perfTimeOf: (t) => t * 1000,
    levels: () => null,
    isRunning: () => true,
    bpm: () => 145,
  };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("wall clock", () => {
  it("moves audio times to wall ms", () => {
    const wall = toWall({ kind: "build", time: 2, end: 3, bar: 2 }, (t) => t * 1000, 1e12);
    expect(wall).toEqual({ kind: "build", time: 1e12 + 2000, end: 1e12 + 3000, bar: 2 });
  });
});

describe("feed", () => {
  it("posts nothing until a window says hello, then what plays and every event after, to its origin only", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const tab = fakeTab();
    const engine = fakeEngine();
    const feed = createFeed(engine, { target: tab, origin: 0 });
    engine.emit({ kind: "lanes", time: 1, variants: ["kick.a"] });
    engine.emit({ kind: "hit", layer: "kick", time: 1 }); // no one listening: dropped
    const win = fakeWindow();
    tab.deliver({ type: "hello" }, win);
    expect(win.inbox).toEqual([
      { data: { type: "events", events: [{ kind: "lanes", time: 1000, variants: ["kick.a"] }], playing: true, bpm: 145 }, targetOrigin: VISUALS },
    ]);
    engine.emit({ kind: "hit", layer: "kick", time: 2 });
    engine.emit({ kind: "bar", time: 2, bar: 4, bpm: 145 });
    await tick();
    expect(win.inbox[1]).toEqual({
      data: { type: "events", events: [{ kind: "hit", layer: "kick", time: 2000 }, { kind: "bar", time: 2000, bar: 4, bpm: 145 }] },
      targetOrigin: VISUALS,
    });
    feed.stop();
    vi.useRealTimers();
  });

  it("ignores a hello from any other origin", () => {
    const tab = fakeTab();
    createFeed(fakeEngine(), { target: tab, origin: 0 });
    const win = fakeWindow();
    tab.deliver({ type: "hello" }, win, "https://evil.example");
    tab.deliver("hello", win);
    expect(win.inbox).toEqual([]);
  });

  it("stops posting to a window that went quiet or closed", async () => {
    let clock = 0;
    const tab = fakeTab();
    const engine = fakeEngine();
    createFeed(engine, { target: tab, origin: 0, now: () => clock });
    const quiet = fakeWindow();
    const closed = fakeWindow();
    tab.deliver({ type: "hello" }, quiet);
    tab.deliver({ type: "hello" }, closed);
    closed.closed = true;
    clock = 5000; // past the hello's 4 s
    engine.emit({ kind: "hit", layer: "kick", time: 1 });
    await tick();
    expect(quiet.inbox).toHaveLength(1);
    expect(closed.inbox).toHaveLength(1);
  });
});

describe("bandsOf", () => {
  it("averages the bins of each band", () => {
    const freq = new Uint8Array(1024); // 48 kHz: 23.4 Hz a bin
    freq.fill(255, 1, 7); // 23-164 Hz: the lows
    const b = bandsOf(freq, 48000);
    expect(b.low).toBeGreaterThan(0.8);
    expect(b.mid).toBeLessThan(0.05);
    expect(b.high).toBe(0);
  });
});
