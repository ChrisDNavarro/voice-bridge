// One line per request to a log file outside the repo.
// Never logs the token. Message text only when config.logText is true.

import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";

export interface RequestLogEntry {
  id: string | null;
  durationMs: number;
  ok: boolean;
  error?: string;
  text?: string;
}

/** Keeps each entry on one line and bounded in size. */
export function oneLine(s: string, max = 300): string {
  const flat = s.replace(/[\r\n\t]+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}...` : flat;
}

export class Logger {
  readonly file: string;

  constructor(dir: string, private readonly includeText: boolean) {
    mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, "bridge.log");
  }

  private write(line: string): void {
    const full = `${new Date().toISOString()} ${line}\n`;
    try {
      appendFileSync(this.file, full, "utf8");
    } catch (err) {
      console.error(`Could not write log: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (process.stdout.isTTY) process.stdout.write(full);
  }

  request(e: RequestLogEntry): void {
    const parts = [
      "request",
      `id=${JSON.stringify(e.id === null ? null : oneLine(e.id, 128))}`,
      `durationMs=${e.durationMs}`,
      e.ok ? "result=ok" : "result=error",
    ];
    if (e.error) parts.push(`error=${JSON.stringify(oneLine(e.error))}`);
    if (this.includeText && e.text !== undefined) parts.push(`text=${JSON.stringify(oneLine(e.text, 2000))}`);
    this.write(parts.join(" "));
  }

  event(message: string): void {
    this.write(`event ${oneLine(message, 1000)}`);
  }
}
