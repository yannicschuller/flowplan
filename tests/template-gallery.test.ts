import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-tplg-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { listPageTemplates } = await import("../modules/templates/page-templates");

async function account(name: string, isAdmin = false): Promise<Identity> {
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
    groups: isAdmin ? ["flowplan-admins"] : [],
    isAdmin,
    disabled: 0,
    created_at: "",
  };
}
const admin = await account("tpl-admin", true),
  owner = await account("tpl-owner"),
  other = await account("tpl-other");
const home = await createWorkspace(admin.id, "Zentrale");
await createWorkspace(owner.id, "Eigene");
const elsewhere = await createWorkspace(other.id, "Anderswo");
await run("INSERT INTO members VALUES(?,?,?)", home, owner.id, "owner");

test("templates carry categories and admins share them with every workspace", async () => {
  const page = createdResult(
    await command(admin, {
      action: "page.create",
      workspaceId: home,
      spaceId: (await bootstrap(admin, home)).spaces[0].id,
      title: "Retro",
    }),
  ).id;
  await run("UPDATE documents SET html='<p>Was lief gut?</p>' WHERE page_id=?", page);
  const template = createdResult(
    await command(admin, {
      action: "template.save",
      pageId: page,
      name: "Retrospektive",
      category: "meetings",
    }),
  ).id;
  const find = async (as: Identity, wid: string) =>
    (await listPageTemplates(as, wid)).find((t) => t.id === template);
  assert.equal((await find(admin, home))?.category, "meetings");
  assert.equal(await find(other, elsewhere), undefined);
  const update = async (as: Identity, visibility: string, category = "meetings") =>
    await command(as, {
      action: "template.update",
      workspaceId: home,
      templateId: template,
      version: (await one<{ version: number }>(
        "SELECT version FROM templates WHERE id=?",
        template,
      ))!.version,
      name: "Retrospektive",
      visibility,
      category,
    });
  // Workspace owners may not publish to the whole instance.
  await assert.rejects(async () => await update(owner, "instance"), /Nur Admins/);
  // Unknown categories are dropped instead of stored.
  await update(owner, "workspace", "unknown");
  assert.equal((await find(admin, home))?.category, "");
  await update(admin, "instance");
  const shared = (await find(other, elsewhere))!;
  assert.equal(shared.shared, true);
  assert.equal(shared.can_manage, false);
  assert.equal((await find(owner, home))?.can_manage, false);
  assert.equal((await find(admin, home))?.can_manage, true);
  // Other workspaces use it but cannot manage it.
  const created = createdResult(
    await command(other, {
      action: "page.create",
      workspaceId: elsewhere,
      spaceId: (await bootstrap(other, elsewhere)).spaces[0].id,
      title: "Unsere Retro",
      templateId: template,
    }),
  ).id;
  assert.match(
    String(
      (await one<{ html: string }>(
        "SELECT html FROM documents WHERE page_id=?",
        created,
      ))?.html,
    ),
    /Was lief gut/,
  );
  // Not even as the owner of their own workspace, with the current version.
  const version = async () => (await one<{ version: number }>("SELECT version FROM templates WHERE id=?", template))!.version;
  for (const action of ["template.delete", "template.update"])
    await assert.rejects(
      async () => await command(other, { action, workspaceId: elsewhere, templateId: template, version: await version(), name: "Weg", visibility: "instance" }),
      (e: { status?: number }) => e.status === 403,
    );
  assert.equal((await one<{ deleted_at: string | null }>("SELECT deleted_at FROM templates WHERE id=?", template))?.deleted_at, null);
  // Deleted or unshared templates disappear elsewhere again.
  await update(admin, "workspace", "");
  assert.equal(await find(other, elsewhere), undefined);
  assert.equal((await find(admin, home))?.category, "");
  await assert.rejects(async () =>
    await command(other, {
      action: "page.create",
      workspaceId: elsewhere,
      spaceId: (await bootstrap(other, elsewhere)).spaces[0].id,
      title: "Nicht mehr",
      templateId: template,
    }),
    // No longer shared: only members of its own workspace reach it.
    { status: 403, message: "Keine Berechtigung für diesen Arbeitsbereich." },
  );
});
