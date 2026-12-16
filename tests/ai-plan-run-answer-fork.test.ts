import assert from "node:assert/strict";
import test from "node:test";
import { planRunAnswer } from "../modules/ai/client";
import { undoSchema } from "../modules/ai/plan-shared";

test("a committed append returns all 101 block IDs to the plan client", () => {
  const undo = { kind: "remove_blocks", pageId: crypto.randomUUID(), blockIds: Array.from({ length: 101 }, (_, i) => String(i)) };
  const answer = { results: [{ index: 0, tool: "append_text", ok: true, undo }] };
  assert.deepEqual(planRunAnswer.parse(answer), answer);
  assert.equal(undoSchema.safeParse(undo).success, false);
});
