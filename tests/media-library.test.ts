import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-media-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database } = await import("../modules/api/api");
const { mediaLibrary, mediaNames, MEDIA_PAGE } = await import("../modules/files/media-library");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run(
    "INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)",
    uid,
    uid,
    name,
    `${name}@example.test`,
  );
  return {
    id: uid,
    name,
    email: `${name}@example.test`,
    groups: [],
    isAdmin: false,
    disabled: 0,
    created_at: "",
  };
}
const owner = await account("media-owner"),
  member = await account("media-member"),
  stranger = await account("media-stranger");
const wid = await createWorkspace(owner.id, "Medien");
await run("INSERT INTO members VALUES(?,?,?)", wid, member.id, "viewer");
const act = async <Input extends { action: string }>(input: Input) =>
  await command(owner, input);
const team = (await bootstrap(owner, wid)).spaces[0].id;
const privateSpace = createdResult(await act({
  action: "space.create",
  workspaceId: wid,
  name: "Privat",
  private: true,
})).id;
const page = async (title: string, spaceId = team) =>
  createdResult(await act({ action: "page.create", workspaceId: wid, spaceId, title })).id;
const file = async (pageId: string, name: string, mime: string, size = 2048) =>
  await run(
    "INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)",
    id(),
    pageId,
    name,
    mime,
    size,
    owner.id,
  );

test("the media overview lists readable files with type and name filters", async () => {
  const shared = await page("Galerie"),
    hidden = await page("Gehälter", privateSpace),
    trashed = await page("Alt");
  await file(shared, "Urlaub.jpg", "image/jpeg");
  await file(shared, "Vortrag.mp4", "video/mp4");
  await file(shared, "Protokoll.pdf", "application/pdf");
  await file(shared, "Daten.csv", "text/csv");
  await file(hidden, "Gehalt.pdf", "application/pdf");
  await file(trashed, "Weg.png", "image/png");
  await command(owner, { action: "page.delete", pageId: trashed });
  const names = async (as: Identity, options = {}) =>
    (await mediaLibrary(as, wid, options))
      .items.map((i) => i.name)
      .sort();
  assert.deepEqual(await names(member), [
    "Daten.csv",
    "Protokoll.pdf",
    "Urlaub.jpg",
    "Vortrag.mp4",
  ]);
  assert.ok((await names(owner)).includes("Gehalt.pdf"));
  assert.deepEqual(await names(member, { kind: "pdf" }), ["Protokoll.pdf"]);
  assert.deepEqual(await names(member, { kind: "image" }), ["Urlaub.jpg"]);
  assert.deepEqual(await names(member, { kind: "other" }), ["Daten.csv"]);
  assert.deepEqual(await names(member, { query: "URLAUB" }), ["Urlaub.jpg"]);
  const result = await mediaLibrary(member, wid);
  assert.equal(result.total, 4);
  assert.equal(result.bytes, 4 * 2048);
  const photo = result.items.find((i) => i.name === "Urlaub.jpg")!;
  assert.equal(photo.kind, "image");
  assert.equal(photo.pageTitle, "Galerie");
  assert.match(photo.url, /^\/api\/files\/[0-9a-f-]{36}$/);
  // "Als Datenbank" in the file's menu (#796): only on spreadsheets, only
  // for whoever may create a database next to its page – not a viewer.
  assert.equal(photo.asDatabase, undefined);
  assert.equal(result.items.find((i) => i.name === "Daten.csv")!.asDatabase, false);
  assert.equal((await mediaLibrary(owner, wid)).items.find((i) => i.name === "Daten.csv")!.asDatabase, true);
  await assert.rejects(
    async () => await mediaLibrary(stranger, wid),
    /Mitglied|Zugriff|Berechtigung/i,
  );
});

test("the media overview pages through large libraries", async () => {
  const many = await page("Viele");
  for (let i = 0; i < MEDIA_PAGE + 5; i++)
    await file(many, `bild-${i}.png`, "image/png", 1);
  const first = await mediaLibrary(owner, wid, { query: "bild-" });
  assert.equal(first.items.length, MEDIA_PAGE);
  assert.equal(first.total, MEDIA_PAGE + 5);
  const second = await mediaLibrary(owner, wid, {
    query: "bild-",
    offset: MEDIA_PAGE,
  });
  assert.equal(second.items.length, 5);
  assert.equal(
    new Set([...first.items, ...second.items].map((i) => i.id)).size,
    MEDIA_PAGE + 5,
  );
});

test("a file that can't be deleted says why: a locked page, or a page this person can only read (#911)", async () => {
  const locked = await page("Gesperrte Seite mit einem sehr langen Namen, der nicht auf die Karte passt");
  await file(locked, "gesperrt.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  await act({ action: "page.update", pageId: locked, patch: { locked: true } });
  const open = await page("Offene Seite");
  await file(open, "offen.pdf", "application/pdf");
  const mine = (await mediaLibrary(owner, wid, { query: "gesperrt" })).items[0];
  assert.equal(mine.canDelete, false);
  assert.equal(mine.deleteBlocked, "locked");
  const free = (await mediaLibrary(owner, wid, { query: "offen.pdf" })).items[0];
  assert.equal(free.canDelete, true);
  assert.equal(free.deleteBlocked, undefined);
  const viewer = (await mediaLibrary(member, wid, { query: "offen.pdf" })).items[0];
  assert.equal(viewer.canDelete, false);
  assert.equal(viewer.deleteBlocked, "read-only");
});

// The "@" menu's file hits (GET /api/media?names=1): the first eight of the
// full list that are neither video nor sound, with the same rights and order.
const HITS = 8;
let added = 0;
const named = async (pageId: string, name: string, mime: string | null = "application/pdf", createdAt = "") => {
  const fid = id();
  await run(
    "INSERT INTO files(id,page_id,name,mime,size,created_by,created_at) VALUES(?,?,?,?,?,?,?)",
    fid,
    pageId,
    name,
    mime,
    2048,
    owner.id,
    // Each file a second newer than the one before.
    createdAt || new Date(Date.UTC(2030, 0, 1, 0, 0, added++)).toISOString().slice(0, 19).replace("T", " "),
  );
  return fid;
};
const suggested = async (as: Identity, query: string) => (await mediaNames(as, wid, { query })).items.map((i) => i.id);
// What the menu made of the full list before.
const fromFullList = async (as: Identity, query: string) =>
  (await mediaLibrary(as, wid, { query })).items.filter((i) => i.kind !== "video" && i.kind !== "audio").slice(0, HITS).map((i) => i.id);

test("the names of the files are the first eight of the full list, and nothing about their use", async () => {
  const doc = await page("Vorschläge");
  for (let i = 0; i < HITS + 4; i++) await named(doc, `Vorschlag ${i}.pdf`, i % 3 ? "image/png" : "application/pdf");
  await named(doc, "Vorschlag Ton.mp3", "audio/mpeg");
  await run("UPDATE documents SET html=? WHERE page_id=?", `<p><img src="/api/files/${(await suggested(owner, "vorschlag"))[0]}"></p>`, doc);
  const { items, ...rest } = await mediaNames(owner, wid, { query: "VORSCHLAG" });
  assert.deepEqual(rest, {});
  assert.equal(items.length, HITS);
  assert.deepEqual(items.map((i) => i.id), await fromFullList(owner, "vorschlag"));
  // No `unused`: this list does not look for uses, and a client that
  // believed a wrong one could move files in use to the trash.
  assert.deepEqual(items[0], { id: items[0].id, name: `Vorschlag ${HITS + 3}.pdf`, url: `/api/files/${items[0].id}`, kind: "image", pageTitle: "Vorschläge" });
  for (const item of items) assert.deepEqual(Object.keys(item).sort(), ["id", "kind", "name", "pageTitle", "url"]);
  assert.deepEqual(await suggested(owner, "gibt es nicht"), []);
  assert.deepEqual(await suggested(member, "vorschlag"), await fromFullList(member, "vorschlag"));
  await assert.rejects(async () => await mediaNames(stranger, wid, { query: "vorschlag" }), /Mitglied|Zugriff|Berechtigung/i);
});

test("a document behind many newer videos is named, a file without a type too", async () => {
  const doc = await page("Aufnahmen");
  const plan = await named(doc, "Aufnahme Plan.pdf");
  const untyped = await named(doc, "Aufnahme ohne Typ", null);
  for (let i = 0; i < MEDIA_PAGE + 1; i++) await named(doc, `Aufnahme ${i}.mp4`, "video/mp4");
  assert.deepEqual(await suggested(owner, "aufnahme"), [untyped, plan]);
  // The first 60 of the full list are all videos.
  assert.deepEqual(await fromFullList(owner, "aufnahme"), []);
});

test("files of the same second keep the order of the full list", async () => {
  const doc = await page("Stapel");
  for (let i = 0; i < HITS + 2; i++) await named(doc, `Stapel ${i}.pdf`, "application/pdf", "2031-01-01 00:00:00");
  assert.equal((await suggested(owner, "stapel")).length, HITS);
  assert.deepEqual(await suggested(owner, "stapel"), await fromFullList(owner, "stapel"));
});

test("files this person may not read do not take the place of those they may", async () => {
  const open = await page("Offen"),
    secret = await page("Geheim", privateSpace);
  const readable = await named(open, "Bericht offen.pdf");
  const removed = await named(open, "Bericht gelöscht.pdf");
  for (let i = 0; i < HITS + 2; i++) await named(secret, `Bericht geheim ${i}.pdf`);
  await act({ action: "file.delete", fileIds: [removed] });
  assert.deepEqual(await suggested(member, "bericht"), [readable]);
  assert.equal((await suggested(owner, "bericht")).length, HITS);
});

test("files only hidden records or hidden properties use are not named", async () => {
  const db = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Personal", kind: "database" })).id;
  await act({
    action: "database.update",
    pageId: db,
    version: (await database(db)).version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "files", name: "Dateien", type: "files" },
      { id: "secret", name: "Vertraulich", type: "files", access: { read: "owners", write: "owners" } },
    ],
    views: (await database(db)).views,
  });
  const shown = await named(db, "Akte sichtbar.pdf"),
    inRecord = await named(db, "Akte im privaten Eintrag.pdf"),
    inField = await named(db, "Akte im verborgenen Feld.pdf");
  await act({ action: "row.create", pageId: db, cells: { title: "Offen", files: [`/api/files/${shown}`], secret: [`/api/files/${inField}`] } });
  const row = createdResult(await act({ action: "row.create", pageId: db, cells: { title: "Privat", files: [`/api/files/${inRecord}`] } })).id;
  await act({ action: "row.access", pageId: db, rowId: row, access: "private", grants: [] });
  assert.deepEqual(await suggested(member, "akte"), [shown]);
  assert.deepEqual(await suggested(owner, "akte"), [inField, inRecord, shown]);
});

test("the media overview and the names leave out locked journals, encrypted spaces and pages not shared with a guest", async () => {
  const guest = await account("media-guest");
  await run("INSERT INTO members VALUES(?,?,?)", wid, guest.id, "viewer");
  await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, guest.id);
  const shared = await page("Für den Gast"),
    unshared = await page("Nur intern");
  await act({ action: "grant.set", resourceId: shared, userId: guest.id, role: "viewer" });
  const journal = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Tagebuch", kind: "journal" })).id;
  const below = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Notiz", parentId: journal })).id;
  const vault = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Tresor" })).id;
  const sealed = await page("Verschlüsselt", vault);
  const forGuest = await named(shared, "Beleg geteilt.pdf"),
    internal = await named(unshared, "Beleg intern.pdf"),
    inJournal = await named(journal, "Beleg im Journal.pdf"),
    belowJournal = await named(below, "Beleg unter dem Journal.pdf"),
    encrypted = await named(sealed, "Beleg im Tresor.pdf");
  const reads = async (as: Identity, expected: string[]) => {
    assert.deepEqual((await mediaLibrary(as, wid, { query: "beleg" })).items.map((i) => i.id), expected);
    assert.deepEqual(await fromFullList(as, "beleg"), expected);
    assert.deepEqual(await suggested(as, "beleg"), expected);
  };
  // Without a lock everybody who may read the page sees its file.
  for (const as of [owner, member]) await reads(as, [encrypted, belowJournal, inJournal, internal, forGuest]);
  await reads(guest, [forGuest]);

  await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
  await act({ action: "journal.lock", pageId: journal, pin: "471108" });
  await act({ action: "journal.relock", pageId: journal });
  for (const as of [owner, member]) await reads(as, [internal, forGuest]);
  await reads(guest, [forGuest]);
  // Whoever entered the PIN sees the journal's files again, nobody else.
  await command(member, { action: "journal.unlock", pageId: journal, pin: "471108" });
  await reads(member, [belowJournal, inJournal, internal, forGuest]);
  await reads(owner, [internal, forGuest]);
});
