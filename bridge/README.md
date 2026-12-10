# Voice Bridge: bridge server (M1, text only)

A WebSocket server on this PC. It accepts a text message, sends it to **one** Claude Code session named in config, and returns Claude's reply. There's no phone, voice, or session switching yet.

Claude runs in **plan mode** (read-only) for M1. `git push` and common deploy commands are blocked as well. `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` are removed from the environment Claude runs in, so usage always comes from the Claude plan's Agent SDK credit.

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
| `session.id` | The Claude Code session to resume. |
| `session.projectDir` | That session's project folder (absolute path, must exist). |
| `requestTimeoutMs` | Optional. Abort a Claude call after this long. Default 300000 (5 min). |
| `logText` | Optional. `true` adds message text to the log. Default `false`. |
| `logDir` | Optional. Log folder. Default `%APPDATA%\voice-bridge\logs`. |

**Finding a session ID:** in the project folder, run `claude --resume` to see recent sessions. You can also list them with the SDK:

```powershell
npx tsx -e "import('@anthropic-ai/claude-agent-sdk').then(async m => { for (const s of await m.listSessions({ dir: 'C:\\path\\to\\project', limit: 10 })) console.log(s.sessionId, s.summary ?? s.firstPrompt) })"
```

Use personal or Cube13 projects only.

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

## Protocol

Connect to `ws://<host>:<port>` with the header `Authorization: Bearer <token>`. A missing or wrong token gets **HTTP 401** and the connection is closed before a WebSocket opens. The token is compared in constant time.

Frames are JSON text, one message per frame, 64 KB max.

| Direction | Message |
| --- | --- |
| client → server | `{ "type": "ask", "id": "<client id>", "text": "<message>", "spoken": true }`. `spoken` is optional. |
| server → client | `{ "type": "reply", "id": "<same id>", "text": "<reply>", "sessionId": "<id>", "durationMs": 1234 }` |
| server → client | `{ "type": "error", "id": "<same id or null>", "message": "<what went wrong>" }` |

`spoken: true` means the text was spoken and the reply will be read aloud. The bridge puts a short instruction in front of the message asking Claude for a brief, conversational answer with no markdown or code. It is a message prefix, not a system prompt, because a resumed session keeps the system prompt it started with. The phone app always sets it. The test client sets it with `--spoken`.

Limits: `id` 1 to 128 characters, `text` 1 to 20,000 characters. Malformed frames (bad JSON, wrong type, missing fields, binary) get an `error`, and the connection stays open.

### One request at a time: busy, no queue

Only one `ask` runs against the session at a time. An `ask` that arrives while another is still running, from any connection, is **rejected right away** with `{ "type": "error", "id": "<its id>", "message": "Busy: ..." }`. Nothing is queued. Resend after the reply arrives.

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
src/config.ts     load and validate config (refuses 0.0.0.0, short tokens, ...)
src/auth.ts       Bearer header parsing and constant-time token check
src/protocol.ts   message validation and reply/error frames
src/busy.ts       one-at-a-time session lock
src/claude.ts     Agent SDK query(): resume + cwd + plan mode, blocked tools, clean env
src/log.ts        one-line-per-request file log
scripts/          client.ts, gen-token.ts, install-startup.ps1, uninstall-startup.ps1
test/             node:test tests for config, auth, protocol and the busy lock
```
