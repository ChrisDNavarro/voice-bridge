# Voice Bridge — Milestone 0 spike (done)

Status: passed on Nov 28, 2026. Kept for reference.

**Goal:** prove a TypeScript script can resume a Claude Code session by its ID, and that the second run remembers the first.
**Done when:** step 6 answers "pineapple".

Everything here is read-only. The script runs Claude in plan mode, so it can't edit files or run commands.

## Before you start (one time)

1. **Node.js 18.14 or newer.** In PowerShell: `node -v`. If it's missing or older, install the LTS version from nodejs.org.
2. **Claude Code is installed and logged in with your Claude account.** In PowerShell: `claude --version`. Then run `claude` once and complete the login if it asks.
3. **Make sure no API key is set**, so usage comes from your plan's Agent SDK credit instead of pay-as-you-go API billing:
   ```powershell
   echo $env:ANTHROPIC_API_KEY
   ```
   If that prints anything, clear it for this window with `Remove-Item Env:ANTHROPIC_API_KEY`.

## Run the spike

1. Open PowerShell in this folder (`spikes\m0`).
2. Install the packages:
   ```powershell
   npm install
   ```
3. Make an empty scratch folder for Claude to work in, so no real project is involved:
   ```powershell
   mkdir C:\dev\spike-scratch
   ```
4. Start a new session and plant a word:
   ```powershell
   npx tsx spike.ts new C:\dev\spike-scratch "Remember the word pineapple. Reply only with OK."
   ```
   Copy the **Session ID** it prints.
5. Confirm the session shows up in the list:
   ```powershell
   npx tsx spike.ts list C:\dev\spike-scratch
   ```
6. Resume it in a completely separate run (paste your session ID):
   ```powershell
   npx tsx spike.ts ask C:\dev\spike-scratch <session-id> "What word did I ask you to remember?"
   ```
   **Pass:** the reply says "pineapple". That proves the bridge's core trick works.

## Bonus check (optional)

Run `list` against one of your real personal project folders to see your existing Claude Code sessions. Don't use work or employer folders.

## Note these down for M1

- The **Took Xs** time from steps 4 and 6. This is roughly the wait you'll hear in your earbuds after each question.
- Any error text, word for word.
