// A flag change made while a folder sync runs stays (modules/mail/mail-app/flag-edits.ts):
// the sync's flags from before the change don't undo it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FlagEdits } from "../modules/mail/mail-app/flag-edits";

const KEY = "acc\u0000INBOX";

test("a change after the sync started is laid over the flags the sync read", () => {
  const edits = new FlagEdits();
  const since = edits.mark();
  const edit = edits.begin(KEY, [7], "\\Seen", true);
  edit.done();
  assert.equal(edits.touched(KEY, since), true);
  assert.deepEqual(edits.apply(KEY, since, 7, []), ["\\Seen"]);
  assert.deepEqual(edits.apply(KEY, since, 8, []), [], "other messages keep what the server said");
});

test("a change not yet confirmed counts for any sync; a confirmed older one does not", () => {
  const edits = new FlagEdits();
  const pending = edits.begin(KEY, [1], "\\Seen", true);
  const since = edits.mark();
  assert.deepEqual(edits.apply(KEY, since, 1, []), ["\\Seen"]);
  pending.done();
  assert.equal(edits.touched(KEY, since), false, "the sync started after it and read the server's answer");
  assert.deepEqual(edits.apply(KEY, since, 1, []), []);
});

test("changes apply in order (read, then unread again) and a rolled-back one is dropped", () => {
  const edits = new FlagEdits();
  const since = edits.mark();
  edits.begin(KEY, [3], "\\Seen", true).done();
  edits.begin(KEY, [3], "\\Seen", false).done();
  assert.deepEqual(edits.apply(KEY, since, 3, ["\\Seen"]), []);
  const failed = edits.begin(KEY, [4], "\\Flagged", true);
  failed.drop();
  assert.deepEqual(edits.apply(KEY, since, 4, []), []);
  edits.clear();
  assert.equal(edits.touched(KEY, since), false);
});

test("another folder is not touched", () => {
  const edits = new FlagEdits();
  const since = edits.mark();
  edits.begin(KEY, [1], "\\Seen", true);
  assert.equal(edits.touched("acc\u0000Archive", since), false);
});
