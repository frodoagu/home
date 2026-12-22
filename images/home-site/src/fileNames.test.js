import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = dirname(fileURLToPath(import.meta.url));
const MODULE = /\.jsx?$/;

function modules(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? modules(path) : MODULE.test(entry.name) ? [path] : [];
  });
}

describe("module names", () => {
  // Imports leave the extension out, so on a case-insensitive disk (Windows,
  // macOS) "./Settings" finds settings.js before Settings.jsx.
  it("never differ from another module in the same folder only by case", () => {
    const seen = new Map();
    for (const path of modules(SRC)) {
      const key = path.replace(MODULE, "").toLowerCase();
      seen.set(key, [...(seen.get(key) ?? []), path.slice(SRC.length + 1)]);
    }
    expect([...seen.values()].filter((paths) => paths.length > 1)).toEqual([]);
  });
});
