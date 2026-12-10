// Sends one message to the configured Claude Code session via the Agent SDK.

import { query } from "@anthropic-ai/claude-agent-sdk";

/**
 * Defense in depth: plan mode is already read-only, but the bridge must never
 * push or deploy (CLAUDE.md rule 7), so these stay blocked in every mode.
 */
export const BLOCKED_TOOLS: readonly string[] = [
  "Bash(git push:*)",
  "Bash(git push)",
  "Bash(npm publish:*)",
  "Bash(pnpm publish:*)",
  "Bash(yarn publish:*)",
  "Bash(gh release:*)",
  "Bash(vercel:*)",
  "Bash(netlify deploy:*)",
  "Bash(firebase deploy:*)",
  "Bash(wrangler deploy:*)",
  "Bash(wrangler publish:*)",
  "Bash(fly deploy:*)",
  "Bash(flyctl deploy:*)",
  "Bash(az webapp deploy:*)",
  "Bash(gcloud app deploy:*)",
  "Bash(kubectl apply:*)",
  "Bash(terraform apply:*)",
];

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

export async function runClaude(opts: RunOptions): Promise<RunResult> {
  const abortController = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abortController.abort();
  }, opts.timeoutMs);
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
        permissionMode: "plan", // read-only until spoken approvals (M4)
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
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onStop);
  }
}
