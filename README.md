# Voice Bridge

Talk to Claude through Bluetooth earbuds while walking or working out. Switch by voice between a general chat and your Claude Code sessions, with each session's full history.

The Claude app's voice mode only works in regular chats, and Claude Code's remote access is text-and-tap only. Voice Bridge fills that gap. An Android app handles listening and speaking. A small TypeScript server on the PC decides where each sentence goes and resumes the right Claude Code session through the [Claude Agent SDK](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk).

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

- **Resumes real Claude Code sessions by ID.** Ask a question while away from the desk and the session answers with everything it already knows about the project. This was proven first in a throwaway spike ([`spikes/m0/`](spikes/m0/)) before any server was built.
- **Private by design.** The bridge binds only to the PC's Tailscale address and refuses to start on `0.0.0.0` / `::`. Every connection needs a shared token, compared in constant time and checked during the WebSocket handshake, so an unauthenticated client never gets a socket.
- **Safe from the voice path.** Claude runs read-only (plan mode) until spoken approvals land. `git push` and deploy commands are blocked outright. Any API key is removed from the child environment, so usage stays on the subscription plan.
- **Built to run unattended.** It starts at boot as a Task Scheduler task with no stored password, retries the bind until Tailscale is up, drops dead connections with heartbeats, and writes one-line-per-request logs that never contain the token.
- **Small, tested core.** Strict TypeScript, with validation, auth and config logic covered by `node:test`.

## Status

| Milestone | What | Status |
| --- | --- | --- |
| M0 | Spike: resume a Claude Code session by ID from TypeScript | Done |
| M1 | Bridge server, text only, one session, starts at boot | Built; Tailscale + reboot checks pending |
| M2 | Android app, push-to-talk, replies read aloud | Not started |
| M3 | Session switching and general chat | Not started |
| M4 | Spoken approvals | Not started |
| M5 | Hands-free trigger, screen locked | Not started |

## Repo tour

- [`docs/DESIGN.md`](docs/DESIGN.md): architecture, voice commands, security model and build plan.
- [`bridge/`](bridge/): the PC bridge server. Setup, protocol and operations are in [`bridge/README.md`](bridge/README.md).
- [`spikes/m0/`](spikes/m0/): the Milestone 0 proof of concept.
- [`CLAUDE.md`](CLAUDE.md): the working instructions Claude Code follows in this repo. The project is built milestone by milestone with Claude Code.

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
