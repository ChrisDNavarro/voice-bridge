import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import type { RunOptions, RunResult } from "../src/claude.js";
import { StoppedError } from "../src/claude.js";
import { buildRegistry, type SessionInfoLike } from "../src/registry.js";
import { initialState, Router, type PersistedState, type RouterDeps, type Transcript } from "../src/router.js";

const R = path.resolve("C:\\repos");
const WORK = path.resolve("C:\\work");
const CHAT = path.resolve("C:\\appdata\\voice-bridge\\chat");
const HOUR = 3600_000;
const NOW = 1_000 * HOUR;

function s(id: string, project: string, title: string, ageHours: number): SessionInfoLike {
  return { sessionId: id, cwd: path.join(R, project), summary: title, lastModified: NOW - ageHours * HOUR };
}

const SESSIONS: SessionInfoLike[] = [
  s("bb-1", "byte-battle", "Fix the physics jitter", 1),
  s("bb-2", "byte-battle", "Menus and options", 2),
  s("bb-3", "byte-battle", "The save bug", 3),
  s("vb-1", "voice-bridge", "Session switching", 0.5),
  s("ga-1", "garden-app", "Watering schedule", 30),
  s("gd-1", "garden", "Seed list", 40),
  { sessionId: "wk-1", cwd: path.join(WORK, "client"), summary: "Client work", lastModified: NOW },
];

interface Fake {
  router: Router;
  runs: RunOptions[];
  renames: [string, string][];
  forks: string[];
  saved: PersistedState[];
  open: Set<string>;
  messages: Map<string, Transcript[]>;
  pending?: { resolve: (r: RunResult) => void };
  hang: boolean;
}

function setup(initial: PersistedState = { target: { kind: "chat" } }): Fake {
  const f: Fake = {
    router: undefined as unknown as Router,
    runs: [],
    renames: [],
    forks: [],
    saved: [],
    open: new Set(),
    messages: new Map(),
    hang: false,
  };
  let n = 0;
  const deps: RouterDeps = {
    registry: { get: async () => buildRegistry(SESSIONS, { denyDirs: [WORK], ignoreDirs: [CHAT] }), invalidate: () => undefined },
    live: { check: (id) => (f.open.has(id) ? "open" : "idle"), noteBridgeWrite: () => undefined },
    lastModified: async (id) => SESSIONS.find((x) => x.sessionId === id)?.lastModified,
    run: async (opts) => {
      f.runs.push(opts);
      if (f.hang) {
        return new Promise<RunResult>((_resolve, reject) => {
          opts.signal?.addEventListener("abort", () => reject(new StoppedError()));
        });
      }
      return { text: `answer ${f.runs.length}`, sessionId: opts.resume ?? `new-${++n}` };
    },
    readMessages: async (id) => f.messages.get(id) ?? [],
    rename: async (id, title) => void f.renames.push([id, title]),
    fork: async (id) => (f.forks.push(id), `fork-of-${id}`),
    saveState: (st) => void f.saved.push(st),
    denyDirs: [WORK],
    chatDir: CHAT,
    timeoutMs: 60_000,
    now: () => NOW,
  };
  f.router = new Router(deps, initial);
  return f;
}

describe("Router: chat", () => {
  it("starts in chat and keeps the chat session between questions", async () => {
    const f = setup();
    const a = await f.router.handle("hello", true);
    assert.equal(a.target.display, "Chat");
    const b = await f.router.handle("and then?", true);
    assert.equal(f.runs[0]!.cwd, CHAT);
    assert.equal(f.runs[0]!.resume, undefined);
    assert.equal(f.runs[1]!.resume, a.sessionId);
    assert.deepEqual(f.runs[0]!.tools, ["WebSearch"], "chat gets no file tools");
    assert.equal(b.sessionId, a.sessionId);
  });

  it("new chat starts fresh; back to chat resumes the last chat", async () => {
    const f = setup();
    const first = await f.router.handle("hello", false);
    await f.router.handle("Bridge, switch to voice bridge", false);
    await f.router.handle("Bridge, back to chat", false);
    await f.router.handle("more", false);
    assert.equal(f.runs.at(-1)!.resume, first.sessionId);
    await f.router.handle("Bridge, new chat", false);
    await f.router.handle("fresh", false);
    assert.equal(f.runs.at(-1)!.resume, undefined);
  });

  it("adds the spoken prefix only to spoken questions", async () => {
    const f = setup();
    await f.router.handle("hi", true);
    await f.router.handle("hi", false);
    assert.notEqual(f.runs[0]!.prompt, "hi");
    assert.equal(f.runs[1]!.prompt, "hi");
  });
});

describe("Router: switching", () => {
  it("switches to a project with one recent session and confirms it", async () => {
    const f = setup();
    const r = await f.router.handle("Bridge, switch to voice bridge.", true);
    assert.match(r.text, /voice bridge, switching/);
    assert.equal(r.target.display, "voice bridge · switching");
    await f.router.handle("how's it going", true);
    assert.equal(f.runs.at(-1)!.resume, "vb-1");
    assert.equal(f.runs.at(-1)!.cwd, path.join(R, "voice-bridge"));
    assert.equal(f.saved.at(-1)!.target.kind, "session");
  });

  it("switches to an older project's newest session", async () => {
    const f = setup();
    const r = await f.router.handle("Bridge, switch to garden app", true);
    assert.match(r.text, /garden app, watering schedule/);
  });

  it("asks when several sessions are recent, and accepts a position", async () => {
    const f = setup();
    const q = await f.router.handle("Bridge, switch to byte battle", true);
    assert.match(q.text, /three recent sessions: physics jitter, menus options, or save bug\. Which one\?/);
    const r = await f.router.handle("the second one", true);
    assert.match(r.text, /Now in byte battle, menus options/);
    assert.equal(f.runs.length, 0, "answering doesn't call Claude");
  });

  it("accepts a label as the answer", async () => {
    const f = setup();
    await f.router.handle("Bridge, switch to byte battle", true);
    const r = await f.router.handle("Save bug.", true);
    assert.match(r.text, /save bug/);
  });

  it("asks again on an unclear short answer, and cancels on never mind", async () => {
    const f = setup();
    await f.router.handle("Bridge, switch to byte battle", true);
    const again = await f.router.handle("graphics", true);
    assert.match(again.text, /which one/i);
    const cancel = await f.router.handle("never mind", true);
    assert.match(cancel.text, /Still in chat/);
    await f.router.handle("a normal question", true);
    assert.equal(f.runs.length, 1);
  });

  it("treats a long reply as a new question, not an answer", async () => {
    const f = setup();
    await f.router.handle("Bridge, switch to byte battle", true);
    await f.router.handle("actually tell me what the weather is like today in Austin", true);
    assert.equal(f.runs.length, 1);
    assert.equal(f.runs[0]!.cwd, CHAT);
  });

  it("switches straight to project plus label", async () => {
    const f = setup();
    const r = await f.router.handle("Bridge, switch to byte battle menus", true);
    assert.match(r.text, /Now in byte battle, menus options/);
  });

  it("switches by label within the current project", async () => {
    const f = setup();
    await f.router.handle("Bridge, switch to byte battle physics jitter", true);
    const r = await f.router.handle("Bridge, switch to save bug", true);
    assert.match(r.text, /Now in byte battle, save bug/);
  });

  it("prefers the project that uses all the spoken words", async () => {
    const f = setup();
    assert.match((await f.router.handle("Bridge, switch to garden app", true)).text, /Now in garden app/);
    assert.match((await f.router.handle("Bridge, switch to garden", true)).text, /Now in garden, seed list/);
  });

  it("tolerates a misheard project name", async () => {
    const f = setup();
    const r = await f.router.handle("Bridge, switch to voice bridges", true);
    assert.match(r.text, /voice bridge/);
  });

  it("never guesses an unknown name", async () => {
    const f = setup();
    const r = await f.router.handle("Bridge, switch to spaceship", true);
    assert.match(r.text, /couldn't find/);
    assert.equal(f.router.current.display, "Chat");
  });

  it("never matches a deny-listed project", async () => {
    const f = setup();
    for (const cmd of ["Bridge, switch to client", "Bridge, switch to client work", "Bridge, new session in client"]) {
      const r = await f.router.handle(cmd, true);
      assert.doesNotMatch(r.text, /Now in|next question/);
    }
    const list = await f.router.handle("Bridge, list sessions", true);
    assert.doesNotMatch(list.text, /client/);
    assert.equal(f.runs.length, 0);
  });

  it("refuses a deny-listed session even from saved state", async () => {
    const f = setup({ target: { kind: "session", id: "wk-1", projectDir: path.join(WORK, "client"), project: "client", label: "x" } });
    const r = await f.router.handle("hello", true);
    assert.match(r.text, /isn't available/);
    assert.equal(f.runs.length, 0);
  });
});

describe("Router: live sessions", () => {
  it("won't switch into a session open at the PC; can branch it", async () => {
    const f = setup();
    f.open.add("vb-1");
    const r = await f.router.handle("Bridge, switch to voice bridge", true);
    assert.match(r.text, /open at your PC/);
    assert.equal(f.router.current.display, "Chat");
    const b = await f.router.handle("branch it", true);
    assert.match(b.text, /Branched/);
    assert.deepEqual(f.forks, ["vb-1"]);
    assert.deepEqual(f.renames, [["fork-of-vb-1", "voice switching"]]);
    await f.router.handle("next step?", true);
    assert.equal(f.runs.at(-1)!.resume, "fork-of-vb-1");
    assert.ok(!f.runs.some((r) => r.resume === "vb-1"), "the open session is never resumed");
  });

  it("checks before every turn and holds the question", async () => {
    const f = setup();
    await f.router.handle("Bridge, switch to voice bridge", true);
    f.open.add("vb-1");
    const r = await f.router.handle("run the tests", true);
    assert.match(r.text, /didn't send that/);
    assert.equal(f.runs.length, 0);
    const b = await f.router.handle("yes branch it", true);
    assert.match(b.text, /Branched.*answer 1/);
    assert.equal(f.runs[0]!.resume, "fork-of-vb-1");
    assert.match(f.runs[0]!.prompt, /run the tests/);
  });

  it("offers a read-only recap of an open session", async () => {
    const f = setup();
    f.open.add("vb-1");
    f.messages.set("vb-1", [
      { role: "user", text: "build the router" },
      { role: "assistant", text: "done" },
    ]);
    await f.router.handle("Bridge, switch to voice bridge", true);
    const r = await f.router.handle("just catch me up", true);
    assert.equal(r.text, "answer 1");
    assert.deepEqual(f.runs[0]!.tools, []);
    assert.equal(f.runs[0]!.persist, false);
    assert.equal(f.runs[0]!.resume, undefined);
    assert.match(f.runs[0]!.prompt, /build the router/);
    assert.equal(f.router.current.display, "Chat");
  });
});

describe("Router: other commands", () => {
  it("where am I", async () => {
    const f = setup();
    assert.match((await f.router.handle("Bridge, where am I?", true)).text, /in chat/);
    await f.router.handle("Bridge, switch to voice bridge", true);
    assert.match((await f.router.handle("Bridge, where am I?", true)).text, /voice bridge, switching/);
  });

  it("list sessions names projects and chat", async () => {
    const f = setup();
    const r = await f.router.handle("Bridge, list sessions", true);
    assert.equal(r.text, "You have voice bridge, byte battle, with 3 recent sessions, garden app, and garden, plus chat.");
  });

  it("what happened here summarizes without writing to the session", async () => {
    const f = setup();
    f.messages.set("bb-1", [{ role: "user", text: "jitter at 60fps" }]);
    await f.router.handle("Bridge, switch to byte battle physics", true);
    await f.router.handle("Bridge, what happened here?", true);
    assert.equal(f.runs[0]!.persist, false);
    assert.deepEqual(f.runs[0]!.tools, []);
    assert.notEqual(f.runs[0]!.cwd, path.join(R, "byte-battle"));
  });

  it("names the session", async () => {
    const f = setup();
    await f.router.handle("Bridge, switch to voice bridge", true);
    const r = await f.router.handle("Bridge, name this session M3 build", true);
    assert.deepEqual(f.renames, [["vb-1", "m3 build"]]);
    assert.equal(r.target.display, "voice bridge · m3 build");
  });

  it("new session in a project starts on the next question with a speakable title", async () => {
    const f = setup();
    const r = await f.router.handle("Bridge, new session in garden app", true);
    assert.match(r.text, /next question starts a new session in garden app/);
    const a = await f.router.handle("Add frost warnings to the schedule", true);
    assert.equal(f.runs[0]!.cwd, path.join(R, "garden-app"));
    assert.equal(f.runs[0]!.resume, undefined);
    assert.deepEqual(f.renames, [[a.sessionId, "voice frost warnings schedule"]]);
    assert.equal(a.target.display, "garden app · voice frost warnings schedule");
    await f.router.handle("and the UI?", true);
    assert.equal(f.runs[1]!.resume, a.sessionId);
  });

  it("repeat says the last reply again", async () => {
    const f = setup();
    await f.router.handle("hi", true);
    assert.equal((await f.router.handle("Bridge, repeat", true)).text, "answer 1");
  });

  it("stop aborts the running call", async () => {
    const f = setup();
    f.hang = true;
    const pending = f.router.handle("long question", true);
    await new Promise((r) => setImmediate(r));
    assert.equal(f.router.stop(), true);
    await assert.rejects(pending, StoppedError);
    assert.equal(f.router.stop(), false);
  });
});

describe("Router: who may act (M4)", () => {
  it("session turns may act; chat and recaps stay read-only", async () => {
    const f = setup();
    await f.router.handle("hello", true);
    await f.router.handle("Bridge, switch to voice bridge", true);
    await f.router.handle("fix the bug", true);
    f.messages.set("vb-1", [{ role: "user", text: "x" }]);
    await f.router.handle("Bridge, what happened here?", true);
    await f.router.handle("Bridge, new session in garden app", true);
    await f.router.handle("add frost warnings", true);
    assert.deepEqual(
      f.runs.map((r) => r.canAct === true),
      [false, true, false, true],
    );
  });

  it("a branched session may act", async () => {
    const f = setup();
    f.open.add("vb-1");
    await f.router.handle("Bridge, switch to voice bridge", true);
    f.open.clear();
    await f.router.handle("branch it", true);
    await f.router.handle("fix it", true);
    assert.equal(f.runs.at(-1)!.canAct, true);
    assert.equal(f.runs.at(-1)!.resume, "fork-of-vb-1");
  });
});

describe("initialState", () => {
  it("prefers saved state, then the configured session, then chat", () => {
    const saved: PersistedState = { target: { kind: "chat" }, chatSessionId: "c1" };
    assert.equal(initialState(saved, { id: "x", projectDir: R }), saved);
    assert.equal(initialState(undefined, { id: "abc", projectDir: path.join(R, "voice-bridge") }).target.kind, "session");
    assert.deepEqual(initialState(undefined, undefined), { target: { kind: "chat" } });
  });
});
