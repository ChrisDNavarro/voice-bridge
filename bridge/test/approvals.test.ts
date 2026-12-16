import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApprovalDesk, type ApprovalRequest, type Decision } from "../src/approvals.js";

function setup(timeoutMs = 60_000) {
  const asked: ApprovalRequest[] = [];
  const decided: [string, Decision][] = [];
  const desk = new ApprovalDesk(
    {
      onRequest: (r) => asked.push(r),
      onDecision: (r, d) => decided.push([r.text, d]),
    },
    timeoutMs,
  );
  return { desk, asked, decided };
}

const tick = () => new Promise((r) => setImmediate(r));

describe("ApprovalDesk", () => {
  it("asks, and approve allows", async () => {
    const { desk, asked } = setup();
    const p = desk.run().ask("edit a.ts?");
    assert.equal(asked.length, 1);
    assert.equal(desk.pending?.text, "edit a.ts?");
    assert.equal(desk.answer("approve"), "Approved.");
    assert.equal(await p, "allow");
    assert.equal(desk.pending, undefined);
  });

  it("deny denies", async () => {
    const { desk } = setup();
    const p = desk.run().ask("edit a.ts?");
    assert.equal(desk.answer("No."), "Denied.");
    assert.equal(await p, "deny");
  });

  it("re-asks on an unclear answer and keeps waiting", async () => {
    const { desk } = setup();
    const p = desk.run().ask("edit a.ts?");
    assert.match(desk.answer("what?")!, /Say approve or deny\. edit a\.ts\?/);
    assert.ok(desk.pending);
    desk.answer("yes");
    assert.equal(await p, "allow");
  });

  it("has nothing to answer when nothing is pending", () => {
    const { desk } = setup();
    assert.equal(desk.answer("approve"), undefined);
  });

  it("asks one at a time, in order", async () => {
    const { desk, asked } = setup();
    const run = desk.run();
    const a = run.ask("first?");
    const b = run.ask("second?");
    assert.deepEqual(asked.map((r) => r.text), ["first?"]);
    desk.answer("deny");
    assert.equal(await a, "deny");
    assert.deepEqual(asked.map((r) => r.text), ["first?", "second?"]);
    desk.answer("approve");
    assert.equal(await b, "allow");
  });

  it("approve all covers the rest of that run only", async () => {
    const { desk, asked } = setup();
    const run = desk.run();
    const a = run.ask("first?");
    const b = run.ask("second?");
    desk.answer("approve all");
    assert.equal(await a, "allow");
    assert.equal(await b, "allow");
    assert.equal(await run.ask("third?"), "allow");
    assert.equal(asked.length, 1);
    const next = desk.run().ask("new request?");
    assert.equal(asked.length, 2);
    desk.answer("deny");
    assert.equal(await next, "deny");
  });

  it("silence counts as deny", async () => {
    const { desk, decided } = setup(20);
    assert.equal(await desk.run().ask("edit?"), "timeout");
    assert.deepEqual(decided, [["edit?", "timeout"]]);
    assert.equal(desk.pending, undefined);
  });

  it("stop ends the pending question and the queued ones", async () => {
    const { desk, asked } = setup();
    const ctl = new AbortController();
    const run = desk.run(ctl.signal);
    const a = run.ask("first?");
    const b = run.ask("second?");
    await tick();
    ctl.abort();
    assert.equal(await a, "stopped");
    assert.equal(await b, "stopped");
    assert.equal(asked.length, 1);
    assert.equal(await run.ask("after?"), "stopped");
  });
});
