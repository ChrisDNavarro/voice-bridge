// Runs one Claude turn through the Agent SDK: resume or start a session, in
// plan mode, or (M4) able to act with every action approved by voice.

import { query, type CanUseTool, type HookCallback } from "@anthropic-ai/claude-agent-sdk";
import type { ApprovalDesk } from "./approvals.js";
import { describeAction, guardTool } from "./guard.js";

const SHELL_BLOCKS = [
  "git push:*",
  "git push",
  "npm publish:*",
  "pnpm publish:*",
  "yarn publish:*",
  "gh release:*",
  "vercel:*",
  "netlify deploy:*",
  "firebase deploy:*",
  "wrangler deploy:*",
  "wrangler publish:*",
  "fly deploy:*",
  "flyctl deploy:*",
  "az webapp deploy:*",
  "gcloud app deploy:*",
  "kubectl apply:*",
  "terraform apply:*",
];

/**
 * The bridge must never push or deploy (CLAUDE.md rule 7). These rules block
 * the plain forms in both shell tools (Claude's shell on Windows is PowerShell).
 * The PreToolUse guard (guard.ts) also catches them anywhere in a command.
 */
export const BLOCKED_TOOLS: readonly string[] = SHELL_BLOCKS.flatMap((p) => [`Bash(${p})`, `PowerShell(${p})`]);

/** Variables that would move billing off the Claude plan (CLAUDE.md rule 2). */
const STRIPPED_ENV = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];

export function childEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string | undefined> {
  const copy: Record<string, string | undefined> = { ...env };
  for (const key of STRIPPED_ENV) delete copy[key];
  copy["CLAUDE_AGENT_SDK_CLIENT_APP"] = "voice-bridge/0.1.0";
  return copy;
}

export interface RunOptions {
  /** The full prompt (any spoken-answer prefix already applied). */
  prompt: string;
  cwd: string;
  /** Session to resume; omit to start a new session. */
  resume?: string;
  /** With resume: continue in a new branch (fork) instead of the session itself. */
  fork?: boolean;
  /** Built-in tools to offer. Omit for Claude Code's normal (plan-mode, read-only) set; [] for none. */
  tools?: string[];
  /** false: leave no session on disk (used for one-off summaries). Default true. */
  persist?: boolean;
  timeoutMs: number;
  /** Aborts the call ("Bridge, stop"). */
  signal?: AbortSignal;
  /** M4: let Claude act, with every action approved by voice. Default: plan mode. */
  canAct?: boolean;
}

/** What a run needs in order to act (only used with canAct). */
export interface ActContext {
  desk: ApprovalDesk;
  denyDirs: readonly string[];
}

export interface RunResult {
  text: string;
  sessionId: string;
}

export class StoppedError extends Error {
  constructor() {
    super("Stopped.");
    this.name = "StoppedError";
  }
}

export async function runClaude(opts: RunOptions, act?: ActContext): Promise<RunResult> {
  const abortController = new AbortController();
  let timedOut = false;
  // The timeout clock pauses while Chris is being asked to approve something.
  let remaining = opts.timeoutMs;
  let startedAt = Date.now();
  let timer: NodeJS.Timeout | undefined;
  const startClock = () => {
    startedAt = Date.now();
    timer = setTimeout(() => {
      timedOut = true;
      abortController.abort();
    }, remaining);
  };
  const pauseClock = () => {
    if (timer) clearTimeout(timer);
    timer = undefined;
    remaining = Math.max(1_000, remaining - (Date.now() - startedAt));
  };
  startClock();

  const acting = opts.canAct === true && act !== undefined;
  const approvals = acting ? act.desk.run(abortController.signal) : undefined;
  const guard: HookCallback = async (input) => {
    const i = input as { tool_name?: string; tool_input?: unknown };
    const toolInput = (typeof i.tool_input === "object" && i.tool_input !== null ? i.tool_input : {}) as Record<string, unknown>;
    const d = guardTool(i.tool_name ?? "", toolInput, opts.cwd, act?.denyDirs ?? []);
    if (d.kind === "none") return {};
    return {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: d.kind,
        permissionDecisionReason: d.kind === "deny" ? d.reason : "Voice Bridge asks Chris before every change.",
      },
    };
  };
  const canUseTool: CanUseTool = async (toolName, input) => {
    pauseClock();
    try {
      const decision = await approvals!.ask(describeAction(toolName, input));
      if (decision === "allow") return { behavior: "allow", updatedInput: input };
      if (decision === "stopped") return { behavior: "deny", message: "Chris stopped this request.", interrupt: true };
      return {
        behavior: "deny",
        message: decision === "timeout" ? "Chris didn't answer, so this was not done. Don't retry it." : "Chris denied this. Don't retry it; carry on without it or explain what's blocked.",
      };
    } finally {
      if (!abortController.signal.aborted) startClock();
    }
  };
  const onStop = () => abortController.abort();
  opts.signal?.addEventListener("abort", onStop, { once: true });
  if (opts.signal?.aborted) abortController.abort();

  try {
    let result: RunResult | undefined;
    for await (const msg of query({
      prompt: opts.prompt,
      options: {
        cwd: opts.cwd,
        ...(opts.resume ? { resume: opts.resume } : {}),
        ...(opts.resume && opts.fork ? { forkSession: true } : {}),
        ...(opts.tools ? { tools: opts.tools } : {}),
        ...(opts.persist === false ? { persistSession: false } : {}),
        ...(acting
          ? { permissionMode: "default" as const, canUseTool, hooks: { PreToolUse: [{ hooks: [guard] }] } }
          : { permissionMode: "plan" as const }),
        disallowedTools: [...BLOCKED_TOOLS],
        env: childEnv(),
        abortController,
      },
    })) {
      if (msg.type === "result") {
        if (msg.subtype === "success") {
          result = { text: msg.result, sessionId: msg.session_id };
        } else {
          throw new Error(`Claude run failed: ${msg.subtype}`);
        }
      }
    }
    if (!result) throw new Error("Claude returned no result.");
    return result;
  } catch (err) {
    if (abortController.signal.aborted) {
      if (timedOut) throw new Error(`Claude did not answer within ${Math.round(opts.timeoutMs / 1000)}s.`);
      throw new StoppedError();
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onStop);
  }
}
