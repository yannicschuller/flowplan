// Guests of an edit link are stored as "Gast" or "Gast · <link>"
// (lib/share-canvas.ts): everyone reads it in their own language.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mount, win } from "./helpers/react-page";

// The reader's language, before the app's code.
win.document.documentElement.lang = "en";
const { createElement: h } = await import("react");
const { LocaleProvider } = await import("../components/i18n");
const { liveValue } = await import("../components/live-value");
const { BoardCursors } = await import("../components/whiteboard/board-cursors");
const { guestLabel } = await import("../lib/guest-name");
const { itemName, messageAuthor } = await import("../lib/whiteboard-reader");
const { searchBoard } = await import("../lib/whiteboard-search");

const en = (_de: string, english: string) => english;
const de = (german: string) => german;

test("only the word for a guest is translated, the link's name stays", () => {
  assert.equal(guestLabel(en, "Gast"), "Guest");
  assert.equal(guestLabel(en, "Gast · Workshop"), "Guest · Workshop");
  assert.equal(guestLabel(de, "Gast · Workshop"), "Gast · Workshop");
  for (const name of ["", "Gasthof Meier", "Gast Anna", "Anna · Gast"]) assert.equal(guestLabel(en, name), name);
});

test("a guest's comment on a board names them in the reader's language, and is found by it", () => {
  const pin = { id: "pin", type: "comment" as const, x: 0, y: 0, w: 32, h: 32, z: 0, messages: [{ id: "1", author: "guest:x", name: "Gast · Workshop", text: "Hm", at: 0 }] };
  assert.equal(messageAuthor(en, "Gast"), "Guest");
  assert.equal(itemName(en, pin, new Map()), "Comment by Guest · Workshop");
  assert.match(searchBoard([pin], "guest")[0].snippet, /Guest · Workshop/);
  assert.equal(searchBoard([pin], "gast").length, 0);
});

test("a guest's pointer on a board has its name in the reader's language", async () => {
  const { host, draw, end } = mount();
  const cursors = liveValue([{ user_id: "guest:x", name: "Gast · Workshop", x: 10, y: 10 }]);
  await draw(h(LocaleProvider, { locale: "en", children: h(BoardCursors, { cursors, view: { x: 0, y: 0, zoom: 1 }, svg: { current: null }, moveTo: () => {} }) }));
  assert.equal(host.querySelector(".wb-cursor")!.textContent, "Guest · Workshop");
  await end();
});
