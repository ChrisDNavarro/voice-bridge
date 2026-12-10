// Thin adapters from the Agent SDK's session functions to the router's
// dependencies, plus the small state file that lets the active target survive
// restarts and reconnects.

import { forkSession, getSessionInfo, getSessionMessages, listSessions, renameSession } from "@anthropic-ai/claude-agent-sdk";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { PersistedState, Transcript } from "./router.js";
import type { SessionInfoLike } from "./registry.js";

export async function listAllSessions(): Promise<SessionInfoLike[]> {
  return listSessions();
}

export async function sessionLastModified(id: string, dir: string): Promise<number | undefined> {
  return (await getSessionInfo(id, { dir }))?.lastModified;
}

/** Plain text of a message's content (string, or the text blocks of a block list). */
export function messageText(message: unknown): string {
  if (typeof message !== "object" || message === null) return "";
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((b): b is { type: "text"; text: string } => typeof b === "object" && b !== null && b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("\n");
}

export async function readTranscript(id: string, dir: string): Promise<Transcript[]> {
  const messages = await getSessionMessages(id, { dir });
  const out: Transcript[] = [];
  for (const m of messages) {
    if (m.type !== "user" && m.type !== "assistant") continue;
    if (m.parent_tool_use_id) continue; // subagent traffic
    const text = messageText(m.message);
    if (text.trim()) out.push({ role: m.type, text });
  }
  return out;
}

export async function rename(id: string, title: string, dir: string): Promise<void> {
  await renameSession(id, title, { dir });
}

export async function fork(id: string, dir: string): Promise<string> {
  return (await forkSession(id, { dir })).sessionId;
}

// --- state file ----------------------------------------------------------------

function isState(v: unknown): v is PersistedState {
  if (typeof v !== "object" || v === null) return false;
  const t = (v as { target?: { kind?: unknown } }).target;
  if (!t || typeof t !== "object") return false;
  if (t.kind === "chat") return true;
  const s = t as Record<string, unknown>;
  if (t.kind === "session") return typeof s["id"] === "string" && typeof s["projectDir"] === "string" && typeof s["project"] === "string" && typeof s["label"] === "string";
  if (t.kind === "newSession") return typeof s["projectDir"] === "string" && typeof s["project"] === "string";
  return false;
}

export function loadState(file: string): PersistedState | undefined {
  try {
    const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
    return isState(raw) ? raw : undefined;
  } catch {
    return undefined;
  }
}

export function saveState(file: string, state: PersistedState): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, file);
}
