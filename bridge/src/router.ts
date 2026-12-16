// Routes each message: "Bridge, ..." commands, answers to a pending question
// ("which one?"), or a question for the active target (general chat, a
// Claude Code session, or a new session about to start).
//
// Live-session policy (from the M3 experiment, docs/DESIGN.md): never resume
// a session that is open in a terminal; offer to branch it (fork) or to give
// a read-only recap. The check runs before every turn, not just on switch.

import { HELP_TEXT, parseCommand, type Command } from "./commands.js";
import type { RunOptions, RunResult } from "./claude.js";
import { StoppedError } from "./claude.js";
import { bestMatch, labelFromTitle, normalize, parseOrdinal, projectNameFromDir, similarity, spokenAnd, spokenList } from "./names.js";
import { isUnder, recentSessions, type Project, type Registry, type SessionEntry } from "./registry.js";
import { buildPrompt } from "./spoken.js";

export type Target =
  | { kind: "chat" }
  | { kind: "session"; id: string; projectDir: string; project: string; label: string }
  | { kind: "newSession"; projectDir: string; project: string };

export interface TargetView {
  kind: Target["kind"];
  display: string;
}

export interface PersistedState {
  target: Target;
  chatSessionId?: string;
}

export interface Transcript {
  role: "user" | "assistant";
  text: string;
}

export interface RouterDeps {
  registry: { get(force?: boolean): Promise<Registry>; invalidate(): void };
  live: { check(id: string, lastModified: number): "open" | "recent" | "idle"; noteBridgeWrite(id: string): void };
  /** Fresh lastModified for one session (the registry may be a few seconds old). */
  lastModified(id: string, dir: string): Promise<number | undefined>;
  run(opts: RunOptions): Promise<RunResult>;
  readMessages(id: string, dir: string): Promise<Transcript[]>;
  rename(id: string, title: string, dir: string): Promise<void>;
  fork(id: string, dir: string): Promise<string>;
  saveState(state: PersistedState): void;
  denyDirs: string[];
  chatDir: string;
  timeoutMs: number;
  now(): number;
}

export interface RouterReply {
  text: string;
  target: TargetView;
  /** The session the reply came from, or "" for commands and chat setup. */
  sessionId: string;
}

interface Option {
  display: string;
  entry: SessionEntry;
}

type Pending =
  | { kind: "choose"; options: Option[]; question: string }
  | { kind: "live"; entry: SessionEntry; question?: string };

const CHAT_TOOLS = ["WebSearch"];
const SWITCH_THRESHOLD = 0.8;
const ANSWER_THRESHOLD = 0.6;

export function viewOf(t: Target): TargetView {
  switch (t.kind) {
    case "chat":
      return { kind: "chat", display: "Chat" };
    case "session":
      return { kind: "session", display: `${t.project} · ${t.label}` };
    case "newSession":
      return { kind: "newSession", display: `${t.project} · new session` };
  }
}

function spokenTarget(t: Target): string {
  switch (t.kind) {
    case "chat":
      return "chat";
    case "session":
      return `${t.project}, ${t.label}`;
    case "newSession":
      return `a new ${t.project} session`;
  }
}

/** A session's spoken names for [query]: label, aliases, and the label's first words ("menus" for "menus options"). */
function labelNames(s: SessionEntry, query: string): string[] {
  const n = normalize(query).split(" ").filter(Boolean).length;
  const prefix = s.label.split(" ").slice(0, Math.max(1, n)).join(" ");
  return [s.label, prefix, ...s.aliases];
}

function sessionTarget(e: SessionEntry): Target {
  return { kind: "session", id: e.id, projectDir: e.projectDir, project: e.project, label: e.label };
}

export class Router {
  private target: Target;
  private chatSessionId: string | undefined;
  private pending: Pending | undefined;
  private lastReply: string | undefined;
  private running: AbortController | undefined;

  constructor(
    private readonly deps: RouterDeps,
    initial: PersistedState,
  ) {
    this.target = initial.target;
    this.chatSessionId = initial.chatSessionId;
  }

  get current(): TargetView {
    return viewOf(this.target);
  }

  /** "Bridge, stop": abort the running Claude call. Safe to call while busy. */
  stop(): boolean {
    if (!this.running) return false;
    this.running.abort();
    return true;
  }

  async handle(text: string, spoken: boolean): Promise<RouterReply> {
    const reply = await this.route(text, spoken);
    if (reply.text) this.lastReply = reply.text;
    return reply;
  }

  // --- routing ---------------------------------------------------------------

  private async route(text: string, spoken: boolean): Promise<RouterReply> {
    const cmd = parseCommand(text);
    if (cmd) {
      if (cmd.kind !== "repeat") this.pending = undefined;
      return this.command(cmd);
    }
    if (this.pending) {
      const answered = await this.answer(text, spoken);
      if (answered) return answered;
    }
    return this.ask(text, spoken);
  }

  private say(text: string, sessionId = ""): RouterReply {
    return { text, target: this.current, sessionId };
  }

  private setTarget(t: Target): void {
    this.target = t;
    this.deps.saveState({ target: t, chatSessionId: this.chatSessionId });
  }

  private denied(dir: string): boolean {
    return this.deps.denyDirs.some((root) => isUnder(dir, root));
  }

  // --- commands --------------------------------------------------------------

  private async command(cmd: Command): Promise<RouterReply> {
    switch (cmd.kind) {
      case "stop":
        return this.say(this.stop() ? "Stopped." : "Nothing to stop.");
      case "repeat":
        return this.say(this.lastReply ?? "There's nothing to repeat yet.");
      case "help":
        return this.say(HELP_TEXT);
      case "unknown":
        return this.say(`I didn't catch that command. ${HELP_TEXT}`);
      case "where":
        await this.refreshLabel();
        return this.say(
          this.target.kind === "newSession"
            ? `Your next question starts a new session in ${this.target.project}.`
            : `You're in ${spokenTarget(this.target)}.`,
        );
      case "backToChat":
        this.setTarget({ kind: "chat" });
        return this.say(this.chatSessionId ? "Back in chat." : "In chat.");
      case "newChat":
        this.chatSessionId = undefined;
        this.setTarget({ kind: "chat" });
        return this.say("New chat started.");
      case "list":
        return this.list();
      case "switch":
        return this.switchTo(cmd.name);
      case "newSession":
        return this.newSession(cmd.project);
      case "rename":
        return this.rename(cmd.label);
      case "catchup":
        return this.catchUp();
    }
  }

  private async list(): Promise<RouterReply> {
    const reg = await this.deps.registry.get(true);
    const now = this.deps.now();
    const top = reg.projects.slice(0, 5).map((p) => {
      const n = recentSessions(p, now).length;
      return n > 1 ? `${p.name}, with ${n} recent sessions` : p.name;
    });
    if (top.length === 0) return this.say("I don't see any Claude Code sessions yet. You can still use chat.");
    const extra = reg.projects.length - top.length;
    if (extra > 0) top.push(`${extra} more ${extra === 1 ? "project" : "projects"}`);
    return this.say(`You have ${spokenAnd(top)}, plus chat.`);
  }

  private async findProject(name: string, reg: Registry): Promise<{ project: Project; rest: string } | { ambiguous: Project[] } | undefined> {
    const words = normalize(name).split(" ").filter(Boolean);
    let best: { project: Project; rest: string; score: number }[] = [];
    for (const p of reg.projects) {
      for (const pname of [p.name, ...p.aliases]) {
        const n = pname.split(" ").length;
        for (const len of new Set([n - 1, n, n + 1, words.length])) {
          if (len < 1 || len > words.length) continue;
          const score = similarity(words.slice(0, len).join(" "), pname);
          best.push({ project: p, rest: words.slice(len).join(" "), score });
        }
      }
    }
    best = best.filter((b) => b.score >= SWITCH_THRESHOLD).sort((a, b) => b.score - a.score || a.rest.length - b.rest.length);
    const top = best[0];
    if (!top) return undefined;
    // Rivals are equally good matches that use as many of the spoken words
    // ("master a challenge" beats "master" + leftover "a challenge").
    const rivals = [...new Set(best.filter((b) => top.score - b.score < 0.05 && b.rest.length <= top.rest.length).map((b) => b.project))];
    if (rivals.length > 1) return { ambiguous: rivals };
    return { project: top.project, rest: top.rest };
  }

  private async switchTo(name: string): Promise<RouterReply> {
    const reg = await this.deps.registry.get(true);

    // "byte battle physics" or an alias, matched as a whole.
    const whole = bestMatch(name, reg.sessions, (s) => [`${s.project} ${s.label}`, ...s.aliases, ...s.aliases.map((a) => `${s.project} ${a}`)], SWITCH_THRESHOLD);
    if (whole.kind === "match") return this.enter(whole.item);

    // A label in the current project: "switch to menus".
    if (this.target.kind === "session") {
      const here = reg.projectOf(reg.byId(this.target.id) ?? ({ projectDir: this.target.projectDir } as SessionEntry));
      if (here) {
        const local = bestMatch(name, here.sessions, (s) => labelNames(s, name), SWITCH_THRESHOLD);
        if (local.kind === "match") return this.enter(local.item);
      }
    }

    const found = await this.findProject(name, reg);
    if (!found) return this.say(`I couldn't find ${name}. Say Bridge, list sessions to hear what's there.`);
    if ("ambiguous" in found) {
      const options = found.ambiguous.slice(0, 3).map((p) => ({ display: p.name, entry: p.sessions[0]! }));
      return this.ask_which(options, `Did you mean ${spokenList(options.map((o) => o.display))}?`);
    }

    const { project, rest } = found;
    if (rest) {
      const m = bestMatch(rest, project.sessions, (s) => labelNames(s, rest), SWITCH_THRESHOLD);
      if (m.kind === "match") return this.enter(m.item);
      if (m.kind === "ambiguous") {
        const options = m.options.slice(0, 3).map((o) => ({ display: o.item.label, entry: o.item }));
        return this.ask_which(options, `In ${project.name}, did you mean ${spokenList(options.map((o) => o.display))}?`);
      }
    }

    const recent = recentSessions(project, this.deps.now());
    if (recent.length === 1) return this.enter(recent[0]!);
    const options = recent.map((s) => ({ display: s.label, entry: s }));
    const count = ["", "one", "two", "three"][options.length] ?? String(options.length);
    return this.ask_which(options, `${project.name} has ${count} recent sessions: ${spokenList(options.map((o) => o.display))}. Which one?`);
  }

  private ask_which(options: Option[], question: string): RouterReply {
    this.pending = { kind: "choose", options, question };
    return this.say(question);
  }

  /** Switch to a session, unless it's open elsewhere (then offer branch / recap). */
  private async enter(entry: SessionEntry, question?: string): Promise<RouterReply> {
    if (this.denied(entry.projectDir)) return this.say("That session isn't available.");
    const status = this.deps.live.check(entry.id, (await this.deps.lastModified(entry.id, entry.projectDir)) ?? entry.lastModified);
    if (status !== "idle") {
      this.pending = { kind: "live", entry, question };
      const where = status === "open" ? "is open at your PC" : "was just changed at your PC";
      return this.say(
        `${entry.project}, ${entry.label} ${where}, so I won't add to it. ` +
          `Say branch it to continue in a copy, or catch me up for a summary.`,
      );
    }
    this.setTarget(sessionTarget(entry));
    const moved = `Now in ${entry.project}, ${entry.label}.`;
    if (question) {
      const r = await this.askSession(entry.id, entry.projectDir, question, true);
      return { ...r, text: `${moved} ${r.text}` };
    }
    return this.say(moved);
  }

  private async newSession(name: string): Promise<RouterReply> {
    const reg = await this.deps.registry.get(true);
    const found = await this.findProject(name, reg);
    if (!found) return this.say(`I couldn't find a project called ${name}.`);
    if ("ambiguous" in found) return this.say(`Did you mean ${spokenList(found.ambiguous.slice(0, 3).map((p) => p.name))}? Say it again with the full name.`);
    if (this.denied(found.project.dir)) return this.say("That project isn't available.");
    this.setTarget({ kind: "newSession", projectDir: found.project.dir, project: found.project.name });
    return this.say(`Okay. Your next question starts a new session in ${found.project.name}.`);
  }

  private async rename(label: string): Promise<RouterReply> {
    if (this.target.kind !== "session") return this.say("Switch to a session first, then name it.");
    const clean = normalize(label);
    if (!clean) return this.say("What should I call it?");
    await this.deps.rename(this.target.id, clean, this.target.projectDir);
    this.deps.registry.invalidate();
    this.setTarget({ ...this.target, label: clean });
    return this.say(`Named this session ${clean}.`);
  }

  private async catchUp(entry?: SessionEntry): Promise<RouterReply> {
    const id = entry?.id ?? (this.target.kind === "session" ? this.target.id : this.target.kind === "chat" ? this.chatSessionId : undefined);
    const dir = entry?.projectDir ?? (this.target.kind === "session" ? this.target.projectDir : this.deps.chatDir);
    if (!id) return this.say("There's nothing here yet.");
    const messages = (await this.deps.readMessages(id, dir)).filter((m) => m.text.trim()).slice(-16);
    if (messages.length === 0) return this.say("There's nothing here yet.");
    let transcript = messages.map((m) => `${m.role === "user" ? "Chris" : "Claude"}: ${m.text.trim()}`).join("\n\n");
    if (transcript.length > 8000) transcript = transcript.slice(-8000);
    const r = await this.guarded({
        prompt:
          "Here are the latest messages of one of Chris's Claude Code sessions. In two or three short spoken sentences, " +
          "say what was being worked on and where it stands. No markdown, no file paths, no code.\n\n" +
          transcript,
        cwd: this.deps.chatDir,
        tools: [],
        persist: false,
        timeoutMs: this.deps.timeoutMs,
    });
    return this.say(r.text);
  }

  // --- answers to a pending question -----------------------------------------

  private async answer(text: string, spoken: boolean): Promise<RouterReply | undefined> {
    const p = this.pending!;
    const words = normalize(text).split(" ").filter(Boolean);
    if (/^(cancel|never ?mind|no|nope|forget it)( thanks| thank you)?$/.test(words.join(" "))) {
      this.pending = undefined;
      return this.say(`Okay. Still in ${spokenTarget(this.target)}.`);
    }

    if (p.kind === "choose") {
      const pos = parseOrdinal(text, p.options.length);
      const pick =
        pos !== null
          ? p.options[pos - 1]
          : (() => {
              const m = bestMatch(text, p.options, (o) => [o.display, ...labelNames(o.entry, text)], ANSWER_THRESHOLD);
              return m.kind === "match" ? m.item : undefined;
            })();
      if (pick) {
        this.pending = undefined;
        return this.enter(pick.entry);
      }
      if (words.length <= 4) return this.say(`Sorry, which one? ${spokenList(p.options.map((o, i) => `${i + 1}, ${o.display}`))}.`);
      this.pending = undefined; // a long reply is a new question, not an answer
      return undefined;
    }

    // p.kind === "live"
    const said = words.join(" ");
    if (/\b(branch|fork|copy|yes|sure|do it)\b/.test(said)) {
      this.pending = undefined;
      return this.branch(p.entry, p.question, spoken);
    }
    if (/\b(catch|summary|summarize|recap|what happened)\b/.test(said)) {
      this.pending = undefined;
      return this.catchUp(p.entry);
    }
    if (words.length <= 4) return this.say("Say branch it, catch me up, or cancel.");
    this.pending = undefined;
    return undefined;
  }

  private async branch(entry: SessionEntry, question: string | undefined, spoken: boolean): Promise<RouterReply> {
    const forkId = await this.deps.fork(entry.id, entry.projectDir);
    const label = `voice ${entry.label}`;
    await this.deps.rename(forkId, label, entry.projectDir);
    this.deps.live.noteBridgeWrite(forkId);
    this.deps.registry.invalidate();
    this.setTarget({ kind: "session", id: forkId, projectDir: entry.projectDir, project: entry.project, label });
    const moved = `Branched. Now in ${entry.project}, ${label}. Your PC session is untouched.`;
    if (!question) return this.say(moved);
    const r = await this.askSession(forkId, entry.projectDir, question, spoken);
    return { ...r, text: `${moved} ${r.text}` };
  }

  // --- questions ---------------------------------------------------------------

  private async ask(text: string, spoken: boolean): Promise<RouterReply> {
    const prompt = buildPrompt(text, spoken);
    const t = this.target;

    if (t.kind === "chat") {
      const r = await this.guarded({ prompt, cwd: this.deps.chatDir, resume: this.chatSessionId, tools: CHAT_TOOLS, timeoutMs: this.deps.timeoutMs });
      this.chatSessionId = r.sessionId;
      this.deps.saveState({ target: this.target, chatSessionId: this.chatSessionId });
      return this.say(r.text, r.sessionId);
    }

    if (this.denied(t.projectDir)) return this.say("That project isn't available.");

    if (t.kind === "newSession") {
      const r = await this.guarded({ prompt, cwd: t.projectDir, timeoutMs: this.deps.timeoutMs, canAct: true });
      const label = labelFromTitle(text);
      await this.deps.rename(r.sessionId, `voice ${label}`, t.projectDir).catch(() => undefined);
      this.deps.live.noteBridgeWrite(r.sessionId);
      this.deps.registry.invalidate();
      this.setTarget({ kind: "session", id: r.sessionId, projectDir: t.projectDir, project: t.project, label: `voice ${label}` });
      return this.say(r.text, r.sessionId);
    }

    // Existing session: re-check that it isn't open at the PC before every turn.
    const lm = await this.deps.lastModified(t.id, t.projectDir);
    const status = this.deps.live.check(t.id, lm ?? 0);
    if (status !== "idle") {
      const reg = await this.deps.registry.get();
      const entry: SessionEntry = reg.byId(t.id) ?? {
        id: t.id, projectDir: t.projectDir, project: t.project, label: t.label, title: t.label,
        lastModified: lm ?? 0, aliases: [], pinned: false,
      };
      this.pending = { kind: "live", entry, question: text };
      return this.say(
        `${t.project}, ${t.label} ${status === "open" ? "is now open at your PC" : "was just changed at your PC"}, so I didn't send that. ` +
          `Say branch it to ask in a copy, or catch me up for a summary.`,
      );
    }
    return this.askSession(t.id, t.projectDir, text, spoken);
  }

  private async askSession(id: string, dir: string, text: string, spoken: boolean): Promise<RouterReply> {
    try {
      const r = await this.guarded({ prompt: buildPrompt(text, spoken), cwd: dir, resume: id, timeoutMs: this.deps.timeoutMs, canAct: true });
      return this.say(r.text, r.sessionId);
    } finally {
      this.deps.live.noteBridgeWrite(id);
    }
  }

  /** Run Claude so that "Bridge, stop" can abort it. */
  private async guarded(opts: RunOptions): Promise<RunResult> {
    const controller = new AbortController();
    this.running = controller;
    try {
      return await new Promise<RunResult>((resolve, reject) => {
        controller.signal.addEventListener("abort", () => reject(new StoppedError()), { once: true });
        this.deps.run({ ...opts, signal: controller.signal }).then(resolve, reject);
      });
    } finally {
      if (this.running === controller) this.running = undefined;
    }
  }

  private async refreshLabel(): Promise<void> {
    if (this.target.kind !== "session") return;
    const entry = (await this.deps.registry.get()).byId(this.target.id);
    if (entry && entry.label !== this.target.label) this.setTarget(sessionTarget(entry));
  }
}

/** Initial state: saved state, else the configured session, else chat. */
export function initialState(saved: PersistedState | undefined, configured: { id: string; projectDir: string } | undefined): PersistedState {
  if (saved) return saved;
  if (configured) {
    return {
      target: { kind: "session", id: configured.id, projectDir: configured.projectDir, project: projectNameFromDir(configured.projectDir), label: "configured session" },
    };
  }
  return { target: { kind: "chat" } };
}
