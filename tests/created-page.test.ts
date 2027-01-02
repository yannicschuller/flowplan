// The row of a page just made (lib/created-page.ts), shown until the
// workspace has been loaded again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdPage, withCreatedPage } from "../lib/created-page";
import type { Identity, Page } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-created-page-"));
const { id, run } = await import("../lib/db");
const { bootstrap, command } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");

const wanted = { action: "page.create", workspaceId: "w", spaceId: "s", parentId: "p", title: "Plan", kind: "whiteboard" };

test("the entry comes from what was asked for", () => {
  const page = createdPage(wanted, { id: "new" }, "u", Date.UTC(2026, 0, 2, 3, 4, 5))!;
  assert.equal(page.id, "new");
  assert.deepEqual([page.workspace_id, page.space_id, page.parent_id, page.title, page.kind, page.icon, page.created_by], ["w", "s", "p", "Plan", "whiteboard", "whiteboard", "u"]);
  assert.equal(page.updated_at, "2026-01-02 03:04:05");
  assert.equal(createdPage(wanted, null, "u"), null, "refused: nothing to show");
  assert.equal(createdPage(wanted, { ok: true }, "u"), null);
});

test("it joins the list once, and never another workspace's", () => {
  const page = createdPage(wanted, { id: "new" }, "u")!;
  const boot = { workspace: { id: "w" }, pages: [{ id: "p" } as Page] };
  const next = withCreatedPage(boot, page);
  assert.deepEqual(next.pages.map((p) => p.id), ["p", "new"]);
  assert.equal(boot.pages.length, 1, "the state before stays as it is");
  assert.equal(withCreatedPage(next, page), next, "the reloaded list has it already");
  const other = { workspace: { id: "other" }, pages: [] as Page[] };
  assert.equal(withCreatedPage(other, page), other, "switched meanwhile");
});

test("the entry says what the server's own list says for every kind of page", async () => {
  const user = { id: id(), name: "U", email: "u@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", user.id, user.id, user.name, user.email);
  const workspaceId = await createWorkspace(user.id, "New pages");
  const spaceId = (await bootstrap(user, workspaceId)).spaces[0].id;
  for (const kind of ["document", "database", "whiteboard", "journal", "dashboard", "notebook", "workflow", "folder"]) {
    const asked = { action: "page.create", workspaceId, spaceId, parentId: null, title: `A ${kind}`, kind };
    const shown = createdPage(asked, await command(user, asked), user.id)!;
    const listed = (await bootstrap(user, workspaceId)).pages.find((p: Page) => p.id === shown.id)! as Record<string, unknown> & Page;
    for (const [key, value] of Object.entries(shown)) if (key !== "position" && !key.endsWith("ed_at")) assert.equal(listed[key], value, `${kind}: ${key}`);
    assert.equal(listed.deleted_at, null);
  }
});
