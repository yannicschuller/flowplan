import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { concernsPages } from "../lib/live-reload";

// A component that loads a database (or a list of what the workspace has)
// itself does not get the page's refresh: it must read again when something
// changes elsewhere (#1827, #1826, #1571).
test("a signal concerns the pages it names, or all without names", () => {
  assert.equal(concernsPages(["a"], ["a", "b"]), true);
  assert.equal(concernsPages(["c"], ["a", undefined]), false);
  assert.equal(concernsPages([], ["a"]), true, "after a lost connection");
  assert.equal(concernsPages(null, ["a"]), true);
  assert.equal(concernsPages(["c"], undefined), true);
});

const sources = readdirSync("components", { recursive: true, encoding: "utf8" })
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => ({ file: f, text: readFileSync(`components/${f}`, "utf8") }));
const FOLLOWS = /useWorkspaceChanges\(|usePacedReload\(|workspace-changed|setInterval\(/;

test("whoever loads a database follows its changes", () => {
  // One step of a dialog that reads right before it is used: closed and
  // opened again it reads anew. row-window.ts follows the page's cursor.
  const once = new Set(["calendar-wizard.tsx", "editor.tsx", "mail/invite-contacts.tsx", "mail/mail-extras.tsx", "move-page-dialog.tsx", "new-database-block.tsx", "office/sheet/database-panel.tsx", "row-window.ts", "tasks-to-database.tsx", "whiteboard/ai-panel.tsx", "whiteboard/facilitation.tsx", "whiteboard/relation-graph.tsx", "workspace-app.tsx"]);
  const loads = sources.filter((s) => /api(<[^`]{0,300}>)?\(\s*`\/api\/pages\/\$\{[^}]*(\([^)]*\))?\}(\?[^`]*)?`/.test(s.text));
  assert.ok(loads.some((s) => s.file === "database-view.tsx") && loads.length > 10, "the loaders are found");
  assert.deepEqual(loads.map((s) => s.file).filter((f) => !once.has(f) && !FOLLOWS.test(sources.find((s) => s.file === f)!.text)), []);
  // A page beside the open one (a dashboard's view, a related record, the
  // second pane) loads through these two, which follow it themselves.
  for (const file of ["use-side-page.ts", "pane-page.ts"]) assert.match(sources.find((s) => s.file === file)!.text, FOLLOWS, file);
});

test("a list kept for the whole session is not kept for good", () => {
  // Module-level caches of what the server answered, by name: contents that
  // never change under their key, or that are dropped elsewhere. A cache with
  // a time (`{ at, … }`) runs out by itself.
  const fixed = new Set(["whiteboard/pdf-board-page.tsx", "whiteboard/board-links.tsx", "whiteboard/board-export.ts", "whiteboard/card-preview.tsx", "prefetch.ts", "e2ee-store.ts", "issue-links-store.tsx", "pdf-viewer.tsx", "study/focus.tsx"]);
  const caches = sources.filter((s) => /^const \w+ = new Map<string, Promise</m.test(s.text) && /\bapi[<(]|\bfetch\(/.test(s.text));
  assert.ok(caches.some((s) => s.file === "workflow/use-kept.ts" || s.file === "workflow/use-databases.ts"));
  assert.deepEqual(caches.map((s) => s.file).filter((f) => !fixed.has(f) && !FOLLOWS.test(sources.find((s) => s.file === f)!.text)), []);
});
