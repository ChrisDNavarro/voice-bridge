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
  bridge/            Milestone 1: the PC bridge server (done)
  android/           Milestone 2: the phone app (done)
```

## Done: M1 — Bridge with text only

`bridge/` is a WebSocket server that sends text to ONE Claude Code session from config and returns the reply. It runs at boot from the "VoiceBridge" Task Scheduler task and listens only on the PC's Tailscale IP. See `bridge/README.md`.

- **Auth:** `Authorization: Bearer <token>` on the WebSocket handshake. A wrong or missing token gets HTTP 401. Compare in constant time.
- **Protocol** (JSON, one message per frame):
  - Client → server: `{ "type": "ask", "id": "<client id>", "text": "<message>", "spoken": true }`. `spoken` is optional and was added in M2.
  - Server → client: `{ "type": "reply", "id": "<same id>", "text": "<reply>", "sessionId": "<id>", "durationMs": 1234 }`
  - Server → client: `{ "type": "error", "id": "<same id or null>", "message": "<what went wrong>" }`
- **Busy:** one request at a time. A second `ask` gets a "Busy" `error` and is not queued.
- **Config:** `%APPDATA%\voice-bridge\config.json`. Logs go to `%APPDATA%\voice-bridge\logs\bridge.log`.

## Done: M2 — Phone app, screen on

`android/` is a Kotlin + Compose app.
- Tap the ensō to talk (`SpeechRecognizer`). The reply is read aloud with `TextToSpeech` as assistant audio, so it plays in the earbuds. Tapping during speech stops it.
- Settings hold the host (Tailscale addresses only), the port, and the token, which is encrypted with an Android Keystore key. They also have a connection test and the TTS voice and speed.
- The app opens one WebSocket per question and sends `ask` with `spoken: true`. The bridge then puts a "brief, speakable answer" prefix on the message (`bridge/src/spoken.ts`).
- Build with the Unity-bundled JDK 17 and Android SDK, **read-only**: `C:\Program Files\Unity\Hub\Editor\6000.0.40f1\Editor\Data\PlaybackEngines\AndroidPlayer`. compileSdk/targetSdk are 35 and build-tools is 34.0.0. Never run `sdkmanager` against it. `local.properties` stays out of git.
- Install with that SDK's `platform-tools\adb.exe install -r`.

## Current milestone: M3 — Session switching and general chat

**Goal:** by voice, Chris can switch between any of his Claude Code sessions (across every personal project) and a general chat, find out where he is, and catch up on what happened at the PC, without corrupting a session that is open in a terminal. The design is in `docs/DESIGN.md`, sections "Session switching (M3 design)" and "Continuity between PC and phone".

### Must do

1. **Registry**
   - Build the session list from `listSessions()` with no `dir`, so it covers every project. Refresh it on demand and cache it briefly.
   - **Project name** comes from the folder name: `byte-battle` → "byte battle".
   - **Session label** is a few key words from the session's `customTitle`, else its summary, else its first prompt.
   - Optional `%APPDATA%\voice-bridge\sessions.json` adds aliases (other spellings), pins, and hidden sessions.
2. **Deny list (hard rule 1)**
   - `denyDirs` in config lists folders to exclude.
   - Sessions under them are never listed, matched, spoken, or resumed.
   - Test it.
3. **Active target**
   - The bridge tracks the current target: the general chat, or one session (project plus label).
   - It survives reconnects. Each new question goes to the active target.
4. **Command router**
   - A message whose first word is "Bridge" is a command. Be lenient: the recognizer may add punctuation or change capitals. Everything else goes to the active target.
   - Commands: switch to `<name>`, list sessions, where am I, name this session `<label>` (`renameSession()`), what happened here, new session in `<project>`, new chat, back to chat, repeat, stop.
   - Each command answers with a short spoken confirmation. "Stop" aborts the running Claude call.
5. **Matching**
   - Normalize case and punctuation, then do bounded fuzzy matching on project, label, and aliases.
   - "Switch to `<project>`" goes to the project's most recently active session and says which one.
   - When several sessions are recent, or a match is unsure, ask: "physics, menus, or the save bug?" Then accept the next answer as a choice, by label or by position ("the second one").
   - Never guess below the threshold.
6. **Live-session policy**
   - Follow the result of the M3 experiment (resumed vs. live terminal session). Record the experiment and its result in `docs/DESIGN.md`.
   - The phone must never corrupt a terminal session.
7. **Catch-up:** "What happened here?" gives a short spoken recap of the active session's latest messages, read with `getSessionMessages()`. Summarizing must not create a visible extra session or write into the user's session.
8. **New session:** "New session in `<project>`" starts a normal Claude Code session in that folder with a speakable title. It must show in `claude --resume` at the PC.
9. **General chat**
   - A separate chat path through the Agent SDK. Its history and working folder live under `%APPDATA%\voice-bridge\chat`, not in a project.
   - It is read-only, with no tools that touch the user's files.
   - "New chat" starts fresh. "Back to chat" resumes the last chat.
10. **Protocol**
    - Stay backward compatible.
    - Replies also carry the active target, so the app can show it.
    - Command answers come back as normal `reply` frames.
    - Document the changes in `bridge/README.md`.
11. **App:** show the active target ("byte battle · physics" or "Chat") on the talk screen. No other app features.
12. **Permissions are unchanged:** everything stays in `permissionMode: "plan"`, and push and deploy stay blocked. Spoken approvals are M4.
13. **Tests** cover name normalization, matching and ambiguity, ordinal answers, the command parser, the deny list, and the registry built from fake `listSessions()` data.

### Done when

1. "Bridge, switch to `<project>`", then a question, then "Bridge, back to chat", then a question all work by voice from the phone. Each switch is confirmed aloud.
2. A project with several recent sessions gets asked about, and answering with a label or a position works.
3. "Bridge, where am I?", "list sessions", and "what happened here?" give correct, short spoken answers.
4. Switching to a session that is open in a terminal follows the live-session policy, and the terminal session's history stays intact.
5. Deny-listed folders never show up in any answer.
6. Bridge tests and `gradlew test` pass.

Stop when these pass. Summarize what you built and what Chris needs to do by hand. Don't start M4.

## Later milestones (don't build yet)

- **M4:** spoken approvals through the SDK's `canUseTool` callback. Also: the app keeps listening while it waits for a reply, so "Bridge, stop" can be said from the phone. The bridge already accepts stop while busy.
- **M5:** default-assistant trigger (JBL Tune Flex gesture on the Pixel 9), works with the screen locked, earbud microphone, notifications when long work finishes.

See `docs/DESIGN.md` for the full plan.
