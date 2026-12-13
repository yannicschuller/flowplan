// Links to stored files in a saved template: one grammar for capturing,
// serving in the public gallery, exporting and importing
// (modules/templates/template-files.ts, templateFileId).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-tplfiles-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { publicTemplate } = await import("../modules/templates/public-templates");
const { exportTemplate, importTemplate } = await import("../modules/templates/template-exchange");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "files-admin", "files-admin@example.test");
const admin: Identity = { id: uid, name: "files-admin", email: "files-admin@example.test", groups: ["flowplan-admins"], isAdmin: true, disabled: 0, created_at: "" };
const wid = await createWorkspace(admin.id, "Dateien");

async function templateWith(html: (fid: string) => string) {
  const spaceId = (await bootstrap(admin, wid)).spaces[0].id;
  const page = createdResult(await command(admin, { action: "page.create", workspaceId: wid, spaceId, title: "Mit Datei" })).id;
  const fid = id(),
    dir = join(process.env.FLOWPLAN_DATA_DIR!, "uploads");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, fid), "PNGDATA");
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, page, "plan.png", "image/png", 7, admin.id);
  await run("UPDATE documents SET html=? WHERE page_id=?", html(fid), page);
  const template = createdResult(await command(admin, { action: "template.save", pageId: page, name: "Mit Datei" })).id;
  return { fid, template };
}

test("the public gallery serves a template file linked with a query or anchor", async () => {
  const { fid, template } = await templateWith((f) => `<p><img src="/api/files/${f}?w=200" alt="Plan"></p>`);
  const version = (await one<{ version: number }>("SELECT version FROM templates WHERE id=?", template))!.version;
  await command(admin, { action: "template.update", workspaceId: wid, templateId: template, version, name: "Mit Datei", visibility: "public" });
  const html = (await publicTemplate(template)).html;
  assert.match(html, new RegExp(`/api/public-templates/${template}/files/${fid}`));
  assert.doesNotMatch(html, /\/api\/files\//);
});

test("a template linking a file's sub-path (not a template file) exports and imports again", async () => {
  const { fid, template } = await templateWith((f) => `<p><a href="/api/files/${f}/sheet">Tabelle</a></p>`);
  const { zip } = await exportTemplate(admin, wid, template);
  const imported = await importTemplate(admin, wid, Buffer.from(zip), "private");
  const payload = (await one<{ payload: string }>("SELECT payload FROM templates WHERE id=?", imported.id))!.payload;
  assert.match(payload, new RegExp(`/api/files/${fid}/sheet`));
});
