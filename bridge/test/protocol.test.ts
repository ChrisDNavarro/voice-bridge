import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SessionLock } from "../src/busy.js";
import { MAX_ID_LENGTH, MAX_TEXT_LENGTH, errorFrame, parseClientMessage, replyFrame } from "../src/protocol.js";

function errorOf(data: string | Buffer, isBinary = false) {
  const r = parseClientMessage(data, isBinary);
  assert.equal(r.ok, false);
  if (r.ok) throw new Error("unreachable");
  assert.equal(r.error.type, "error");
  return r.error;
}

const ask = (fields: Record<string, unknown>) => JSON.stringify({ type: "ask", ...fields });

describe("parseClientMessage", () => {
  it("accepts a valid ask", () => {
    const r = parseClientMessage(ask({ id: "abc", text: "hello" }));
    assert.deepEqual(r, { ok: true, message: { type: "ask", id: "abc", text: "hello", spoken: false } });
  });

  it("accepts a Buffer and ignores extra fields", () => {
    const r = parseClientMessage(Buffer.from(ask({ id: "1", text: "hi", extra: 5 })));
    assert.deepEqual(r, { ok: true, message: { type: "ask", id: "1", text: "hi", spoken: false } });
  });

  it("reads the optional spoken flag", () => {
    const r = parseClientMessage(ask({ id: "s", text: "hi", spoken: true }));
    assert.deepEqual(r, { ok: true, message: { type: "ask", id: "s", text: "hi", spoken: true } });
  });

  it("rejects a non-boolean spoken flag and echoes the id", () => {
    for (const spoken of ["yes", 1, null]) {
      const e = errorOf(ask({ id: "s", text: "hi", spoken }));
      assert.equal(e.id, "s");
      assert.match(e.message, /"spoken"/);
    }
  });

  it("rejects invalid JSON with a null id", () => {
    assert.equal(errorOf("{not json").id, null);
    assert.match(errorOf("").message, /not valid JSON/);
  });

  it("rejects non-object JSON", () => {
    for (const s of ["[]", "null", "42", JSON.stringify("ask")]) assert.match(errorOf(s).message, /JSON object/);
  });

  it("rejects binary frames", () => assert.match(errorOf(Buffer.from("{}"), true).message, /Binary/));

  it("rejects an unknown type and echoes the id", () => {
    const e = errorOf(JSON.stringify({ type: "hello", id: "x1", text: "hi" }));
    assert.equal(e.id, "x1");
    assert.match(e.message, /Unknown message type/);
  });

  it("rejects a missing type", () => assert.match(errorOf(JSON.stringify({ id: "x", text: "t" })).message, /Unknown/));

  it("rejects a missing, empty, or non-string id", () => {
    for (const id of [undefined, "", 5, null]) {
      const e = errorOf(ask({ id, text: "hi" }));
      assert.equal(e.id, null);
      assert.match(e.message, /"id"/);
    }
  });

  it("rejects an overlong id without echoing it", () => {
    const e = errorOf(ask({ id: "i".repeat(MAX_ID_LENGTH + 1), text: "hi" }));
    assert.equal(e.id, null);
    assert.match(e.message, /too long/);
  });

  it("rejects missing, blank, or non-string text and echoes the id", () => {
    for (const text of [undefined, "", "   ", 7]) {
      const e = errorOf(ask({ id: "q", text }));
      assert.equal(e.id, "q");
      assert.match(e.message, /"text"/);
    }
  });

  it("rejects overlong text", () => {
    assert.match(errorOf(ask({ id: "q", text: "t".repeat(MAX_TEXT_LENGTH + 1) })).message, /too long/);
  });

  it("never throws on hostile input", () => {
    const inputs = [
      JSON.stringify({ __proto__: { type: "ask" } }),
      '{"__proto__":{"type":"ask"},"id":"a","text":"b"}',
      ask({ id: { a: 1 }, text: "x" }),
      "\u0000",
      "{".repeat(10_000),
    ];
    for (const s of inputs) assert.doesNotThrow(() => parseClientMessage(s));
  });
});

describe("frames", () => {
  it("builds a reply frame", () => {
    assert.deepEqual(JSON.parse(replyFrame("a", "hi", "s1", 12)), {
      type: "reply",
      id: "a",
      text: "hi",
      sessionId: "s1",
      durationMs: 12,
    });
  });
  it("builds an error frame", () => {
    assert.deepEqual(JSON.parse(errorFrame(null, "bad")), { type: "error", id: null, message: "bad" });
  });
});

describe("SessionLock (busy handling)", () => {
  it("rejects a second task while one is running, then frees up", async () => {
    const lock = new SessionLock();
    let release!: () => void;
    const first = lock.tryRun(() => new Promise<string>((r) => (release = () => r("done"))));
    assert.equal(lock.busy, true);
    assert.deepEqual(await lock.tryRun(async () => "second"), { started: false });
    release();
    assert.deepEqual(await first, { started: true, value: "done" });
    assert.equal(lock.busy, false);
    assert.deepEqual(await lock.tryRun(async () => "third"), { started: true, value: "third" });
  });

  it("frees the lock when a task fails", async () => {
    const lock = new SessionLock();
    await assert.rejects(
      lock.tryRun(async () => {
        throw new Error("boom");
      }),
      /boom/,
    );
    assert.equal(lock.busy, false);
  });
});
