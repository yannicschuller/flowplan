// The group the app stacks a notification in (flowplan#1467): a chat
// conversation or a workspace, only ids, inside the encrypted payload.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pushGroup } from "../modules/notifications/push-group";

const ws = "11111111-1111-4111-8111-111111111111";

test("push group: the conversation of a chat message, else the page's workspace, else none", () => {
  assert.equal(pushGroup({ page_id: null, link: "#chat/abc-123/m1" }, null), "chat:abc-123");
  assert.equal(pushGroup({ page_id: null, link: "#chat/abc-123" }, ws), "chat:abc-123");
  assert.equal(pushGroup({ page_id: "p", link: null }, ws), `ws:${ws}`);
  // A page's link is never read as a chat.
  assert.equal(pushGroup({ page_id: "p", link: "#chat/abc/m" }, ws), `ws:${ws}`);
  assert.equal(pushGroup({ page_id: null, link: "#inbox" }, null), null);
  assert.equal(pushGroup({ page_id: null, link: null }, undefined), null);
  // Only plain ids.
  assert.equal(pushGroup({ page_id: null, link: "#chat/a b/m" }, null), null);
  assert.equal(pushGroup({ page_id: "p", link: null }, "x y"), null);
  assert.equal(pushGroup({ page_id: "p", link: null }, "x".repeat(57)), null);
});

test("push group: sent with the relay alert's data, with the page's workspace", () => {
  const push = readFileSync(new URL("../modules/notifications/push.ts", import.meta.url), "utf8");
  assert.match(push, /relayAlert\(job, relay\.instance, page\?\.workspace_id\)/);
  assert.match(push, /group = pushGroup\(job, workspaceId\)/);
  assert.match(push, /\.\.\.\(!!group && \{ group \}\)/);
});
