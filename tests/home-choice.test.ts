// What a widget of the start page shows, chosen up to a limit
// (lib/home-choice.ts, components/home/home-editor.tsx).
import { test } from "node:test";
import assert from "node:assert/strict";
import { addChoice } from "../lib/home-choice";

const there = (id: string) => !id.startsWith("gone");

test("something deleted stays saved while there is room", () => {
  assert.deepEqual(addChoice(["a", "gone1", "b"], "c", there, 5), ["a", "gone1", "b", "c"]);
});

test("and makes room when the list is full, the oldest first", () => {
  assert.deepEqual(addChoice(["gone1", "a", "gone2", "gone3"], "b", there, 4), ["a", "gone2", "gone3", "b"]);
  assert.deepEqual(addChoice(["gone1", "a", "gone2", "gone3"], "b", there, 2), ["a", "b"]);
});

test("nothing that is there makes room, and the new choice is always in", () => {
  assert.deepEqual(addChoice(["a", "b"], "gone-new", there, 2), ["a", "b", "gone-new"]);
});
