// Which UI gallery scenes a pull request touches – for its screenshots
// (.github/workflows/browser.yml, job "screenshots"; pr-screenshots.yml
// posts them). Reads the changed files, one per line, on stdin and prints
// JSON: { scenes: [ids], files: { file: [ids] }, dropped: [ids] }.
//
//   git diff --name-only origin/main... | node --import tsx scripts/gallery/pr-scenes.ts
//
// Only interface files count: modules/<m>/ui/**, app/**/*.css and the pages
// under app/ (not app/api). A file maps to the scenes that name it in
// `covers` (scripts/gallery/scenes.ts); otherwise to scenes by its name –
// modules/chat/ui/chat-panel.tsx or modules/chat/ui/chat.css to the scenes "chat-…" – at most
// PER_FILE of them; a file that matches nothing (app/globals.css, a shared
// component) to a few central screens. At most MAX scenes in all, each
// rendered desktop and phone, light and dark.
import { SCENES } from "./scenes";

export const MAX = 8;
const PER_FILE = 3;
export const FALLBACK = ["home", "document", "database-table"];

export function isUiFile(file: string) {
  if (/^modules\/[^/]+\/ui\/.+\.(tsx|ts|css)$/.test(file)) return true;
  if (file.startsWith("app/api/")) return false;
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

export function scenesFor(changed: string[]) {
  const files: Record<string, string[]> = {};
  for (const file of changed.map((f) => f.trim()).filter(isUiFile)) {
    const covering = SCENES.filter((s) => s.covers?.includes(file)).map((s) => s.id);
    const ids = [...new Set(covering.length ? covering : byName(file))].slice(0, PER_FILE);
    files[file] = ids.length ? ids : FALLBACK;
  }
  // Round-robin over the files, so each one gets its first scene first.
  const all: string[] = [];
  const lists = Object.values(files);
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const list of lists) if (list[i] && !all.includes(list[i])) all.push(list[i]);
  return { scenes: all.slice(0, MAX), files, dropped: all.slice(MAX) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  console.log(JSON.stringify(scenesFor(input.split("\n").filter(Boolean)), null, 2));
}
