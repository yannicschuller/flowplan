// Mind maps outside the board (docs/specs/mind-maps.md §7): the readers that
// draw, export or copy a board show the map as the board does – lines drawn,
// folded branches hidden, topics laid out – and never store the lines.
import { test } from "node:test";
import assert from "node:assert/strict";
import { whiteboardSvg } from "../modules/whiteboards/whiteboard-svg";
import { applyMindLayout, isMindLine, isMindRoot, isMindTopic, mindTrees, mindWithBranches, MIND_TEXT_DEPTH } from "../modules/whiteboards/whiteboard-mindmap";
import { boardCopyText } from "../modules/whiteboards/whiteboard-tools";
import { templateDrafts } from "../modules/whiteboards/whiteboard-template-save";
import { cleanTemplateItems } from "../modules/whiteboards/whiteboard-user-templates";
import { placeDrafts, type BoardDraft } from "../modules/whiteboards/whiteboard-import";
import { autoLayoutItems } from "../modules/whiteboards/whiteboard-autolayout";
import type { WhiteboardItem } from "../modules/whiteboards/whiteboard-model";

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

test("copy as text: a chain thousands of levels deep, no recursion, indent capped", () => {
  const depth = 20_000;
  const items: WhiteboardItem[] = [topic("r", { text: "Root" })];
  for (let i = 1; i < depth; i++) items.push(topic(`t${i}`, { text: `T${i}`, mindParent: i === 1 ? "r" : `t${i - 1}`, mindOrder: 1 }));
  const text = boardCopyText(items);
  const lines = text.split("\n");
  assert.equal(lines.length, depth);
  assert.equal(lines[0], "- Root");
  assert.equal(lines[3], "      - T3");
  const deepest = "  ".repeat(MIND_TEXT_DEPTH - 1) + "- T" + (depth - 1);
  assert.equal(lines.at(-1), deepest);
  assert.ok(text.length < depth * 40, "no growing indent");
});

test("only shapes are topics: other items with mind fields stay ordinary", () => {
  const fields = { mindMap: "r", mindParent: "r" } as const;
  for (const type of ["connector", "frame", "sticky", "text"] as const) {
    const item = { id: "x", type, x: 0, y: 0, w: 10, h: 10, z: 1, ...fields } as WhiteboardItem;
    assert.equal(isMindTopic(item), false, type);
    assert.equal(isMindRoot({ ...item, mindMap: "x" }), false, type);
    const trees = mindTrees([...board(), item]);
    assert.ok(![...trees.values()].some((t) => t.order.includes("x")), `${type} is not in a tree`);
    assert.equal(applyMindLayout([...board(), item]).find((i) => i.id === "x"), item, `${type} is not placed`);
  }
  assert.equal(boardCopyText([{ id: "n", type: "sticky", text: "Note", mindMap: "n" }]), "Note");
  assert.equal(isMindTopic(board()[0]), true);
});

test("templates: a saved map comes back as one map with its tree under new ids", () => {
  // Saved from the board's view (laid out, with lines, the folded Gamma
  // left out: the gallery adds folded branches back) and checked by the server.
  const view = applyMindLayout(board());
  assert.ok(!view.some((i) => i.id === "c"));
  const source = mindWithBranches(view, board());
  assert.ok(source.some((i) => i.id === "c") && !source.some(isMindLine));
  // A selection of one branch takes the branch along.
  assert.deepEqual(mindWithBranches([view.find((i) => i.id === "b")!], board()).map((i) => i.id), ["b", "c"]);
  const stored = cleanTemplateItems(JSON.parse(JSON.stringify(templateDrafts(source))));
  assert.ok(stored.every((d) => !isMindLine(d as WhiteboardItem)));
  let n = 0;
  const placed = placeDrafts(stored as never, { newId: () => `n${++n}`, dx: 1000, dy: 50 });
  assert.equal(placed.length, 5);
  const trees = mindTrees(placed);
  assert.equal(trees.size, 1, "one map, not five");
  const [tree] = trees.values();
  const byText = new Map(placed.map((p) => [p.text, p.id]));
  assert.equal(tree.rootId, byText.get("Root"));
  assert.equal(tree.repaired.length, 0);
  const parentText = (text: string) => placed.find((p) => p.id === tree.parent.get(byText.get(text)!))?.text;
  assert.equal(parentText("Alpha"), "Root");
  assert.equal(parentText("Delta"), "Alpha");
  assert.equal(parentText("Gamma"), "Beta");
  assert.equal(tree.side.get(byText.get("Beta")!), "left");
  assert.equal(placed.find((p) => p.text === "Beta")!.mindFolded, true);
  assert.equal(placed.find((p) => p.text === "Root")!.mindLayout, "both");
  // Inserted twice: two separate maps.
  const again = placeDrafts(stored as never, { newId: () => `m${++n}` });
  assert.equal(mindTrees([...placed, ...again]).size, 2);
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
