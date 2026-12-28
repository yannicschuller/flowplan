// The order of the "@" dialog (lib/mention-people.ts, components/mention-picker.tsx):
// a person the search names is what Enter picks, not a page, a record or a
// passage that says the name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mentionOrder, mentionPeople, namedBy } from "../lib/mention-people";

const members = [
  { id: "k", name: "Ruben Kaplan" },
  { id: "b", name: "Ben Özgür" },
  { id: "m", name: "Anna-Mara Lindqvist" },
];

test("a word of the name begins with the search", () => {
  for (const term of ["ben", "Ben ", "ben öz", "özg"]) assert.equal(namedBy("Ben Özgür", term), true, term);
  assert.equal(namedBy("Anna-Mara Lindqvist", "mara"), true);
  assert.equal(namedBy("Ruben Kaplan", "ben"), false);
  assert.equal(namedBy("Ruben Kaplan", "plan"), false);
  assert.equal(namedBy("Ben", ""), false);
  assert.deepEqual(mentionPeople(members, "ben").map((m) => m.id), ["b", "k"]);
});

test("people named, pages, records, passages", () => {
  const base = { peopleFirst: false, dates: "after-pages" } as const;
  assert.deepEqual(mentionOrder({ ...base, named: true }), ["day", "people", "pages", "dates", "records", "passages", "files"]);
  // Nobody of that name: pages first, as before.
  assert.deepEqual(mentionOrder({ ...base, named: false }), ["day", "pages", "dates", "records", "people", "passages", "files"]);
  // An exact date stays first, the people of a task's line before it.
  assert.deepEqual(mentionOrder({ peopleFirst: false, named: true, dates: "first" }).slice(0, 4), ["dates", "day", "people", "pages"]);
  assert.deepEqual(mentionOrder({ peopleFirst: false, named: true, dates: "after-journal" }).slice(0, 4), ["day", "dates", "people", "pages"]);
  assert.deepEqual(mentionOrder({ peopleFirst: true, named: true, dates: "first" }), ["people", "dates", "day", "pages", "records", "passages", "files"]);
});
