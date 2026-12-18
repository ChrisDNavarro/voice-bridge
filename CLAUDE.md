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
  bridge/            Milestones 1, 3 and 4: the PC bridge server
  android/           Milestone 2: the phone app (done); target display in M3, approvals in M4, hands-free in M5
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
- Tap the talk button (Waldo's sound-bar mark; the ensō until Dec 17) to talk (`SpeechRecognizer`). The reply is read aloud with `TextToSpeech` as assistant audio, so it plays in the earbuds. Tapping during speech stops it.
- Settings hold the host (Tailscale addresses only), the port, and the token, which is encrypted with an Android Keystore key. They also have a connection test and the TTS voice and speed.
- The app opens one WebSocket per question and sends `ask` with `spoken: true`. The bridge then puts a "brief, speakable answer" prefix on the message (`bridge/src/spoken.ts`).
- Build with the Unity-bundled JDK 17 and Android SDK, **read-only**: `C:\Program Files\Unity\Hub\Editor\6000.0.40f1\Editor\Data\PlaybackEngines\AndroidPlayer`. compileSdk/targetSdk are 35 and build-tools is 34.0.0. Never run `sdkmanager` against it. `local.properties` stays out of git.
- Install with that SDK's `platform-tools\adb.exe install -r`.

## Done: M3 — Session switching and general chat

- **Registry:** every session from `listSessions()`, grouped by project. Names come from folder names, and labels from the title (`bridge/src/registry.ts`, `names.ts`). Sessions under `denyDirs`, under Temp, and in the chat folder are never listed, matched, spoken, or resumed.
- **"Waldo, …" commands:** these go through `bridge/src/router.ts`: switch (it asks "which one?", answered by label or position), list, where am I, name this session, what happened here, new session in, new chat, back to chat, repeat, stop. The active target persists in `%APPDATA%\voice-bridge\state.json`.
- **Live-session policy** (experiment in `docs/DESIGN.md`): a session open at the PC, or changed there in the last 2 minutes, is never resumed. The bridge offers "branch it" (fork) or "catch me up" instead, and checks before every turn.
- **General chat** runs in `%APPDATA%\voice-bridge\chat`, with web search only. Recaps run with no tools and `persistSession: false`.
- **Replies** carry `target: { kind, display }`, and the app shows it under the title.

## Built: M4 — Spoken approvals (Chris's voice checks pending)

Design and experiment: `docs/DESIGN.md`, "Spoken approvals (M4 design)". Built in commit 3f5c66f, and the PC end-to-end checks passed. Mark it done in `README.md` only after Chris's phone checks pass (deny/approve an edit, approve a command, push refused, "Waldo, stop" from the phone, 60 s silence = deny).

- **Session turns** (resume, new session, branch) run in `permissionMode: "default"` with `canUseTool`. General chat and recaps stay read-only.
- **`PreToolUse` hook** (`bridge/src/guard.ts`): read-only tools pass. Push/deploy/publish anywhere in a shell command (`Bash`, `PowerShell`, any `command` input) is denied without asking (hard rule 7). Anything under `denyDirs` is denied. Everything else is "ask", so settings allow rules can't skip the voice check. On this PC Claude's shell tool is `PowerShell`.
- **Approvals** (`bridge/src/approvals.ts`): one at a time, spoken as one sentence ending "Approve or deny?". Answers: approve, deny, approve all (rest of this request), "Waldo, stop". 60 s of silence = deny. Waiting doesn't count toward `requestTimeoutMs`.
- **Protocol:** server → client `{ "type": "approval", "id", "approvalId", "text", "timeoutMs" }` to every client. The answer is an ordinary `ask`, which the busy check routes to the pending approval.
- **App:** speaks the request, then listens for the answer. Tapping while Claude works also listens.

## Current milestone: M5 — Truly hands-free

**Goal:** Chris starts a question from the earbuds with the phone locked in his pocket, hears and answers everything (replies, approvals) through the earbuds, and never touches the phone during a walk. Design in `docs/DESIGN.md`, "Hands-free (M5 design)".

### Must do

1. **Trigger.** The app handles `ASSIST` (so it can be chosen as the default digital assistant), `VOICE_COMMAND` (what an earbud's voice-assistant gesture sends over Bluetooth), and `VOICE_SEARCH_HANDS_FREE`. A trigger always means "I want to talk": idle → listen for a question; reading a reply → stop and listen; Claude working → listen (for "Waldo, stop"); reading an approval → listen for the answer.
2. **Locked screen.** A trigger shows the talk screen over the lock screen and turns the screen on. When the screen goes off again, it shows the normal lock screen. Settings (host, token) only open after unlocking.
3. **Foreground service.** While a turn is in progress (listening, waiting, speaking, approvals), a microphone-type foreground service with a quiet notification keeps the app able to hear, wait and speak with the screen off. It starts with the turn (the app is on screen then) and stops when the conversation goes idle. No always-on service.
4. **Earbud microphone.** While listening, the earbuds are made the communication device (Bluetooth SCO or LE Audio, Android 12+), and released afterwards so replies play over the normal link. A setting turns it off; without earbuds the phone's mic is used.
5. **Notifications when work finishes.** A reply (or failure) that arrives while the app isn't on screen is also posted as a notification, which opening the app clears.
6. **Settings:** a "Hands-free" section showing whether Voice Bridge is the digital assistant, with a button to the system page where it's chosen, and the earbud-mic switch.
7. **Hand-off to the Claude app** (Chris asked, Dec 16): "Waldo, open Claude" (or "launch Claude", "switch to the Claude app") is handled on the phone, never sent to the bridge. It opens the Claude app, unlocking first if needed. The app can't be opened straight into voice unless it is the default assistant, so Chris taps its mic. claude.ai chats have no API, so this is the only way to reach them. It works while Claude is working too, and that work carries on: its reply and approvals are still spoken. The earbud gesture brings Voice Bridge back.
8. **History that survives switching** (Chris asked, Dec 16): the phone's conversation is saved in app storage (last 100 turns) and restored when the app restarts. A question whose reply never arrived because the app was closed says so, and suggests "Waldo, repeat". The bridge already keeps the active session.
9. **Keep listening** (Chris asked, Dec 17): once called, the app listens for the next question after each reply, with no tap. It ends on "goodbye", "that's all", "Waldo, stop listening" (the whole utterance), a tap before anything is heard, a failure, or 2 minutes of silence ("Going quiet."). It doesn't listen while Claude works, except for approval answers. There's a Settings switch.
10. **Command word "Waldo"** (Chris chose it, Dec 17): the bridge and the phone accept "Waldo" (plus "hey", and mishearings like "wall do"). "Bridge" still works. Spoken hints say "Waldo".
11. **New icon** (Dec 17): the ensō was meant for a game, not this app. Waldo's mark is five sound bars whose tops trace a W. It's used for the launcher, the talk button and notifications.
12. **No other app features** (no wake word, no phone actions beyond opening the Claude app). The bridge only changes for the command word.
13. **Tests:** trigger actions and what a trigger does in each phase, earbud mic choice, notification preview, the open-Claude command, saved history, end-of-session phrases and the quiet limit, Waldo parsing (bridge and phone).

### Done when

1. With the phone locked, the earbud gesture starts a question, and the reply plays in the earbuds.
2. An approval during a locked-screen turn is spoken and answered by voice.
3. The earbuds' microphone hears the question.
4. A long task that finishes while the phone is locked leaves a notification.
5. "Waldo, open Claude" opens the Claude app, the earbud gesture comes back, and the conversation and session are where they were.
6. `gradlew test` passes.
7. A full walk goes by without touching the phone.

Stop when these pass. Summarize what you built and what Chris needs to do by hand.

## Later (don't build yet)

- **Full phone assistant** and the **wake word** option: see `docs/DESIGN.md`, "Later phase".
