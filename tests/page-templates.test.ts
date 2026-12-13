import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(
  join(tmpdir(), "flowplan-template-assets-"),
);
const { id, one, run } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { listPageTemplates } = await import("../modules/templates/page-templates");
const { exportArchive, importArchive, readZip, writeZip } =
  await import("../modules/import-export/archive");
const { requirePage } = await import("../modules/workspaces/permissions");
async function user(name: string): Promise<Identity> {
  const uid = id();
  await run(
    "INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)",
    uid,
    uid,
    name,
    `${name}@test.example`,
  );
  return {
    id: uid,
    name,
    email: `${name}@test.example`,
    groups: [],
    isAdmin: false,
    disabled: 0,
    created_at: "",
  };
}
const owner = await user("owner"),
  editor = await user("editor"),
  viewer = await user("viewer");
const wid = await createWorkspace(owner.id, "Template tests");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const boot = await bootstrap(owner, wid);
const dir = join(process.env.FLOWPLAN_DATA_DIR!, "uploads");
mkdirSync(dir, { recursive: true });
const bytes = Buffer.from("Saved independent attachment\0original bytes");
async function fixture() {
  const space = createdResult(await command(owner, {
    action: "space.create",
    workspaceId: wid,
    name: "Private original",
    private: true,
  }));
  const page = createdResult(await command(owner, {
    action: "page.create",
    workspaceId: wid,
    spaceId: space.id,
    title: "Private source",
  }));
  const fid = id();
  writeFileSync(join(dir, fid), bytes);
  await run(
    "INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)",
    fid,
    page.id,
    "original.txt",
    "text/plain",
    bytes.length,
    owner.id,
  );
  await run(
    "UPDATE documents SET html=? WHERE page_id=?",
    `<p><a href="/api/files/${fid}">Read the attachment</a></p><p>Literal: /api/files/${fid}</p>`,
    page.id,
  );
  const template = createdResult(await command(owner, {
    action: "template.save",
    pageId: page.id,
    name: `Reusable ${id()}`,
    // For the whole workspace (#136: by default a template belongs to its
    // page's space – here a private one).
    spaceId: null,
  }));
  return { page, fid, template };
}
async function create(templateId: string, extra = {}) {
  return await command(editor, {
    action: "page.create",
    workspaceId: wid,
    spaceId: boot.spaces[0].id,
    title: "Independent copy",
    templateId,
    ...extra,
  });
}
test("template files survive source deletion and create independently authorized copies with rollback cleanup", async () => {
  const { page, fid, template } = await fixture();
  await assert.rejects(async () => await requirePage(editor, page.id), /Berechtigung/);
  writeFileSync(join(dir, fid), "Changed source bytes");
  await run("DELETE FROM pages WHERE id=?", page.id);
  const copied = createdResult(await create(template.id));
  const file = (await one<{ id: string }>(
    "SELECT id FROM files WHERE page_id=?",
    copied.id,
  ))!;
  assert.notEqual(file.id, fid);
  assert.deepEqual(readFileSync(join(dir, file.id)), bytes);
  assert.equal((await requirePage(editor, copied.id)).id, copied.id);
  const html = (await one<{ html: string }>(
    "SELECT html FROM documents WHERE page_id=?",
    copied.id,
  ))!.html;
  assert.match(html, new RegExp(`href="/api/files/${file.id}"`));
  assert.match(html, new RegExp(`Literal: /api/files/${fid}`));
  const before = readdirSync(dir).sort();
  await assert.rejects(
    async () =>
      await create(template.id, {
        title: "Rollback template",
        starterTemplate: "meeting",
      }),
    /Nur eine Vorlage/,
  );
  assert.equal(
    await one("SELECT id FROM pages WHERE title=?", "Rollback template"),
    undefined,
  );
  assert.deepEqual(readdirSync(dir).sort(), before);
});
test("template management enforces creator ownership, versions, visibility and recoverable deletion", async () => {
  const { template } = await fixture();
  let current = (await listPageTemplates(owner, wid)).find(
    (t) => t.id === template.id,
  )!;
  assert.equal(
    (await listPageTemplates(editor, wid)).find((t) => t.id === template.id)!
      .can_manage,
    false,
  );
  await assert.rejects(
    async () =>
      await command(editor, {
        action: "template.delete",
        workspaceId: wid,
        templateId: template.id,
        version: current.version,
      }),
    /Ersteller/,
  );
  await assert.rejects(
    async () =>
      await command(viewer, {
        action: "template.delete",
        workspaceId: wid,
        templateId: template.id,
        version: current.version,
      }),
    /Berechtigung/,
  );
  await command(owner, {
    action: "template.update",
    workspaceId: wid,
    templateId: template.id,
    version: current.version,
    name: "Renamed private template",
    visibility: "private",
  });
  assert.equal(
    (await listPageTemplates(editor, wid)).some((t) => t.id === template.id),
    false,
  );
  await assert.rejects(async () => await create(template.id), /Private Vorlage/);
  await assert.rejects(
    async () =>
      await command(owner, {
        action: "template.delete",
        workspaceId: wid,
        templateId: template.id,
        version: current.version,
      }),
    /zwischenzeitlich/,
  );
  current = (await listPageTemplates(owner, wid)).find((t) => t.id === template.id)!;
  await command(owner, {
    action: "template.delete",
    workspaceId: wid,
    templateId: template.id,
    version: current.version,
  });
  await assert.rejects(
    async () =>
      await command(owner, {
        action: "page.create",
        workspaceId: wid,
        spaceId: boot.spaces[0].id,
        title: "Deleted copy",
        templateId: template.id,
      }),
    /Vorlage fehlt/,
  );
  current = (await listPageTemplates(owner, wid)).find((t) => t.id === template.id)!;
  assert.ok(current.deleted_at);
  await command(owner, {
    action: "template.restore",
    workspaceId: wid,
    templateId: template.id,
    version: current.version,
  });
  assert.equal(
    (await listPageTemplates(owner, wid)).find((t) => t.id === template.id)!.deleted_at,
    null,
  );
  assert.ok(
    await one("SELECT id FROM template_files WHERE template_id=?", template.id),
  );
});
test("ZIP archives preserve template-only binaries and reject corrupted attachment checksums atomically", async () => {
  const { page, template } = await fixture();
  await run("DELETE FROM pages WHERE id=?", page.id);
  const archive = await exportArchive(owner, wid);
  const target = await createWorkspace(owner.id, "Asset restore");
  await importArchive(owner, target, archive);
  const name = (await one<{ name: string }>(
    "SELECT name FROM templates WHERE id=?",
    template.id,
  ))!.name;
  const imported = (await listPageTemplates(owner, target)).find(
    (t) => t.name === name,
  )!;
  const space = (await bootstrap(owner, target)).spaces[0];
  const copied = createdResult(await command(owner, {
    action: "page.create",
    workspaceId: target,
    spaceId: space.id,
    title: "Restored attachment",
    templateId: imported.id,
  }));
  const file = (await one<{ id: string }>(
    "SELECT id FROM files WHERE page_id=?",
    copied.id,
  ))!;
  assert.deepEqual(readFileSync(join(dir, file.id)), bytes);
  const entries = await readZip(archive);
  const assetEntry = [...entries.keys()].find((key) =>
    key.startsWith("template-files/"),
  )!;
  entries.set(assetEntry, Buffer.from("corrupted"));
  const before = (await listPageTemplates(owner, target)).length;
  await assert.rejects(
    importArchive(owner, target, await writeZip(entries)),
    /Prüfsumme/,
  );
  assert.equal((await listPageTemplates(owner, target)).length, before);
});
test("saving a template cannot capture attachments from an inaccessible page", async () => {
  const { fid } = await fixture();
  const own = createdResult(await command(editor, {
    action: "page.create",
    workspaceId: wid,
    spaceId: boot.spaces[0].id,
    title: "Forged attachment",
  }));
  await run(
    "UPDATE documents SET html=? WHERE page_id=?",
    `<p><a href="/api/files/${fid}">Private file</a></p>`,
    own.id,
  );
  await assert.rejects(
    async () =>
      await command(editor, {
        action: "template.save",
        pageId: own.id,
        name: "Forbidden capture",
      }),
    /Berechtigung/,
  );
  assert.equal(
    await one("SELECT id FROM templates WHERE name=?", "Forbidden capture"),
    undefined,
  );
});
