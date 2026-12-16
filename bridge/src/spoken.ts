// Voice requests (ask.spoken === true) get a short instruction in front of the
// user's words so Claude answers in a way that sounds right read aloud.
//
// This is a message prefix rather than a system prompt on purpose: a resumed
// Claude Code session reuses the system prompt it recorded when it started,
// so an appended system prompt could be silently ignored.

export const SPOKEN_PREFIX =
  "[Voice Bridge: this message was spoken and your reply will be read aloud through earbuds. " +
  "Answer briefly and conversationally, in 1 to 3 short sentences unless asked for more. " +
  "No markdown, bullet lists, tables, code blocks or long file paths. " +
  "If code or details are needed, say so in one sentence. " +
  "You may edit files and run commands when the task needs it: Chris approves each action by voice before it runs, " +
  "and a denied action must not be retried. Never push or deploy.]";

export function buildPrompt(text: string, spoken: boolean): string {
  return spoken ? `${SPOKEN_PREFIX}\n\n${text}` : text;
}
