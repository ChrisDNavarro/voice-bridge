# Voice Bridge: bridge server

A WebSocket server on this PC. It accepts a text message and returns Claude's reply. Since M3 each message goes to the **active target**: a general chat, or any Claude Code session on this PC. Messages that start with "Bridge" are commands that switch targets, list sessions, catch up, and so on.

Since M4, Claude Code sessions can edit files and run commands, but **every action is approved by voice first** (see "Spoken approvals"). General chat and recaps stay read-only. Push and deploy commands are always refused. `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` are removed from the environment Claude runs in, so usage always comes from the Claude plan's Agent SDK credit.

## Setup

```powershell
cd bridge
npm install
npm run build
npm test
```

### Config

The config lives **outside the repo** at `%APPDATA%\voice-bridge\config.json`. Set `VOICE_BRIDGE_CONFIG` to use another path.

1. Generate a token:
   ```powershell
   npm run gen-token
   ```
2. Create the config from the example:
   ```powershell
   New-Item -ItemType Directory -Force "$env:APPDATA\voice-bridge" | Out-Null
   Copy-Item config.example.json "$env:APPDATA\voice-bridge\config.json"
   notepad "$env:APPDATA\voice-bridge\config.json"
   ```
3. Fill in the fields:

| Field | Meaning |
| --- | --- |
| `host` | IP to listen on: `127.0.0.1` for local testing, then the PC's Tailscale IP. Must be an IP address. `0.0.0.0` / `::` are refused. |
| `port` | TCP port, for example `8765`. |
| `token` | Shared secret, at least 32 characters. Use `npm run gen-token`. |
| `session.id` | Optional. A Claude Code session to start in, before any switch. Without `session`, the bridge starts in general chat. |
| `session.projectDir` | That session's project folder (absolute path, must exist). |
| `denyDirs` | Optional. A list of absolute folders, such as work or client repos. Sessions under them are never listed, matched, spoken, or resumed. |
| `requestTimeoutMs` | Optional. Abort a Claude call after this long. Default 300000 (5 min). |
| `logText` | Optional. `true` adds message text to the log. Default `false`. |
| `logDir` | Optional. Log folder. Default `%APPDATA%\voice-bridge\logs`. |

**Finding a session ID:** in the project folder, run `claude --resume` to see recent sessions. You can also list them with the SDK:

```powershell
npx tsx -e "import('@anthropic-ai/claude-agent-sdk').then(async m => { for (const s of await m.listSessions({ dir: 'C:\\path\\to\\project', limit: 10 })) console.log(s.sessionId, s.summary ?? s.firstPrompt) })"
```

Use personal or Cube13 projects only. Put any folder that holds work or client code in `denyDirs`.

### Other files in `%APPDATA%\voice-bridge`

| File | Meaning |
| --- | --- |
| `state.json` | Written by the bridge: the active target and the current chat session. It lets the target survive reconnects and restarts. Delete it to start over in chat. |
| `chat\` | Working folder for the general chat. Its sessions live under Claude Code's own folder for this path, and never appear in the session list. |
| `sessions.json` | Optional, hand-written. It adds spellings, labels, pins, and hidden sessions (see below). |

`sessions.json` example (every part is optional):

```json
{
  "projects": {
    "byte battle": { "aliases": ["bite battle"] },
    "C:\\repos\\my-game-2": { "name": "rocket game" }
  },
  "sessions": {
    "<session id>": { "label": "physics", "aliases": ["jumping"], "pinned": true },
    "<another id>": { "hidden": true }
  }
}
```

Projects are keyed by spoken name or folder path. Sessions are keyed by session ID. A pinned session always counts as recent.

## Run

```powershell
npm start        # compiled: node dist\src\server.js
npm run dev      # from source with tsx
```

If the bridge refuses to start, it prints the reason and writes it to the log.

## Test client

```powershell
npm run client -- "What does this project do?"
npm run client -- --host 100.x.y.z --port 8765 "Hello"
```

The client takes the token from `VOICE_BRIDGE_TOKEN`, or else from the local config file. The token is never passed on the command line, so it stays out of shell history. Host and port default to the local config, then to `127.0.0.1:8765`.

## Voice commands (M3)

A message whose first word is "Waldo" is a command. The original "Bridge" still works. Punctuation, capitals and a leading "hey" don't matter, and common mishearings ("wall do", "Bridget") also count. Everything else is a question for the active target. Command answers come back as ordinary `reply` frames with `sessionId: ""`.

| Say | What happens |
| --- | --- |
| Waldo, switch to *byte battle* | Goes to the project's most recent session and says which. If several were active in the last 12 hours, it asks "physics, menus, or save bug?" Answer with a label or a position ("the second one"), or "never mind". |
| Waldo, switch to *byte battle physics* | Project plus label, in one go. A label alone works within the current project. |
| Waldo, list sessions | Up to 5 projects, newest first, plus chat. |
| Waldo, where am I? | The active target. |
| Waldo, what happened here? | A short spoken recap of the active session's latest messages. |
| Waldo, name this session *physics* | Renames the session (`renameSession()`). The name shows in `claude --resume` too. |
| Waldo, new session in *byte battle* | The next question starts a new session in that folder, titled "voice <key words>". |
| Waldo, back to chat / new chat | Resume the last general chat, or start a fresh one. |
| Waldo, repeat | Says the last reply again. |
| Waldo, stop | Aborts the running Claude call. This works even while the bridge is busy. |

Matching ignores case and punctuation and allows small mishearings. Below a fixed similarity it never guesses: it says it couldn't find the name, or asks.

**Live sessions.** Before every turn, the bridge checks whether the target session is open in a Claude Code process at the PC, or changed there in the last 2 minutes. If so, it doesn't send the message. It offers "branch it" (fork the session, titled "voice <label>", and continue in the fork) or "catch me up" (a read-only recap). The reason is in `docs/DESIGN.md`, "Live sessions".

**General chat** runs in `%APPDATA%\voice-bridge\chat`. Its only tool is web search, so it can't touch your files. Recaps run with no tools and are not saved as sessions.

## Spoken approvals (M4)

Session turns run in `permissionMode: "default"` with a `canUseTool` callback. A `PreToolUse` hook (`src/guard.ts`) sees every tool call first:

| Tool call | What happens |
| --- | --- |
| Read-only (Read, Grep, Glob, web search, …) | Normal rules: reads inside the project just run. |
| A shell command that pushes, publishes, or deploys, anywhere in the command (`cd x; git push`, `git -C dir push`, `npm publish`, `firebase deploy`, …), in any shell tool | **Refused**, without asking. |
| Anything pointing under a `denyDirs` folder | **Refused**, without asking. |
| Everything else (edits, writes, commands, agents, MCP tools) | **Asked out loud**, even if a settings file allows it. |

The question is one sentence, such as "Claude wants to edit physics.ts, changing 3 lines. Approve or deny?" Questions are asked one at a time. The answer is an ordinary `ask`:

- **"approve"** (or yes, go ahead): it runs.
- **"deny"** (or no, skip): Claude is told you said no, and not to retry.
- **"approve all"**: the rest of this request runs without asking. The next request asks again.
- **"Waldo, stop"**: denies, and stops the whole request.
- Anything else gets "Say approve or deny" back.
- **No answer in 60 seconds counts as deny.**

Time spent waiting for an answer doesn't count toward `requestTimeoutMs`. Each question and its outcome go in the log.

From the PC, answer with a second test client while the first one waits:

```powershell
npm run client -- "Add a TODO comment to the top of README.md"   # prints "Approval needed: ..."
npm run client -- approve                                         # from a second terminal
```

## Protocol

Connect to `ws://<host>:<port>` with the header `Authorization: Bearer <token>`. A missing or wrong token gets **HTTP 401** and the connection is closed before a WebSocket opens. The token is compared in constant time.

Frames are JSON text, one message per frame, 64 KB max.

| Direction | Message |
| --- | --- |
| client → server | `{ "type": "ask", "id": "<client id>", "text": "<message>", "spoken": true }`. `spoken` is optional. |
| server → client | `{ "type": "reply", "id": "<same id>", "text": "<reply>", "sessionId": "<id>", "durationMs": 1234, "target": { "kind": "session", "display": "byte battle · physics" } }` |
| server → client | `{ "type": "approval", "id": "<the running ask's id>", "approvalId": "<id>", "text": "Claude wants to … Approve or deny?", "timeoutMs": 60000 }`, sent to every connected client (M4). |
| server → client | `{ "type": "error", "id": "<same id or null>", "message": "<what went wrong>" }` |

`target` (added in M3) is where the next question goes. `kind` is `chat`, `session`, or `newSession`. `display` is the text the app shows, such as "Chat". Older clients ignore it. `sessionId` is the session that answered, or `""` for a command.

`spoken: true` means the text was spoken and the reply will be read aloud. The bridge puts a short instruction in front of the message asking Claude for a brief, conversational answer with no markdown or code. It is a message prefix, not a system prompt, because a resumed session keeps the system prompt it started with. The phone app always sets it. The test client sets it with `--spoken`.

Limits: `id` 1 to 128 characters, `text` 1 to 20,000 characters. Malformed frames (bad JSON, wrong type, missing fields, binary) get an `error`, and the connection stays open.

### One request at a time: busy, no queue

Only one `ask` runs at a time. An `ask` that arrives while another is still running, from any connection, is **rejected right away** with `{ "type": "error", "id": "<its id>", "message": "Busy: ..." }`. Nothing is queued. Resend after the reply arrives. There are two exceptions. "Waldo, stop" aborts the running call. While an approval is waiting, any other text is taken as the answer, and the reply confirms it ("Approved.", "Denied."). Older clients ignore `approval` frames, so their requests are denied after 60 seconds.

The server pings every 30 s and drops connections that stop answering.

## Logs

`%APPDATA%\voice-bridge\logs\bridge.log` has one line per request: ISO time, id, duration, `ok`/`error` and a short reason. It also records connect, disconnect, auth-rejected and startup events. The token is never logged. Message text is logged only when `logText` is `true`.

## Start at boot (Task Scheduler)

`scripts\install-startup.ps1` registers a task named **VoiceBridge**:

- It triggers **at system startup**, before anyone logs in.
- It runs as **your Windows user**, logon type S4U: no stored password, normal (not elevated) rights, no window.
- It runs `node.exe dist\src\server.js` with `bridge\` as the working folder.
- It restarts every minute if the bridge exits with an error, has no time limit, and only ever runs one copy.

At boot the Tailscale IP may not exist yet. The bridge keeps retrying the bind (backing off up to every 30 s) instead of exiting.

```powershell
# Elevated PowerShell (Run as administrator), from bridge\, after npm run build:
.\scripts\install-startup.ps1 -StartNow
Get-ScheduledTask VoiceBridge | Select-Object TaskName, State

# Remove it:
.\scripts\uninstall-startup.ps1
```

Re-run `npm run build` after code changes, then restart the task: `Stop-ScheduledTask VoiceBridge; Start-ScheduledTask VoiceBridge`. Re-run the install script only if `node.exe` moves.

## Switching to Tailscale (manual steps)

1. Install Tailscale on the PC and the laptop (tailscale.com/download) and sign in to the same tailnet on both.
2. On the PC, get its Tailscale IPv4: `tailscale ip -4` (a `100.x.y.z` address).
3. Set `"host"` in `%APPDATA%\voice-bridge\config.json` to that IP and restart the bridge.
4. Allow the port through Windows Firewall, **for Tailscale addresses only**. Elevated PowerShell:
   ```powershell
   New-NetFirewallRule -DisplayName "Voice Bridge (Tailscale only)" -Direction Inbound -Protocol TCP `
     -LocalPort 8765 -RemoteAddress 100.64.0.0/10 -Action Allow -Profile Any
   ```
   Windows only shows its own firewall prompt for apps started interactively, so it never appears for a task started at boot. Without this rule, connections from the laptop time out.
5. On the laptop: clone this repo, then in `bridge\` run `npm install`. Copy the token over safely (a password manager, not chat or email), then:
   ```powershell
   $env:VOICE_BRIDGE_TOKEN = "<token>"
   npm run client -- --host 100.x.y.z "Hello from the laptop"
   ```

## Layout

```
src/server.ts     WebSocket server: auth on upgrade, busy check, heartbeat, bind retry
src/router.ts     active target, "Bridge" commands, pending questions, live-session policy
src/commands.ts   "Waldo, ..." command parser
src/names.ts      spoken names, labels, fuzzy matching, ordinals
src/registry.ts   every session from listSessions(), grouped by project, minus denyDirs
src/live.ts       is a session open in a Claude Code process at the PC?
src/sdk.ts        SDK session helpers (messages, rename, fork) and state.json
src/config.ts     load and validate config (refuses 0.0.0.0, short tokens, ...)
src/auth.ts       Bearer header parsing and constant-time token check
src/protocol.ts   message validation and reply/error frames
src/busy.ts       one-at-a-time session lock
src/claude.ts     Agent SDK query(): resume/fork + cwd, plan mode or (M4) acting with approvals, blocked tools, clean env, abort
src/guard.ts      M4: what may run (push/deploy and denyDirs refused), spoken descriptions, answer parsing
src/approvals.ts  M4: one approval question at a time, 60 s timeout, approve all
src/log.ts        one-line-per-request file log
scripts/          client.ts, gen-token.ts, install-startup.ps1, uninstall-startup.ps1
test/             node:test tests: config, auth, protocol, names, commands, registry, live check, router, guard, approvals
```
