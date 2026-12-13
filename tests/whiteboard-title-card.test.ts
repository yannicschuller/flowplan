import { test } from "node:test";
import assert from "node:assert/strict";
import { TITLE_CARD_KEY, boardFillsPage, readTitleCard, titleCardCollapsed, writeTitleCard } from "../modules/whiteboards/whiteboard-title-card";

function memory() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
      return undefined;
    },
    removeItem: (k: string) => {
      map.delete(k);
      return undefined;
    },
    map,
  };
}

test("the title card is open on larger screens and collapsed on phones until chosen", () => {
  assert.equal(titleCardCollapsed(null, false), false);
  assert.equal(titleCardCollapsed(null, true), true);
  assert.equal(titleCardCollapsed("open", true), false);
  assert.equal(titleCardCollapsed("collapsed", false), true);
});

test("the choice is kept per device and unreadable values count as none", () => {
  const store = memory();
  assert.equal(readTitleCard(store), null);
  writeTitleCard("collapsed", store);
  assert.equal(store.map.get(TITLE_CARD_KEY), "collapsed");
  assert.equal(readTitleCard(store), "collapsed");
  writeTitleCard("open", store);
  assert.equal(readTitleCard(store), "open");
  store.setItem(TITLE_CARD_KEY, "sideways");
  assert.equal(readTitleCard(store), null);
  assert.equal(readTitleCard(null), null);
  const broken = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); }, removeItem: () => {} };
  assert.equal(readTitleCard(broken), null);
  assert.doesNotThrow(() => writeTitleCard("open", broken));
});

test("only a loaded, unlocked whiteboard fills the page", () => {
  assert.equal(boardFillsPage({ kind: "whiteboard" }, { whiteboard: { state: "", generation: "1" } }), true);
  assert.equal(boardFillsPage({ kind: "whiteboard" }, { whiteboard: { state: "", generation: "1" }, locked: { journalId: "j" } }), false);
  assert.equal(boardFillsPage({ kind: "whiteboard" }, {}), false);
  assert.equal(boardFillsPage({ kind: "whiteboard" }, { whiteboard: { state: "", generation: "offline" }, offlineNew: true }), false);
  assert.equal(boardFillsPage({ kind: "document" }, { whiteboard: { state: "", generation: "1" } }), false);
});
