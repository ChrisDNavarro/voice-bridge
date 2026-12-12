# Voice Bridge

Voice control for Claude Code. Talk through Bluetooth earbuds, and Voice Bridge routes each sentence to a general chat or to one of your existing Claude Code sessions, resumed with its full history. Replies are read back aloud.

**Why:** the Claude app's voice mode only works in regular chats, and Claude Code's remote access is text-and-tap only. This closes that gap, so you can keep working on a project while away from the desk.

<!-- Demo GIF: replace with a 10–20 second capture of a spoken question and the spoken reply -->
![Voice Bridge demo](docs/demo.gif)

**Stack:** TypeScript (Node, [Claude Agent SDK](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk), WebSocket) · Kotlin + Jetpack Compose (Android) · Tailscale · Windows Task Scheduler

```
Earbuds ──Bluetooth──> Android app (speech to text, text to speech)
                           │  WebSocket over Tailscale (private network, token auth)
                           ▼
                     Bridge server on the PC (TypeScript)
                           │  Agent SDK: query({ resume: sessionId, cwd })
                           ▼
                     Claude Code session with full context
```

## Highlights

- **Resumes real Claude Code sessions by ID.** Proven first in a throwaway spike ([`spikes/m0/`](spikes/m0/)) before the server was built.
- **Voice commands for switching.** "Bridge, ..." commands list, switch, rename and start sessions, and move between a session and general chat.
- **Private network only.** Binds to the PC's Tailscale address and refuses to start on `0.0.0.0` or `::`. The shared token is checked in constant time during the WebSocket handshake, so an unauthenticated client never gets a socket.
- **Locked down from the voice path.** Claude runs read-only (plan mode) until spoken approvals land. `git push` and deploy commands are blocked in every mode. API keys are stripped from the child environment so usage stays on the subscription plan.
- **Runs unattended.** Starts at boot as a Task Scheduler task with no stored password, retries the bind until Tailscale is up, drops dead connections with heartbeats, and keeps the token out of logs.
- **Tested.** Strict TypeScript with `node:test` suites for auth, config, protocol, routing and commands; JUnit tests for the Android client.

## Status

M0–M3 done: session resume, bridge server, Android voice app, session switching and general chat. Next: M4 spoken approvals, then M5 hands-free trigger with the screen locked. Details in [`docs/DESIGN.md`](docs/DESIGN.md).

## Repo tour

- [`docs/DESIGN.md`](docs/DESIGN.md): architecture, voice commands, security model and build plan.
- [`bridge/`](bridge/): the PC bridge server. Setup, protocol and operations are in [`bridge/README.md`](bridge/README.md).
- [`android/`](android/): the Android app.
- [`spikes/m0/`](spikes/m0/): the Milestone 0 proof of concept.
- [`CLAUDE.md`](CLAUDE.md): the instructions Claude Code follows in this repo. The project is built milestone by milestone with Claude Code.

## Quick start (bridge)

```powershell
cd bridge
npm install
npm run build
npm test
npm run gen-token      # put this and a session ID in %APPDATA%\voice-bridge\config.json
npm start
npm run client -- "What does this project do?"
```

## License

[MIT](LICENSE)
