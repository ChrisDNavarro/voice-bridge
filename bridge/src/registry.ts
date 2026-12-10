// The session registry: every Claude Code session on this PC, grouped by
// project, with speakable names. Built from listSessions() (all projects),
// minus deny-listed folders (CLAUDE.md hard rule 1) and ignored folders
// (temp dirs, the bridge's own chat folder).

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { labelFromTitle, normalize, projectNameFromDir } from "./names.js";

/** The fields we use from the SDK's SDKSessionInfo. */
export interface SessionInfoLike {
  sessionId: string;
  summary?: string;
  lastModified: number;
  customTitle?: string;
  firstPrompt?: string;
  cwd?: string;
}

/** Optional %APPDATA%\voice-bridge\sessions.json. */
export interface Overrides {
  /** Keyed by spoken project name or folder path. */
  projects?: Record<string, { name?: string; aliases?: string[] }>;
  /** Keyed by session ID. */
  sessions?: Record<string, { label?: string; aliases?: string[]; hidden?: boolean; pinned?: boolean }>;
}

export interface SessionEntry {
  id: string;
  projectDir: string;
  project: string;
  label: string;
  title: string;
  lastModified: number;
  aliases: string[];
  pinned: boolean;
}

export interface Project {
  name: string;
  dir: string;
  aliases: string[];
  /** Newest first. */
  sessions: SessionEntry[];
  lastModified: number;
}

export interface Registry {
  /** Most recently active first. */
  projects: Project[];
  sessions: SessionEntry[];
  byId(id: string): SessionEntry | undefined;
  projectOf(entry: SessionEntry): Project | undefined;
}

export interface RegistryOptions {
  /** Never list, match, speak, or resume sessions under these folders. */
  denyDirs: string[];
  /** Also skipped (temp folders, the chat folder). */
  ignoreDirs: string[];
  overrides?: Overrides;
}

export { isUnderDir as isUnder } from "./config.js";
import { isUnderDir as isUnder } from "./config.js";

const key = (dir: string) => path.resolve(dir).toLowerCase();

export function sessionTitle(s: SessionInfoLike): string {
  return (s.customTitle || s.summary || s.firstPrompt || "untitled").trim();
}

export function buildRegistry(infos: SessionInfoLike[], opts: RegistryOptions): Registry {
  const ov = opts.overrides ?? {};
  const blocked = [...opts.denyDirs, ...opts.ignoreDirs];

  const groups = new Map<string, { dir: string; infos: SessionInfoLike[] }>();
  for (const s of infos) {
    if (!s.cwd || !s.sessionId) continue;
    if (blocked.some((root) => isUnder(s.cwd!, root))) continue;
    if (ov.sessions?.[s.sessionId]?.hidden) continue;
    const k = key(s.cwd);
    const g = groups.get(k) ?? { dir: path.resolve(s.cwd), infos: [] };
    g.infos.push(s);
    groups.set(k, g);
  }

  // Spoken project names; two folders with the same name get their parent folder's name in front.
  const baseNames = new Map<string, number>();
  for (const g of groups.values()) {
    const n = projectNameFromDir(g.dir);
    baseNames.set(n, (baseNames.get(n) ?? 0) + 1);
  }

  const projects: Project[] = [];
  for (const g of groups.values()) {
    let name = projectNameFromDir(g.dir);
    if ((baseNames.get(name) ?? 0) > 1) name = `${projectNameFromDir(path.dirname(g.dir))} ${name}`;
    const po = ov.projects?.[name] ?? ov.projects?.[g.dir] ??
      Object.entries(ov.projects ?? {}).find(([k]) => path.isAbsolute(k) && key(k) === key(g.dir))?.[1];
    if (po?.name) name = normalize(po.name);
    const aliases = (po?.aliases ?? []).map(normalize).filter(Boolean);

    const sorted = [...g.infos].sort((a, b) => b.lastModified - a.lastModified);
    const used = new Set<string>();
    const sessions: SessionEntry[] = sorted.map((s) => {
      const so = ov.sessions?.[s.sessionId];
      const title = sessionTitle(s);
      // A short custom title was chosen on purpose ("name this session ..."): keep it as is.
      const custom = normalize(s.customTitle ?? "");
      const chosen = so?.label ? normalize(so.label) : custom && custom.split(" ").length <= 4 ? custom : "";
      let label = chosen || labelFromTitle(title);
      if (used.has(label)) {
        const longer = labelFromTitle(title, 5);
        label = !used.has(longer) ? longer : `older ${label}`;
        let n = 2;
        while (used.has(label)) label = `older ${labelFromTitle(title)} ${n++}`;
      }
      used.add(label);
      return {
        id: s.sessionId,
        projectDir: g.dir,
        project: name,
        label,
        title,
        lastModified: s.lastModified,
        aliases: (so?.aliases ?? []).map(normalize).filter(Boolean),
        pinned: so?.pinned ?? false,
      };
    });
    projects.push({ name, dir: g.dir, aliases, sessions, lastModified: sorted[0]?.lastModified ?? 0 });
  }

  projects.sort((a, b) => b.lastModified - a.lastModified);
  const sessions = projects.flatMap((p) => p.sessions);
  const ids = new Map(sessions.map((s) => [s.id, s]));
  const byDir = new Map(projects.map((p) => [key(p.dir), p]));
  return {
    projects,
    sessions,
    byId: (id) => ids.get(id),
    projectOf: (e) => byDir.get(key(e.projectDir)),
  };
}

/** Sessions to offer when switching to a project: recent ones (plus pinned), newest first. */
export function recentSessions(project: Project, now: number, windowMs = 12 * 3600_000, max = 3): SessionEntry[] {
  const recent = project.sessions.filter((s) => s.pinned || now - s.lastModified <= windowMs);
  const list = recent.length > 0 ? recent : project.sessions.slice(0, 1);
  return list.slice(0, max);
}

export function loadOverrides(file: string): Overrides {
  if (!existsSync(file)) return {};
  try {
    const raw = JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, "")) as unknown;
    return typeof raw === "object" && raw !== null ? (raw as Overrides) : {};
  } catch {
    return {};
  }
}

/** Caches the registry briefly so a burst of commands doesn't rescan every session file. */
export class SessionRegistry {
  private cached: { at: number; reg: Registry } | undefined;

  constructor(
    private readonly list: () => Promise<SessionInfoLike[]>,
    private readonly options: () => RegistryOptions,
    private readonly ttlMs = 15_000,
    private readonly clock: () => number = Date.now,
  ) {}

  async get(force = false): Promise<Registry> {
    const now = this.clock();
    if (!force && this.cached && now - this.cached.at < this.ttlMs) return this.cached.reg;
    const reg = buildRegistry(await this.list(), this.options());
    this.cached = { at: now, reg };
    return reg;
  }

  invalidate(): void {
    this.cached = undefined;
  }
}
