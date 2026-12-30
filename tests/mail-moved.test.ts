// Where moved mails are now (lib/mail-app/moved.ts), read from COPYUID.
import test from "node:test";
import assert from "node:assert/strict";
import { copiedTo } from "../lib/mail-app/moved";

const code = (...args: string[]) => ({ name: "COPYUID", args }) as unknown as Parameters<typeof copiedTo>[0];

test("copiedTo reads the target's UIDs, lists and ranges", () => {
  assert.deepEqual(copiedTo(code("38505", "304,319:320", "3956:3958")), { uids: [3956, 3957, 3958], uidValidity: 38505 });
  assert.deepEqual(copiedTo(code("7", "1,2", "9,4")), { uids: [9, 4], uidValidity: 7 });
  // Without UIDPLUS, or something else: the Message-IDs find them.
  assert.deepEqual(copiedTo(null), { uids: [], uidValidity: null });
  assert.deepEqual(copiedTo(code("7", "1", "*")), { uids: [], uidValidity: null });
  assert.equal(copiedTo(code("7", "1", "1:4294967295")).uids.length, 10_000);
});
