// The same picture (bytes and name) uploaded to two notebooks. A notebook's
// upload asks for a file of its own (`ownFile`, modules/notebooks/ui/notebook-media.ts):
// another page's copy is not reused (#947, modules/databases/upload-request.ts), the
// page's own copy is. One reused by an older client is linked to the page
// (modules/files/file-links.ts), and the sheet keeps it when saved
// (modules/notebooks/page-ink-store.ts onlyPageFiles); a file of another page
// that is not linked still goes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { deflateSync } from "node:zlib";
import { z } from "zod";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

const dir = mkdtempSync(join(tmpdir(), "flowplan-notebook-reused-"));
process.env.FLOWPLAN_DATA_DIR = dir;
const { run, id } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { acceptUpload } = await import("../modules/databases/upload-request");
const store = await import("../modules/notebooks/page-ink-store");
const { pageFileIds } = await import("../modules/notebooks/notebook-images");
const { emptyInk, withPage } = await import("../modules/shared/ink/model");
type InkImage = import("../modules/shared/ink/model").InkImage;

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Owner", "reused-owner@example.test");
const owner: Identity = { id: uid, name: "Owner", email: "reused-owner@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Reused");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const notebook = async (title: string) => createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, title, kind: "notebook" })).id;
const sheetOf = async (pid: string) =>
  z.object({ sheets: z.array(z.object({ id: z.string() })) }).parse(await command(owner, { action: "notebook.sheet.add", pageId: pid, count: 1 })).sheets[0].id;

function png() {
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "latin1");
    data.copy(out, 8);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(4, 0);
  ihdr.writeUInt32BE(4, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rows = Buffer.concat(Array.from({ length: 4 }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(12, 0x80)])));
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}
const uploads = join(dir, "uploads");
mkdirSync(uploads, { recursive: true });
const bytes = png();
async function upload(pageId: string, ownFile = true) {
  const path = join(uploads, `incoming-${randomUUID()}`);
  writeFileSync(path, bytes);
  const fields: Record<string, string> = ownFile ? { pageId, ownFile: "1" } : { pageId };
  const answer = await acceptUpload(owner, { get: (k: string) => fields[k], has: (k: string) => k in fields }, {
    name: "bild.png",
    type: "image/png",
    path,
    size: bytes.length,
    head: bytes.subarray(0, 64),
  });
  return z.object({ id: z.string(), reused: z.boolean().optional() }).parse(answer);
}
const image = (file: string, idOf = "pic"): InkImage => ({ id: idOf, type: "image", file, x: 10, y: 10, w: 100, h: 50 });
const save = async (pid: string, surface: string, items: InkImage[]) =>
  await store.savePageInk(owner, pid, surface, { base: 0, doc: withPage(emptyInk(), surface, items), knows: ["image"] });
const itemsOf = async (pid: string, surface: string) => (await store.pageInkDocs(pid)).get(surface)?.doc.pages[surface] || [];

test("a notebook's upload gets a file of its own; its own copy is reused", async () => {
  const first = await notebook("Erstes Heft"),
    second = await notebook("Zweites Heft");
  const original = await upload(first);
  const copy = await upload(second);
  assert.notEqual(copy.id, original.id);
  assert.notEqual(copy.reused, true);
  const again = await upload(second);
  assert.equal(again.id, copy.id);
  assert.equal(again.reused, true);
  const sheet = await sheetOf(second);
  await save(second, sheet, [image(copy.id)]);
  assert.deepEqual((await itemsOf(second, sheet)).map((i) => i.id), ["pic"]);
  assert.ok((await pageFileIds(second)).has(copy.id.toLowerCase()));
});

test("a picture reused from another notebook stays on the sheet; an unlinked one goes", async () => {
  const first = await notebook("Altes Heft"),
    second = await notebook("Neues Heft"),
    third = await notebook("Fremdes Heft");
  const original = await upload(first, false);
  // An older client: no `ownFile`, the first notebook's file is linked.
  const again = await upload(second, false);
  assert.equal(again.reused, true);
  assert.equal(again.id, original.id);
  const sheet = await sheetOf(second);
  await save(second, sheet, [image(again.id)]);
  assert.deepEqual((await itemsOf(second, sheet)).map((i) => i.id), ["pic"]);
  const other = await sheetOf(third);
  await save(third, other, [image(original.id)]);
  assert.deepEqual(await itemsOf(third, other), []);
});
