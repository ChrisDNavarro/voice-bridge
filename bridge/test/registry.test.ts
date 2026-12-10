import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { buildRegistry, recentSessions, SessionRegistry, type SessionInfoLike } from "../src/registry.js";

const R = path.resolve("C:\\repos");
const WORK = path.resolve("C:\\work");
const TEMP = path.resolve("C:\\Users\\me\\AppData\\Local\\Temp");
const HOUR = 3600_000;
const NOW = 1_000 * HOUR;

function s(id: string, cwd: string, title: string, ageHours: number, extra: Partial<SessionInfoLike> = {}): SessionInfoLike {
  return { sessionId: id, cwd, summary: title, lastModified: NOW - ageHours * HOUR, ...extra };
}

const infos: SessionInfoLike[] = [
  s("bb-1", path.join(R, "byte-battle"), "Fix the physics jitter", 1),
  s("bb-2", path.join(R, "byte-battle"), "Menus and options screen", 2),
  s("bb-3", path.join(R, "byte-battle"), "Old save bug", 48),
  s("vb-1", path.join(R, "voice-bridge"), "Build milestone 3", 0.5, { customTitle: "Session switching" }),
  s("wk-1", path.join(WORK, "billing"), "Secret client code", 0.1),
  s("wk-2", path.join(WORK, "deep", "nested"), "More client code", 0.1),
  s("tmp-1", path.join(TEMP, "scratch"), "Spike", 0.2),
  s("nocwd", "", "No folder", 0.2),
];

const opts = { denyDirs: [WORK], ignoreDirs: [TEMP] };

describe("buildRegistry", () => {
  const reg = buildRegistry(infos, opts);

  it("groups sessions by project, most recent project first", () => {
    assert.deepEqual(reg.projects.map((p) => p.name), ["voice bridge", "byte battle"]);
    assert.deepEqual(reg.projects[1]!.sessions.map((x) => x.id), ["bb-1", "bb-2", "bb-3"]);
  });

  it("never includes deny-listed folders, at any depth or letter case", () => {
    const upper = buildRegistry(infos, { denyDirs: [WORK.toUpperCase()], ignoreDirs: [] });
    for (const r of [reg, upper]) {
      assert.ok(!r.sessions.some((x) => x.id.startsWith("wk-")));
      assert.equal(r.byId("wk-1"), undefined);
      assert.ok(!r.projects.some((p) => p.name === "billing" || p.name === "nested"));
    }
  });

  it("skips ignored folders and sessions without a folder", () => {
    assert.equal(reg.byId("tmp-1"), undefined);
    assert.equal(reg.byId("nocwd"), undefined);
  });

  it("labels sessions from the custom title first, then the summary", () => {
    assert.equal(reg.byId("vb-1")!.label, "session switching");
    assert.equal(reg.byId("bb-1")!.label, "physics jitter");
    assert.equal(reg.byId("bb-2")!.label, "menus options screen");
  });

  it("makes duplicate labels unique", () => {
    const r = buildRegistry(
      [s("a", path.join(R, "p"), "physics bug one two", 1), s("b", path.join(R, "p"), "physics bug one three", 2)],
      opts,
    );
    const labels = r.projects[0]!.sessions.map((x) => x.label);
    assert.equal(new Set(labels).size, 2);
  });

  it("prefixes the parent folder when two projects share a name", () => {
    const r = buildRegistry([s("a", path.join(R, "game", "app"), "x", 1), s("b", path.join(R, "site", "app"), "y", 2)], opts);
    assert.deepEqual(r.projects.map((p) => p.name).sort(), ["game app", "site app"]);
  });

  it("applies overrides: names, aliases, labels, hidden, pinned", () => {
    const r = buildRegistry(infos, {
      ...opts,
      overrides: {
        projects: { "byte battle": { aliases: ["the game"] }, [path.join(R, "voice-bridge")]: { name: "Bridge App" } },
        sessions: { "bb-1": { label: "Jumping", aliases: ["jump"] }, "bb-2": { hidden: true }, "bb-3": { pinned: true } },
      },
    });
    assert.ok(r.projects.some((p) => p.name === "bridge app"));
    const bb = r.projects.find((p) => p.name === "byte battle")!;
    assert.deepEqual(bb.aliases, ["the game"]);
    assert.equal(r.byId("bb-1")!.label, "jumping");
    assert.deepEqual(r.byId("bb-1")!.aliases, ["jump"]);
    assert.equal(r.byId("bb-2"), undefined);
    assert.equal(r.byId("bb-3")!.pinned, true);
  });

  it("finds the project of a session", () => {
    assert.equal(reg.projectOf(reg.byId("bb-2")!)!.name, "byte battle");
  });
});

describe("recentSessions", () => {
  const bb = buildRegistry(infos, opts).projects[1]!;
  it("returns sessions from the last 12 hours", () => assert.deepEqual(recentSessions(bb, NOW).map((x) => x.id), ["bb-1", "bb-2"]));
  it("falls back to the newest session", () => assert.deepEqual(recentSessions(bb, NOW + 100 * HOUR).map((x) => x.id), ["bb-1"]));
});

describe("SessionRegistry", () => {
  it("caches briefly, refreshes on demand", async () => {
    let calls = 0;
    let now = 0;
    const r = new SessionRegistry(async () => (calls++, infos), () => opts, 15_000, () => now);
    await r.get();
    await r.get();
    assert.equal(calls, 1);
    await r.get(true);
    assert.equal(calls, 2);
    now = 20_000;
    await r.get();
    assert.equal(calls, 3);
    r.invalidate();
    await r.get();
    assert.equal(calls, 4);
  });
});
