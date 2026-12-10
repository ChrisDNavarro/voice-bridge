import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LiveSessions, processesWithSession, RECENT_CHANGE_MS, type LiveCheckDeps } from "../src/live.js";

function deps(files: string[], alive: number[], now = 1_000_000): LiveCheckDeps & { now: () => number; t: number } {
  const d = {
    t: now,
    readProcessFiles: () => files,
    isAlive: (pid: number) => alive.includes(pid),
    now: () => d.t,
  };
  return d;
}

describe("processesWithSession", () => {
  it("finds live processes holding the session", () => {
    const d = deps([JSON.stringify({ pid: 10, sessionId: "s1" }), JSON.stringify({ pid: 11, sessionId: "s2" }), "not json"], [10, 11]);
    assert.deepEqual(processesWithSession("s1", d), [10]);
  });
  it("ignores dead processes", () => {
    const d = deps([JSON.stringify({ pid: 10, sessionId: "s1" })], []);
    assert.deepEqual(processesWithSession("s1", d), []);
  });
});

describe("LiveSessions", () => {
  it("is open when a terminal has it", () => {
    const live = new LiveSessions(deps([JSON.stringify({ pid: 10, sessionId: "s1" })], [10]));
    assert.equal(live.check("s1", 0), "open");
  });
  it("is recent when it changed at the PC moments ago", () => {
    const d = deps([], []);
    assert.equal(new LiveSessions(d).check("s1", d.t - 30_000), "recent");
  });
  it("is idle when the change is old", () => {
    const d = deps([], []);
    assert.equal(new LiveSessions(d).check("s1", d.t - RECENT_CHANGE_MS - 1), "idle");
  });
  it("ignores the bridge's own writes", () => {
    const d = deps([], []);
    const live = new LiveSessions(d);
    live.noteBridgeWrite("s1");
    assert.equal(live.check("s1", d.t - 1_000), "idle");
    d.t += 60_000;
    assert.equal(live.check("s1", d.t - 1_000), "recent");
  });
});
