import test from "node:test";
import assert from "node:assert/strict";
import { listBackTarget } from "../lib/list-back";
import { stepOf, type Step } from "../lib/history-nav";

const steps = (...hashes: string[]): Step[] => hashes.map((hash, i) => ({ key: `k${i}`, hash, delta: -1 - i }));
const target = (current: string, ...back: string[]) => {
  const found = listBackTarget(current, steps(...back));
  return found && [found.hash, found.step?.delta ?? null];
};

test("back from an open meeting: to the meetings, also when a link opened it", () => {
  assert.deepEqual(target("meeting/a1", "meetings", "home"), ["meetings", -1]);
  assert.deepEqual(target("meeting/a1"), ["meetings", null]);
  assert.deepEqual(target("meeting/a1", "chat/c1", "meetings"), ["meetings", null]);
  assert.deepEqual(target("meeting/b2", "meeting/a1", "meetings"), ["meetings", -2]);
});

test("back from an open mail: to its folder, past the mails read since", () => {
  assert.deepEqual(target("mail/a1/Archiv/7", "mail/a1/Archiv", "home"), ["mail/a1/Archiv", -1]);
  assert.deepEqual(target("mail/a1/Archiv/9", "mail/a1/Archiv/8", "mail/a1/Archiv/7", "mail/a1/Archiv"), ["mail/a1/Archiv", -3]);
  assert.deepEqual(target("mail/a1/Archiv/7"), ["mail/a1/Archiv", null]);
  assert.deepEqual(target("mail/a1/Archiv/7", "inbox"), ["mail/a1/Archiv", null]);
  // The unified inbox has its short address.
  assert.deepEqual(target("mail/all/INBOX/a1-7"), ["mail", null]);
  // A hit of the search in another folder: back to the list it was found from.
  assert.deepEqual(target("mail/a1/Archiv/7", "mail/a1"), ["mail/a1", -1]);
});

test("everywhere else the arrow goes through the history", () => {
  for (const place of ["mail", "mail/a1/Archiv", "meetings", "home", "page=x", "chat/c1", "settings/account"]) assert.equal(target(place, "home"), null, place);
  assert.equal(listBackTarget(null, []), null);
  // Open mails and meetings are steps of their own.
  assert.equal(stepOf("#mail/a1/Archiv/7"), "mail/a1/Archiv/7");
  const meeting = "meeting/0b0e7c1c-5d0f-4b0e-8a49-0c1f5a4d2e11";
  assert.equal(stepOf(`#${meeting}`), meeting);
});
