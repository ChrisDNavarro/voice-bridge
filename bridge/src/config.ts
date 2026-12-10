// Loads and validates the bridge config from outside the repo.
// Default location: %APPDATA%\voice-bridge\config.json (override with VOICE_BRIDGE_CONFIG).

import { existsSync, readFileSync, statSync } from "node:fs";
import { isIP } from "node:net";
import { homedir } from "node:os";
import path from "node:path";

export interface SessionConfig {
  /** Claude Code session ID to resume. */
  id: string;
  /** Project folder the session belongs to (used as cwd). */
  projectDir: string;
}

export interface BridgeConfig {
  host: string;
  port: number;
  token: string;
  /** Optional starting target. Without it the bridge starts in general chat. */
  session?: SessionConfig;
  /** Folders whose sessions are never listed, matched, spoken, or resumed. */
  denyDirs: string[];
  /** Max time for one Claude call before it is aborted. */
  requestTimeoutMs: number;
  /** Include message text in the log. Off by default. */
  logText: boolean;
  /** Folder for bridge.log. Default: %APPDATA%\voice-bridge\logs. */
  logDir: string;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

export const MIN_TOKEN_LENGTH = 32;
const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;

/** %APPDATA%\voice-bridge, falling back to the roaming profile path if APPDATA is unset. */
export function appDataDir(env: NodeJS.ProcessEnv = process.env): string {
  const base = env["APPDATA"] || path.join(homedir(), "AppData", "Roaming");
  return path.join(base, "voice-bridge");
}

export function defaultConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return env["VOICE_BRIDGE_CONFIG"] || path.join(appDataDir(env), "config.json");
}

/**
 * True for addresses that mean "every interface": 0.0.0.0, ::, [::], 0:0:...:0,
 * and IPv4-mapped forms like ::ffff:0.0.0.0.
 */
export function isUnspecifiedAddress(host: string): boolean {
  const h = host.trim().replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "") return true;
  if (isIP(h) === 4) return h.split(".").every((part) => Number(part) === 0);
  if (isIP(h) === 6) {
    if (h.replace(/[:0]/g, "") === "") return true;
    // IPv4-mapped: ::ffff:a.b.c.d or 0:0:0:0:0:ffff:a.b.c.d
    const mapped = /^([0:]*)ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h);
    if (mapped?.[2] && isUnspecifiedAddress(mapped[2])) return true;
  }
  return false;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export interface ParseOptions {
  /** Checks that projectDir exists. Injected so tests don't touch the disk. */
  dirExists?: (dir: string) => boolean;
  logDir?: string;
}

/** Case-insensitive "dir is root or inside root" (Windows paths). */
export function isUnderDir(dir: string, root: string): boolean {
  const rel = path.relative(path.resolve(root).toLowerCase(), path.resolve(dir).toLowerCase());
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function realDirExists(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/** Validates an already-parsed JSON value. Error messages never include the token. */
export function parseConfig(raw: unknown, opts: ParseOptions = {}): BridgeConfig {
  const dirExists = opts.dirExists ?? realDirExists;
  if (!isObject(raw)) throw new ConfigError("Config must be a JSON object.");

  const { host, port, token, session, requestTimeoutMs, logText } = raw;

  if (typeof host !== "string" || host.trim() === "") {
    throw new ConfigError('"host" is required (the Tailscale IP, or 127.0.0.1 for local testing).');
  }
  if (isUnspecifiedAddress(host)) {
    throw new ConfigError(`"host" must not be ${host}. The bridge never listens on all interfaces.`);
  }
  if (isIP(host) === 0) {
    throw new ConfigError('"host" must be an IP address, such as 127.0.0.1 or the PC\'s Tailscale IP.');
  }

  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ConfigError('"port" must be an integer from 1 to 65535.');
  }

  if (typeof token !== "string" || token.length === 0) {
    throw new ConfigError('"token" is required. Generate one with: npm run gen-token');
  }
  if (token.length < MIN_TOKEN_LENGTH) {
    throw new ConfigError(`"token" is too short (needs at least ${MIN_TOKEN_LENGTH} characters). Generate one with: npm run gen-token`);
  }
  if (token.startsWith("REPLACE_WITH")) {
    throw new ConfigError('"token" is still the placeholder. Generate one with: npm run gen-token');
  }

  let sessionConfig: SessionConfig | undefined;
  if (session !== undefined) {
    if (!isObject(session)) {
      throw new ConfigError('"session" must be { "id": "<session ID>", "projectDir": "<folder>" }, or left out.');
    }
    if (typeof session["id"] !== "string" || !/^[A-Za-z0-9-]{8,}$/.test(session["id"])) {
      throw new ConfigError('"session.id" must be a Claude Code session ID.');
    }
    const projectDir = session["projectDir"];
    if (typeof projectDir !== "string" || projectDir.trim() === "") {
      throw new ConfigError('"session.projectDir" is required.');
    }
    if (!path.isAbsolute(projectDir)) {
      throw new ConfigError('"session.projectDir" must be an absolute path.');
    }
    if (!dirExists(projectDir)) {
      throw new ConfigError(`"session.projectDir" does not exist or is not a folder: ${projectDir}`);
    }
    sessionConfig = { id: session["id"], projectDir: path.normalize(projectDir) };
  }

  const denyRaw = raw["denyDirs"];
  if (denyRaw !== undefined && (!Array.isArray(denyRaw) || !denyRaw.every((d) => typeof d === "string" && path.isAbsolute(d)))) {
    throw new ConfigError('"denyDirs" must be a list of absolute folder paths.');
  }
  const denyDirs = ((denyRaw as string[] | undefined) ?? []).map((d) => path.normalize(d));
  if (sessionConfig && denyDirs.some((d) => isUnderDir(sessionConfig!.projectDir, d))) {
    throw new ConfigError('"session.projectDir" is inside a folder in "denyDirs".');
  }

  let timeout = DEFAULT_TIMEOUT_MS;
  if (requestTimeoutMs !== undefined) {
    if (typeof requestTimeoutMs !== "number" || !Number.isInteger(requestTimeoutMs) || requestTimeoutMs < 1000) {
      throw new ConfigError('"requestTimeoutMs" must be an integer of at least 1000.');
    }
    timeout = requestTimeoutMs;
  }

  if (logText !== undefined && typeof logText !== "boolean") {
    throw new ConfigError('"logText" must be true or false.');
  }

  const logDir = raw["logDir"];
  if (logDir !== undefined && (typeof logDir !== "string" || !path.isAbsolute(logDir))) {
    throw new ConfigError('"logDir" must be an absolute path.');
  }

  return {
    host: host.trim(),
    port,
    token,
    ...(sessionConfig ? { session: sessionConfig } : {}),
    denyDirs,
    requestTimeoutMs: timeout,
    logText: logText ?? false,
    logDir: opts.logDir ?? (typeof logDir === "string" ? logDir : path.join(appDataDir(), "logs")),
  };
}

/** Reads and validates the config file. */
export function loadConfig(file: string = defaultConfigPath(), opts: ParseOptions = {}): BridgeConfig {
  if (!existsSync(file)) {
    throw new ConfigError(`Config file not found: ${file}. Copy bridge/config.example.json there and fill it in.`);
  }
  let raw: unknown;
  try {
    // Strip a UTF-8 BOM, which PowerShell's Out-File adds.
    raw = JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, ""));
  } catch {
    // Don't echo the parser's message: newer V8 versions quote a slice of the
    // file, which could include the token.
    throw new ConfigError(`Config file is not valid JSON: ${file}`);
  }
  return parseConfig(raw, opts);
}
