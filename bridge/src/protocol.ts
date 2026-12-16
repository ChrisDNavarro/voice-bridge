// Wire protocol: JSON, one message per WebSocket frame.
//   client -> server: { type: "ask", id, text, spoken? }
//   server -> client: { type: "reply", id, text, sessionId, durationMs, target? }
//                     { type: "error", id | null, message }
//                     { type: "approval", id, approvalId, text, timeoutMs }   (M4)

import type { TargetView } from "./router.js";

export const MAX_ID_LENGTH = 128;
export const MAX_TEXT_LENGTH = 20_000;

export interface AskMessage {
  type: "ask";
  id: string;
  text: string;
  /** True when the text was spoken; the reply will be read aloud. */
  spoken: boolean;
}

export interface ReplyMessage {
  type: "reply";
  id: string;
  text: string;
  /** The session that answered; "" for bridge commands. */
  sessionId: string;
  durationMs: number;
  /** Where the next question goes (M3). Older clients ignore it. */
  target?: TargetView;
}

/** M4: Claude wants to act; speak [text] and send the answer as an ordinary ask. */
export interface ApprovalMessage {
  type: "approval";
  /** The ask whose run is waiting. */
  id: string;
  approvalId: string;
  text: string;
  timeoutMs: number;
}

export interface ErrorMessage {
  type: "error";
  id: string | null;
  message: string;
}

export type ParseResult = { ok: true; message: AskMessage } | { ok: false; error: ErrorMessage };

function fail(id: string | null, message: string): ParseResult {
  return { ok: false, error: { type: "error", id, message } };
}

/**
 * Validates one incoming frame. Never throws. When the frame is bad but has a
 * usable string id, the error echoes it so the client can match it up.
 */
export function parseClientMessage(data: string | Buffer, isBinary = false): ParseResult {
  if (isBinary) return fail(null, "Binary frames are not supported; send JSON text.");

  let raw: unknown;
  try {
    raw = JSON.parse(typeof data === "string" ? data : data.toString("utf8"));
  } catch {
    return fail(null, "Message is not valid JSON.");
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return fail(null, "Message must be a JSON object.");
  }

  const obj = raw as Record<string, unknown>;
  const rawId = obj["id"];
  const echoId = typeof rawId === "string" && rawId.length > 0 && rawId.length <= MAX_ID_LENGTH ? rawId : null;

  if (obj["type"] !== "ask") {
    return fail(echoId, `Unknown message type: ${JSON.stringify(obj["type"] ?? null).slice(0, 40)}. Expected "ask".`);
  }
  if (typeof rawId !== "string" || rawId.length === 0) {
    return fail(null, '"id" must be a non-empty string.');
  }
  if (rawId.length > MAX_ID_LENGTH) {
    return fail(null, `"id" is too long (max ${MAX_ID_LENGTH} characters).`);
  }
  const text = obj["text"];
  if (typeof text !== "string" || text.trim().length === 0) {
    return fail(rawId, '"text" must be a non-empty string.');
  }
  if (text.length > MAX_TEXT_LENGTH) {
    return fail(rawId, `"text" is too long (max ${MAX_TEXT_LENGTH} characters).`);
  }

  const spoken = obj["spoken"];
  if (spoken !== undefined && typeof spoken !== "boolean") {
    return fail(rawId, '"spoken" must be true or false.');
  }

  return { ok: true, message: { type: "ask", id: rawId, text, spoken: spoken ?? false } };
}

export function replyFrame(id: string, text: string, sessionId: string, durationMs: number, target?: TargetView): string {
  const msg: ReplyMessage = { type: "reply", id, text, sessionId, durationMs, ...(target ? { target } : {}) };
  return JSON.stringify(msg);
}

export function errorFrame(id: string | null, message: string): string {
  const msg: ErrorMessage = { type: "error", id, message };
  return JSON.stringify(msg);
}

export function approvalFrame(id: string, approvalId: string, text: string, timeoutMs: number): string {
  const msg: ApprovalMessage = { type: "approval", id, approvalId, text, timeoutMs };
  return JSON.stringify(msg);
}
