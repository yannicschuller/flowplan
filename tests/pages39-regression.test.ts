import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { shownPageIcon } from "../modules/document-model/page-link-icons";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-page-prefs-"));

async function databasePage() {
  const { bootstrap, command } = await import("../modules/api/api");
  const { id, run } = await import("../modules/platform/db");
  const { createWorkspace } = await import("../modules/workspaces/seed");
  const user: Identity = { id: id(), name: "Alex", email: id() + "@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", user.id, user.id, user.name, user.email);
  const workspaceId = await createWorkspace(user.id, "Preferences");
  const spaceId = (await bootstrap(user, workspaceId)).spaces[0].id;
  const pageId = createdResult(await command(user, { action: "page.create", workspaceId, spaceId, title: "Tasks", kind: "database" })).id;
  return { user, pageId, command };
}

test("resetting the page property bar keeps the record and related page choices", async () => {
  const { user, pageId, command } = await databasePage();
  const { propertiesCollapsed, recordPropertiesCollapsed, recordRelatedCollapsed } = await import("../modules/document-model/page-view-prefs");
  await command(user, { action: "database.collapseRecordProperties", pageId, device: "phone", collapsed: true });
  await command(user, { action: "database.collapseRelated", pageId, collapsed: false });
  await command(user, { action: "page.collapseProperties", pageId, collapsed: true });
  await command(user, { action: "page.collapseProperties", pageId, collapsed: null });
  assert.equal(await propertiesCollapsed(user, pageId), null);
  assert.deepEqual(await recordPropertiesCollapsed(user, pageId), { phone: true, desktop: null });
  assert.equal(await recordRelatedCollapsed(user, pageId), false);
});

test("unknown page kinds use the default icon even for inherited property names", () => {
  for (const kind of ["constructor", "__proto__", "toString"]) {
    assert.equal(shownPageIcon("", kind), "file");
    assert.equal(shownPageIcon("🌳", kind), "🌳");
  }
});

test("a stale link cannot list or select an image without an owning page", async () => {
  const { pageId } = await databasePage();
  const { id, run } = await import("../modules/platform/db");
  const { pageFiles, pageImages, validateCover } = await import("../modules/document-model/page-covers");
  const fileId = id();
  await run("INSERT INTO files(id,page_id,name,mime,size) VALUES(?,NULL,?,?,?)", fileId, "private.png", "image/png", 10);
  await run("INSERT INTO file_links(file_id,page_id) VALUES(?,?)", fileId, pageId);
  assert.deepEqual((await pageFiles(pageId)).map((file) => file.id), []);
  assert.deepEqual((await pageImages(pageId)).map((file) => file.id), []);
  await assert.rejects(validateCover(pageId, `/api/files/${fileId}`), /Cover/);
});

test("a null oEmbed response still uses the page title", async () => {
  const { previewCard } = await import("../modules/document-model/oembed");
  const card = previewCard("<title>Report</title>", "https://example.test/report", null);
  assert.equal(card.kind, "card");
  assert.equal(card.title, "Report");
});
