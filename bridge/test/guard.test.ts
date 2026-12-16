import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { BLOCKED_TOOLS } from "../src/claude.js";
import { describeAction, guardTool, isPushOrDeploy, parseAnswer, speakableCommand, touchesDenied } from "../src/guard.js";

const PROJECT = path.resolve("C:\\repos\\byte-battle");
const WORK = path.resolve("C:\\work");

describe("isPushOrDeploy", () => {
  const refused = [
    "git push",
    "git push origin main",
    "git push --force",
    "cd C:\\repos\\x; git push",
    "npm test && git push",
    "git -C C:\\repos\\x push",
    "git subtree push --prefix dist origin gh-pages",
    "GIT PUSH",
    "npm publish",
    "pnpm publish --access public",
    "gh release create v1",
    "gh pr merge 12",
    "vercel --prod",
    "firebase deploy",
    "npx wrangler deploy",
    "fly deploy",
    "az webapp deploy --src-path x",
    "kubectl apply -f x.yaml",
    "terraform apply -auto-approve",
    "docker push me/app",
    "butler push build me/game:win",
  ];
  for (const c of refused) it(`refuses: ${c}`, () => assert.equal(isPushOrDeploy(c), true));

  const allowed = ["git status", "git commit -m 'fix'", "git log --oneline", "npm test", "npm run build", "echo hi", "git pull", "dir; echo pushed"];
  for (const c of allowed) it(`allows: ${c}`, () => assert.equal(isPushOrDeploy(c), false));
});

describe("BLOCKED_TOOLS", () => {
  it("covers both shell tools", () => {
    assert.ok(BLOCKED_TOOLS.includes("Bash(git push:*)"));
    assert.ok(BLOCKED_TOOLS.includes("PowerShell(git push:*)"));
    assert.ok(BLOCKED_TOOLS.includes("PowerShell(npm publish:*)"));
  });
});

describe("touchesDenied", () => {
  it("catches paths under a denied folder, any case, relative or absolute", () => {
    assert.equal(touchesDenied({ file_path: path.join(WORK, "a.ts") }, PROJECT, [WORK]), true);
    assert.equal(touchesDenied({ file_path: path.join(WORK, "a.ts").toUpperCase() }, PROJECT, [WORK]), true);
    assert.equal(touchesDenied({ path: "..\\..\\work\\x" }, PROJECT, [WORK]), true);
  });
  it("catches denied folders inside commands", () => {
    assert.equal(touchesDenied({ command: "type C:\\Work\\secrets.txt" }, PROJECT, [WORK]), true);
    assert.equal(touchesDenied({ command: "cat C:/work/secrets.txt" }, PROJECT, [WORK]), true);
  });
  it("lets project paths through", () => {
    assert.equal(touchesDenied({ file_path: path.join(PROJECT, "a.ts"), command: "npm test" }, PROJECT, [WORK]), false);
    assert.equal(touchesDenied({ file_path: "C:\\work\\a.ts" }, PROJECT, []), false);
  });
});

describe("guardTool", () => {
  it("refuses push in PowerShell and Bash without asking", () => {
    for (const tool of ["PowerShell", "Bash"]) {
      const d = guardTool(tool, { command: "cd x; git push" }, PROJECT, []);
      assert.equal(d.kind, "deny");
    }
  });
  it("refuses denied folders, even for reads", () => {
    assert.equal(guardTool("Read", { file_path: path.join(WORK, "a.ts") }, PROJECT, [WORK]).kind, "deny");
  });
  it("leaves read-only tools to the normal rules", () => {
    assert.equal(guardTool("Read", { file_path: path.join(PROJECT, "a.ts") }, PROJECT, [WORK]).kind, "none");
    assert.equal(guardTool("Grep", { pattern: "x" }, PROJECT, [WORK]).kind, "none");
  });
  it("asks for everything else", () => {
    assert.equal(guardTool("Edit", { file_path: path.join(PROJECT, "a.ts") }, PROJECT, []).kind, "ask");
    assert.equal(guardTool("PowerShell", { command: "npm test" }, PROJECT, []).kind, "ask");
    assert.equal(guardTool("mcp__thing__do", {}, PROJECT, []).kind, "ask");
  });
});

describe("describeAction", () => {
  it("describes edits with the file name and changed lines", () => {
    assert.equal(
      describeAction("Edit", { file_path: path.join(PROJECT, "src", "physics.ts"), old_string: "a\nb\nc", new_string: "a\nB\nc" }),
      "Claude wants to edit physics.ts, changing 3 lines. Approve or deny?",
    );
    assert.equal(describeAction("Edit", { file_path: "x.ts", old_string: "a", new_string: "b" }), "Claude wants to edit x.ts, changing 1 line. Approve or deny?");
  });
  it("describes writes", () => {
    assert.equal(describeAction("Write", { file_path: "C:\\r\\notes.md", content: "a\nb" }), "Claude wants to write notes.md, 2 lines. Approve or deny?");
  });
  it("describes commands with their description", () => {
    assert.equal(
      describeAction("PowerShell", { command: "npm test", description: "Run the tests." }),
      "Claude wants to run a command: Run the tests. The command is npm test. Approve or deny?",
    );
    assert.equal(describeAction("Bash", { command: "ls" }), "Claude wants to run the command ls. Approve or deny?");
  });
  it("describes other tools", () => {
    assert.equal(describeAction("mcp__cube__send_message", {}), "Claude wants to use the cube send_message tool. Approve or deny?");
    assert.equal(describeAction("Task", { description: "find the bug" }), "Claude wants to start a helper agent to find the bug. Approve or deny?");
  });
});

describe("speakableCommand", () => {
  it("drops long paths down to the file name", () => {
    assert.equal(speakableCommand("node C:\\Users\\me\\repos\\x\\scripts\\build.js --fast"), "node build.js --fast");
  });
  it("shortens long commands", () => {
    const s = speakableCommand("echo " + "word ".repeat(40));
    assert.ok(s.length < 100);
    assert.ok(s.endsWith(", and more"));
  });
});

describe("parseAnswer", () => {
  const cases: [string, ReturnType<typeof parseAnswer>][] = [
    ["Approve.", "approve"],
    ["approved", "approve"],
    ["Improve", "approve"],
    ["Yes", "approve"],
    ["yeah do it", "approve"],
    ["Go ahead.", "approve"],
    ["Deny", "deny"],
    ["No.", "deny"],
    ["don't do that", "deny"],
    ["Skip it", "deny"],
    ["Approve all", "approveAll"],
    ["approve all of them", "approveAll"],
    ["allow everything", "approveAll"],
    ["what file is that?", null],
    ["", null],
  ];
  for (const [said, want] of cases) it(`"${said}" -> ${want}`, () => assert.equal(parseAnswer(said), want));
});
