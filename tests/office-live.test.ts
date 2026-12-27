// Flowplan's own office editors (lib/office-live.ts, app/api/office/files):
// the order of the updates, who may send them, one version per session, what
// happens when somebody uploads another version, and that everything kept
// counts for the person and the workspace.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-office-live-"));
process.env.APP_URL = "http://flowplan.test";
process.env.BETTER_AUTH_SECRET ||= Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
delete process.env.OFFICE_SERVER_URL;

const { one, run, id } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { saveInstanceSettings } = await import("../lib/instance-settings");
const { blankOfficeFile } = await import("../lib/office-blank");
const { newOfficeFile } = await import("../lib/office-new");
const { withContentLocale } = await import("../lib/content-locale");
const { officeOffer } = await import("../lib/office-server");
const { currentLock } = await import("../lib/office-locks");
const { replaceFileContent } = await import("../lib/file-versions");
const { readUpload, uploadsDir } = await import("../lib/storage");
const { unzip } = await import("../components/office/sheet/package");
const { incomingDir } = await import("../lib/multipart-stream");
const { setUserLimits, userBytes } = await import("../lib/user-limits");
const { workspaceBytes } = await import("../lib/instance-ops");
const live = await import("../lib/office-live");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,email_verified) VALUES(?,?,?,?,1)", uid, uid, name, `${uid}@example.test`);
  return { id: uid, name, email: "", disabled: 0, created_at: "", groups: [], isAdmin: false } as unknown as Identity;
}
const owner = await person("Olga"),
  editor = await person("Emil"),
  viewer = await person("Vera"),
  stranger = await person("Stefan");
const wid = await createWorkspace(owner.id, "Office");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const folder = ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, title: "Ordner", kind: "folder" })) as { id: string }).id;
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

test("another version uploaded meanwhile ends the session", async () => {
  const file = await sheet("Fremd");
  const { room } = await live.openOfficeLive(owner, file),
    g = room!.generation;
  await push(owner, file, g, "one");
  const row = (await one<{ name: string; mime: string }>("SELECT name,mime FROM files WHERE id=?", file))!;
  await replaceFileContent(editor, file, { ...incoming("other"), ...row });
  await assert.rejects(push(owner, file, g, "two"), refusal(409));
  assert.equal(await live.officeStillOpen(owner, file, g, true), null);
  assert.notEqual((await live.openOfficeLive(owner, file)).room!.generation, g);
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
