// Which UI gallery scenes a pull request touches – for its screenshots
// (.github/workflows/browser.yml, job "screenshots"; pr-screenshots.yml
// posts them). Reads the changed files, one per line, on stdin and prints
// JSON: { scenes: [ids], files: { file: [ids] }, dropped: [ids], without:
// { id: [variants the scene does not have] } }.
//
//   git diff --name-only origin/main... | node --import tsx scripts/gallery/pr-scenes.ts \
//     [--scenes-before <the scene files of the merge base, one after the other> --scenes-after <… of the head>]
//
// Only interface files count: components/**, app/**/*.css and the pages
// under app/ (not app/api). A file maps to the scenes that name it in
// `covers` (scripts/gallery/scenes.ts, scenes/*.ts); otherwise to scenes by its name –
// components/chat-panel.tsx or app/chat.css to the scenes "chat-…" – at most
// PER_FILE of them; a file that matches nothing (app/globals.css, a shared
// component) to a few central screens.
//
// A change to the scene files themselves (SCENE_FILES, with both versions given)
// picks the scenes whose own definition changed or is new – all of them,
// first – and, for a changed helper function of theirs, PER_FILE of the
// scenes that use it. At most MAX scenes in all, each rendered desktop and
// phone, light and dark; the rest are listed as "dropped".
import { readFileSync } from "node:fs";
import { SCENES } from "./scenes";
import type { Device, Theme } from "./types";

export const MAX = 16;
const PER_FILE = 3;
export const FALLBACK = ["home", "document", "database-table"];
export const SCENES_FILE = "scripts/gallery/scenes.ts";
export const SCENE_FILES = /^scripts\/gallery\/(?:scenes|helpers)(?:\.ts$|\/.+\.ts$)/;

export function isUiFile(file: string) {
  if (/^components\/.+\.(tsx|ts|css)$/.test(file)) return true;
  if (/^app\/api\//.test(file)) return false;
  return /^app\/.+\.(css|tsx)$/.test(file);
}

const sceneIds = [...new Set(SCENES.map((s) => s.id))];

// The scenes a file's name points to: the id itself, ids starting with it,
// then ids starting with its first word ("call-view" → "call-…").
function byName(file: string): string[] {
  const parts = file.replace(/\.(tsx|ts|css)$/, "").split("/");
  let stem = parts.pop() ?? "";
  if (stem === "index" || stem === "page" || stem === "layout") stem = parts.pop() ?? "";
  stem = stem.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  if (!stem || stem === "app" || stem === "components" || stem === "globals" || stem === "ui") return [];
  const exact = sceneIds.filter((id) => id === stem || id.startsWith(`${stem}-`));
  if (exact.length) return exact;
  const word = stem.split("-")[0];
  if (word.length < 4) return [];
  return sceneIds.filter((id) => id === word || id.startsWith(`${word}-`) || id.endsWith(`-${word}`));
}

// Comment lines don't change what a scene shows.
const normalize = (lines: string[]) =>
  lines
    .filter((l) => !/^\s*\/\//.test(l))
    .map((l) => l.trimEnd())
    .join("\n");

// The scene ids an element of a scene array defines: its own `id: "…"`, or
// – for a spread that makes several (`id: inset ? "a" : "b"`,
// `id: \`admin-monitoring-${tab}\``) – every known id named in it as a
// string or starting with a template's fixed part.
function idsIn(block: string[], known: Iterable<string>) {
  const first = /^  \{\s*id: "([a-z0-9-]+)"/.exec(block[0]) ?? block.map((l) => /^    id: "([a-z0-9-]+)"/.exec(l)).find(Boolean);
  if (first && !block[0].startsWith("  ...")) return [first[1]];
  const text = block.join("\n");
  const prefixes = [...text.matchAll(/`([a-z0-9-]+-)\$\{/g)].map((m) => m[1]);
  return [...known].filter((id) => text.includes(`"${id}"`) || prefixes.some((p) => id.startsWith(p)));
}

// The parts of the scene files as written there: each scene of the `Scene[]`
// arrays (an element starting at two spaces' indent, `  {` … `  },`) by its
// id, and each top-level helper (function or const outside those arrays) by
// its name.
export function parseScenesSource(source: string, known: Iterable<string> = sceneIds) {
  const lines = source.split("\n");
  const scenes = new Map<string, string>();
  const helpers = new Map<string, string>();
  const declaration = /^(?:export )?(?:(?:async )?function\*? (\w+)|(?:const|let) (\w+))/;
  let i = 0;
  let helper: { name: string; lines: string[] } | null = null;
  const closeHelper = () => {
    if (helper) helpers.set(helper.name, normalize(helper.lines));
    helper = null;
  };
  while (i < lines.length) {
    const line = lines[i];
    // A scene array: `const pages: Scene[] = [` … `];`
    if (/^(?:export )?const \w+: Scene\[\] = \[\s*$/.test(line)) {
      closeHelper();
      i++;
      // An element starts at two spaces' indent with `{` or a spread
      // (`...[…].map(…)`) and runs up to the next one.
      const starts: number[] = [];
      while (i < lines.length && !/^\];?\s*$/.test(lines[i])) {
        if (/^  (\{|\.\.\.)/.test(lines[i])) starts.push(i);
        i++;
      }
      starts.forEach((from, k) => {
        const block = lines.slice(from, k + 1 < starts.length ? starts[k + 1] : i);
        const text = normalize(block);
        for (const id of idsIn(block, known)) scenes.set(id, (scenes.has(id) ? `${scenes.get(id)}\n` : "") + text);
      });
      i++;
      continue;
    }
    const m = declaration.exec(line);
    if (m) {
      closeHelper();
      helper = { name: m[1] ?? m[2], lines: [line] };
    } else if (helper) helper.lines.push(line);
    i++;
  }
  closeHelper();
  return { scenes, helpers };
}

// The scenes whose definition differs between two versions of the scene files:
// `direct` (changed or new), and `viaHelpers` (unchanged themselves, but
// using a helper – directly or through another helper – that changed).
export function changedScenes(before: string, after: string, known: Iterable<string> = sceneIds) {
  const a = parseScenesSource(before, known);
  const b = parseScenesSource(after, known);
  const direct = [...b.scenes].filter(([id, text]) => a.scenes.get(id) !== text).map(([id]) => id);
  const changed = new Set([...b.helpers].filter(([name, text]) => a.helpers.get(name) !== text).map(([name]) => name));
  const uses = (text: string, names: Set<string>) => [...names].some((n) => new RegExp(`\\b${n}\\b`).test(text));
  for (let grew = true; grew; ) {
    grew = false;
    for (const [name, text] of b.helpers)
      if (!changed.has(name) && uses(text, changed)) {
        changed.add(name);
        grew = true;
      }
  }
  const viaHelpers = changed.size ? [...b.scenes].filter(([id, text]) => !direct.includes(id) && uses(text, changed)).map(([id]) => id) : [];
  return { direct, viaHelpers };
}

// The pictures a scene does not have on purpose (`devices`, `themes`), so
// that the comment does not call them failed.
export function withoutPicture(id: string, scenes: { id: string; devices?: Device[]; themes?: Theme[] }[] = SCENES) {
  const mine = scenes.filter((s) => s.id === id);
  return (["desktop", "phone"] as const)
    .flatMap((device) => (["light", "dark"] as const).map((theme) => ({ device, theme })))
    .filter(({ device, theme }) => !mine.some((s) => (!s.devices || s.devices.includes(device)) && (!s.themes || s.themes.includes(theme))))
    .map(({ device, theme }) => `${device}-${theme}`);
}

export function scenesFor(changed: string[], sources: { before?: string; after?: string } = {}) {
  const files: Record<string, string[]> = {};
  const list = changed.map((f) => f.trim());
  for (const file of list.filter(isUiFile)) {
    const covering = SCENES.filter((s) => s.covers?.includes(file)).map((s) => s.id);
    const ids = [...new Set(covering.length ? covering : byName(file))].slice(0, PER_FILE);
    files[file] = ids.length ? ids : FALLBACK;
  }
  // Scenes whose own definition changed come first, all of them.
  const first: string[] = [];
  if (list.some((f) => SCENE_FILES.test(f)) && sources.before !== undefined && sources.after !== undefined) {
    const known = new Set(sceneIds);
    const { direct, viaHelpers } = changedScenes(sources.before, sources.after);
    first.push(...direct.filter((id) => known.has(id)));
    const ids = [...first, ...viaHelpers.filter((id) => known.has(id)).slice(0, PER_FILE)];
    if (ids.length) files[SCENES_FILE] = ids;
  }
  // Round-robin over the files, so each one gets its first scene first.
  const all: string[] = [...new Set(first)];
  const lists = Object.values(files);
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const list of lists) if (list[i] && !all.includes(list[i])) all.push(list[i]);
  const scenes = all.slice(0, MAX);
  const without = Object.fromEntries(scenes.map((id) => [id, withoutPicture(id)] as const).filter(([, variants]) => variants.length));
  return { scenes, files, dropped: all.slice(MAX), without };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (name: string) => {
    const at = process.argv.indexOf(name);
    return at > 0 && process.argv[at + 1] ? readFileSync(process.argv[at + 1], "utf8") : undefined;
  };
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  console.log(JSON.stringify(scenesFor(input.split("\n").filter(Boolean), { before: arg("--scenes-before"), after: arg("--scenes-after") }), null, 2));
}
