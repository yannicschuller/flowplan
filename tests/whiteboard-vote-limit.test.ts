// Whiteboard voting (#892): the votes a person has cast count over every
// element – a collapsed frame hides its contents from the board's view,
// not from the vote limit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { collapseMembers, foldView } from "../lib/whiteboard-collapse";
import type { WhiteboardItem } from "../lib/whiteboard-model";

const board = readFileSync(join(import.meta.dirname, "..", "components/whiteboard/whiteboard.tsx"), "utf8");

test("votes in a collapsed frame still count against the limit", () => {
  const frame: WhiteboardItem = { id: "F", type: "frame", x: 0, y: 0, w: 400, h: 300, z: -1 };
  const voted: WhiteboardItem = { id: "note", type: "sticky", x: 20, y: 20, w: 100, h: 80, z: 1, votes: { anna: true } };
  const all = [frame, voted];
  const folded = all.map((i) => (i.id === "F" ? { ...i, collapsed: collapseMembers(i, all) } : i));
  // The board's view drops the voted note …
  assert.equal(foldView(folded).items.filter((i) => i.votes?.anna).length, 0);
  // … so the count must come from every element, not from the view.
  const count = board.match(/const myVotes = (\w+)\.filter\(\(i\) => i\.votes\?\.\[userId\]\)\.length;/);
  assert.ok(count, "the vote count");
  assert.equal(count[1], "allItems");
  assert.match(board, /const \[allItems, setItems\] = useState<WhiteboardItem\[\]>/);
  assert.match(board, /const items = folding\.view\.items;/);
});
