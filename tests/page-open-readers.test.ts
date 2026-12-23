// Pages open for everyone who may read them, whatever else their data shows
//: a read-only API token of an owner, and someone whose editing right
// comes only from a call. Neither gets the page's share links.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-page-readers-"));
const { id, one, run } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, pageData } = await import("../modules/api/api");
const { rowDocumentData } = await import("../modules/document-model/row-document");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await person("ro-owner"),
  guest = await person("ro-guest");
const wid = await createWorkspace(owner.id, "Readers");
await run("INSERT INTO members VALUES(?,?,?)", wid, guest.id, "viewer");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? LIMIT 1", wid))!;
async function sharedPage(kind: "document" | "database" | "whiteboard") {
  const made = z.object({ id: z.string() }).parse(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space.id, kind, title: kind }));
  await command(owner, { action: "share.create", pageId: made.id, name: "Link", role: "viewer" });
  return made.id;
}
const pages = { document: await sharedPage("document"), database: await sharedPage("database"), whiteboard: await sharedPage("whiteboard") };
const links = (data: Awaited<ReturnType<typeof pageData>>) => data.shareLinks;

test("a read-only token opens its owner's pages, without the share links", async () => {
  const token: Identity = { ...owner, apiScope: "read" };
  for (const [kind, pid] of Object.entries(pages)) {
    assert.equal(links(await pageData(owner, pid))?.length, 1, kind);
    assert.deepEqual(links(await pageData(token, pid)), [], kind);
  }
  const rowId = id();
  await command(owner, { action: "row.create", pageId: pages.database, rowId, cells: { title: "A" } });
  assert.ok(await rowDocumentData(token, pages.database, rowId));
});

test("someone who edits a page only through a call opens it, without the share links", async () => {
  const callId = id(),
    now = Date.now();
  await run("INSERT INTO calls(id,workspace_id,context_kind,context_id,started_by,started_at) VALUES(?,?,?,?,?,?)", callId, wid, "page", pages.document, owner.id, now);
  await run("INSERT INTO call_members(call_id,user_id,client_id,joined_at,seen_at) VALUES(?,?,?,?,?)", callId, guest.id, id(), now, now);
  await run("INSERT INTO call_page_shares(call_id,page_id,role,by_id,started_at) VALUES(?,?,?,?,?)", callId, pages.document, "editor", owner.id, now);
  const data = await pageData(guest, pages.document);
  assert.equal(data.role, "editor");
  assert.deepEqual(links(data), []);
});
