import { describe, expect, it, vi } from "vitest";
import { HELLO_MS, idleSource, isSampler, openerSource, withIdle } from "./sources.js";

describe("idleSource", () => {
  it("sends rest bar lines and no hits, so nothing pulses", () => {
    const events = idleSource({ bpm: 120, now: 0 }).poll(10000);
    expect(events.length).toBeGreaterThan(4);
    expect(events.every((e) => e.kind === "bar" && e.rest)).toBe(true);
    expect(events[1].time - events[0].time).toBe(2000);
  });
});

describe("withIdle", () => {
  it("plays the idle clock only while the source is quiet", () => {
    let quiet = true;
    const source = withIdle({ kind: "sampler", poll: () => [], quiet: () => quiet, stop() {} });
    expect(source.poll(0).length).toBeGreaterThan(0);
    quiet = false;
    expect(source.poll(5000)).toEqual([]);
  });
});

// A window as postMessage sees it: listeners, and messages that arrive later.
function fakeWindow(origin) {
  const listeners = new Set();
  const win = {
    origin,
    sent: [],
    addEventListener: (type, fn) => listeners.add(fn),
    removeEventListener: (type, fn) => listeners.delete(fn),
    deliver: (data, from, at = from.origin) => listeners.forEach((fn) => fn({ data: structuredClone(data), origin: at, source: from })),
  };
  return win;
}

describe("openerSource", () => {
  const sampler = () => {
    const win = fakeWindow("https://psy.agu.com.ar");
    win.postMessage = (data, targetOrigin) => win.sent.push({ data, targetOrigin });
    return win;
  };

  it("is null without an opener", () => {
    expect(openerSource({ opener: null })).toBe(null);
  });

  it("says hello to its opener and takes its events onto this page's clock", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const opener = sampler();
    const page = fakeWindow("https://agu.com.ar");
    const source = openerSource({ opener, target: page, origin: 1e12 });
    expect(opener.sent).toEqual([{ data: { type: "hello" }, targetOrigin: "*" }]);
    vi.advanceTimersByTime(HELLO_MS);
    expect(opener.sent).toHaveLength(2);
    expect(source.live()).toBe(false);
    page.deliver({ type: "events", events: [{ kind: "lanes", time: 1e12 + 500, variants: ["kick.a"] }], playing: true }, opener);
    page.deliver({ type: "levels", low: 0.5, mid: "x", high: 0.25 }, opener);
    expect(source.poll()).toEqual([
      { kind: "lanes", time: 500, variants: ["kick.a"] },
      { kind: "levels", low: 0.5, mid: 0, high: 0.25 },
    ]);
    expect(source.live()).toBe(true);
    expect(source.quiet()).toBe(false);
    page.deliver({ type: "events", events: [{ kind: "stop", time: 1e12 + 900 }] }, opener);
    source.poll();
    expect(source.quiet()).toBe(true);
    source.stop();
    vi.useRealTimers();
  });

  it("ignores other windows and other origins", () => {
    const opener = sampler();
    const page = fakeWindow("https://agu.com.ar");
    const source = openerSource({ opener, target: page, origin: 0 });
    const stranger = fakeWindow("https://evil.example");
    page.deliver({ type: "events", events: [{ kind: "drop", time: 1 }] }, stranger);
    // The opener's tab gone somewhere else: same window, another origin.
    page.deliver({ type: "events", events: [{ kind: "drop", time: 1 }] }, opener, "https://evil.example");
    expect(source.poll()).toEqual([]);
    source.stop();
  });
});

describe("isSampler", () => {
  it("trusts Trance Lab and its previews, localhost only while developing", () => {
    expect(isSampler("https://psy.agu.com.ar", false)).toBe(true);
    expect(isSampler("https://pr-12-psy.agu.com.ar", false)).toBe(true);
    expect(isSampler("https://psy.agu.com.ar.evil.example", false)).toBe(false);
    expect(isSampler("http://psy.agu.com.ar", false)).toBe(false);
    expect(isSampler("http://localhost:5173", false)).toBe(false);
    expect(isSampler("http://localhost:5173", true)).toBe(true);
  });
});
