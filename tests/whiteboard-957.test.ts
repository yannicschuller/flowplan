// #957: the shape library stays open (with its set and scroll position)
// when you leave the board and come back. #942 follow-up: with the
// connector tool, where the start of a connector will attach shows before
// pressing and right at the press.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { connectorPoint, type ConnectorEnd, type WhiteboardItem } from "../lib/whiteboard-model";
import { dropAnchor } from "../lib/whiteboard-connect";

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const board = source("components/whiteboard/whiteboard.tsx");
const library = source("components/whiteboard/shape-library.tsx");
const handles = source("components/whiteboard/connect-handles.tsx");

test("the library's open state is remembered per person and restored on desktop layouts only", () => {
  assert.match(board, /const LIBRARY_OPEN = "flowplan-board-library";/);
  // Written only when it changes, so mounting does not forget it.
  assert.match(board, /if \(open !== libraryWasOpen\.current\) store\(LIBRARY_OPEN, open\);/);
  // Restored once, when editable, never as the phone sheet over the board.
  assert.match(board, /stored\(LIBRARY_OPEN, false\) && !boardLayout\(el\)\.dock\) setDiagram\(\(d\) => d \?\? \{ kind: "library" \}\)/);
  // The same layout rule as the measured one.
  assert.match(board, /const \{ width, height, dock, menu \} = boardLayout\(el\);/);
});

test("the library keeps its set (localStorage) and scroll position (sessionStorage), wrapped in try/catch", () => {
  assert.match(library, /SET_KEY = "flowplan-board-library-set"/);
  assert.match(library, /SCROLL_KEY = "flowplan-board-library-scroll"/);
  assert.match(library, /useState<LibrarySetId \| null>\(storedSet\)/);
  // Unknown values from storage are ignored.
  assert.match(library, /librarySetOrder\.find\(\(id\) => id === value\) \?\? null/);
  for (const call of ["localStorage.getItem", "localStorage.setItem", "sessionStorage.getItem", "sessionStorage.setItem"]) {
    const at = library.indexOf(call);
    assert.ok(at > 0, call);
    assert.ok(library.slice(Math.max(0, at - 60), at).includes("try {"), `${call} inside try`);
  }
  // The search itself is not kept.
  assert.match(library, /const \[query, setQuery\] = useState\(""\);/);
});

test("connector tool: the hover shows the start create() would make, with the shared indicator", () => {
  // One definition of the start for the hover and the press.
  assert.match(board, /function connectorStart\(p: Point\): ConnectorEnd/);
  assert.match(board, /const end = connectorStart\(p\);/);
  assert.match(board, /if \(!g\) return hintConnectorStart\(e, p\);/);
  // At the press, before moving: the start's target.
  assert.match(board, /setConnectTarget\(start\?\.id \? \{ connector: id, end: "from", target: start\.id \} : null\)/);
  // Both use the same marks (no style attributes).
  assert.equal((board.match(/<ConnectTarget /g) || []).length, 2);
  assert.match(handles, /export function ConnectTarget\(/);
  assert.doesNotMatch(handles, /style=/);
});

test("the hinted start point: the middle when floating, the side midpoint when fixed", () => {
  const shape: WhiteboardItem = { id: "s", type: "shape", shape: "rectangle", x: 100, y: 100, w: 160, h: 80, z: 1 };
  const items = new Map([[shape.id, shape]]);
  const start = (p: { x: number; y: number }): ConnectorEnd => {
    const anchor = dropAnchor(shape, p, 8);
    return { id: shape.id, ...p, ...(anchor ? { anchor } : {}) };
  };
  assert.deepEqual(connectorPoint(start({ x: 180, y: 140 }), items), { x: 180, y: 140 });
  assert.deepEqual(connectorPoint(start({ x: 256, y: 138 }), items), { x: 260, y: 140 });
  assert.deepEqual(connectorPoint(start({ x: 175, y: 103 }), items), { x: 180, y: 100 });
});
