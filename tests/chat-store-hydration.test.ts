import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { loadChatList, useChatList } from "../modules/chat/ui/chat-store";

test("a chat list that is already loaded stays out of the first render, as on the server (#1543)", async () => {
  const before = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ enabled: true, retentionDays: null, channels: [{ id: "c1", unread: 1 }], direct: [] });
  try {
    await loadChatList("w1");
  } finally {
    globalThis.fetch = before;
  }
  // renderToString reads what React reads while it hydrates (getServerSnapshot).
  const Probe = () => createElement("i", null, useChatList("w1").list ? "list" : "none");
  assert.equal(renderToString(createElement(Probe)), "<i>none</i>");
});
