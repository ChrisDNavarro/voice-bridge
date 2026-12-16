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
  bridge/            Milestones 1 and 3: the PC bridge server (done)
  android/           Milestone 2: the phone app (done); target display added in M3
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

## Done: M3 — Session switching and general chat

- **Registry:** every session from `listSessions()`, grouped by project. Names come from folder names, and labels from the title (`bridge/src/registry.ts`, `names.ts`). Sessions under `denyDirs`, under Temp, and in the chat folder are never listed, matched, spoken, or resumed.
- **"Bridge, …" commands:** these go through `bridge/src/router.ts`: switch (it asks "which one?", answered by label or position), list, where am I, name this session, what happened here, new session in, new chat, back to chat, repeat, stop. The active target persists in `%APPDATA%\voice-bridge\state.json`.
- **Live-session policy** (experiment in `docs/DESIGN.md`): a session open at the PC, or changed there in the last 2 minutes, is never resumed. The bridge offers "branch it" (fork) or "catch me up" instead, and checks before every turn.
- **General chat** runs in `%APPDATA%\voice-bridge\chat`, with web search only. Recaps run with no tools and `persistSession: false`.
- **Replies** carry `target: { kind, display }`, and the app shows it under the title.

## Current milestone: M4 — Spoken approvals

**Goal:** Claude Code sessions can edit files and run commands when Chris is away from the PC, but only after he approves each action by voice. Push and deploy stay impossible. The design and the experiment behind it are in `docs/DESIGN.md`, "Spoken approvals (M4 design)".

### Must do

1. **Permission mode.** Session turns (resume, new session, branch) run in `permissionMode: "default"` with a `canUseTool` callback. General chat and recaps stay as they are: plan mode, with web search only or no tools.
2. **Every change is asked about.** A `PreToolUse` hook answers `ask` for every tool that isn't read-only, so Chris's allow rules in settings files can't skip the voice check (the experiment showed they do otherwise). Reads inside the project need no approval.
3. **Push and deploy are refused, never asked** (hard rule 7):
   - The hook denies any shell command (`Bash`, `PowerShell`, or any tool with a `command` input) that mentions git push or a deploy or publish command anywhere in its text.
   - `BLOCKED_TOOLS` also covers `PowerShell(...)`.
   - Test it.
4. **Deny list:** the hook denies any tool call whose path or command points under `denyDirs` (hard rule 1).
5. **Spoken request.** The bridge describes each action in one short sentence, for example:
   - "Claude wants to edit physics.ts, changing 3 lines."
   - "Claude wants to create notes.md."
   - "Claude wants to run a command: Run the tests. The command is npm test."
   - Long commands are shortened.
   - Each request ends with "Approve or deny?"
6. **Answers:**
   - "approve" (or yes, do it, go ahead): allow.
   - "deny" (or no, don't, skip): deny. Claude is told "Chris denied this" and carries on.
   - "approve all": allow the rest of this one request's actions without asking. Push and deploy stay refused.
   - "Bridge, stop": deny and abort the run.
   - Anything else gets "Say approve or deny."
   - No answer within 60 seconds counts as deny.
   - Requests are asked one at a time, in order.
7. **Timeout:** time spent waiting for an approval doesn't count toward `requestTimeoutMs`.
8. **Protocol** (backward compatible):
   - Server → client: `{ "type": "approval", "id": "<ask id>", "approvalId": "<id>", "text": "<spoken request>", "timeoutMs": 60000 }`, sent to every connected client.
   - The answer is an ordinary `ask` whose text is the answer. While an approval is pending, the busy check sends it to the approval instead of rejecting it, and the reply confirms ("Approved.", "Denied.").
   - Older clients ignore `approval` frames, so their requests are denied after the timeout.
   - Document it in `bridge/README.md`.
9. **App:**
   - While waiting for a reply, an `approval` frame is spoken, and the app then listens for the answer automatically and sends it.
   - Tapping the ensō while waiting starts listening too, so "Bridge, stop" works from the phone.
   - The approval and the answer appear in the conversation.
   - No other app features.
10. **Test client:** `scripts/client.ts` prints `approval` frames. An answer can be sent from a second client.
11. **Log:** each approval request and its outcome (allowed, denied, timed out, refused) goes in `bridge.log`, without file contents.
12. **Tests:**
    - the push/deploy detector (including PowerShell, prefixes like `cd x; git push`, and `git -C dir push`)
    - the deny-list check
    - the spoken descriptions
    - answer parsing
    - the approval queue (timeout, approve all, stop)
    - the router passing approvals only for session turns
    - Android protocol parsing for `approval`

### Done when

1. From the phone, a request that needs an edit is spoken. "Deny" leaves the file untouched, and "approve" makes the edit.
2. A command is spoken as a command and runs only after "approve".
3. A push or deploy is refused without being asked, even through PowerShell, and even when the folder's settings allow it.
4. "Bridge, stop" said from the phone while Claude is working stops it.
5. No answer within 60 seconds counts as deny.
6. Bridge tests and `gradlew test` pass.

Stop when these pass. Summarize what you built and what Chris needs to do by hand. Don't start M5.

## Later milestones (don't build yet)

- **M5:** default-assistant trigger (JBL Tune Flex gesture on the Pixel 9), works with the screen locked, earbud microphone, notifications when long work finishes.

See `docs/DESIGN.md` for the full plan.
