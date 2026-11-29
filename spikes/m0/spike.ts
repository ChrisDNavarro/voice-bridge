// Voice Bridge — Milestone 0 spike
// Goal: prove the bridge can resume a Claude Code session by ID and get a reply
// that remembers earlier turns. No phone, no server, no voice yet.
//
// Usage (PowerShell, from this folder):
//   npx tsx spike.ts new  <projectDir> "<prompt>"
//   npx tsx spike.ts ask  <projectDir> <sessionId> "<prompt>"
//   npx tsx spike.ts list <projectDir>

import { query, listSessions } from "@anthropic-ai/claude-agent-sdk";

async function run(prompt: string, cwd: string, sessionId?: string): Promise<void> {
  const started = Date.now();

  for await (const msg of query({
    prompt,
    options: {
      cwd,
      resume: sessionId, // undefined = start a new session
      permissionMode: "plan", // read-only for the spike: Claude can't edit files or run commands
    },
  })) {
    if (msg.type === "result") {
      if (msg.subtype === "success") {
        console.log(`\nClaude: ${msg.result}\n`);
      } else {
        console.error(`\nRun failed: ${msg.subtype}\n`);
      }
      console.log(`Session ID: ${msg.session_id}`);
      console.log(`Took ${((Date.now() - started) / 1000).toFixed(1)}s`);
    }
  }
}

async function list(dir: string): Promise<void> {
  const sessions = await listSessions({ dir, limit: 10 });
  if (sessions.length === 0) {
    console.log("No sessions found for that folder.");
    return;
  }
  for (const s of sessions) {
    const when = new Date(s.lastModified).toLocaleString();
    const label = s.customTitle ?? s.summary ?? s.firstPrompt ?? "(no summary)";
    console.log(`${s.sessionId}  ${when}  ${label}`);
  }
}

async function main(): Promise<void> {
  const [cmd, ...args] = process.argv.slice(2);

  switch (cmd) {
    case "new": {
      const [dir, prompt] = args;
      if (!dir || !prompt) throw new Error('Usage: npx tsx spike.ts new <projectDir> "<prompt>"');
      await run(prompt, dir);
      break;
    }
    case "ask": {
      const [dir, sessionId, prompt] = args;
      if (!dir || !sessionId || !prompt) {
        throw new Error('Usage: npx tsx spike.ts ask <projectDir> <sessionId> "<prompt>"');
      }
      await run(prompt, dir, sessionId);
      break;
    }
    case "list": {
      const [dir] = args;
      if (!dir) throw new Error("Usage: npx tsx spike.ts list <projectDir>");
      await list(dir);
      break;
    }
    default:
      console.log('Commands: new <dir> "<prompt>" | ask <dir> <sessionId> "<prompt>" | list <dir>');
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
