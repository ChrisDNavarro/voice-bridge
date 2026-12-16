// Test client: connects to the bridge, sends one "ask", prints the reply.
//
// Usage:
//   npm run client -- "What does this project do?"
//   npm run client -- --host 100.x.y.z --port 8765 "Hello"
//   npm run client -- --spoken "Hello"   (ask for a short, speakable answer)
//
// Approvals (M4): when Claude wants to act, the bridge sends an "approval"
// frame, which this client prints. Answer from a second terminal while the
// first one waits:  npm run client -- approve   (or deny, or "approve all")
//
// Token: taken from the VOICE_BRIDGE_TOKEN environment variable, otherwise from
// the local bridge config (%APPDATA%\voice-bridge\config.json). It is never
// accepted on the command line, so it stays out of shell history.
// Host and port default to the local config too, then to 127.0.0.1:8765.

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import WebSocket from "ws";
import { defaultConfigPath } from "../src/config.js";

interface LocalDefaults {
  host?: string;
  port?: number;
  token?: string;
}

function readLocalConfig(file: string): LocalDefaults {
  if (!existsSync(file)) return {};
  try {
    const raw = JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, "")) as Record<string, unknown>;
    return {
      host: typeof raw["host"] === "string" ? raw["host"] : undefined,
      port: typeof raw["port"] === "number" ? raw["port"] : undefined,
      token: typeof raw["token"] === "string" ? raw["token"] : undefined,
    };
  } catch {
    return {};
  }
}

function usage(): never {
  console.error('Usage: npm run client -- [--host <ip>] [--port <n>] [--timeout <seconds>] [--spoken] "<message>"');
  process.exit(2);
}

const { values, positionals } = parseArgs({
  options: {
    host: { type: "string" },
    port: { type: "string" },
    timeout: { type: "string" },
    config: { type: "string" },
    spoken: { type: "boolean" },
    help: { type: "boolean", short: "h" },
  },
  allowPositionals: true,
});
if (values.help) usage();

const text = positionals.join(" ").trim();
if (!text) usage();

const local = readLocalConfig(values.config ?? defaultConfigPath());
const host = values.host ?? local.host ?? "127.0.0.1";
const port = values.port ? Number(values.port) : (local.port ?? 8765);
const token = process.env["VOICE_BRIDGE_TOKEN"] || local.token;
const timeoutSec = values.timeout ? Number(values.timeout) : 360;

if (!token) {
  console.error("No token. Set VOICE_BRIDGE_TOKEN, or run on the PC that has the bridge config.");
  process.exit(2);
}
if (!Number.isInteger(port) || port < 1 || port > 65535) usage();

const urlHost = host.includes(":") ? `[${host}]` : host;
const url = `ws://${urlHost}:${port}`;
const id = randomUUID();
const started = Date.now();

console.log(`Connecting to ${url} ...`);
const ws = new WebSocket(url, { headers: { Authorization: `Bearer ${token}` }, handshakeTimeout: 10_000 });

const timer = setTimeout(() => {
  console.error(`No reply after ${timeoutSec}s; giving up.`);
  ws.terminate();
  process.exit(1);
}, timeoutSec * 1000);

let exitCode = 1;

ws.on("unexpected-response", (_req, res) => {
  console.error(`Connection refused by bridge: HTTP ${res.statusCode} ${res.statusMessage ?? ""}`.trim());
  if (res.statusCode === 401) console.error("The token was rejected.");
  clearTimeout(timer);
  process.exit(1);
});

ws.on("open", () => {
  console.log(`Connected. Sending ask ${id}`);
  ws.send(JSON.stringify({ type: "ask", id, text, ...(values.spoken ? { spoken: true } : {}) }));
});

ws.on("message", (data) => {
  let msg: Record<string, unknown>;
  try {
    msg = JSON.parse(data.toString()) as Record<string, unknown>;
  } catch {
    console.error("Bridge sent something that is not JSON.");
    return;
  }
  if (msg["type"] === "approval") {
    console.log(`\nApproval needed (${Math.round(Number(msg["timeoutMs"]) / 1000)}s): ${String(msg["text"])}`);
    console.log('Answer from another terminal: npm run client -- approve   (or deny, or "approve all")');
    return;
  }
  if (msg["id"] !== id && msg["id"] !== null) return;

  if (msg["type"] === "reply") {
    console.log(`\nClaude: ${String(msg["text"])}\n`);
    console.log(`Session: ${String(msg["sessionId"])}`);
    console.log(`Claude time: ${(Number(msg["durationMs"]) / 1000).toFixed(1)}s, round trip: ${((Date.now() - started) / 1000).toFixed(1)}s`);
    exitCode = 0;
  } else if (msg["type"] === "error") {
    console.error(`Error from bridge: ${String(msg["message"])}`);
  } else {
    console.error(`Unexpected message: ${JSON.stringify(msg)}`);
  }
  ws.close();
});

ws.on("error", (err) => {
  console.error(`Connection error: ${err.message}`);
});

ws.on("close", () => {
  clearTimeout(timer);
  process.exit(exitCode);
});
