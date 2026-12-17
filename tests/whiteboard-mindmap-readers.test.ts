// Mind maps outside the board (docs/specs/mind-maps.md §7): the readers that
// draw, export or copy a board show the map as the board does – lines drawn,
// folded branches hidden, topics laid out – and never store the lines.
import { test } from "node:test";
import assert from "node:assert/strict";
import { whiteboardSvg } from "../lib/whiteboard-svg";
import { applyMindLayout, isMindLine, mindTrees } from "../lib/whiteboard-mindmap";
import { boardCopyText } from "../lib/whiteboard-tools";
import { templateDrafts } from "../lib/whiteboard-template-save";
import { cleanTemplateItems } from "../lib/whiteboard-user-templates";
import { placeDrafts, type BoardDraft } from "../lib/whiteboard-import";
import { autoLayoutItems } from "../lib/whiteboard-autolayout";
import type { WhiteboardItem } from "../lib/whiteboard-model";

const ctx = { image: (src: string) => src, page: () => null, record: () => null, label: (_de: string, en: string) => en };
const topic = (id: string, props: Partial<WhiteboardItem>) =>
  ({ id, type: "shape", shape: "rounded", x: 0, y: 0, w: 150, h: 40, z: 1, mindMap: "r", ...props }) as WhiteboardItem;
// Alpha and Delta shown, Beta folded with Gamma inside.
const board = (): WhiteboardItem[] => [
  topic("r", { text: "Root", mindLayout: "both", w: 220, h: 60 }),
  topic("a", { text: "Alpha", mindParent: "r", mindOrder: 1, mindSide: "right" }),
  topic("b", { text: "Beta", mindParent: "r", mindOrder: 2, mindSide: "left", mindFolded: true }),
  topic("c", { text: "Gamma", mindParent: "b", mindOrder: 1 }),
  topic("d", { text: "Delta", mindParent: "a", mindOrder: 1 }),
];
const paths = (svg: string) => (svg.match(/<path d="[^"]*" fill="none"/g) || []).length;

test("SVG export: the map as seen, lines drawn, folded topics hidden", () => {
  const svg = whiteboardSvg(board(), ctx)!;
  for (const shown of ["Root", "Alpha", "Beta", "Delta"]) assert.match(svg, new RegExp(shown));
  assert.doesNotMatch(svg, /Gamma/);
  // One line to every shown topic but the central one.
  assert.equal(paths(svg), 3);
  // The board's own view (a frame's slide) is not laid out again.
  const view = applyMindLayout(board());
  assert.equal(paths(whiteboardSvg(view, ctx)!), 3);
  // Without the lines the stored places are not what is shown.
  const plain = whiteboardSvg(board().map((i) => ({ ...i, mindMap: undefined, mindParent: undefined })), ctx)!;
  assert.equal(paths(plain), 0);
});

test("copy as text: topics as an indented list, other items as they are", () => {
  const items = [{ id: "s", text: "Note" }, ...board()];
  assert.equal(boardCopyText(items), "Note\n- Root\n  - Alpha\n    - Delta\n  - Beta\n    - Gamma");
  // A copied branch starts at its own top.
  assert.equal(boardCopyText(board().filter((i) => ["a", "d"].includes(i.id))), "- Alpha\n  - Delta");
  // Plain items keep the old text.
  assert.equal(boardCopyText([{ text: "One" }, { text: "Two" }]), "One\nTwo");
  // Only shapes are topics: a sticky carrying a map's fields is copied as a note.
  assert.equal(boardCopyText([{ id: "s", type: "sticky", text: "Note", mindMap: "r", mindParent: "r" }, ...board().slice(0, 2)]), "Note\n- Root\n  - Alpha");
});

test("copy as text of a very deep branch: no recursion, the indent stops at depth 10", () => {
  const chain = Array.from({ length: 5_000 }, (_, i) => topic(`t${i}`, { text: `T${i}`, ...(i ? { mindParent: `t${i - 1}` } : {}) }));
  const lines = boardCopyText(chain).split("\n");
  assert.equal(lines.length, 5_000);
  assert.equal(lines[1], "  - T1");
  assert.equal(lines[9], "                  - T9");
  assert.equal(lines[4_999], "                  - T4999");
});

test("templates and auto layout leave the map to itself", () => {
  const view = applyMindLayout(board());
  assert.ok(view.some(isMindLine));
  assert.ok(!templateDrafts(view).some((d) => isMindLine(d as WhiteboardItem)), "lines are not stored in templates");
  assert.equal(autoLayoutItems(view, null, "TB"), null, "topics are placed by their map");
});

test("a map saved as a template comes back as one map with new ids", () => {
  // The board's view without the folded topic, which the gallery adds again.
  const view = applyMindLayout(board());
  assert.ok(!view.some((i) => i.id === "c"));
  const saved = cleanTemplateItems(templateDrafts([...view, board().find((i) => i.id === "c")!]));
  let n = 0;
  const placed = placeDrafts(saved as BoardDraft[], { newId: () => `n${++n}`, dx: 500, dy: 500 });
  const trees = [...mindTrees(placed).values()];
  assert.equal(trees.length, 1, "one map");
  const tree = trees[0];
  assert.equal(tree.order.length, 5);
  assert.ok(placed.every((i) => /^n\d+$/.test(i.id) && !board().some((b) => b.id === i.id)), "new ids only");
  const byText = new Map(placed.map((i) => [i.text, i]));
  assert.equal(tree.rootId, byText.get("Root")!.id);
  assert.equal(byText.get("Gamma")!.mindParent, byText.get("Beta")!.id);
  assert.equal(byText.get("Beta")!.mindFolded, true, "folding kept");
  assert.equal(byText.get("Beta")!.mindSide, "left");
  assert.equal(byText.get("Root")!.mindLayout, "both");
  // Inserted twice: two maps of their own.
  const again = placeDrafts(saved as BoardDraft[], { newId: () => `m${++n}` });
  assert.equal(mindTrees([...placed, ...again]).size, 2);
});
