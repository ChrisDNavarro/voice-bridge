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
  android/           Milestone 2: the phone app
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

## Current milestone: M2 — Phone app, screen on

**Goal:** Chris taps a button on the Pixel, asks a question out loud, and hears Claude's answer in his earbuds. The app must be open with the screen on. No session switching, approvals, or locked-screen use yet.

### Must do

1. **App** in `android/`: Kotlin, Jetpack Compose, one activity, minSdk 26, only standard Android APIs (no Pixel-only APIs).
2. **Settings:** bridge host, port, and token.
   - Store the token encrypted with an Android Keystore key, never in plain text.
   - Accept only Tailscale hosts: IPv4 in `100.64.0.0/10`, or a `*.ts.net` name.
   - Provide a "Test connection" check that reports connected, token rejected, or unreachable.
3. **Talk:** tap to start listening with Android `SpeechRecognizer`, and tap again to stop. Show the words live as they are recognized.
4. **Ask:** open a WebSocket per question (OkHttp) with the token header, then send an `ask` with `spoken: true` and wait for the matching `reply` or `error`.
5. **Speak:** read the reply aloud with Android `TextToSpeech` (assistant audio, so it plays in Bluetooth earbuds).
   - Clean the text first: no markdown symbols, and replace code blocks with "I put some code on screen." Keep the full text on screen.
   - Split long text to fit the TTS length limit.
   - Speak errors too: busy, token rejected, unreachable, timed out.
6. **Interrupt:** tapping the button while a reply is being spoken stops the speech.
7. **Voice settings:** pick the TTS voice and speech rate.
8. **Bridge change:** when an `ask` has `spoken: true`, prefix the text sent to Claude with a short instruction to answer briefly and conversationally, with no markdown or code. Use a message prefix, not a system prompt, because resumed sessions reuse their recorded system prompt. Add tests.
9. **Network:** plain `ws://` is allowed because Tailscale encrypts the traffic. The app refuses to connect to non-Tailscale hosts.
10. **Tests:** JVM unit tests for the protocol, Tailscale host check, and speech cleanup and chunking.
11. **Build:** use the JDK 17 and Android SDK bundled with Unity (`C:\Program Files\Unity\Hub\Editor\6000.0.40f1\Editor\Data\PlaybackEngines\AndroidPlayer`) **read-only**.
    - Pin compileSdk/targetSdk 35 and build-tools 34.0.0.
    - Never run `sdkmanager` against Unity's SDK.
    - `local.properties` (machine paths) stays out of git.

### Done when

1. One spoken question on the Pixel gets a spoken answer in the earbuds, from the configured session over Tailscale. This also completes M1's full cross-device round trip.
2. A wrong token in settings is reported, both spoken and on screen.
3. Tapping during speech stops it.
4. `gradlew test` passes, and the bridge tests pass.

Stop when these pass. Summarize what you built and what Chris needs to do by hand (for example, enabling USB debugging). Don't start M3.

## Later milestones (don't build yet)

- **M3:** session registry, "Bridge, …" voice commands, general chat path.
- **M4:** spoken approvals through the SDK's `canUseTool` callback.
- **M5:** default-assistant trigger (JBL Tune Flex gesture on the Pixel 9), works with the screen locked, earbud microphone.

See `docs/DESIGN.md` for the full plan.
