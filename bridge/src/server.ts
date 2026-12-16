// Voice Bridge: WebSocket server that routes each message to the general chat
// or one of Chris's Claude Code sessions (see router.ts).
//
// Auth: the client sends `Authorization: Bearer <token>` in the WebSocket
// handshake. Wrong or missing token -> HTTP 401 and the socket is closed
// before any WebSocket connection exists.

import { createServer, type IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, WebSocket, type RawData } from "ws";
import { isAuthorized } from "./auth.js";
import { SessionLock } from "./busy.js";
import { ApprovalDesk } from "./approvals.js";
import { runClaude, StoppedError } from "./claude.js";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseCommand } from "./commands.js";
import { appDataDir, ConfigError, loadConfig, type BridgeConfig } from "./config.js";
import { LiveSessions } from "./live.js";
import { Logger } from "./log.js";
import { approvalFrame, errorFrame, parseClientMessage, replyFrame } from "./protocol.js";
import { loadOverrides, SessionRegistry } from "./registry.js";
import { initialState, Router } from "./router.js";
import * as sdk from "./sdk.js";

const MAX_FRAME_BYTES = 64 * 1024;
const HEARTBEAT_MS = 30_000;

function rejectUpgrade(socket: Duplex, status: number, reason: string): void {
  socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

function send(ws: WebSocket, frame: string): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(frame);
}

/** The router with real dependencies: the Agent SDK and files under %APPDATA%\voice-bridge. */
export function createRouter(config: BridgeConfig, log: Logger, desk: ApprovalDesk): Router {
  const home = appDataDir();
  const chatDir = path.join(home, "chat");
  mkdirSync(chatDir, { recursive: true });
  const stateFile = path.join(home, "state.json");
  const overridesFile = path.join(home, "sessions.json");

  const registry = new SessionRegistry(sdk.listAllSessions, () => ({
    denyDirs: config.denyDirs,
    // Scratch folders and the bridge's own chat aren't projects.
    ignoreDirs: [tmpdir(), home],
    overrides: loadOverrides(overridesFile),
  }));

  return new Router(
    {
      registry,
      live: new LiveSessions(),
      lastModified: sdk.sessionLastModified,
      run: (opts) => runClaude(opts, { desk, denyDirs: config.denyDirs }),
      readMessages: sdk.readTranscript,
      rename: sdk.rename,
      fork: sdk.fork,
      saveState: (state) => {
        try {
          sdk.saveState(stateFile, state);
        } catch (err) {
          log.event(`could not save state: ${err instanceof Error ? err.message : String(err)}`);
        }
      },
      denyDirs: config.denyDirs,
      chatDir,
      timeoutMs: config.requestTimeoutMs,
      now: Date.now,
    },
    initialState(sdk.loadState(stateFile), config.session),
  );
}

export function startServer(config: BridgeConfig, log: Logger): { close: () => Promise<void> } {
  const lock = new SessionLock();
  /** The ask whose Claude run is in progress (approval frames point at it). */
  let runningAskId = "";
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });
  const desk = new ApprovalDesk({
    onRequest: (req) => {
      log.event(`approval asked ${req.approvalId} for ${runningAskId}: ${req.text}`);
      const frame = approvalFrame(runningAskId, req.approvalId, req.text, req.timeoutMs);
      for (const client of wss.clients) send(client, frame);
    },
    onDecision: (req, decision) => log.event(`approval ${req.approvalId}: ${decision}`),
  });
  const router = createRouter(config, log, desk);
  const alive = new WeakMap<WebSocket, boolean>();

  const http = createServer((_req, res) => {
    res.writeHead(426, { "Content-Type": "text/plain" });
    res.end("WebSocket only.\n");
  });

  http.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const remote = `${req.socket.remoteAddress ?? "?"}:${req.socket.remotePort ?? "?"}`;
    if (!isAuthorized(req.headers.authorization, config.token)) {
      log.event(`auth rejected from ${remote}`);
      rejectUpgrade(socket, 401, "Unauthorized");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  wss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
    const remote = `${req.socket.remoteAddress ?? "?"}:${req.socket.remotePort ?? "?"}`;
    log.event(`client connected ${remote}`);
    alive.set(ws, true);
    ws.on("pong", () => alive.set(ws, true));
    ws.on("error", (err) => log.event(`socket error ${remote}: ${err.message}`));
    ws.on("close", () => log.event(`client disconnected ${remote}`));

    ws.on("message", (data: RawData, isBinary: boolean) => {
      const buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
      const parsed = parseClientMessage(buf, isBinary);
      if (!parsed.ok) {
        log.request({ id: parsed.error.id, durationMs: 0, ok: false, error: `invalid: ${parsed.error.message}` });
        send(ws, JSON.stringify(parsed.error));
        return;
      }

      const { id, text, spoken } = parsed.message;
      if (lock.busy) {
        // While a call runs: "Bridge, stop" aborts it, and anything else
        // answers a pending approval ("approve", "deny", "approve all").
        const pending = desk.pending;
        if (pending && parseCommand(text) === null) {
          const said = desk.answer(text) ?? "Nothing is waiting for an answer.";
          log.request({ id, durationMs: 0, ok: true, text });
          send(ws, replyFrame(id, said, "", 0, router.current));
          return;
        }
        if (parseCommand(text)?.kind === "stop") {
          const stopped = router.stop();
          log.request({ id, durationMs: 0, ok: true, text });
          send(ws, replyFrame(id, stopped ? "Stopping." : "Nothing to stop.", "", 0, router.current));
          return;
        }
        log.request({ id, durationMs: 0, ok: false, error: "busy", text });
        send(ws, errorFrame(id, "Busy: Claude is still working on the previous message. Say Bridge, stop to cancel it."));
        return;
      }

      const started = Date.now();
      void lock
        .tryRun(() => {
          runningAskId = id;
          return router.handle(text, spoken);
        })
        .then((outcome) => {
          const durationMs = Date.now() - started;
          if (!outcome.started) {
            log.request({ id, durationMs, ok: false, error: "busy", text });
            send(ws, errorFrame(id, "Busy: still answering the previous message."));
            return;
          }
          const r = outcome.value;
          log.request({ id, durationMs, ok: true, text });
          send(ws, replyFrame(id, r.text, r.sessionId, durationMs, r.target));
        })
        .catch((err: unknown) => {
          const durationMs = Date.now() - started;
          if (err instanceof StoppedError) {
            log.request({ id, durationMs, ok: false, error: "stopped", text });
            send(ws, replyFrame(id, "Stopped.", "", durationMs, router.current));
            return;
          }
          const message = err instanceof Error ? err.message : String(err);
          log.request({ id, durationMs, ok: false, error: message, text });
          send(ws, errorFrame(id, `Claude request failed: ${message}`));
        });
    });
  });

  // Drop connections that stop answering pings (phone lost signal, laptop slept).
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (alive.get(ws) === false) {
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      ws.ping();
    }
  }, HEARTBEAT_MS);

  // At boot, Tailscale may not have its IP yet. Retry the bind instead of exiting.
  let retryDelay = 2_000;
  let retryTimer: NodeJS.Timeout | undefined;
  const listen = () => http.listen(config.port, config.host);
  http.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRNOTAVAIL") {
      log.event(`${config.host} is not available yet (is Tailscale up?); retrying in ${retryDelay / 1000}s`);
      retryTimer = setTimeout(listen, retryDelay);
      retryDelay = Math.min(retryDelay * 2, 30_000);
      return;
    }
    log.event(`server error: ${err.code ?? ""} ${err.message}`);
    process.exit(1);
  });
  http.on("listening", () => {
    log.event(`listening on ws://${config.host}:${config.port} target=${router.current.display} denyDirs=${config.denyDirs.length}`);
  });
  listen();

  return {
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(heartbeat);
        if (retryTimer) clearTimeout(retryTimer);
        for (const ws of wss.clients) ws.close(1001, "Bridge shutting down");
        wss.close();
        http.close(() => resolve());
        setTimeout(resolve, 2_000).unref();
      }),
  };
}

function main(): void {
  let config: BridgeConfig;
  try {
    config = loadConfig();
  } catch (err) {
    const msg = err instanceof ConfigError ? err.message : `Could not load config: ${String(err)}`;
    console.error(msg);
    // Also record it in the log, since at boot there is no console to read.
    try {
      new Logger(path.join(appDataDir(), "logs"), false).event(`startup failed: ${msg}`);
    } catch {
      /* ignore */
    }
    process.exit(1);
  }

  const log = new Logger(config.logDir, config.logText);
  const server = startServer(config, log);

  const shutdown = (signal: string) => {
    log.event(`stopping (${signal})`);
    void server.close().then(() => process.exit(0));
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("uncaughtException", (err) => {
    log.event(`uncaught exception: ${err.stack ?? err.message}`);
    process.exit(1);
  });
  process.on("unhandledRejection", (err) => {
    log.event(`unhandled rejection: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
  });
}

main();
