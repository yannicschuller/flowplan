// A menu that opens on a right click needs a way by touch: iPhone and iPad
// send no `contextmenu`. Every file that listens for it says here which way
// that is, with the number of places; a new one fails until it has one.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const PRESS = "a long press";
const WAYS: Record<string, [number, string]> = {
  "components/database-phone.tsx": [1, `${PRESS} selects the card, "…" has the actions`],
  "components/database-view.tsx": [3, `view tabs and column headers: ${PRESS}; records and option chips: a finger drags them, the actions are in the record's "…", the selection's bar and the field's settings`],
  "components/document-block-controls.tsx": [1, "the block's handle opens the same menu"],
  "components/frame-tabs.tsx": [1, PRESS],
  "components/history-buttons.tsx": [1, PRESS],
  "components/ink/ink-layer.tsx": [1, "no menu, only keeps the browser's away"],
  "components/item-menu.ts": [1, PRESS],
  "components/long-press.ts": [1, PRESS],
  "components/mail/mail-view.tsx": [1, `${PRESS}; on phones it selects the row, "Mehr" of the selection's bar has the menu`],
  "components/my-records.tsx": [1, "a tap does the same"],
  "components/my-task-menu.tsx": [2, PRESS],
  "components/my-tasks.tsx": [1, "a tap does the same"],
  "components/notebook/notebook-overview.tsx": [2, "no menu, only keeps the browser's away"],
  "components/notebook/notebook-presentation.tsx": [1, "no menu, only keeps the browser's away"],
  "components/office/document/pointer-menu.tsx": [1, "the toolbar has the same commands"],
  "components/office/sheet-editor.tsx": [1, PRESS],
  "components/office/sheet/tabs.tsx": [1, "the arrow on the current sheet"],
  "components/option-color-list.tsx": [1, "no menu, only keeps the browser's away"],
  "components/page-tree-row.tsx": [1, PRESS],
  "components/pdf-viewer.tsx": [1, PRESS],
  "components/pointer-drag.ts": [2, "no menu, only keeps the browser's away"],
  "components/sidebar-tabs.tsx": [1, PRESS],
  "components/sidebar-tools.tsx": [1, PRESS],
  "components/task-title-edit.tsx": [1, "no menu, keeps the row's away"],
  "components/text-menu.tsx": [1, "selecting text"],
  "components/whiteboard/mindmap.tsx": [1, "the mind map's bar (not: delete only this topic, a finger held on a topic moves it)"],
  "components/whiteboard/whiteboard.tsx": [1, "components/whiteboard/mindmap.tsx"],
  "components/workspace-app.tsx": [7, PRESS],
  "lib/document-schema.ts": [1, PRESS],
};

test("every menu of a right click has a way by touch", () => {
  const found: Record<string, number> = {};
  for (const dir of ["components", "lib"])
    for (const entry of readdirSync(join(root, dir), { recursive: true }) as string[]) {
      if (!/\.tsx?$/.test(entry)) continue;
      const file = `${dir}/${entry}`;
      const code = readFileSync(join(root, file), "utf8").replace(/^\s*\/\/.*$/gm, "");
      const count = (code.match(/(?<!\.)\bonContextMenu(?:Capture)?\s*(?:=\{|:)|function onContextMenu|addEventListener\(\s*"contextmenu"/g) ?? []).length;
      if (count) found[file] = count;
    }
  assert.deepEqual(found, Object.fromEntries(Object.entries(WAYS).map(([file, [count]]) => [file, count])));
});
