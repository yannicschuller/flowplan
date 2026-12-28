// Every stored file counts towards the storage of the person it is booked on
// and the workspace's quota, whichever way it came in; and once, not twice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdResult } from "./helpers/created-result";
import type { Identity } from "../modules/shared/types";
const dir = mkdtempSync(join(tmpdir(), "flowplan-storage-counting-"));
process.env.FLOWPLAN_DATA_DIR = dir;
const { id, one, run, transaction } = await import("../modules/platform/db");
const { bootstrap, command, database } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { writeZip } = await import("../modules/import-export/archive");
const { setWorkspaceQuota } = await import("../modules/admin/instance-ops");
const { workspaceBytes } = await import("../modules/instance/workspace-quota");
const { setUserLimits, userBytes, usersUsage } = await import("../modules/admin/user-limits");

const KB = 1024;
async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  const user: Identity = { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
  const wid = await createWorkspace(uid, name);
  const act = async <Input extends { action: string }>(body: Input) => await command(user, body);
  const made = async <Input extends { action: string }>(body: Input) => createdResult(await act(body)).id;
  return { user, wid, space: (await bootstrap(user, wid)).spaces[0].id, act, made };
}
type Person = Awaited<ReturnType<typeof person>>;
async function storedFile(p: Person, pageId: string, bytes: number) {
  const fid = id();
  mkdirSync(join(dir, "uploads"), { recursive: true });
  writeFileSync(join(dir, "uploads", fid), randomBytes(bytes));
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, pageId, "a.bin", "application/octet-stream", bytes, p.user.id);
  return fid;
}
// A page with a file, saved as a template (the template keeps a copy).
async function savedTemplate(p: Person, bytes: number) {
  const page = await p.made({ action: "page.create", workspaceId: p.wid, spaceId: p.space, title: "Protokoll" });
  const fid = await storedFile(p, page, bytes);
  await run("UPDATE documents SET html=? WHERE page_id=?", `<p><a href="/api/files/${fid}">Anlage</a></p>`, page);
  return await p.made({ action: "template.save", pageId: page, name: "Protokoll" });
}

test("copying records into another database asks the workspace's quota", async () => {
  const p = await person("rows");
  const table = async (title: string) => {
    const pageId = await p.made({ action: "page.create", workspaceId: p.wid, spaceId: p.space, kind: "database", title });
    const { version, views } = await database(pageId);
    await p.act({ action: "database.update", pageId, version, views, fields: [{ id: "title", name: "Name", type: "text" }, { id: "doc", name: "Datei", type: "files" }] });
    return pageId;
  };
  const from = await table("Von"),
    to = await table("Nach");
  const fid = await storedFile(p, from, 600 * KB);
  const row = await p.made({ action: "row.create", pageId: from, cells: { title: "A", doc: [`/api/files/${fid}`] } });
  const copy = () => p.act({ action: "rows.transfer", pageId: from, rowIds: [row], targetPageId: to, mode: "copy" });
  await setWorkspaceQuota(p.wid, 1);
  await assert.rejects(copy, /Speicherkontingent/);
  // Moving stores nothing; the person's own storage was asked all along.
  await setWorkspaceQuota(p.wid, null);
  await setUserLimits(p.user.id, { storageMb: 1 });
  await assert.rejects(copy, /Dein Speicher reicht/);
  await setUserLimits(p.user.id, {});
  await copy();
  assert.equal(await userBytes(p.user.id), 1200 * KB);
  assert.equal(await workspaceBytes(p.wid), 1200 * KB);
});

test("files kept with templates count for who saved them and are asked for on saving, copying and importing", async () => {
  const p = await person("templates");
  const template = await savedTemplate(p, 300 * KB);
  assert.equal(await userBytes(p.user.id), 600 * KB);
  assert.equal(await workspaceBytes(p.wid), 600 * KB);
  const copy = () => p.act({ action: "template.copy", workspaceId: p.wid, templateId: template, name: "Kopie" });
  await copy();
  await setWorkspaceQuota(p.wid, 1);
  await assert.rejects(copy, /Speicherkontingent/);
  await setWorkspaceQuota(p.wid, null);
  await setUserLimits(p.user.id, { storageMb: 1 });
  await assert.rejects(copy, /Dein Speicher reicht/);
  const { exportTemplate, importTemplate } = await import("../modules/templates/template-exchange");
  const { zip } = await exportTemplate(p.user, p.wid, template);
  await assert.rejects(() => importTemplate(p.user, p.wid, zip, "private"), /Dein Speicher reicht/);
  await setUserLimits(p.user.id, {});
  await importTemplate(p.user, p.wid, zip, "private");
  assert.equal(await userBytes(p.user.id), 1200 * KB);
});

test("restoring an archive asks for the files of its templates too", async () => {
  const { exportArchive, importArchive, readZip } = await import("../modules/import-export/archive");
  const p = await person("archive");
  await savedTemplate(p, 600 * KB);
  const other = await person("restore");
  const zip = await exportArchive(p.user, p.wid);
  assert.ok([...(await readZip(zip)).keys()].some((name) => name.startsWith("template-files/")));
  await setUserLimits(other.user.id, { storageMb: 1 });
  await assert.rejects(() => importArchive(other.user, other.wid, zip), /Dein Speicher ist voll/);
  await setUserLimits(other.user.id, {});
  await importArchive(other.user, other.wid, zip);
  assert.equal(await userBytes(other.user.id), 1200 * KB);
});

test("a contact's photo asks the storage of the person it is booked on", async () => {
  const { storeContactPhoto } = await import("../modules/contacts/contact-photo");
  const p = await person("contacts");
  const pageId = await p.made({ action: "page.create", workspaceId: p.wid, spaceId: p.space, kind: "database", title: "Kontakte" });
  const row = await p.made({ action: "row.create", pageId, cells: { title: "Kim" } });
  await setUserLimits(p.user.id, { storageMb: 1 });
  await storedFile(p, pageId, 1000 * KB);
  const photo = (author: string | null) => transaction(() => storeContactPhoto({ id: pageId, workspace_id: p.wid }, row, Buffer.concat([Buffer.from([0xff, 0xd8]), randomBytes(100 * KB - 2)]), author));
  assert.equal(await photo(p.user.id), false);
  assert.equal(await userBytes(p.user.id), 1000 * KB);
  // Booked on nobody: only the workspace counts it.
  assert.equal(await photo(null), true);
  assert.equal(await workspaceBytes(p.wid), 1100 * KB);
});

test("an import counts each file once: what fits is taken, what does not is refused", async () => {
  const { importZip } = await import("../modules/import-export/zip-import");
  const { importMarkdownRecords } = await import("../modules/import-export/markdown-records");
  const { storeBoardImages } = await import("../modules/whiteboards/whiteboard-import-server");
  const png = (bytes: number) => Buffer.concat([Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==", "base64"), randomBytes(bytes)]);
  // Four pictures of 200 KB: 800 KB of 1 MB, on two pages.
  const files = (n: number) =>
    new Map<string, Buffer>([
      ...Array.from({ length: n }, (_, i): [string, Buffer] => [`img${i}.png`, png(200 * KB)]),
      ["A.md", Buffer.from("# A\n\n![](img0.png)\n\n![](img1.png)\n")],
      ["B.md", Buffer.from(`# B\n\n${Array.from({ length: n - 2 }, (_, i) => `![](img${i + 2}.png)`).join("\n\n")}\n`)],
    ]);
  const count = async (p: Person) => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM files WHERE created_by=?", p.user.id))!.n);
  const limited = async (name: string) => {
    const p = await person(name);
    await setUserLimits(p.user.id, { storageMb: 1 });
    await setWorkspaceQuota(p.wid, 1);
    return p;
  };
  const zipped = await limited("zip");
  await importZip(zipped.user, zipped.wid, zipped.space, await writeZip(files(4)));
  assert.equal(await count(zipped), 4);
  const tooMany = await limited("zip-full");
  await assert.rejects(async () => await importZip(tooMany.user, tooMany.wid, tooMany.space, await writeZip(files(6))), /Speicher/);
  assert.equal(await userBytes(tooMany.user.id), 0);

  const records = await limited("records");
  const pageId = await records.made({ action: "page.create", workspaceId: records.wid, spaceId: records.space, kind: "database", title: "Notizen" });
  await importMarkdownRecords(records.user, pageId, files(4));
  assert.equal(await count(records), 4);

  const boards = await limited("boards");
  const board = await boards.made({ action: "page.create", workspaceId: boards.wid, spaceId: boards.space, kind: "whiteboard", title: "Board" });
  const images = Array.from({ length: 4 }, (_, i) => ({ id: `img${i}`, mime: "image/png", data: png(200 * KB) }));
  await transaction(() => storeBoardImages(boards.user, board, boards.wid, { format: "excalidraw", images, replaced: 0, items: [] }));
  assert.equal(await count(boards), 4);
});

test("the administration shows the sum the limit counts", async () => {
  const p = await person("sum");
  await savedTemplate(p, 5000);
  const page = await one<{ id: string }>("SELECT id FROM pages WHERE workspace_id=? LIMIT 1", p.wid);
  const fid = await storedFile(p, page!.id, 700);
  await run("INSERT INTO file_versions(id,file_id,version,content_key,name,mime,size,created_by,created_at,replaced_at) VALUES(?,?,1,?,'a','text/plain',300,?,'2026-01-01',1)", id(), fid, id(), p.user.id);
  const blob = randomBytes(40);
  await run("INSERT INTO notebook_stickers(id,workspace_id,user_id,name,mime,data,width,height,created_at) VALUES(?,?,?,'s','image/png',?,1,1,1)", id(), p.wid, p.user.id, blob);
  await run("INSERT INTO notebook_templates(id,workspace_id,name,kind,mime,data,width,height,created_by,created_at) VALUES(?,?,'t','image','image/png',?,1,1,?,1)", id(), p.wid, blob, p.user.id);
  await run("INSERT INTO workspace_fonts(id,workspace_id,name,mime,format,data,created_by,created_at) VALUES(?,?,'f','font/woff2','woff2',?,?,1)", id(), p.wid, blob, p.user.id);
  assert.equal(await userBytes(p.user.id), 11_120);
  assert.equal(await workspaceBytes(p.wid), 11_120);
  for (const usage of await usersUsage()) assert.equal(usage.bytes, await userBytes(usage.id));
  const { myLimits } = await bootstrap(p.user, p.wid);
  assert.equal(myLimits?.usedBytes, 11_120);
});

// Every module that writes stored bytes, and where both limits are asked. A
// new one belongs here with its answer: whose storage, which check.
const PERSON = "booked on the person; asks both in the transaction of the insert";
const COMMAND = "booked on the person; quotaCheckpoint here, the person's storage with the command (modules/api/api.ts)";
const NOBODY = "sent without an account, booked on nobody; asks the workspace's quota and the day's budget";
const WRITERS = {
  "app/api/forms/[token]/handler.ts": "the workspace's quota before the answer; booked on a signed-in person, whose storage is asked with the insert, else on nobody with the day's budget",
  "modules/import-export/archive.ts": "restored archive: booked on who restores; quotaCheckpoint and all its bytes against the person's storage",
  "modules/chat/chat-recording.ts": PERSON,
  "modules/chat/chat-files.ts": PERSON,
  "modules/contacts/contact-photo.ts": "contact photos: booked on who imports or stands behind the subscription; without room the contact stays without a photo",
  "modules/file-versions/file-versions.ts": "an earlier version stays with who uploaded it; both checkpoints around the change",
  "modules/import-export/importers/write.ts": "booked on who imports; the whole import is asked before anything is written",
  "modules/capture/inbound-mail.ts": NOBODY,
  "modules/import-export/markdown-records.ts": PERSON,
  "modules/meetings/meetings.ts": PERSON,
  "modules/mobile/mobile-capture.ts": "storeCaptureFiles, whose callers (also modules/capture/desktop-capture.ts) ask both in the transaction",
  "modules/mobile/mobile-widget-actions.ts": PERSON,
  "modules/notebooks/notebook-audio.ts": PERSON,
  "modules/notebooks/notebook-library.ts": PERSON,
  "modules/notebooks/notebook-organize.ts": COMMAND,
  "modules/templates/page-templates.ts": COMMAND,
  "modules/documents/page-tree.ts": COMMAND + "; starter content of a new account is copied without asking the new person",
  "modules/files/page-upload.ts": PERSON + " (every upload, WebDAV, link pictures; a collected file on whose link it is)",
  "modules/publishing/publication-copy.ts": COMMAND,
  "modules/databases/record-to-page.ts": COMMAND,
  "modules/databases/row-transfer.ts": COMMAND,
  "modules/publishing/shared-uploads.ts": NOBODY,
  "modules/templates/template-exchange.ts": "booked on who imports; both checkpoints around the import",
  "modules/templates/template-files.ts": "inside template.save, template.content, page.create … whose callers ask the quota; the person's storage with the command",
  "modules/whiteboards/whiteboard-import-server.ts": PERSON,
  "modules/appearance/workspace-fonts.ts": PERSON,
  "modules/import-export/zip-import.ts": "booked on who imports; each file asked before it is written",
};
// Raw SQL and, in the fork, Drizzle's insert.
const STORES = /INSERT (?:OR \w+ )?INTO (?:files|file_versions|template_files|notebook_stickers|notebook_templates|workspace_fonts)\s*\(|\.insert\(\s*(?:files|fileVersions|templateFiles|notebookStickers|notebookTemplates|workspaceFonts)Table\b/;
test("every module that stores files is known, with who it counts for", () => {
  const found = ["modules", "app"].flatMap((root) =>
    readdirSync(root, { recursive: true, encoding: "utf8" })
      .map((name) => `${root}/${name.replaceAll("\\", "/")}`)
      .filter((name) => /\.tsx?$/.test(name) && STORES.test(readFileSync(name, "utf8"))),
  );
  assert.deepEqual(found.sort(), Object.keys(WRITERS).sort());
});
