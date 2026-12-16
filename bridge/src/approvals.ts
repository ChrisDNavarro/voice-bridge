// Spoken approvals (M4): one pending question at a time, answered by an
// ordinary `ask` ("approve", "deny", "approve all"). Silence counts as deny.

import { randomUUID } from "node:crypto";
import { parseAnswer } from "./guard.js";

export const APPROVAL_TIMEOUT_MS = 60_000;

export type Decision = "allow" | "deny" | "timeout" | "stopped";

export interface ApprovalRequest {
  approvalId: string;
  text: string;
  timeoutMs: number;
}

interface Waiting extends ApprovalRequest {
  resolve: (d: Decision) => void;
  timer: NodeJS.Timeout;
  signal?: AbortSignal;
  onAbort?: () => void;
}

export interface DeskEvents {
  /** A question is ready to be spoken (sent as an `approval` frame). */
  onRequest(req: ApprovalRequest): void;
  /** For the log: what happened to each question. */
  onDecision(req: ApprovalRequest, decision: Decision): void;
}

/** Approvals for one Claude run: questions are asked in order; "approve all" covers the rest of the run. */
export class ApprovalRun {
  approveAll = false;
  constructor(
    private readonly desk: ApprovalDesk,
    readonly signal?: AbortSignal,
  ) {}

  async ask(text: string): Promise<Decision> {
    if (this.approveAll) return "allow";
    return this.desk.request(text, this);
  }
}

export class ApprovalDesk {
  private current: (Waiting & { run: ApprovalRun }) | undefined;
  private readonly queue: { text: string; run: ApprovalRun; resolve: (d: Decision) => void }[] = [];

  constructor(
    private readonly events: DeskEvents,
    private readonly timeoutMs = APPROVAL_TIMEOUT_MS,
  ) {}

  /** The question being asked right now, if any. */
  get pending(): ApprovalRequest | undefined {
    return this.current && { approvalId: this.current.approvalId, text: this.current.text, timeoutMs: this.current.timeoutMs };
  }

  run(signal?: AbortSignal): ApprovalRun {
    return new ApprovalRun(this, signal);
  }

  request(text: string, run: ApprovalRun): Promise<Decision> {
    if (run.signal?.aborted) return Promise.resolve("stopped");
    return new Promise<Decision>((resolve) => {
      this.queue.push({ text, run, resolve });
      this.next();
    });
  }

  private next(): void {
    if (this.current) return;
    const item = this.queue.shift();
    if (!item) return;
    if (item.run.signal?.aborted) {
      item.resolve("stopped");
      this.next();
      return;
    }
    if (item.run.approveAll) {
      item.resolve("allow");
      this.next();
      return;
    }
    const req: ApprovalRequest = { approvalId: randomUUID(), text: item.text, timeoutMs: this.timeoutMs };
    const waiting = {
      ...req,
      run: item.run,
      resolve: item.resolve,
      signal: item.run.signal,
      timer: setTimeout(() => this.finish("timeout"), this.timeoutMs),
    } as Waiting & { run: ApprovalRun };
    if (waiting.signal) {
      waiting.onAbort = () => this.finish("stopped");
      waiting.signal.addEventListener("abort", waiting.onAbort, { once: true });
    }
    this.current = waiting;
    this.events.onRequest(req);
  }

  private finish(decision: Decision): void {
    const w = this.current;
    if (!w) return;
    this.current = undefined;
    clearTimeout(w.timer);
    if (w.onAbort) w.signal?.removeEventListener("abort", w.onAbort);
    this.events.onDecision(w, decision);
    w.resolve(decision);
    this.next();
  }

  /**
   * Treats [text] as the answer to the pending question. Returns what to say
   * back, or undefined when nothing is pending.
   */
  answer(text: string): string | undefined {
    const w = this.current;
    if (!w) return undefined;
    const a = parseAnswer(text);
    if (a === null) return `Say approve or deny. ${w.text}`;
    if (a === "deny") {
      this.finish("deny");
      return "Denied.";
    }
    if (a === "approveAll") w.run.approveAll = true;
    this.finish("allow");
    return a === "approveAll" ? "Approved, and I won't ask again for the rest of this request." : "Approved.";
  }
}
