// Is a session open in a Claude Code terminal right now?
//
// The M3 experiment (docs/DESIGN.md) showed that resuming a session that is
// open elsewhere silently loses the bridge's turns: the open process keeps
// its own copy in memory and its branch wins later. So the bridge never
// resumes a live session; it offers to branch (fork) it instead.
//
// Two signals:
//  1. Claude Code keeps ~/.claude/sessions/<pid>.json for each running
//     process, with the sessionId (undocumented; read defensively).
//  2. Fallback: the session file changed recently and the bridge didn't do it.

import { readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export interface LiveCheckDeps {
  /** JSON texts of the per-process session files. */
  readProcessFiles: () => string[];
  isAlive: (pid: number) => boolean;
  now: () => number;
}

export const RECENT_CHANGE_MS = 2 * 60_000;

export function defaultLiveDeps(claudeDir = path.join(homedir(), ".claude")): LiveCheckDeps {
  return {
    readProcessFiles: () => {
      const dir = path.join(claudeDir, "sessions");
      try {
        return readdirSync(dir)
          .filter((f) => /^\d+\.json$/.test(f))
          .flatMap((f) => {
            try {
              return [readFileSync(path.join(dir, f), "utf8")];
            } catch {
              return [];
            }
          });
      } catch {
        return [];
      }
    },
    isAlive: (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch (err) {
        return (err as NodeJS.ErrnoException).code === "EPERM";
      }
    },
    now: Date.now,
  };
}

/** PIDs of running Claude processes that have [sessionId] open. */
export function processesWithSession(sessionId: string, deps: LiveCheckDeps): number[] {
  const pids: number[] = [];
  for (const text of deps.readProcessFiles()) {
    try {
      const j = JSON.parse(text) as { pid?: unknown; sessionId?: unknown };
      if (j.sessionId === sessionId && typeof j.pid === "number" && deps.isAlive(j.pid)) pids.push(j.pid);
    } catch {
      /* unknown format: ignore */
    }
  }
  return pids;
}

export class LiveSessions {
  /** When the bridge itself last finished writing each session. */
  private readonly ourWrites = new Map<string, number>();

  constructor(private readonly deps: LiveCheckDeps = defaultLiveDeps()) {}

  noteBridgeWrite(sessionId: string): void {
    this.ourWrites.set(sessionId, this.deps.now());
  }

  /**
   * "open" when a running Claude process has it; "recent" when it changed in
   * the last two minutes and not because of the bridge; otherwise "idle".
   */
  check(sessionId: string, lastModified: number): "open" | "recent" | "idle" {
    if (processesWithSession(sessionId, this.deps).length > 0) return "open";
    const now = this.deps.now();
    const ours = this.ourWrites.get(sessionId) ?? 0;
    if (now - lastModified < RECENT_CHANGE_MS && lastModified > ours + 5_000) return "recent";
    return "idle";
  }
}
