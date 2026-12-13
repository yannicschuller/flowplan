import assert from "node:assert/strict";
import { test } from "node:test";
import { parseJoinMedia } from "../modules/calls/prejoin";

test("a malformed saved device choice does not reset the other device", () => {
  assert.deepEqual(parseJoinMedia('{"mic":"true","cam":true}'), { mic: false, cam: true });
  assert.deepEqual(parseJoinMedia('{"mic":true,"cam":1}'), { mic: true, cam: false });
});
