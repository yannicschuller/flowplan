import test from "node:test";
import assert from "node:assert/strict";
import { OLD_COPY, offlineCopyHint } from "../modules/offline/offline-copy-hint";

test("the sidebar says nothing about the offline copy unless something is wrong", () => {
  assert.equal(offlineCopyHint(null, OLD_COPY * 5), null, "no update ran yet: the next one may bring it up to date");
  for (const status of ["done", "busy", "disabled", "signed-out"] as const) assert.equal(offlineCopyHint(status, OLD_COPY * 5), null, status);
  assert.equal(offlineCopyHint("incomplete", OLD_COPY - 1), null, "caught up by the next update");
  assert.equal(offlineCopyHint("incomplete", null), null);
  assert.equal(offlineCopyHint("incomplete", OLD_COPY + 1), "old");
  assert.equal(offlineCopyHint("failed", OLD_COPY + 1), "old");
  assert.equal(offlineCopyHint("storage", 0), "storage", "too little room: said at once");
});
