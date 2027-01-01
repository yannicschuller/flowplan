// The destinations of "Verschieben" (#929, components/move-target-picker.tsx):
// spaces, sub-spaces, pages, databases and records as one indented list,
// found by typing, with the destinations used last at the top. Pure and
// client-safe – no database, React or Node APIs (localStorage is passed in).

import { foldOption } from "./option-search";
import { shownPageIcon } from "./page-link-icons";
import { rootSpaces } from "./subspace-tree";

// "journal": today's day of a journal (#1037, My tasks' "Heute (Journal)").
export type MoveTargetKind = "space" | "page" | "database" | "record" | "journal" | "folder";

export type MoveTarget = {
  // What is chosen: "space:<id>" (its top level), "page:<id>" (a page or a
  // database) or "record:<database>:<row>" – the values of the bulk move –
  // or, in My tasks, "journal:<id>" (today's day of that journal, #1037).
  value: string;
  label: string;
  // Where it lies, outermost first: the spaces, then the pages above it.
  path: string[];
  // Indent in the tree (0: a top-level space).
  level: number;
  kind: MoveTargetKind;
  // A page's icon, as components/ui.tsx PageIcon draws it (its own or its kind's).
  icon?: string;
  // Shown, never chosen (and left out of the results and "Zuletzt benutzt").
  disabled?: boolean;
};

type TargetSpace = { id: string; name: string; parent_id?: string | null; deleted_at?: string | null };
type TargetPage = {
  id: string;
  space_id: string;
  parent_id: string | null;
  parent_row_id?: string | null;
  title: string;
  icon?: string | null;
  kind: string;
  position: number;
  deleted_at: string | null;
  journal_date?: string | null;
};
export type TargetRecord = { rowId: string; title: string };

// The ids and every page below them (a page cannot go below itself or one
// of its own sub-pages).
export function withDescendants(pages: readonly Pick<TargetPage, "id" | "parent_id">[], ids: Iterable<string>): Set<string> {
  const set = new Set(ids);
  const children = new Map<string, string[]>();
  for (const p of pages) if (p.parent_id) children.set(p.parent_id, [...(children.get(p.parent_id) || []), p.id]);
  for (let level = [...set]; level.length; ) {
    const next: string[] = [];
    for (const id of level) for (const child of children.get(id) || []) if (!set.has(child)) set.add(child), next.push(child);
    level = next;
  }
  return set;
}

// Every destination of a workspace in sidebar order: a space (its top
// level), its pages as a tree, then its sub-spaces. Left out: deleted
// spaces and pages, the `exclude`d pages with everything below them, and
// journal days (their sub-pages stay, in the day's place). A database's
// `records` (when given) follow it, each with the pages below it.
export function moveTargets({
  spaces,
  pages,
  exclude = new Set(),
  records,
  untitled,
}: {
  spaces: readonly TargetSpace[];
  pages: readonly TargetPage[];
  exclude?: ReadonlySet<string>;
  records?: ReadonlyMap<string, readonly TargetRecord[]>;
  untitled: string;
}): MoveTarget[] {
  const live = spaces.filter((s) => !s.deleted_at);
  const shown = pages.filter((p) => !p.deleted_at && !exclude.has(p.id));
  const byId = new Map(shown.map((p) => [p.id, p]));
  // Children by parent ("space:<id>" for a space's top level; "row:<db>:<row>"
  // below a listed record).
  const listed = new Set<string>();
  if (records) for (const [db, rows] of records) for (const r of rows) listed.add(`${db}:${r.rowId}`);
  const below = new Map<string, TargetPage[]>();
  for (const p of shown) {
    if (p.parent_id && exclude.has(p.parent_id)) continue;
    const key =
      p.parent_id && byId.get(p.parent_id)?.space_id === p.space_id
        ? p.parent_row_id && listed.has(`${p.parent_id}:${p.parent_row_id}`)
          ? `row:${p.parent_id}:${p.parent_row_id}`
          : p.parent_id
        : `space:${p.space_id}`;
    const list = below.get(key);
    if (list) list.push(p);
    else below.set(key, [p]);
  }
  for (const list of below.values()) list.sort((a, b) => a.position - b.position);
  const out: MoveTarget[] = [];
  const seen = new Set<string>();
  const pageTree = (key: string, level: number, path: string[], spaceId: string) => {
    if (level > 40) return;
    for (const p of below.get(key) || []) {
      // A page sits in its own space's tree only (and only once).
      if (p.space_id !== spaceId || seen.has(p.id)) continue;
      seen.add(p.id);
      const label = p.title || untitled;
      if (p.journal_date) {
        pageTree(p.id, level, [...path, label], spaceId);
        continue;
      }
      out.push({ value: `page:${p.id}`, label, path, level, kind: p.kind === "database" || p.kind === "folder" ? p.kind : "page", icon: shownPageIcon(p.icon, p.kind) });
      pageTree(p.id, level + 1, [...path, label], spaceId);
      if (p.kind === "database")
        for (const r of records?.get(p.id) || []) {
          const title = r.title || untitled;
          out.push({ value: `record:${p.id}:${r.rowId}`, label: title, path: [...path, label], level: level + 1, kind: "record" });
          pageTree(`row:${p.id}:${r.rowId}`, level + 2, [...path, label, title], spaceId);
        }
    }
  };
  const spaceTree = (space: TargetSpace, level: number, path: string[], visited: Set<string>) => {
    if (visited.has(space.id)) return;
    visited.add(space.id);
    out.push({ value: `space:${space.id}`, label: space.name, path, level, kind: "space" });
    pageTree(`space:${space.id}`, level + 1, [...path, space.name], space.id);
    for (const child of live.filter((s) => s.parent_id === space.id)) spaceTree(child, level + 1, [...path, space.name], visited);
  };
  const visited = new Set<string>();
  for (const space of rootSpaces(live)) spaceTree(space, 0, [], visited);
  return out;
}

// Only what page.move accepts (`places` from page.movePlaces,
// lib/move-places.ts): a refused destination goes, or stays without being
// choosable while an allowed one lies below it (the tree keeps its shape).
export function allowedTargets(options: readonly MoveTarget[], places: { spaces: readonly string[]; refused: readonly string[] } | null): MoveTarget[] {
  if (!places) return [...options];
  const spaces = new Set(places.spaces),
    refused = new Set(places.refused);
  const allowed = (o: MoveTarget) => {
    const [kind, id] = o.value.split(":");
    return kind === "space" ? spaces.has(id) : !refused.has(id);
  };
  const out: MoveTarget[] = [];
  // From the end: the level of the nearest kept option below decides.
  let below = 0;
  for (let i = options.length - 1; i >= 0; i--) {
    const o = options[i],
      ok = !o.disabled && allowed(o);
    if (!ok && below <= o.level) continue;
    out.push(ok || o.disabled ? o : { ...o, disabled: true });
    below = o.level;
  }
  return out.reverse();
}

// The words of a search, folded: case, accents and extra spaces aside.
export const queryWords = (query: string): string[] => foldOption(query).split(" ").filter(Boolean);

// Ranks one destination for the words, lower is better; null: not a match.
// Every word has to be in the title or the path. Best: the title is the
// search; then titles starting with it; then titles holding every word at
// the start of one of their words; then titles holding them anywhere; last,
// destinations found only with the help of their path.
function rank(option: MoveTarget, words: readonly string[], whole: string): number | null {
  const label = foldOption(option.label);
  const path = foldOption(option.path.join(" "));
  if (!words.every((w) => label.includes(w) || path.includes(w))) return null;
  if (label === whole) return 0;
  if (label.startsWith(whole)) return 1;
  if (!words.every((w) => label.includes(w))) return 4;
  const starts = label.split(/[^\p{L}\p{N}]+/u);
  return words.every((w) => starts.some((s) => s.startsWith(w))) ? 2 : 3;
}

// The destinations matching a search, best first (the tree's order among
// equals); disabled ones are left out. At most `limit`; `more` counts the rest.
export function searchMoveTargets(
  options: readonly MoveTarget[],
  query: string,
  limit = 200,
): { results: MoveTarget[]; more: number } {
  const words = queryWords(query);
  if (!words.length) return { results: [], more: 0 };
  const whole = words.join(" ");
  const ranked: { option: MoveTarget; score: number; index: number }[] = [];
  options.forEach((option, index) => {
    if (option.disabled) return;
    const score = rank(option, words, whole);
    if (score !== null) ranked.push({ option, score, index });
  });
  ranked.sort((a, b) => a.score - b.score || a.index - b.index);
  return { results: ranked.slice(0, limit).map((r) => r.option), more: Math.max(0, ranked.length - limit) };
}

// The text in pieces, the found words marked – to show as React text (never
// as HTML). Case and accents aside, like the search: "uber" marks "Über".
export function markMatches(text: string, words: readonly string[]): { text: string; hit: boolean }[] {
  // The folded text, and for each of its characters the original one.
  let folded = "";
  const from: number[] = [];
  let i = 0;
  for (const char of text) {
    const f = char.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("de");
    folded += f;
    for (let k = 0; k < f.length; k++) from.push(i);
    i += char.length;
  }
  from.push(text.length);
  const hit = new Array<boolean>(text.length).fill(false);
  for (const word of words) {
    if (!word) continue;
    for (let at = folded.indexOf(word); at >= 0; at = folded.indexOf(word, at + 1)) {
      const start = from[at],
        end = from[at + word.length] ?? text.length;
      for (let k = start; k < Math.max(end, start + 1) && k < text.length; k++) hit[k] = true;
    }
  }
  const pieces: { text: string; hit: boolean }[] = [];
  for (let k = 0; k < text.length; k++) {
    const last = pieces[pieces.length - 1];
    if (last && last.hit === hit[k]) last.text += text[k];
    else pieces.push({ text: text[k], hit: hit[k] });
  }
  return pieces;
}

// "Zuletzt benutzt": the values chosen last, per browser and workspace,
// only in this browser's localStorage (never sent anywhere).
export const RECENT_MAX = 5;
export const recentKey = (workspaceId: string) => `flowplan-move-recent:${workspaceId}`;

type Store = Pick<Storage, "getItem" | "setItem">;
const browserStore = (): Store | undefined => {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
};

export function parseRecent(raw: string | null | undefined): string[] {
  try {
    const value: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter((v): v is string => typeof v === "string" && v.length > 0 && v.length < 200))].slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

// The value first, without its older entry, at most RECENT_MAX.
export const addRecent = (list: readonly string[], value: string): string[] =>
  [value, ...list.filter((v) => v !== value)].slice(0, RECENT_MAX);

export function readRecent(workspaceId: string, store: Store | undefined = browserStore()): string[] {
  try {
    return parseRecent(store?.getItem(recentKey(workspaceId)));
  } catch {
    return [];
  }
}

// After a move that worked. Storage that is full or blocked is no error.
export function rememberMoveTarget(workspaceId: string, value: string, store: Store | undefined = browserStore()) {
  if (!workspaceId || !value) return;
  try {
    store?.setItem(recentKey(workspaceId), JSON.stringify(addRecent(readRecent(workspaceId, store), value)));
  } catch {
    // Private mode or a full storage: the list just does not grow.
  }
}

// The remembered destinations that are still there and may be chosen, in
// the order used.
export function recentTargets(values: readonly string[], options: readonly MoveTarget[]): MoveTarget[] {
  const byValue = new Map(options.map((o) => [o.value, o]));
  return values
    .map((v) => byValue.get(v))
    .filter((o): o is MoveTarget => !!o && !o.disabled)
    .slice(0, RECENT_MAX);
}

// A value of the picker, split.
export function parseTargetValue(value: string): { kind: "space" | "page" | "journal"; id: string } | { kind: "record"; id: string; rowId: string } | null {
  const [kind, id, rowId] = value.split(":");
  if (!id) return null;
  if (kind === "space" || kind === "page" || kind === "journal") return { kind, id };
  if (kind === "record" && rowId) return { kind, id, rowId };
  return null;
}
