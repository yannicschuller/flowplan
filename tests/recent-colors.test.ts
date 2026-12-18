import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_RECENT_COLORS, readRecentColors, rememberColor } from "../modules/documents/recent-colors";

test("recent colours: newest first, no duplicates, at most five; without storage nothing breaks", () => {
  // No localStorage in Node: reading gives nothing and remembering still returns the list.
  assert.deepEqual(readRecentColors(), []);
  let recent = rememberColor({ kind: "text", color: "#d9730d" }, []);
  recent = rememberColor({ kind: "background", color: "#fbf3db" }, recent);
  recent = rememberColor({ kind: "text", color: "#D9730D" }, recent);
  assert.deepEqual(recent, [
    { kind: "text", color: "#D9730D" },
    { kind: "background", color: "#fbf3db" },
  ]);
  for (const color of ["#111111", "#222222", "#333333", "#444444", "#555555"]) recent = rememberColor({ kind: "text", color }, recent);
  assert.equal(recent.length, MAX_RECENT_COLORS);
  assert.equal(recent[0].color, "#555555");
  // The same hex as text and as background are two entries.
  recent = rememberColor({ kind: "background", color: "#555555" }, recent);
  assert.deepEqual(recent.slice(0, 2).map((entry) => entry.kind), ["background", "text"]);
});
