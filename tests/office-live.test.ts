// Flowplan's own office editors (modules/office/office-live.ts, app/api/office/files):
// the order of the updates, who may send them, one version per session, what
// happens when somebody uploads another version, and that everything kept
// counts for the person and the workspace.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-office-live-"));
process.env.APP_URL = "http://flowplan.test";
process.env.BETTER_AUTH_SECRET ||= Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
delete process.env.OFFICE_SERVER_URL;

const { one, run, id } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { blankOfficeFile } = await import("../modules/office/office-blank");
const { newOfficeFile } = await import("../modules/folders/office-new");
const { withContentLocale } = await import("../modules/platform/content-locale");
const { officeOffer } = await import("../modules/office/office-server");
const { currentLock, lockFile, unlockFile } = await import("../modules/office/office-locks");
const { listFileVersions, replaceFileContent } = await import("../modules/file-versions/file-versions");
const { watchChanges, tick } = await import("../modules/workspaces/workspace-live");
const { readUpload, uploadsDir } = await import("../modules/platform/storage");
const { unzip } = await import("../modules/office/ui/sheet/package");
const { incomingDir } = await import("../modules/files/multipart-stream");
const { setUserLimits, userBytes } = await import("../modules/admin/user-limits");
const { workspaceBytes } = await import("../modules/instance/workspace-quota");
const live = await import("../modules/office/office-live");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,1)", uid, uid, name, `${uid}@example.test`);
  return { id: uid, name, email: "", disabled: 0, created_at: "", groups: [], isAdmin: false };
}
const owner = await person("Olga"),
  editor = await person("Emil"),
  viewer = await person("Vera"),
  stranger = await person("Stefan");
const wid = await createWorkspace(owner.id, "Office");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const folder = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, title: "Ordner", kind: "folder" })).id;
const sheet = async (name: string) => (await newOfficeFile(owner, { pageId: folder, kind: "sheet", name })).id;
const incoming = (more = "") => {
  mkdirSync(incomingDir(uploadsDir()), { recursive: true });
  const path = join(incomingDir(uploadsDir()), id());
  const data = Buffer.concat([blankOfficeFile("xlsx"), Buffer.from(more)]);
  writeFileSync(path, data);
  return { path, size: data.length, head: data.subarray(0, 64) };
};
const client = id();
let ops = 0;
const push = (user: Identity, file: string, generation: string, text: string, op = `op-${++ops}`) => live.pushOfficeUpdate(user, file, { generation, client, op, data: Buffer.from(text) });
const refusal = (status: number) => (e: { status?: number }) => e.status === status;
after(() => {});

test("without an office server Flowplan's own editors are offered, unless switched off", async () => {
  assert.deepEqual((await officeOffer())?.edit, ["docx", "xlsx", "pptx"]);
  assert.equal((await officeOffer())?.own, true);
  await saveInstanceSettings({ officeEditors: false });
  assert.equal(await officeOffer(), null);
  await saveInstanceSettings({ officeEditors: true });
});

test("updates keep one order, are handed on and are not doubled by a repeated request", async () => {
  const file = await sheet("Reihenfolge");
  const a = await live.openOfficeLive(owner, file),
    b = await live.openOfficeLive(editor, file);
  assert.equal(a.mode, "edit");
  assert.equal(a.room!.generation, b.room!.generation);
  const heard: { type: string; seq?: number; data?: string }[] = [];
  const stop = live.watchOffice(file, id(), (event) => heard.push(JSON.parse(event.slice(6))));
  const g = a.room!.generation;
  const seqs = await Promise.all(["a", "b", "c"].map((t, i) => push(i % 2 ? editor : owner, file, g, t)));
  assert.deepEqual(seqs.map((s) => s.seq).sort(), [1, 2, 3]);
  const again = await push(owner, file, g, "a", "same");
  assert.deepEqual(await push(owner, file, g, "a", "same"), again);
  const { updates, lastSeq } = await live.officeUpdates(viewer, file, g, 1);
  assert.equal(lastSeq, 4);
  assert.deepEqual(updates.map((u) => u.seq), [2, 3, 4]);
  assert.deepEqual(heard.filter((h) => h.type === "update").map((h) => h.seq), [1, 2, 3, 4]);
  stop();
});

test("only who may edit sends updates; who may not read finds nothing", async () => {
  const file = await sheet("Rechte");
  const { room } = await live.openOfficeLive(owner, file);
  const seen = await live.openOfficeLive(viewer, file);
  assert.equal(seen.mode, "view");
  assert.equal(seen.room!.generation, room!.generation);
  await assert.rejects(push(viewer, file, room!.generation, "x"), refusal(403));
  await assert.rejects(live.openOfficeLive(stranger, file), refusal(403));
  await assert.rejects(live.officeUpdates(stranger, file, room!.generation, 0), refusal(403));
  await assert.rejects(live.tellOfficePresence(stranger, file, client, {}), refusal(403));
});

test("two saves on their way at once: the file is never older than what the room calls saved", async () => {
  for (let round = 0; round < 8; round++) {
    const file = await sheet(`Zugleich ${round}`);
    const g = (await live.openOfficeLive(owner, file)).room!.generation;
    await push(owner, file, g, "one");
    await push(owner, file, g, "two");
    await live.storeOfficeState(owner, file, g, 2, Buffer.from("state 2"));
    const save = (seq: number) => live.saveOfficeFile(seq === 1 ? owner : editor, file, g, seq, incoming(`save ${seq}`));
    const saves = round % 2 ? [save(1), save(2)] : [save(2), save(1)];
    await Promise.allSettled(saves);
    const stored = (await one<{ content_key: string | null }>("SELECT content_key FROM files WHERE id=?", file))!;
    const { savedSeq } = (await live.openOfficeLive(owner, file)).room!;
    assert.ok((await readUpload(stored.content_key ?? file))!.toString("latin1").endsWith(`save ${savedSeq}`));
    // The older one, sent again after a lost answer, changes nothing.
    if (savedSeq === 2) assert.equal((await live.saveOfficeFile(owner, file, g, 1, incoming("save 1"))).savedSeq, 2);
  }
});

test("who reads the file through another page does not learn of the page it lies on", async () => {
  const hidden = createdResult(await command(owner, { action: "space.create", workspaceId: wid, name: "Privat", private: true })).id;
  const secret = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: hidden, title: "Geheimer Ordner", kind: "folder" })).id;
  const shown = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, title: "Offen", kind: "document" })).id;
  const file = (await newOfficeFile(owner, { pageId: secret, kind: "document", name: "Verlinkt" })).id;
  await run("INSERT INTO file_links(file_id,page_id,created_by,created_at) VALUES(?,?,?,?)", file, shown, owner.id, 1);
  await run("UPDATE pages SET cover=? WHERE id=?", `/api/files/${file}`, shown);
  const seen = await live.openOfficeLive(viewer, file);
  assert.deepEqual([seen.mode, seen.page], ["view", null]);
  assert.equal((await live.officeStillOpen(viewer, file, null, false))!.page, null);
  assert.equal((await live.openOfficeLive(owner, file)).page!.title, "Geheimer Ordner");
});

test("the saves of a session are one version; it ends once all is saved and nobody is there", async () => {
  const file = await sheet("Speichern");
  const { room } = await live.openOfficeLive(owner, file),
    g = room!.generation;
  await push(owner, file, g, "one");
  await assert.rejects(live.saveOfficeFile(owner, file, g, 1, incoming("1")), refusal(400), "the state comes first");
  await live.storeOfficeState(owner, file, g, 1, Buffer.from("state 1"));
  assert.equal((await live.saveOfficeFile(owner, file, g, 1, incoming("1"))).savedSeq, 1);
  await push(editor, file, g, "two");
  await live.storeOfficeState(editor, file, g, 2, Buffer.from("state 2"));
  await live.saveOfficeFile(editor, file, g, 2, incoming("2"));
  assert.equal(Number((await one<{ n: number }>("SELECT count(*) n FROM file_versions WHERE file_id=?", file))!.n), 0, "the new file's empty content is no version");
  assert.equal((await live.officeState(viewer, file, g))!.data.toString(), "state 2");
  assert.ok(await currentLock(file));
  // Unsaved changes keep the room, however long nobody is there.
  await push(owner, file, g, "three");
  await live.officeLiveRound(Date.now() + 3_600_000);
  const later = await live.openOfficeLive(owner, file, false, Date.now() + 3_600_000);
  assert.deepEqual(later.room, { generation: g, lastSeq: 3, savedSeq: 2, stateSeq: 2 });
  await live.storeOfficeState(owner, file, g, 3, Buffer.from("state 3"));
  await live.saveOfficeFile(owner, file, g, 3, incoming("3"));
  await live.officeLiveRound(Date.now() + 7_300_000);
  assert.equal(await one("SELECT 1 FROM office_rooms WHERE file_id=?", file), undefined);
  assert.equal(await currentLock(file, Date.now()), null);
  // The next session keeps what was there as an earlier version.
  const next = await live.openOfficeLive(owner, file);
  assert.notEqual(next.room!.generation, g);
  await push(owner, file, next.room!.generation, "four");
  await live.storeOfficeState(owner, file, next.room!.generation, 1, Buffer.from("state"));
  await live.saveOfficeFile(owner, file, next.room!.generation, 1, incoming("4"));
  assert.equal(Number((await one<{ n: number }>("SELECT count(*) n FROM file_versions WHERE file_id=?", file))!.n), 1);
});

const upload = async (user: Identity, file: string, more = "other") => {
  const row = (await one<{ name: string; mime: string }>("SELECT name,mime FROM files WHERE id=?", file))!;
  return await replaceFileContent(user, file, { ...incoming(more), ...row });
};
type Heard = { type: string; seq?: number; generation?: string | null; data?: unknown; version?: number };
const listen = (file: string, options: Parameters<typeof live.watchOffice>[3] = {}, name = id()) => {
  const heard: Heard[] = [];
  return { heard, name, stop: live.watchOffice(file, name, (event) => heard.push(JSON.parse(event.slice(6))), options) };
};
const settled = () => new Promise((done) => setTimeout(done, 50));

test("another version uploaded meanwhile ends the session, and the open windows hear of it at once", async () => {
  const file = await sheet("Fremd");
  const { room } = await live.openOfficeLive(owner, file),
    g = room!.generation;
  await push(owner, file, g, "one");
  const { heard, stop } = listen(file);
  assert.ok(await currentLock(file));
  await upload(editor, file);
  await settled();
  assert.deepEqual(heard.map((h) => [h.type, h.generation]), [["gone", g], ["gone", null]]);
  assert.equal(await currentLock(file), null, "free for other programs");
  await assert.rejects(push(owner, file, g, "two"), refusal(409));
  assert.equal(await live.officeStillOpen(owner, file, g, true), null);
  stop();
});

test("changes that were in no file yet when another version came are kept as a version", async () => {
  const file = await sheet("Gerettet");
  const { room } = await live.openOfficeLive(editor, file),
    g = room!.generation;
  await push(editor, file, g, "one");
  await live.storeOfficeState(editor, file, g, 1, Buffer.from("state 1"));
  await live.saveOfficeFile(editor, file, g, 1, incoming("1"));
  await push(editor, file, g, "two");
  const { version } = await upload(owner, file, "uploaded");
  // Somebody who only looks sees the new version; the changes wait.
  const seen = await live.openOfficeLive(viewer, file);
  assert.deepEqual([seen.room, seen.rescue, seen.file.version], [null, undefined, version]);
  // The next one who may write gets them, with the content they began with.
  const next = await live.openOfficeLive(owner, file);
  assert.deepEqual([next.rescue, next.room], [true, { generation: g, lastSeq: 2, savedSeq: 1, stateSeq: 1 }]);
  assert.match(next.file.url!, /\?fileVersion=/);
  assert.equal((await live.officeUpdates(owner, file, g, 1)).updates.length, 1);
  await assert.rejects(live.saveOfficeFile(owner, file, g, 1, incoming("not all")), refusal(409));
  assert.equal((await live.saveOfficeFile(owner, file, g, 2, incoming("rescued"))).kept, true);
  await assert.rejects(live.saveOfficeFile(editor, file, g, 2, incoming("again")), refusal(409), "only once");
  const { versions } = await listFileVersions(owner, file);
  assert.deepEqual(
    versions.map((v) => [v.version, v.size]),
    [
      [version + 1, incoming("uploaded").size],
      [version, incoming("rescued").size],
      [version - 1, incoming("1").size],
    ],
  );
  assert.equal(versions[1].createdBy!.id, editor.id, "whoever wrote them");
  const fresh = await live.openOfficeLive(owner, file);
  assert.equal(fresh.rescue, undefined);
  assert.notEqual(fresh.room!.generation, g);
  assert.equal(fresh.note, undefined);
});

test("where no versions are kept, the changes stay until they are given up, and that is said", async () => {
  await saveInstanceSettings({ fileVersionsMax: 0 });
  const file = await sheet("Ohne Versionen");
  const { room } = await live.openOfficeLive(owner, file),
    g = room!.generation;
  await push(owner, file, g, "one");
  await live.storeOfficeState(owner, file, g, 1, Buffer.from("state 1"));
  await upload(editor, file);
  assert.equal((await live.openOfficeLive(owner, file)).rescue, true);
  assert.equal((await live.saveOfficeFile(owner, file, g, 1, incoming("mine"))).kept, false);
  assert.equal((await live.openOfficeLive(owner, file)).rescue, true);
  const next = await live.openOfficeLive(owner, file, false, Date.now(), true);
  assert.equal(next.note, live.OFFICE_LIVE_TEXTS.lost);
  assert.notEqual(next.room!.generation, g);
  await saveInstanceSettings({ fileVersionsMax: 20 });
});

test("the file is locked from the first change until the last window closes", async () => {
  const file = await sheet("Sperre");
  const { room } = await live.openOfficeLive(owner, file),
    g = room!.generation;
  const a = listen(file, { editing: true }),
    b = listen(file, { editing: true });
  await live.officeStillOpen(owner, file, g, true);
  assert.equal(await currentLock(file), null, "only opened");
  await push(owner, file, g, "one");
  assert.ok(await currentLock(file));
  await live.leaveOffice(owner, file, a.name, g, []);
  assert.ok(await currentLock(file), "somebody else still writes");
  assert.deepEqual(b.heard.at(-1), { type: "presence", client: a.name, user: { id: owner.id, name: owner.name }, data: null });
  // Asked by the browser before it closes, it sends what waits and stays.
  await live.leaveOffice(owner, file, b.name, g, [{ op: "last-1", data: Buffer.from("two").toString("base64") }], true);
  assert.ok(await currentLock(file), "it may still stay");
  // What the last window had not sent comes with its goodbye, once.
  const last = { op: "last-1", data: Buffer.from("two").toString("base64") };
  await live.leaveOffice(owner, file, b.name, g, [last, { op: "last-2", data: Buffer.from("three").toString("base64") }]);
  assert.deepEqual(await push(owner, file, g, "two", last.op), { seq: 2 });
  assert.equal((await live.openOfficeLive(viewer, file)).room!.lastSeq, 3);
  await live.leaveOffice(owner, file, b.name, g, []);
  assert.equal(await currentLock(file), null, "free although not all is in the file");
  // A window that is gone without a word does not hold it for long.
  await push(owner, file, g, "four");
  assert.equal(await currentLock(file, Date.now() + 2 * 60_000), null);
  a.stop();
  b.stop();
});

test("a file another program holds is only shown, until it is free again", async () => {
  const file = await sheet("Netzlaufwerk");
  await lockFile(file, "other");
  const opened = await live.openOfficeLive(owner, file);
  assert.deepEqual([opened.mode, opened.busy, opened.room], ["view", live.OFFICE_LIVE_TEXTS.busy, null]);
  const now = async () => (await live.officeStillOpen(owner, file, null, false, Date.now(), opened.file.version))!;
  assert.equal((await now()).free, false);
  await unlockFile(file, "other");
  assert.deepEqual([(await now()).free, (await now()).canEdit], [true, true]);
  // Taken between opening and the first change.
  const { room } = await live.openOfficeLive(owner, file);
  await lockFile(file, "other");
  await assert.rejects(push(owner, file, room!.generation, "x"), refusal(409));
  assert.ok(await live.officeStillOpen(owner, file, room!.generation, true), "the room goes on");
});

test("whoever may not read the file any more hears nothing of the next change", async () => {
  const space = createdResult(await command(owner, { action: "space.create", workspaceId: wid, name: "Privat", private: true })).id;
  const place = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, title: "Umzug", kind: "folder" })).id;
  const file = (await newOfficeFile(owner, { pageId: place, kind: "sheet", name: "Entzug" })).id;
  const { room } = await live.openOfficeLive(owner, file),
    g = room!.generation;
  let asked = 0;
  const check = async () => {
    asked++;
    try {
      return !!(await live.officeStillOpen(editor, file, g, false));
    } catch {
      // Not to be read any more.
      return false;
    }
  };
  const b = listen(file, { check });
  let told = 0;
  const unfollow = watchChanges(({ trees }) => trees.has("*") && told++);
  await tick();
  await push(owner, file, g, "one");
  await push(owner, file, g, "two");
  assert.deepEqual([b.heard.map((h) => h.seq), asked], [[1, 2], 1], "asked once, not with every change");
  told = 0;
  await command(owner, { action: "page.move", pageId: place, spaceId: space, parentId: null });
  await push(owner, file, g, "three");
  assert.deepEqual(b.heard.map((h) => h.seq), [1, 2]);
  await tick();
  assert.ok(told, "the open streams are told to ask again");
  unfollow();
  b.stop();
});

test("changes and states count for the person and the workspace, and a full storage refuses them", async () => {
  const file = await sheet("Speicher");
  const { room } = await live.openOfficeLive(editor, file),
    g = room!.generation;
  const before = await userBytes(editor.id),
    space = await workspaceBytes(wid);
  await push(editor, file, g, "x".repeat(1000));
  await live.storeOfficeState(editor, file, g, 1, Buffer.alloc(5000, 1));
  assert.equal((await userBytes(editor.id)) - before, 6000);
  assert.equal((await workspaceBytes(wid)) - space, 6000);
  await setUserLimits(editor.id, { storageMb: 1 });
  await assert.rejects(push(editor, file, g, "x".repeat(1024 * 1024)), refusal(413));
  await assert.rejects(live.storeOfficeState(editor, file, g, 2, Buffer.alloc(10)), refusal(400));
  await push(editor, file, g, "y");
  await assert.rejects(live.storeOfficeState(editor, file, g, 2, Buffer.alloc(2 * 1024 * 1024)), refusal(413));
  await setUserLimits(editor.id, {});
});

test("a new file starts with what was chosen, only what fits its kind", async () => {
  const made = await newOfficeFile(owner, { pageId: folder, kind: "sheet", name: "Haushalt", start: "budget" });
  const empty = await newOfficeFile(owner, { pageId: folder, kind: "sheet", name: "Leer" });
  const size = async (file: string) => (await one<{ size: number }>("SELECT size FROM files WHERE id=?", file))!.size;
  assert.ok((await size(made.id)) > (await size(empty.id)));
  // The day it is where the person is, not the server's (in UTC).
  const dated = await newOfficeFile(owner, { pageId: folder, kind: "sheet", name: "Rechnung", start: "invoice", today: "2031-05-06" });
  const cells = new TextDecoder().decode((await unzip(new Uint8Array((await readUpload(dated.id))!))).get("xl/worksheets/sheet1.xml"));
  assert.match(cells, new RegExp(`<v>${Date.UTC(2031, 4, 6) / 86400000 + 25569}</v>`));
  // In the language of the person, not only in German and English.
  const french = await withContentLocale("fr", () => newOfficeFile(owner, { pageId: folder, kind: "sheet", name: "Facture", start: "invoice" }));
  assert.match(new TextDecoder().decode((await unzip(new Uint8Array((await readUpload(french.id))!))).get("xl/sharedStrings.xml")), />Numéro de facture</);
  await assert.rejects(newOfficeFile(owner, { pageId: folder, kind: "sheet", name: "Falsch", start: "invoice", today: "6.5.2031" }));
  await assert.rejects(newOfficeFile(owner, { pageId: folder, kind: "slides", name: "Falsch", start: "budget" }), refusal(400));
  await assert.rejects(newOfficeFile(owner, { pageId: folder, kind: "sheet", name: "Falsch", start: "../budget" }));
  await assert.rejects(newOfficeFile(viewer, { pageId: folder, kind: "sheet", name: "Falsch", start: "budget" }), (e: { status?: number }) => e.status! >= 400);
});
