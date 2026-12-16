// What the bridge lets Claude do on the voice path (M4).
//
// - Read-only tools: no decision here (normal rules: reads inside the project run).
// - Push / deploy / publish, in any shell tool, anywhere in the command: refused.
// - Anything that points under a deny-listed folder: refused (hard rule 1).
// - Everything else: asked out loud, one action at a time.

import path from "node:path";
import { isUnderDir } from "./config.js";

export const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  "Read",
  "Glob",
  "Grep",
  "LS",
  "NotebookRead",
  "WebSearch",
  "WebFetch",
  "TodoWrite",
  "ToolSearch",
]);

/**
 * Shell fragments that push or deploy. Matched anywhere in a command, so
 * prefixes like `cd x; git push` or `git -C dir push` are caught too.
 */
const PUSH_OR_DEPLOY: readonly RegExp[] = [
  /\bgit\b[^\n;&|]*\bpush\b/i,
  /\bgit\b[^\n;&|]*\bsubtree\b[^\n;&|]*\bpush\b/i,
  /\b(npm|pnpm|yarn|bun)\b[^\n;&|]*\bpublish\b/i,
  /\bgh\b[^\n;&|]*\b(release|pr\s+merge)\b/i,
  /\bdotnet\b[^\n;&|]*\bnuget\b[^\n;&|]*\bpush\b/i,
  /\bnuget\b[^\n;&|]*\bpush\b/i,
  /\bdocker\b[^\n;&|]*\bpush\b/i,
  /\bvercel\b/i,
  /\bnetlify\b[^\n;&|]*\bdeploy\b/i,
  /\bfirebase\b[^\n;&|]*\bdeploy\b/i,
  /\bwrangler\b[^\n;&|]*\b(deploy|publish)\b/i,
  /\b(fly|flyctl)\b[^\n;&|]*\bdeploy\b/i,
  /\baz\b[^\n;&|]*\bdeploy\b/i,
  /\bgcloud\b[^\n;&|]*\bdeploy\b/i,
  /\bkubectl\b[^\n;&|]*\b(apply|rollout|set\s+image)\b/i,
  /\bterraform\b[^\n;&|]*\bapply\b/i,
  /\bpulumi\b[^\n;&|]*\bup\b/i,
  /\bcdk\b[^\n;&|]*\bdeploy\b/i,
  /\bserverless\b[^\n;&|]*\bdeploy\b/i,
  /\bsls\b[^\n;&|]*\bdeploy\b/i,
  /\bheroku\b/i,
  /\bbutler\b[^\n;&|]*\bpush\b/i,
  /\bsteamcmd\b/i,
];

export function isPushOrDeploy(command: string): boolean {
  return PUSH_OR_DEPLOY.some((re) => re.test(command));
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() !== "" ? v : undefined;
}

/** The shell command in a tool call, for Bash, PowerShell, or any tool with a `command` input. */
export function commandOf(input: Record<string, unknown>): string | undefined {
  return str(input["command"]);
}

/** File paths a tool call names. */
export function pathsOf(input: Record<string, unknown>): string[] {
  return ["file_path", "path", "notebook_path", "directory", "cwd"].map((k) => str(input[k])).filter((p): p is string => !!p);
}

/** True when the call points under a deny-listed folder, by path or inside a command. */
export function touchesDenied(input: Record<string, unknown>, cwd: string, denyDirs: readonly string[]): boolean {
  if (denyDirs.length === 0) return false;
  for (const p of pathsOf(input)) {
    const full = path.resolve(cwd, p);
    if (denyDirs.some((d) => isUnderDir(full, d))) return true;
  }
  const cmd = commandOf(input)?.toLowerCase().replace(/\//g, "\\");
  if (cmd) {
    for (const d of denyDirs) {
      const norm = path.resolve(d).toLowerCase();
      if (cmd.includes(norm)) return true;
    }
  }
  return false;
}

export type GuardDecision = { kind: "none" } | { kind: "deny"; reason: string } | { kind: "ask" };

/** The bridge's PreToolUse decision for one tool call. */
export function guardTool(toolName: string, input: Record<string, unknown>, cwd: string, denyDirs: readonly string[]): GuardDecision {
  const cmd = commandOf(input);
  if (cmd && isPushOrDeploy(cmd)) {
    return { kind: "deny", reason: "Voice Bridge never pushes or deploys. Chris does that himself at the PC." };
  }
  if (touchesDenied(input, cwd, denyDirs)) {
    return { kind: "deny", reason: "That folder is off limits to Voice Bridge." };
  }
  if (READ_ONLY_TOOLS.has(toolName)) return { kind: "none" };
  return { kind: "ask" };
}

// --- spoken descriptions -------------------------------------------------------

const MAX_SPOKEN_COMMAND = 80;

function fileName(p: string): string {
  return path.basename(p.replace(/[\\/]+$/, "")) || p;
}

function lineCount(s: unknown): number {
  return typeof s === "string" && s.length > 0 ? s.split("\n").length : 0;
}

function changedLines(input: Record<string, unknown>): number {
  if (Array.isArray(input["edits"])) {
    return (input["edits"] as Record<string, unknown>[]).reduce((n, e) => n + Math.max(lineCount(e["old_string"]), lineCount(e["new_string"])), 0);
  }
  return Math.max(lineCount(input["old_string"]), lineCount(input["new_string"]));
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Makes a command easier to say: no long paths, shortened if long. */
export function speakableCommand(cmd: string): string {
  let c = cmd.replace(/\s+/g, " ").trim();
  c = c.replace(/(?:[A-Za-z]:)?(?:[\\/][^\\/\s"']+){2,}[\\/]([^\\/\s"']+)/g, "$1");
  if (c.length > MAX_SPOKEN_COMMAND) c = `${c.slice(0, MAX_SPOKEN_COMMAND).replace(/\s+\S*$/, "")}, and more`;
  return c;
}

/** One short sentence describing the action, ending with "Approve or deny?" */
export function describeAction(toolName: string, input: Record<string, unknown>): string {
  const file = str(input["file_path"]) ?? str(input["notebook_path"]);
  let what: string;
  switch (toolName) {
    case "Edit":
    case "MultiEdit": {
      const n = changedLines(input);
      what = `edit ${file ? fileName(file) : "a file"}${n > 0 ? `, changing ${plural(n, "line")}` : ""}`;
      break;
    }
    case "Write":
      what = `write ${file ? fileName(file) : "a file"}${lineCount(input["content"]) ? `, ${plural(lineCount(input["content"]), "line")}` : ""}`;
      break;
    case "NotebookEdit":
      what = `edit the notebook ${file ? fileName(file) : ""}`.trim();
      break;
    case "Task":
    case "Agent":
      what = `start a helper agent${str(input["description"]) ? ` to ${str(input["description"])}` : ""}`;
      break;
    default: {
      const cmd = commandOf(input);
      if (cmd) {
        const desc = str(input["description"]);
        what = desc ? `run a command: ${desc.replace(/\.$/, "")}. The command is ${speakableCommand(cmd)}` : `run the command ${speakableCommand(cmd)}`;
      } else if (file) {
        what = `use ${toolName} on ${fileName(file)}`;
      } else {
        what = `use the ${toolName.replace(/^mcp__/, "").replace(/__/g, " ")} tool`;
      }
    }
  }
  return `Claude wants to ${what}. Approve or deny?`;
}

// --- answers -------------------------------------------------------------------

export type ApprovalAnswer = "approve" | "deny" | "approveAll" | null;

/** Reads a spoken answer. Null when it's neither approve nor deny. */
export function parseAnswer(text: string): ApprovalAnswer {
  const t = text
    .toLowerCase()
    .replace(/[^a-z' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return null;
  if (/^(approve|allow|yes)( them)? all\b|^(approve|allow|accept) (everything|all of them|the rest)\b/.test(t)) return "approveAll";
  if (/^(no|nope|deny|denied|don't|do not|skip|reject|cancel|nah|stop)\b/.test(t)) return "deny";
  if (/^(approve|approved|improve|allow|accept|yes|yeah|yep|sure|ok|okay|do it|go ahead|go for it|sounds good)\b/.test(t)) return "approve";
  return null;
}
