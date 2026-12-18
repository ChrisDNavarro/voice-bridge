// "Waldo, ..." voice commands. A message is a command when its first word is
// the command word: "Waldo", or the original "Bridge", which still works (the
// recognizer may add punctuation, capitals, or a "hey" in front). Everything
// else is a question for the active target.

import { normalize } from "./names.js";

export type Command =
  | { kind: "switch"; name: string }
  | { kind: "list" }
  | { kind: "where" }
  | { kind: "rename"; label: string }
  | { kind: "catchup" }
  | { kind: "newSession"; project: string }
  | { kind: "newChat" }
  | { kind: "backToChat" }
  | { kind: "repeat" }
  | { kind: "stop" }
  | { kind: "help" }
  | { kind: "unknown"; text: string };

/** The command word, as spoken to Chris ("Say Waldo, list sessions"). */
export const WAKE_WORD = "Waldo";

/** Words the recognizer produces for "Waldo" (and the old "Bridge") at the start of a sentence. */
const WAKE = new Set(["waldo", "waldos", "bridge", "bridges", "bridget"]);
/** Two-word mishearings of "Waldo". */
const WAKE_PAIRS = new Set(["wall do", "wal do", "wall doe"]);

/** Returns the command, or null when the message is not a command. */
export function parseCommand(message: string): Command | null {
  let words = normalize(message).split(" ").filter(Boolean);
  if (words.length > 1 && (words[0] === "hey" || words[0] === "ok" || words[0] === "okay")) words = words.slice(1);
  let start: number;
  if (words.length > 0 && WAKE.has(words[0]!)) start = 1;
  else if (words.length > 1 && WAKE_PAIRS.has(`${words[0]} ${words[1]}`)) start = 2;
  else return null;
  const rest = words.slice(start).join(" ");

  const after = (...prefixes: string[]): string | null => {
    for (const p of prefixes) {
      if (rest === p) return "";
      if (rest.startsWith(p + " ")) return rest.slice(p.length + 1).trim();
    }
    return null;
  };

  if (rest === "") return { kind: "help" };
  if (/^(stop|cancel|quiet|shut up|be quiet)( (it|that|now|please))*$/.test(rest)) return { kind: "stop" };
  if (/^(repeat|say (that|it) again|again|what did you say)( (that|please))*$/.test(rest)) return { kind: "repeat" };
  if (/^(where am i|what (session|project) am i in|which session( is this)?|what am i talking to)$/.test(rest)) return { kind: "where" };
  if (/^((list|what are|show|read) (my |the )?(sessions|projects)|what sessions( do i have)?)$/.test(rest)) return { kind: "list" };
  if (/^(what happened( here)?|catch me up|whats been happening|what did i miss|recap|summarize( this( session)?)?)$/.test(rest)) {
    return { kind: "catchup" };
  }
  if (/^(new chat|start a new chat|fresh chat)$/.test(rest)) return { kind: "newChat" };
  if (/^((go )?back to( the)? chat|(switch|go) to( the)? chat|chat( mode)?)$/.test(rest)) return { kind: "backToChat" };
  if (/^(help|what can you do|commands)$/.test(rest)) return { kind: "help" };

  const label = after("name this session", "call this session", "rename this session to", "rename this session", "label this session");
  if (label !== null) return label ? { kind: "rename", label } : { kind: "unknown", text: rest };

  const project = after("new session in", "start a session in", "start a new session in", "new session for", "start a session for");
  if (project !== null) return project ? { kind: "newSession", project } : { kind: "unknown", text: rest };

  const name = after("switch to", "go to", "open", "change to", "move to", "take me to", "lets talk about", "talk to");
  if (name !== null) {
    const target = name.replace(/^(the )?/, "").replace(/ (session|project)$/, "").trim();
    if (!target) return { kind: "unknown", text: rest };
    if (/^(the )?chat$/.test(target)) return { kind: "backToChat" };
    return { kind: "switch", name: target };
  }

  return { kind: "unknown", text: rest };
}

export const HELP_TEXT =
  `Say ${WAKE_WORD}, then: switch to a project, list sessions, where am I, what happened here, ` +
  "name this session, new session in a project, back to chat, new chat, repeat, or stop.";
