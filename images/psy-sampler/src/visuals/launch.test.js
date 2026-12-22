import { describe, expect, it } from "vitest";
import { VISUALS_URL } from "./feed.js";
import { WINDOW, openWindow } from "./launch.js";

describe("openWindow", () => {
  it("opens the visuals once with an opener, and again once that window is closed", () => {
    const calls = [];
    const open = (...args) => {
      const win = { closed: false };
      calls.push({ args, win });
      return win;
    };

    const first = openWindow(open);
    expect(calls).toHaveLength(1);
    const [url, name, features] = calls[0].args;
    expect([url, name]).toEqual([VISUALS_URL, WINDOW]);
    expect(features).not.toMatch(/noopener|noreferrer/);

    expect(openWindow(open)).toBe(first);
    expect(calls).toHaveLength(1);

    first.closed = true;
    expect(openWindow(open)).toBe(calls[1].win);
    expect(calls).toHaveLength(2);
  });
});
