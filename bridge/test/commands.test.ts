import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCommand } from "../src/commands.js";

describe("parseCommand", () => {
  it("ignores messages that don't start with Bridge", () => {
    assert.equal(parseCommand("what is the bridge doing"), null);
    assert.equal(parseCommand("switch to byte battle"), null);
    assert.equal(parseCommand(""), null);
  });

  it("is lenient about punctuation, capitals, and mishearings", () => {
    assert.deepEqual(parseCommand("Bridge, switch to Byte Battle."), { kind: "switch", name: "byte battle" });
    assert.deepEqual(parseCommand("BRIDGE switch to byte-battle"), { kind: "switch", name: "byte battle" });
    assert.deepEqual(parseCommand("Bridget, where am I?"), { kind: "where" });
    assert.deepEqual(parseCommand("Bridges. Stop."), { kind: "stop" });
  });

  it("parses switch variants", () => {
    assert.deepEqual(parseCommand("bridge go to the byte battle project"), { kind: "switch", name: "byte battle" });
    assert.deepEqual(parseCommand("bridge take me to voice bridge menus"), { kind: "switch", name: "voice bridge menus" });
    assert.deepEqual(parseCommand("bridge switch to"), { kind: "unknown", text: "switch to" });
  });

  it("treats switching to chat as back to chat", () => {
    assert.deepEqual(parseCommand("Bridge, switch to chat"), { kind: "backToChat" });
    assert.deepEqual(parseCommand("Bridge, back to chat"), { kind: "backToChat" });
    assert.deepEqual(parseCommand("Bridge, go back to the chat"), { kind: "backToChat" });
  });

  it("parses the other commands", () => {
    assert.deepEqual(parseCommand("Bridge, list sessions"), { kind: "list" });
    assert.deepEqual(parseCommand("Bridge, what are my projects?"), { kind: "list" });
    assert.deepEqual(parseCommand("Bridge, what happened here?"), { kind: "catchup" });
    assert.deepEqual(parseCommand("Bridge, catch me up"), { kind: "catchup" });
    assert.deepEqual(parseCommand("Bridge, new chat"), { kind: "newChat" });
    assert.deepEqual(parseCommand("Bridge, repeat that"), { kind: "repeat" });
    assert.deepEqual(parseCommand("Bridge, say that again"), { kind: "repeat" });
    assert.deepEqual(parseCommand("Bridge"), { kind: "help" });
    assert.deepEqual(parseCommand("Bridge, help"), { kind: "help" });
  });

  it("parses rename with its label", () => {
    assert.deepEqual(parseCommand("Bridge, name this session physics jitter"), { kind: "rename", label: "physics jitter" });
    assert.deepEqual(parseCommand("Bridge, rename this session to menus"), { kind: "rename", label: "menus" });
    assert.deepEqual(parseCommand("Bridge, name this session"), { kind: "unknown", text: "name this session" });
  });

  it("parses new session with its project", () => {
    assert.deepEqual(parseCommand("Bridge, new session in byte battle"), { kind: "newSession", project: "byte battle" });
    assert.deepEqual(parseCommand("Bridge, start a new session in voice bridge"), { kind: "newSession", project: "voice bridge" });
  });

  it("reports unknown commands", () => {
    assert.deepEqual(parseCommand("Bridge, make me a sandwich"), { kind: "unknown", text: "make me a sandwich" });
  });

  it("answers to Waldo, its mishearings, and a leading hey", () => {
    assert.deepEqual(parseCommand("Waldo, switch to byte battle"), { kind: "switch", name: "byte battle" });
    assert.deepEqual(parseCommand("Hey Waldo, list sessions"), { kind: "list" });
    assert.deepEqual(parseCommand("wall do where am I"), { kind: "where" });
    assert.deepEqual(parseCommand("Waldo's stop"), { kind: "stop" });
    assert.deepEqual(parseCommand("Waldo"), { kind: "help" });
    assert.equal(parseCommand("where's waldo in this code"), null);
    assert.equal(parseCommand("hey there"), null);
  });
});
