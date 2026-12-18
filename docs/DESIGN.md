# Claude Voice Bridge — Architecture & Design

Snapshot of the Claude doc "Claude Voice Bridge — Architecture & Design", Nov 28, 2026. If they disagree, the Claude doc is newer. The "Session switching" and "Continuity" sections were added in the repo on Dec 10, 2026.

## Overview

Voice Bridge lets Chris talk to Claude through Bluetooth earbuds while walking or working out, and switch between a general chat and his Claude Code sessions by voice alone.

It fills a gap in the official apps as of November 2026. The Claude app's voice mode works only in regular chats. Claude Code's Remote Control works from the phone, but only through text and taps.

An Android app turns speech into text and sends it to a small server on the Windows PC. The server decides where the request goes (a chat or a specific coding session), gets Claude's answer, and sends text back for the phone to read aloud.

## Requirements

**Must have (v1)**

1. Start talking without unlocking the phone or looking at the screen.
2. Hear every reply in Bluetooth earbuds.
3. Switch by voice between a general chat and any named Claude Code session.
4. Resume a Claude Code session with its full context, not a fresh start.
5. Ask "where am I?" and hear the active session's name.
6. Approve or deny, by voice, any action Claude Code wants to take that changes files or runs commands.
7. Keep the PC off the public internet.

**Nice to have (later):** a wake word; spoken summaries of long answers with the full text saved on the phone; starting a new Claude Code session in a named project folder; a Wear OS watch button as a trigger.

**Out of scope for v1:** iPhone support; running Claude Code anywhere but Chris's Windows PC; sharing the bridge with other people.

## Architecture

```
JBL Tune Flex earbuds
   │  Bluetooth
Android phone (Pixel 9)
   ├─ Trigger: default digital assistant (earbud gesture or assistant gesture)
   └─ Voice app (Kotlin): speech to text, text to speech, foreground service
   │  WebSocket over Tailscale
Windows PC
   ├─ Bridge server (TypeScript): Tailscale address only, tracks the active session
   ├─ Command router: handles "Waldo, …" commands, forwards everything else
   ├─ Chat adapter: general chat history, Agent SDK
   └─ Code adapter: resumes Claude Code sessions by ID, spoken approvals
   │
Claude (Anthropic), billed to Chris's Pro plan Agent SDK credit
```

The phone only listens and speaks. The bridge on the PC decides where each sentence goes.

## Components

| Component | Runs on | Language | Job | Key tech |
| --- | --- | --- | --- | --- |
| Voice app | Android phone | Kotlin | Starts listening, turns speech into text, reads replies aloud | Android `SpeechRecognizer`, `TextToSpeech`, foreground service |
| Trigger | Android phone | Kotlin | Starts a turn without unlocking the phone | Registers as the default digital assistant |
| Bridge server | Windows PC | TypeScript (Node.js) | Receives text, sends text back, tracks the active session | WebSocket server, starts at boot |
| Command router | Windows PC | TypeScript | Spots control phrases and sends everything else to the active session | Keyword grammar first; a small Claude call for fuzzy matching later |
| Claude adapters | Windows PC | TypeScript | Code adapter resumes a session by ID; chat adapter keeps a plain chat history | Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`) |

How the Code adapter works:

1. Every Claude Code session has an ID. `resume: <sessionId>` continues that exact conversation (proven in M0).
2. The bridge keeps a registry mapping a spoken nickname ("byte battle", "cube website") to a session ID and project folder. The SDK's `listSessions()` can find sessions instead of copying IDs by hand.
3. On "switch to byte battle", the router sets the active session. The next sentence goes to that session with its full history.
4. The SDK's `canUseTool` callback pauses before Claude edits a file or runs a command. The bridge speaks the request and waits for "approve" or "deny".

## Voice commands

Control phrases start with "Waldo", so a command is never confused with a message for Claude. (Renamed from "Bridge" on Dec 17, 2026, because "Waldo" is easier for speech recognition to catch. "Bridge" still works.)

| You say | What happens | You hear |
| --- | --- | --- |
| "Waldo, switch to byte battle" | Active session becomes "byte battle" | "Now in byte battle." |
| "Waldo, new chat" | Starts a fresh general chat | "New chat started." |
| "Waldo, back to chat" | Returns to the last general chat | "Back in chat." |
| "Waldo, where am I?" | Reports the active session | "You're in byte battle." |
| "Waldo, list sessions" | Reads out the nicknames | "You have byte battle, cube website, and chat." |
| "Approve" / "Deny" | Answers a pending permission request | "Approved." / "Denied." |
| "Waldo, stop" | Cancels the current reply and any work in progress | A short tone |
| "Waldo, repeat" | Reads the last reply again | The last reply |
| Anything else | Sent to the active session | Claude's reply |

- Replies start with a spoken summary of 2 sentences or fewer; the full text is saved in the app.
- Approvals always state the action ("Claude wants to edit GameBoard.ts. Approve or deny?"). 60 seconds without an answer counts as deny (see "Spoken approvals").

## Session switching (M3 design, Dec 10, 2026)

Sessions get their titles from the first message, so the titles are long and hard to say. Chris also often has several sessions open in one project. So spoken names are built from **project, then session**, and the user never has to name anything up front.

### Names

- **Project names come from folder names**, automatically: `byte-battle` becomes "byte battle". They are stable and need no setup.
- **Session labels** are a few key words taken from the session's title (for example "physics" or "the save bug"). The label is only needed when a project has more than one recent session.
- **Clean labels are optional.** Chris can give a session a clean label with `/rename physics` in the terminal or by voice ("Waldo, name this session physics", which uses the SDK's `renameSession()`). The name shows in the terminal's session list too.
- **A spoken name is the project plus the label**, said in one go or in two steps: "byte battle physics".
- **Rules for any name a person picks:**
  - Use one to three everyday words.
  - Make the first word sound different from every other name's first word.
  - Use no numbers, abbreviations or symbols.
  - Avoid the command words (chat, new, back, stop, repeat, list, where).
- **Alternate spellings.** A small registry file next to the config (`%APPDATA%\voice-bridge\sessions.json`) can add spellings the recognizer tends to hear, such as "bite battle" for "byte battle". It can also pin sessions or hide them. It is optional, not a list that has to be kept up to date.

### Finding sessions

`listSessions()` with no folder returns sessions from every project. Each comes with its folder, title, git branch and last-active time. That list is the registry, and the bridge refreshes it when asked. Work or employer folders are excluded by a deny list in config, and never listed or spoken (hard rule 1).

### Switching

| You say | What happens |
| --- | --- |
| "Waldo, switch to byte battle" | Goes to the project's **most recently active** session and says which: "Now in byte battle, the physics session." |
| (several are recent) | Asks instead of guessing: "Byte battle has three: physics, menus, and the save bug. Which one?" Answer with the label or its position ("the second one"). |
| "Waldo, switch to byte battle physics" | Goes straight there. |
| "Waldo, list sessions" | Reads the projects with recent activity, newest first, at most 5. |
| "Waldo, where am I?" | Says the project and label. |

- Matching ignores case and punctuation and allows small mishearings, but stops at a fixed distance. Below that distance it asks.
- Each switch is confirmed out loud.

### Live sessions: experiment and policy (Dec 10, 2026)

**Question.** What happens when the bridge resumes a session that is also open in a terminal?

**Experiment.** A throwaway session was kept open in one long-lived SDK process, standing in for a terminal. A second process (the bridge) resumed the same session ID between the first process's turns. Then both forks were checked.

**Results.**
- The resume worked. It kept the same session ID and file, and the JSONL stayed valid. Nothing crashed.
- But the two processes don't see each other. The open process never saw the bridge's turns. Its next turn was written on top of its own last turn, so the bridge's turns (CHARLIE, ECHO) dropped out of the session's history. Only the terminal's turns (ALPHA, BRAVO, DELTA) were left.
- `forkSession: true` on a query and the `forkSession()` function both left the original untouched: 12 messages before and after.
- While a Claude Code process has a session open, `~/.claude/sessions/<pid>.json` names that session ID. The file is deleted when the process exits. This format is undocumented, so the bridge reads it defensively.
- `persistSession: false` leaves no session file, so a summary made that way adds no visible session.

**Policy (built in M3).**
- **Idle session:** resume it normally.
- **Open at the PC** (a live process holds it), or **changed at the PC in the last 2 minutes** and not by the bridge: never resume it. Say "… is open at your PC, so I won't add to it" and offer two choices:
  - **"Branch it":** fork the session, title the fork "voice <label>", and continue there. A question that was held back goes to the fork.
  - **"Catch me up":** a read-only spoken summary.
- **Check before every turn,** not only on switch. If Chris sits down at the PC mid-walk, the next voice question is held, and the same two choices are offered.
- Temp folders are left out of the registry, so test sessions never show up.

## Continuity between PC and phone (Dec 10, 2026)

The goal: anything Claude is doing on the PC can be reached from the phone, and anything done by voice shows up at the PC.

### Already shared today

- **Claude Code sessions have one home: the PC** (`~/.claude/projects`). A question asked by voice is written into the same session as the terminal. When Chris runs `claude --resume` at the PC, he sees the voice turns. The next voice question also sees everything typed in the terminal. A session that is open in a terminal at that moment is the exception: see the live-session policy above.
- **Claude app chats** (claude.ai, in the mobile and desktop apps) sync between devices through the account. They are separate from Claude Code, and the SDK can't read them.

### What M3 adds

1. **Reach any session from the phone.** The registry above covers every project, not just one session in config.
2. **Catch up.** "Waldo, what happened here?" reads the session's latest messages (`getSessionMessages()`) and gives a short spoken recap.
3. **Name from either side.** A label set by voice shows in the terminal, and a `/rename` at the PC is heard on the phone.
4. **Start by voice, finish at the desk.** "Waldo, new session in byte battle" starts a normal Claude Code session in that folder with a speakable title. At the PC it appears in `claude --resume` like any other session.
5. **Respect live sessions.** Use the live-session policy above, so the phone never corrupts a terminal session.

### Later

- **Know when work finishes (built in M5).** A reply that lands while the app isn't on screen is also posted as a phone notification.
- **General chat (built in M3).** The bridge's "Waldo, back to chat" path keeps its own chat history on the PC, under `%APPDATA%\voice-bridge\chat`. It can't be merged with Claude app chats, because those aren't reachable through the SDK. The Claude app remains the place for chats Chris wants on every device.

## Spoken approvals (M4 design, Dec 16, 2026)

Until M3, every Claude Code turn from the phone ran in plan mode: read-only. In M4, sessions can act, and Chris approves each action by voice.

### Experiment (Dec 16, 2026)

A throwaway folder had a `.claude/settings.local.json` that allowed `Edit`, `Write` and `Bash(echo:*)`. Claude was asked to read a file, edit it, and run `echo hi`, with a `canUseTool` callback that denied everything. The run was done twice:

- **Without a hook:** the callback was never called. The allow rules let the edit and the command run, and the file changed. Settings allow rules skip `canUseTool`, and the SDK loads every settings file by default.
- **With a `PreToolUse` hook that answers `ask`** for tools that aren't read-only: the callback was called for the edit and the command, the denied edit left the file untouched, and the read went through without a question.
- **On this PC, Claude's shell tool is `PowerShell`, not `Bash`.** The M1 push/deploy block only listed `Bash(...)` patterns. Plan mode hid that gap until now.
- The callback's `title` field was empty, so the bridge writes its own spoken description.

### Design

- **Who asks:** the bridge's `PreToolUse` hook sees every tool call first.
  - Read-only tools: no decision, so the normal rules apply (reads inside the project just run).
  - A shell command that mentions push, deploy, or publish anywhere: **deny**, with no question asked.
  - Anything under a deny-listed folder: **deny**.
  - Everything else: **ask**, which reaches `canUseTool`.
- **What Chris hears:** one sentence that names the action and the file or command, then "Approve or deny?" For example: "Claude wants to edit physics.ts, changing 3 lines. Approve or deny?"
- **What he can say:**
  - "approve" or "deny".
  - "approve all": approves the rest of this one request. The next question asks again.
  - "Waldo, stop": denies and stops.
- **Silence:** no answer in 60 seconds counts as deny. (The earlier plan said 30 seconds, but reading the request aloud and starting the recognizer take part of that time.)
- **Protocol:** the bridge pushes an `approval` frame to connected clients. The answer is an ordinary `ask`, which the busy check sends to the approval. Old clients just time out, which is a deny.
- **Phone:** speaks the request, then listens automatically. Tapping while Claude is working also listens, so "Waldo, stop" works mid-task.
- **Unchanged:**
  - General chat and recaps stay read-only.
  - The live-session policy from M3 still applies before every turn.

## Hands-free (M5 design, Dec 16, 2026)

M2–M4 need the phone in hand: unlock, open the app, tap. In M5, Chris starts a question from the earbuds with the phone locked in his pocket.

### What the phone showed (Pixel 9 Pro, Android 17)

- Google holds the assistant role. The earbuds' voice-assistant gesture is Bluetooth voice recognition, which Android sends as `VOICE_COMMAND`. Google's hands-free activity is the only app that handles it.
- A `VOICE_COMMAND` sent to Voice Bridge while the phone was locked with the screen off opened the talk screen over the lock screen and turned the screen on. The microphone foreground service started, the recognizer listened, "I didn't catch that" was spoken, and the service stopped when the conversation went idle.

### Design

- **Triggers.** The app handles three actions, all of which mean "I want to talk":
  - `ASSIST`: being able to handle it makes Voice Bridge eligible as the default digital assistant (assistant gesture, long-press power).
  - `VOICE_COMMAND`: the earbud gesture.
  - `VOICE_SEARCH_HANDS_FREE`: a headset button long-press while locked.

  The assistant role can't be requested from the app. Chris chooses it in the system settings, and the Settings screen links there. Once another app handles `VOICE_COMMAND`, Android asks the first time which app to use, and Chris picks Voice Bridge, "Always".
- **Over the lock screen.** A trigger shows the talk screen over the lock screen and turns the screen on. When the screen goes off, the normal lock screen comes back. Settings need an unlock, because the host and token decide where questions go.
- **One conversation per app, not per screen.** The conversation (listening, the bridge, speech) moved out of the screen's view model into a process-wide object. While a turn is in progress, a microphone-type foreground service keeps the app able to hear, wait and speak with the screen off. A partial wake lock is held for at most 35 minutes. The service starts with the turn, while the app is on screen, as Android 14+ requires for microphone services. It stops when the conversation goes idle, so there is no permanent notification.
- **Earbud microphone.** Android records from Bluetooth earbuds only over the call link (SCO, or LE Audio). While listening, the earbuds are made the communication device. Afterwards they're released, so replies play over the normal high-quality link and music resumes while Claude works. It needs Android 12+, and a setting turns it off.
- **Finished work.** A reply that arrives while the app isn't on screen is spoken and also posted as a notification.

- **Claude app hand-off.** claude.ai chats can't be reached from the bridge, because there is no API for them. So "Waldo, open Claude" is handled on the phone: it opens the Claude app's assistant screen if it has one, otherwise the app. That conversation is saved in the Claude app as usual. The earbud gesture brings Voice Bridge back. Claude Code work started before the hand-off keeps going, and its reply and approvals are still spoken.
  - **Tried on the phone (Dec 17):** the Claude app accepts `ASSIST` and `VOICE_ASSIST` from another app, but while it isn't the default assistant, both just open its main screen where it was last. Its headset voice entry (`VOICE_COMMAND`) is turned off in that case. So the hand-off opens the Claude app, and Chris taps its mic. No supported way exists to open its voice mode directly.
- **Saved history.** The phone's conversation (last 100 turns) is saved in app storage, so switching apps, or Android closing Voice Bridge, doesn't lose it. The bridge already remembers the active session in `state.json`.

### Open questions (test on the phone)

- Whether the earbuds' mic is really what the recognizer hears while the earbuds are the communication device. Fallback: the `BluetoothHeadset` voice-recognition API, which needs the Nearby devices permission.
- Whether the headset-started voice recognition, which Voice Bridge doesn't answer through the Bluetooth API, makes the earbuds beep or cut audio.
- **Risk:** anyone holding the locked phone can trigger Voice Bridge and approve an action. It's the same exposure as an assistant that runs on the lock screen. If it matters, the fix is a setting that requires an unlock for approvals.

## Networking and security

- The phone reaches the PC through a private Tailscale network. No router port is opened.
- The bridge listens only on the PC's Tailscale address.
- The phone sends a long random token with every connection (Android encrypted storage on the phone, outside the repo on the PC).
- Claude Code runs in manual permission mode; edits and commands need a spoken "approve".
- Each registered session is locked to its own project folder.
- Never on the voice path: pushes, deploys, anything touching work or employer code. The bridge denies `git push` and deploy commands outright.
- Credentials: Chris's own Claude Code login. Since June 15, 2026, Agent SDK and `claude -p` usage on subscription plans draws from a separate monthly Agent SDK credit.

## Decisions (Nov 25, 2026)

| Topic | Decision |
| --- | --- |
| Languages | TypeScript for the bridge, Python for an optional PC speech service (Whisper) if phone recognition struggles, Kotlin for the phone app. No C#: there is no official Agent SDK for .NET. |
| PC uptime | PC stays on except forced Windows Update restarts. The bridge starts on its own at boot; set Windows Update active hours to cover walks and workouts. |
| Trigger | JBL Tune Flex touch gesture launches the Pixel 9's default assistant, which will be Voice Bridge. Pixel assistant gesture is the backup. |
| Billing | General chat and Claude Code both run on Chris's Claude Pro plan via the Agent SDK credit. No separate API key. Watch whether the credit covers both. |
| Work boundary | Work or employer code never goes through this tool, and Chris's personal Claude account has no tie to any employer. Personal and Cube13 projects only. |
| Phone stack | Native Kotlin, standard Android SpeechRecognizer and TextToSpeech, WebSocket to the PC, sessions stored in one JSON file on the PC. |

## Build plan

1. **M0 — Prove the core (done).** A TypeScript script resumes a Claude Code session by ID and the second run remembers the first. See `spikes/m0/`.
2. **M1 — Bridge, text only.** WebSocket server, one configured session, token auth, starts at boot. Done when a round trip works over Tailscale from a laptop.
3. **M2 — Phone app, screen on.** Kotlin push-to-talk: speech to text, send to the bridge, read the reply aloud. Done when one spoken question gets a spoken answer.
4. **M3 — Session switching.** Registry built from every project, "Waldo, …" commands, catch-up, general chat path. See "Session switching" and "Continuity between PC and phone" above. Done when "switch to byte battle", a question, then "back to chat" all work, and switching to a session open at the PC doesn't corrupt it.
5. **M4 — Spoken approvals.** `canUseTool` reads edits and commands aloud and waits for approve or deny. The app also listens while it waits for a reply, so "Waldo, stop" works from the phone (the bridge already accepts stop while busy). Done when a denied edit leaves the file untouched.
6. **M5 — Truly hands-free.** Default-assistant registration, earbud trigger, foreground service with the screen locked. Done when a full walk goes by without touching the phone.

## Later phase: full phone assistant

After M5 the app could replace Google's assistant for everyday tasks: calls, texts, alarms and timers, reading notifications, opening apps (each needs a one-time Android permission). Likely not possible: Google's always-on "Hey Google" hardware wake word and some Google-only system controls (about 70% confidence).

Open choice before this phase: do phone actions run on the phone directly, or does Claude decide on the PC and send the action back?

**Wake word option:** an on-device engine (Picovoice Porcupine, or open-source openWakeWord) for a custom phrase like "Hey Bridge". Costs: more battery than Google's dedicated chip, a permanent notification while listening, possible misfires in a loud gym. Test before committing.

## Device independence

The app must not be tied to the Pixel 9.

- Use only standard Android APIs: assistant role, speech recognizer, text to speech, foreground services.
- Keep earbud-specific behavior in settings, not code.
- Expect per-brand setup, not per-brand code: some brands (Samsung especially) kill background apps, so the app should guide the user to turn off battery optimization.
