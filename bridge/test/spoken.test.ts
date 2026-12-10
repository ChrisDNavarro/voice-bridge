import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SPOKEN_PREFIX, buildPrompt } from "../src/spoken.js";

describe("buildPrompt", () => {
  it("leaves typed messages unchanged", () => {
    assert.equal(buildPrompt("what changed today?", false), "what changed today?");
  });

  it("puts the speakable-answer instruction before spoken messages", () => {
    const p = buildPrompt("what changed today?", true);
    assert.ok(p.startsWith(SPOKEN_PREFIX));
    assert.ok(p.endsWith("\n\nwhat changed today?"));
  });

  it("asks for short answers without markdown or code", () => {
    assert.match(SPOKEN_PREFIX, /read aloud/);
    assert.match(SPOKEN_PREFIX, /No markdown/);
    assert.match(SPOKEN_PREFIX, /code blocks/);
  });
});
