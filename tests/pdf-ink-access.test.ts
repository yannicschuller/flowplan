// Who may change the ink on a PDF (modules/pdf/ink-store.ts): read-only API
// tokens and viewers read it but change neither the ink nor its recognised
// text; locked pages take neither. And which files are PDFs
// (modules/shared/file-url.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-pdf-ink-access-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { readFileInk, saveFileInk, saveFileRecognized } = await import("../modules/pdf/ink-store");
const { emptyInk, withPage } = await import("../modules/shared/ink/model");
const { isPdfFile, isPdfName } = await import("../modules/shared/file-url");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await account("access-owner"),
  viewer = await account("access-viewer");
const wid = await createWorkspace(owner.id, "Zugriff");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const pageId = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, title: "Akten" })).id;
const pdf = id();
await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", pdf, pageId, "Akte.pdf", "application/pdf", 10, owner.id);
const pen = { id: "p1", type: "pen" as const, color: "#1f1f1f", width: 1.6, points: [1, 1, 0.5, 11, 1, 0.6] };
const saved = await saveFileInk(owner, pdf, { base: 0, doc: withPage(emptyInk(), "1", [pen]) });
const readToken: Identity = { ...owner, apiScope: "read" };

test("a read-only token sees the ink as not editable", async () => {
  const state = await readFileInk(readToken, pdf);
  assert.equal(state.version, saved.version);
  assert.equal(state.canEdit, false);
  assert.equal((await readFileInk(owner, pdf)).canEdit, true);
});

test("recognised text: refused for viewers, read-only tokens and locked pages", async () => {
  const input = { version: saved.version, recognized: { "1": "Bescheid" } };
  await assert.rejects(async () => await saveFileRecognized(viewer, pdf, input), { status: 403 });
  await assert.rejects(async () => await saveFileRecognized(readToken, pdf, input), { status: 403 });
  await run("UPDATE pages SET locked=1 WHERE id=?", pageId);
  try {
    await assert.rejects(async () => await saveFileRecognized(owner, pdf, input), { status: 409 });
  } finally {
    await run("UPDATE pages SET locked=0 WHERE id=?", pageId);
  }
  assert.deepEqual((await readFileInk(owner, pdf)).recognized, {});
  assert.deepEqual(await saveFileRecognized(owner, pdf, input), { saved: true });
  assert.deepEqual((await readFileInk(owner, pdf)).recognized, { "1": "Bescheid" });
});

test("which files are PDFs", () => {
  assert.equal(isPdfName("Vertrag.PDF "), true);
  assert.equal(isPdfName("Vertrag.pdf.png"), false);
  assert.equal(isPdfFile({ name: "scan", mime: "application/pdf" }), true);
  assert.equal(isPdfFile({ name: "Scan.pdf", mime: "application/octet-stream" }), true);
  assert.equal(isPdfFile({ name: "Scan.pdf ", mime: "" }), false);
  assert.equal(isPdfFile({ name: "Foto.png", mime: "image/png" }), false);
});
