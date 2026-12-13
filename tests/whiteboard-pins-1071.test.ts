// Pins on whiteboards (#1071) and "Auf Whiteboards" (#1072): a page or
// record card can be drawn as a compact map pin (stored as
// `cardStyle: "pin"` on the element), coloured like the record's mentions
// (#1066) for readers of that property; and a page or record lists the
// boards that show a card of it – from the index whiteboard_cards, only
// boards the reader may open.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { WhiteboardItem } from "../modules/whiteboards/whiteboard-model";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Field, Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-wb-pins-"));
const { id, run, one, all } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database, pageData } = await import("../modules/api/api");
const { whiteboardRowCards } = await import("../modules/whiteboards/whiteboard-cards");
const { whiteboardSnapshotItems } = await import("../modules/whiteboards/whiteboard");
const { whiteboardSvg } = await import("../modules/whiteboards/whiteboard-svg");
const pins = await import("../modules/whiteboards/whiteboard-pins");
const { boardBacklinks, boardCardRefs, drainBoardCards } = await import("../modules/whiteboards/whiteboard-backlinks");
const { runDataSteps, WHITEBOARD_CARDS_STEP } = await import("../modules/api/data-steps");
const { recordContext } = await import("../modules/api/record-context");

test("the look is stored on the card; switching sizes it as pin or card", () => {
  const card = { type: "card" as const, rowId: "r", fill: "#e0782c" };
  assert.equal(pins.cardStyleOf(card), "card");
  assert.equal(pins.cardStyleOf({ type: "card", cardStyle: "pin" }), "pin");
  // Only cards are pins.
  assert.equal(pins.cardStyleOf({ type: "sticky", cardStyle: "pin" }), "card");
  const toPin = pins.cardStylePatch(card, "pin", "Hafenstadt");
  assert.equal(toPin.cardStyle, "pin");
  assert.equal(toPin.h, pins.PIN_MARKER);
  assert.ok(toPin.w! > pins.PIN_MARKER && toPin.w! <= pins.PIN_MARKER * 1.18 + pins.PIN_LABEL_MAX + 1);
  // A long title gets the widest label, no more.
  assert.equal(pins.cardStylePatch(card, "pin", "x".repeat(500)).w, Math.round(pins.PIN_MARKER * 1.18 + pins.PIN_LABEL_MAX));
  // Back to the card: the look is removed (undefined deletes the key) and the size is the card's.
  assert.deepEqual(pins.cardStylePatch({ ...card, cardStyle: "pin" }, "card", "Hafenstadt"), { cardStyle: undefined, ...pins.CARD_SIZE.record });
  assert.deepEqual(pins.cardStylePatch({ type: "card", cardStyle: "pin" }, "card", "Seite"), { cardStyle: undefined, ...pins.CARD_SIZE.page });
  // Nothing to change: the same look again, or not a card.
  assert.deepEqual(pins.cardStylePatch(card, "card", "x"), {});
  assert.deepEqual(pins.cardStylePatch({ type: "card", cardStyle: "pin" }, "pin", "x"), {});
  assert.deepEqual(pins.cardStylePatch({ type: "sticky" }, "pin", "x"), {});
  assert.ok(pins.isCardStyle("pin") && pins.isCardStyle("card") && !pins.isCardStyle("map"));
});

test("colour, glyph and label of a pin", () => {
  // The option colour of the record (#1066) first, then the card's own, then the kind's.
  assert.equal(pins.pinColor({ fill: "#123456", rowId: "r" }, "teal"), pins.PIN_COLORS.teal);
  assert.equal(pins.pinColor({ fill: "#123456", rowId: "r" }, "rainbow"), "#123456");
  assert.equal(pins.pinColor({ fill: "url(#x)", rowId: "r" }), "#e0782c");
  assert.equal(pins.pinColor({}), "#3b3fd8");
  assert.deepEqual(pins.pinGlyph("🏰"), { kind: "emoji", text: "🏰" });
  assert.deepEqual(pins.pinGlyph("/api/files/abc-1"), { kind: "image", src: "/api/files/abc-1" });
  // Symbols of the library and the kinds' defaults: a dot.
  for (const icon of ["icon:ph:castle", "record", "file", "", null, "https://evil.example/x.png"]) assert.deepEqual(pins.pinGlyph(icon), { kind: "dot" }, String(icon));
  // The label fits the element: cut with "…" when it is too long, gone when there is no room.
  const wide = pins.pinLayout({ w: 300, h: 32 }, "Hafenstadt");
  assert.equal(wide.label, "Hafenstadt");
  assert.equal(wide.r, 16);
  const narrow = pins.pinLayout({ w: 90, h: 32 }, "Die große Hafenstadt im Süden");
  assert.ok(narrow.label.endsWith("…") && narrow.label.length < 20, narrow.label);
  assert.ok(narrow.labelX + narrow.labelW <= 90 + 0.001);
  assert.equal(pins.pinLayout({ w: 32, h: 32 }, "Hafenstadt").label, "");
  // The export's markup escapes the title and draws the colour.
  const svg = pins.pinSvg({ w: 200, h: 32, rowId: "r" }, { title: `<b>"A&B"</b>`, color: "red" });
  assert.ok(svg.includes("&lt;b&gt;&quot;A&amp;B&quot;&lt;/b&gt;"), svg);
  assert.ok(!svg.includes("<b>"));
  assert.ok(svg.includes(pins.PIN_COLORS.red));
});

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await account("Olga"),
  viewer = await account("Vera"),
  stranger = await account("Sven");
const wid = await createWorkspace(owner.id, "Weltenbau");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const privateSpace = createdResult(await command(owner, { action: "space.create", workspaceId: wid, name: "Privat", private: true })).id;
const act = async <Input extends { action: string }>(input: Input, as = owner) => await command(as, input);
const page = async (title: string, kind = "document", spaceId = team) => createdResult(await act({ action: "page.create", workspaceId: wid, spaceId, title, kind })).id;
const places = await page("Orte", "database");
const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "kind", name: "Art", type: "select", options: ["Stadt", "Ruine"], optionColors: { Stadt: "blue", Ruine: "gray" } },
  { id: "secret", name: "Geheim", type: "select", options: ["Ja"], optionColors: { Ja: "red" }, access: { read: "owners", write: "owners" } },
];
{
  const d = await database(places);
  await act({ action: "database.update", pageId: places, version: d.version, fields, views: d.views });
}
const row = async (cells: { title: string; kind: string; secret?: string }) => createdResult(await act({ action: "row.create", pageId: places, cells })).id;
const harbour = await row({ title: "Hafenstadt", kind: "Stadt", secret: "Ja" });
const ruin = await row({ title: "Alte Feste", kind: "Ruine" });
await run("UPDATE rows SET icon=? WHERE id=?", "⚓", harbour);

test("record cards carry the icon and the mention colour, only for readers of the property", async () => {
  const refs = [{ pageId: places, rowId: harbour }, { pageId: places, rowId: ruin }];
  // Without the setting: no colour.
  let cards = await whiteboardRowCards(owner, refs);
  assert.equal(cards[harbour].icon, "⚓");
  assert.equal(cards[harbour].color, undefined);
  assert.ok(!("icon" in cards[ruin]));
  await act({ action: "database.settings", pageId: places, settings: { mentionColor: "kind" } });
  cards = await whiteboardRowCards(owner, refs);
  assert.equal(cards[harbour].color, "blue");
  assert.equal(cards[ruin].color, "gray");
  assert.equal((await whiteboardRowCards(viewer, refs))[harbour].color, "blue");
  // Coloured by a property the viewer may not read: the owner sees it, the viewer gets no colour.
  await act({ action: "database.settings", pageId: places, settings: { mentionColor: "secret" } });
  assert.equal((await whiteboardRowCards(owner, refs))[harbour].color, "red");
  const seen = (await whiteboardRowCards(viewer, refs))[harbour];
  assert.equal(seen.title, "Hafenstadt");
  assert.equal(seen.color, undefined);
  // Outside the workspace: nothing.
  assert.deepEqual(await whiteboardRowCards(stranger, refs), {});
  await act({ action: "database.settings", pageId: places, settings: { mentionColor: "kind" } });
});

const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
// A client of a board: sets elements and syncs them.
async function client(pageId: string, user: Identity = owner) {
  const { whiteboard, page } = await pageData(user, pageId);
  if (!whiteboard) throw new Error("Expected whiteboard data");
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(whiteboard.state, "base64"));
  let sent = Y.encodeStateVector(doc);
  const items = doc.getMap<Y.Map<unknown>>("items");
  return {
    page,
    set(key: string, props: Partial<WhiteboardItem>) {
      let map = items.get(key);
      if (!map) {
        map = new Y.Map<unknown>();
        items.set(key, map);
      }
      for (const [k, v] of Object.entries(props)) if (v === undefined) map.delete(k);
      else map.set(k, v);
    },
    remove(key: string) {
      items.delete(key);
    },
    async sync() {
      const vector = Y.encodeStateVector(doc);
      const update = Y.encodeStateAsUpdate(doc, sent);
      sent = vector;
      const result = z.object({ state: z.string() }).parse(await command(user, { action: "whiteboard.sync", pageId, generation: whiteboard.generation, update: b64(update), vector: b64(vector) }));
      Y.applyUpdate(doc, Buffer.from(result.state, "base64"), "remote");
    },
  };
}
const card = (props: Partial<WhiteboardItem>): Partial<WhiteboardItem> => ({ type: "card", x: 0, y: 0, w: 260, h: 110, z: 1, ...props });

test("a pin is an ordinary card element with its look stored, drawn as a pin in the export", async () => {
  const map = await page("Weltkarte", "whiteboard");
  const c = await client(map);
  c.set("pin1", card({ pageId: places, rowId: harbour, fill: "#e0782c" }));
  c.set("pin1", pins.cardStylePatch({ type: "card", rowId: harbour }, "pin", "Hafenstadt"));
  await c.sync();
  const stored = (await whiteboardSnapshotItems(c.page)).find((i) => i.id === "pin1")!;
  assert.equal(stored.cardStyle, "pin");
  assert.equal(stored.h, pins.PIN_MARKER);
  assert.equal(stored.rowId, harbour);
  const svg = whiteboardSvg([stored], {
    image: () => null,
    page: () => ({ title: "Orte", kind: "database" }),
    record: () => ({ title: "Hafenstadt", database: "Orte", icon: "⚓", color: "teal" }),
    label: (de) => de,
  }) ?? "";
  assert.ok(svg.includes("Hafenstadt") && svg.includes("⚓") && svg.includes(pins.PIN_COLORS.teal), svg);
  assert.ok(!svg.includes(`<div class="wb-card-body"`));
  // Back to the card.
  c.set("pin1", pins.cardStylePatch(stored, "card", "Hafenstadt"));
  await c.sync();
  const back = (await whiteboardSnapshotItems(c.page)).find((i) => i.id === "pin1")!;
  assert.equal(back.cardStyle, undefined);
  assert.equal(back.w, 260);
  await act({ action: "page.delete", pageId: map });
});

test("which elements count as cards of a page or record", () => {
  const P = "00000000-0000-4000-8000-000000000001",
    R = "00000000-0000-4000-8000-000000000002";
  const pin = { id: "b", type: "card", pageId: P, rowId: R, cardStyle: "pin" } as const;
  assert.deepEqual(
    boardCardRefs([
      { id: "a", type: "card", pageId: P },
      pin,
      { id: "c", type: "card", pageId: P, covered: true },
      { id: "d", type: "sticky", pageId: P },
      { id: "e", type: "card", pageId: "nope" },
      { id: "f", type: "card", pageId: P, rowId: "nope" },
    ]),
    [
      { itemId: "a", pageId: P, rowId: "" },
      { itemId: "b", pageId: P, rowId: R },
    ],
  );
});

test("a page and a record list the boards with a card of them – only boards the reader may open", async () => {
  const lore = await page("Weltgeschichte");
  const atlas = await page("Atlas", "whiteboard"),
    secretMap = await page("Geheime Karte", "whiteboard", privateSpace);
  const a = await client(atlas);
  a.set("h1", card({ pageId: places, rowId: harbour, cardStyle: "pin" }));
  a.set("h2", card({ pageId: places, rowId: harbour }));
  a.set("l1", card({ pageId: lore, w: 280, h: 80 }));
  a.set("r1", card({ pageId: places, rowId: ruin, covered: true }));
  await a.sync();
  const s = await client(secretMap);
  s.set("h", card({ pageId: places, rowId: harbour, cardStyle: "pin" }));
  await s.sync();

  // The owner sees both boards, the viewer only the one in the team space.
  const owners = await boardBacklinks(owner, places, harbour);
  assert.deepEqual(owners.map((b) => b.title).sort(), ["Atlas", "Geheime Karte"]);
  const atlasEntry = owners.find((b) => b.id === atlas)!;
  assert.equal(atlasEntry.cards, 2);
  assert.ok(["h1", "h2"].includes(atlasEntry.itemId));
  assert.deepEqual((await boardBacklinks(viewer, places, harbour)).map((b) => b.title), ["Atlas"]);
  // A page card of a document: listed with the page.
  assert.deepEqual((await boardBacklinks(viewer, lore)).map((b) => ({ title: b.title, itemId: b.itemId })), [{ title: "Atlas", itemId: "l1" }]);
  // The database itself has no card – its records' cards are not cards of it.
  assert.deepEqual(await boardBacklinks(owner, places), []);
  // Covered cards stay out until uncovered.
  assert.deepEqual(await boardBacklinks(owner, places, ruin), []);
  a.set("r1", { covered: undefined });
  await a.sync();
  assert.deepEqual((await boardBacklinks(owner, places, ruin)).map((b) => b.title), ["Atlas"]);
  // The record view's context carries the part.
  const context = await recordContext(viewer, places, harbour);
  const { boards } = z.object({ boards: z.array(z.object({ title: z.string() })) }).parse(context.whiteboards);
  assert.deepEqual(boards.map((b) => b.title), ["Atlas"]);

  // Not for people who may not read the page or record.
  await assert.rejects(boardBacklinks(stranger, places, harbour), /nicht gefunden|Berechtigung/);
  await act({ action: "row.access", pageId: places, rowId: ruin, access: "private", grants: [] });
  await assert.rejects(boardBacklinks(viewer, places, ruin), /nicht gefunden/);
  assert.equal((await boardBacklinks(owner, places, ruin)).length, 1);

  // Removing the cards takes the board off the list.
  a.remove("h1");
  a.remove("h2");
  await a.sync();
  assert.deepEqual((await boardBacklinks(owner, places, harbour)).map((b) => b.title), ["Geheime Karte"]);
  // A board in the trash is not listed.
  await act({ action: "page.delete", pageId: secretMap });
  assert.deepEqual(await boardBacklinks(owner, places, harbour), []);
});

test("the data step reads the cards of existing boards; the index follows every write", async () => {
  const sea = await page("Seekarte", "whiteboard");
  const c = await client(sea);
  c.set("x", card({ pageId: places, rowId: ruin, cardStyle: "pin" }));
  await c.sync();
  await drainBoardCards();
  assert.ok(await one("SELECT 1 AS found FROM whiteboard_cards WHERE board_id=? AND item_id='x'", sea));
  // As before schema 199: an empty index, nothing marked.
  await run("DELETE FROM whiteboard_cards");
  await run("DELETE FROM whiteboard_card_dirty");
  assert.deepEqual(await boardBacklinks(owner, places, ruin), []);
  await run("DELETE FROM data_migrations WHERE name=?", WHITEBOARD_CARDS_STEP);
  await runDataSteps([WHITEBOARD_CARDS_STEP]);
  assert.ok(await one("SELECT 1 AS done FROM data_migrations WHERE name=?", WHITEBOARD_CARDS_STEP), "the step failed");
  assert.ok((await all("SELECT board_id FROM whiteboard_card_dirty")).length >= 1);
  assert.deepEqual((await boardBacklinks(owner, places, ruin)).map((b) => b.title).sort(), ["Atlas", "Seekarte"]);
  // A board deleted for good takes its cards along.
  await run("DELETE FROM pages WHERE id=?", sea);
  assert.equal(await one("SELECT 1 AS found FROM whiteboard_cards WHERE board_id=?", sea), undefined);
});
