# CLAUDE.md — Voice Bridge

Instructions for Claude Code working in this repo. Read this file and `docs/DESIGN.md` before writing any code.

## What this project is

Voice Bridge lets Chris talk to Claude through Bluetooth earbuds while walking or working out. He switches by voice between a general chat and his Claude Code sessions.

- **Phone:** an Android app (Kotlin) turns speech into text and reads replies aloud.
- **PC:** a TypeScript bridge server on this Windows PC routes each message to a general chat or a specific Claude Code session using the Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`).
- **Network:** the phone reaches the PC only over Tailscale. Nothing is exposed to the public internet.

## Hard rules (never break these)

1. **No work or employer code.** Never read, open, reference, or register code, repos, folders, systems, or credentials belonging to an employer or client. This tool and Chris's personal Claude account are for personal projects only. Personal and Cube13 projects only.
2. **No API key.** Never set or add `ANTHROPIC_API_KEY`. All Claude usage runs on Chris's Claude Pro plan through his Claude Code login, which draws from the Agent SDK credit.
3. **Never listen on all interfaces.** The bridge binds only to the address in its config (the PC's Tailscale IP, or `127.0.0.1` for local testing). Never `0.0.0.0` or `::`.
4. **No secrets in git.** Tokens and machine config live outside the repo (see "Config" below). `.gitignore` must cover them.
5. **Stay in the current milestone.** Build only what the current milestone lists. Don't start the phone app, session switching, voice, or approvals early.
6. **Ask before** `git push`, installing global tools, changing Windows services or scheduled tasks, or editing anything outside this repo.
7. **The bridge never pushes or deploys.** Its Claude sessions must not be allowed to run `git push` or deploy commands.

## Environment

- Windows PC, PowerShell. Use Windows-safe paths (`path.join`, no hard-coded `/`).
- Node.js 18.14 or newer (the Agent SDK requires `>=18.14.0`). Check with `node -v`.
- TypeScript, strict mode, ES modules. `tsx` for running in development, `tsc` for the build.

## Repo layout

```
voice-bridge/
  CLAUDE.md          this file
  README.md          what the project is and how to run it
  docs/DESIGN.md     architecture and decisions (source of truth)
  spikes/m0/         Milestone 0 spike, done (proved resume-by-session-ID works)
  bridge/            Milestone 1 goes here (create it)
```

## Current milestone: M1 — Bridge with text only

**Goal:** a WebSocket server on this PC that accepts a text message, sends it to ONE Claude Code session named in config, and returns Claude's reply. No phone, no voice, no session switching yet.

### Must do

1. **Server** in `bridge/` using the `ws` package. Listens on the host and port from config.
2. **Auth:** the client must send the shared token from config. Reject and close the connection on a missing or wrong token. Compare tokens in constant time.
3. **Protocol** (JSON, one message per frame):
   - Client → server: `{ "type": "ask", "id": "<client-generated id>", "text": "<message>" }`
   - Server → client: `{ "type": "reply", "id": "<same id>", "text": "<Claude's reply>", "sessionId": "<id>", "durationMs": 1234 }`
   - Server → client on failure: `{ "type": "error", "id": "<same id or null>", "message": "<what went wrong>" }`
   - Reject malformed messages with an `error`, never crash.
4. **Claude call:** use `query()` from the Agent SDK with `resume: <sessionId from config>` and `cwd: <projectDir from config>`. Use `permissionMode: "plan"` (read-only) for M1. Spoken approvals come in M4.
5. **One request at a time per session.** If a second `ask` arrives while one is running, queue it or return an `error` saying it's busy. Pick one and note it in the README.
6. **Logging:** one line per request (time, id, duration, success or failure) to a log file outside the repo. Never log the token. Don't log full message text by default.
7. **Test client:** a small CLI script (`bridge/scripts/client.ts`) that connects, sends one `ask`, and prints the reply. This is how Chris tests from a laptop.
8. **Starts at boot:** a PowerShell script (`bridge/scripts/install-startup.ps1`) that registers the bridge with Windows Task Scheduler to run at startup under Chris's user, plus a matching uninstall script. Explain what it does and **ask before running it**.
9. **Tests** for the pure logic: message validation, token check, config loading.

### Config

Keep config outside the repo at `%APPDATA%\voice-bridge\config.json`, for example:

```json
{
  "host": "127.0.0.1",
  "port": 8765,
  "token": "<long random string>",
  "session": { "id": "<Claude Code session ID>", "projectDir": "C:\\path\\to\\a\\personal\\project" }
}
```

Provide `bridge/config.example.json` in the repo with placeholder values, plus a script or command that generates a strong random token.

### Done when

1. On this PC, `client.ts` against `127.0.0.1` returns a reply from the configured session.
2. Tailscale is installed, `host` is switched to the PC's Tailscale IP, and the same round trip works from a laptop on Tailscale.
3. A wrong token is rejected.
4. After a reboot, the bridge is running again without Chris starting it.

Stop when these pass. Summarize what you built and what Chris needs to do by hand (for example, installing Tailscale). Don't start M2.

## Later milestones (don't build yet)

- **M2:** Android app (Kotlin), push-to-talk, speech to text, reply read aloud in earbuds.
- **M3:** session registry, "Bridge, …" voice commands, general chat path.
- **M4:** spoken approvals through the SDK's `canUseTool` callback.
- **M5:** default-assistant trigger (JBL Tune Flex gesture on the Pixel 9), works with the screen locked.

See `docs/DESIGN.md` for the full plan.
