import assert from "node:assert/strict";
import { test } from "node:test";
import { groupsThatFit, IN_MORE } from "@/modules/office/ui/tools-fit";

const groups = [
  { id: "undo", rank: 1 },
  { id: "font", rank: 9 },
  { id: "bold", rank: 2 },
  { id: "find", rank: 0 },
];
const fit = (list: typeof groups, room: number) => [...groupsThatFit(list, () => 100, room, 40)].join(" ");

test("every group stays while there is room, without a place for the menu", () => {
  assert.equal(fit(groups, 400), "undo font bold find");
});

test("the highest rank leaves first, and the menu's button needs room too", () => {
  assert.equal(fit(groups, 399), "undo bold find");
  assert.equal(fit(groups, 340), "undo bold find");
  assert.equal(fit(groups, 339), "undo find");
});

test("rank 0 stays even where nothing fits", () => {
  assert.equal(fit(groups, 10), "find");
});

test("of two with one rank the one further back leaves first", () => {
  const same = [
    { id: "a", rank: 3 },
    { id: "b", rank: 3 },
  ];
  assert.equal(fit(same, 140), "a");
});

test("what is always in the menu takes the room of its button", () => {
  const more = [...groups, { id: "clear", rank: IN_MORE }];
  assert.equal(fit(more, 440), "undo font bold find");
  assert.equal(fit(more, 439), "undo bold find");
});
