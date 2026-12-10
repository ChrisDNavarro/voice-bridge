import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { bestMatch, labelFromTitle, normalize, parseOrdinal, projectNameFromDir, similarity, spokenAnd, spokenList } from "../src/names.js";

describe("normalize", () => {
  it("lowercases and drops punctuation", () => assert.equal(normalize("  Bridge, Switch to Byte-Battle!  "), "bridge switch to byte battle"));
  it("drops apostrophes inside words", () => assert.equal(normalize("What's been happening?"), "whats been happening"));
  it("strips accents", () => assert.equal(normalize("Café Ensō"), "cafe enso"));
});

describe("projectNameFromDir", () => {
  it("splits dashes", () => assert.equal(projectNameFromDir("C:\\repos\\byte-battle"), "byte battle"));
  it("splits underscores", () => assert.equal(projectNameFromDir("C:\\repos\\voice_bridge"), "voice bridge"));
  it("splits camel case", () => assert.equal(projectNameFromDir("C:\\repos\\ByteBattle"), "byte battle"));
  it("keeps acronyms together", () => assert.equal(projectNameFromDir("C:\\repos\\HTMLParser"), "html parser"));
});

describe("labelFromTitle", () => {
  it("keeps key words", () => assert.equal(labelFromTitle("Fix the physics jitter in level 2"), "physics jitter level"));
  it("drops filler", () => assert.equal(labelFromTitle("Can you help me with the save bug?"), "save bug"));
  it("falls back to the words when all are filler", () => assert.equal(labelFromTitle("what is this"), "what is this"));
  it("drops hash-like words", () => assert.equal(labelFromTitle("Review commit 85509d7 of the devlog"), "review commit devlog"));
  it("handles empty titles", () => assert.equal(labelFromTitle(""), "untitled"));
  it("respects maxWords", () => assert.equal(labelFromTitle("menus options screen audio settings", 2), "menus options"));
});

describe("similarity", () => {
  it("is 1 for identical text, ignoring spacing", () => assert.equal(similarity("bytebattle", "byte battle"), 1));
  it("tolerates a small slip", () => assert.ok(similarity("bite battle", "byte battle") >= 0.8));
  it("is low for different words", () => assert.ok(similarity("physics", "menus") < 0.5));
});

describe("bestMatch", () => {
  const items = ["physics", "menus", "save bug", "music"];
  const names = (s: string) => [s];
  it("matches exactly", () => assert.deepEqual(bestMatch("menus", items, names).kind, "match"));
  it("matches a mishearing", () => {
    const m = bestMatch("physic", items, names);
    assert.equal(m.kind, "match");
    if (m.kind === "match") assert.equal(m.item, "physics");
  });
  it("never guesses below the threshold", () => assert.equal(bestMatch("graphics card", items, names).kind, "none"));
  it("picks a clear winner", () => assert.equal(bestMatch("music", ["music", "musics"], names).kind, "match"));
  it("reports close calls as ambiguous", () => {
    const m = bestMatch("bug fixe", ["bug fix", "bug fixes"], names);
    assert.equal(m.kind, "ambiguous");
  });
  it("uses aliases", () => {
    const m = bestMatch("jumping", [{ n: "physics", a: ["jumping"] }], (x) => [x.n, ...x.a]);
    assert.equal(m.kind, "match");
  });
});

describe("parseOrdinal", () => {
  it("reads words", () => assert.equal(parseOrdinal("the second one", 3), 2));
  it("reads numbers", () => assert.equal(parseOrdinal("number 3", 3), 3));
  it("reads a bare one", () => assert.equal(parseOrdinal("one", 3), 1));
  it("reads last", () => assert.equal(parseOrdinal("the last one", 3), 3));
  it("accepts common mishearings", () => {
    assert.equal(parseOrdinal("to", 3), 2);
    assert.equal(parseOrdinal("tree", 3), 3);
  });
  it("rejects positions out of range", () => assert.equal(parseOrdinal("fourth", 3), null));
  it("rejects labels", () => assert.equal(parseOrdinal("physics", 3), null));
  it("rejects long sentences", () => assert.equal(parseOrdinal("the first thing I want to know is", 3), null));
});

describe("spoken lists", () => {
  it("joins with or", () => assert.equal(spokenList(["physics", "menus", "the save bug"]), "physics, menus, or the save bug"));
  it("joins two with or", () => assert.equal(spokenList(["a", "b"]), "a or b"));
  it("joins with and", () => assert.equal(spokenAnd(["a", "b", "c"]), "a, b, and c"));
});
