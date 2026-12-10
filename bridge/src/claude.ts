// Sends one message to the configured Claude Code session via the Agent SDK.

import { query } from "@anthropic-ai/claude-agent-sdk";
import { buildPrompt } from "./spoken.js";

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

export interface AskOptions {
  sessionId: string;
  projectDir: string;
  text: string;
  /** Ask Claude for a short, speakable answer. */
  spoken: boolean;
  timeoutMs: number;
}

export interface AskResult {
  text: string;
  sessionId: string;
}

export async function askClaude(opts: AskOptions): Promise<AskResult> {
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), opts.timeoutMs);

  try {
    let result: AskResult | undefined;
    for await (const msg of query({
      prompt: buildPrompt(opts.text, opts.spoken),
      options: {
        cwd: opts.projectDir,
        resume: opts.sessionId,
        permissionMode: "plan", // read-only for M1; spoken approvals come in M4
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
      throw new Error(`Claude did not answer within ${Math.round(opts.timeoutMs / 1000)}s.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
