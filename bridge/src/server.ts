// Voice Bridge M1: WebSocket server that forwards text to one Claude Code session.
//
// Auth: the client sends `Authorization: Bearer <token>` in the WebSocket
// handshake. Wrong or missing token -> HTTP 401 and the socket is closed
// before any WebSocket connection exists.

import { createServer, type IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, WebSocket, type RawData } from "ws";
import { isAuthorized } from "./auth.js";
import { SessionLock } from "./busy.js";
import { askClaude } from "./claude.js";
import path from "node:path";
import { appDataDir, ConfigError, loadConfig, type BridgeConfig } from "./config.js";
import { Logger } from "./log.js";
import { errorFrame, parseClientMessage, replyFrame } from "./protocol.js";

const MAX_FRAME_BYTES = 64 * 1024;
const HEARTBEAT_MS = 30_000;

function rejectUpgrade(socket: Duplex, status: number, reason: string): void {
  socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

function send(ws: WebSocket, frame: string): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(frame);
}

export function startServer(config: BridgeConfig, log: Logger): { close: () => Promise<void> } {
  const lock = new SessionLock();
  const alive = new WeakMap<WebSocket, boolean>();

  const http = createServer((_req, res) => {
    res.writeHead(426, { "Content-Type": "text/plain" });
    res.end("WebSocket only.\n");
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });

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
        log.request({ id, durationMs: 0, ok: false, error: "busy", text });
        send(ws, errorFrame(id, "Busy: the session is still answering a previous message. Try again when it replies."));
        return;
      }

      const started = Date.now();
      void lock
        .tryRun(() =>
          askClaude({
            sessionId: config.session.id,
            projectDir: config.session.projectDir,
            text,
            spoken,
            timeoutMs: config.requestTimeoutMs,
          }),
        )
        .then((outcome) => {
          const durationMs = Date.now() - started;
          if (!outcome.started) {
            log.request({ id, durationMs, ok: false, error: "busy", text });
            send(ws, errorFrame(id, "Busy: the session is still answering a previous message."));
            return;
          }
          const { text: reply, sessionId } = outcome.value;
          if (sessionId !== config.session.id) {
            log.event(`note: Claude reported session ${sessionId}, config has ${config.session.id}`);
          }
          log.request({ id, durationMs, ok: true, text });
          send(ws, replyFrame(id, reply, sessionId, durationMs));
        })
        .catch((err: unknown) => {
          const durationMs = Date.now() - started;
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
    log.event(`listening on ws://${config.host}:${config.port} session=${config.session.id}`);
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
