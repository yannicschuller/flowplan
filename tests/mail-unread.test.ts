// The Mail tab's count (lib/mail-unread.ts): the open client's own count goes
// first, and while locked its last one stays until the server knows better (#1981).
import test from "node:test";
import assert from "node:assert/strict";
import { act, createElement } from "react";
import { Window } from "happy-dom";
import { rememberMailUnread, setMailUnread, setServerMailUnread, useMailUnread } from "../lib/mail-unread";

test("the count of the Mail tab: server, open client, locked again, newer check", async () => {
  const window = new Window();
  window.document.body.innerHTML = '<div id="root"></div>';
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { createRoot } = await import("react-dom/client");
  const place = document.getElementById("root")!;
  const root = createRoot(place);
  const Count = () => createElement("i", null, String(useMailUnread()));
  await act(async () => root.render(createElement(Count)));
  const after = async (step: () => void) => {
    await act(async () => step());
    return place.textContent;
  };
  const now = Date.now();
  assert.equal(await after(() => setServerMailUnread([{ accountId: "a", unread: 7, checkedAt: now }])), "7");
  assert.equal(await after(() => setMailUnread(3)), "3");
  const lock = () => {
    rememberMailUnread("a", 3, now + 1000);
    setMailUnread(null);
  };
  assert.equal(await after(lock), "3");
  // The older check does not bring read mails back, a newer one counts.
  assert.equal(await after(() => setServerMailUnread([{ accountId: "a", unread: 7, checkedAt: now }])), "3");
  assert.equal(await after(() => setServerMailUnread([{ accountId: "a", unread: 5, checkedAt: now + 2000 }])), "5");
  // Switched off on the server: nothing to show while locked.
  assert.equal(await after(() => setServerMailUnread([])), "0");
  await act(async () => root.unmount());
});
