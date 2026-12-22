import { describe, expect, it } from "vitest";
import { runTasks } from "./exportTab";

describe("runTasks", () => {
  it("calls step once a task until it returns true", async () => {
    let calls = 0;
    const finished = new Promise((resolve) =>
      runTasks(() => {
        calls++;
        if (calls < 3) return false;
        resolve();
        return true;
      }),
    );
    expect(calls).toBe(0);
    await finished;
    expect(calls).toBe(3);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(calls).toBe(3);
  });
});
