// Spoken names: normalization, project names from folders, short session
// labels from titles, and fuzzy matching tolerant of speech-recognition slips.

import path from "node:path";

/** Lowercase, letters/digits/spaces only, single spaces. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** "byte-battle" / "ByteBattle" / "byte_battle" -> "byte battle". */
export function projectNameFromDir(dir: string): string {
  const base = path.basename(path.resolve(dir));
  const spaced = base.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  return normalize(spaced) || "project";
}

const STOPWORDS = new Set(
  (
    "a an the and or but if then so to of in on at by for with from into about as is are was were be been being " +
    "i me my we our you your it its this that these those there here what which who how why when where " +
    "can could would should will shall do does did done have has had please help need want lets let make " +
    "get got go going just also some any all more most very really new add fix update change look check " +
    "using use used up out over under again still not no yes ok okay hey hi hello claude session"
  ).split(" "),
);

/** A few key words from a session title, e.g. "Fix the physics jitter in level 2" -> "physics jitter level". */
export function labelFromTitle(title: string, maxWords = 3): string {
  const words = normalize(title).split(" ").filter(Boolean);
  // Skip filler, bare numbers, and hash-like words ("85509d7") that don't speak well.
  const hashLike = (w: string) => w.length >= 6 && /\d/.test(w) && /[a-z]/.test(w);
  const key = words.filter((w) => !STOPWORDS.has(w) && !/^\d+$/.test(w) && !hashLike(w) && w.length > 1);
  const chosen = (key.length > 0 ? key : words).slice(0, maxWords);
  return chosen.join(" ") || "untitled";
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length]!;
}

/** 0..1, where 1 is identical. Compares normalized text, ignoring spaces between words. */
export function similarity(a: string, b: string): number {
  const x = normalize(a).replace(/ /g, "");
  const y = normalize(b).replace(/ /g, "");
  if (!x.length && !y.length) return 1;
  return 1 - levenshtein(x, y) / Math.max(x.length, y.length);
}

export interface Scored<T> {
  item: T;
  score: number;
}

export const MATCH_THRESHOLD = 0.75;
export const AMBIGUITY_MARGIN = 0.08;

export type MatchResult<T> =
  | { kind: "match"; item: T; score: number }
  | { kind: "ambiguous"; options: Scored<T>[] }
  | { kind: "none" };

/**
 * Best match of [query] among [items], each with one or more spoken names.
 * Returns ambiguous when the runner-up is within AMBIGUITY_MARGIN of the best
 * (and is a different item), and none below MATCH_THRESHOLD. Never guesses.
 */
export function bestMatch<T>(query: string, items: T[], names: (item: T) => string[], threshold = MATCH_THRESHOLD): MatchResult<T> {
  const scored = items
    .map((item) => ({ item, score: Math.max(0, ...names(item).map((n) => similarity(query, n))) }))
    .sort((p, q) => q.score - p.score);
  const top = scored[0];
  if (!top || top.score < threshold) return { kind: "none" };
  const close = scored.filter((s) => s.score >= threshold && top.score - s.score < AMBIGUITY_MARGIN);
  if (close.length > 1) return { kind: "ambiguous", options: close };
  return { kind: "match", item: top.item, score: top.score };
}

const ORDINALS: Record<string, number> = {
  first: 1, one: 1, "1": 1, "1st": 1, won: 1,
  second: 2, two: 2, "2": 2, "2nd": 2, to: 2, too: 2,
  third: 3, three: 3, "3": 3, "3rd": 3, tree: 3,
  fourth: 4, four: 4, "4": 4, "4th": 4, for: 4,
  fifth: 5, five: 5, "5": 5, "5th": 5,
  last: -1,
};

/** "the second one" -> 2, "number three" -> 3, "last" -> count. Null when the answer isn't a position. */
export function parseOrdinal(answer: string, count: number): number | null {
  const all = normalize(answer).split(" ").filter(Boolean);
  // "the second one", "number two": drop filler, but a bare "one" means 1.
  const filler = new Set(["the", "number", "option", "please", "one"]);
  const words = all.length === 1 ? all : all.filter((w) => !filler.has(w));
  if (words.length === 0 || words.length > 2) return null;
  for (const w of words) {
    const n = ORDINALS[w];
    if (n === undefined) continue;
    const pos = n === -1 ? count : n;
    return pos >= 1 && pos <= count ? pos : null;
  }
  return null;
}

/** "a, b, or c" for speech. */
export function spokenList(items: string[]): string {
  if (items.length <= 1) return items.join("");
  if (items.length === 2) return `${items[0]} or ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, or ${items[items.length - 1]}`;
}

/** "a, b, and c" for speech. */
export function spokenAnd(items: string[]): string {
  if (items.length <= 1) return items.join("");
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}
