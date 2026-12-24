import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StatementSync } from "node:sqlite";
import { sqliteOnly } from "./helpers/backend";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-large-workspace-"));
const { one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { drainTextLinks } = await import("../modules/document-model/text-links");
const { moveTargets } = await import("../modules/database-model/move-targets");

// What gets slow with thousands of pages (an import from Notion): guards by
// the statements that run, not by time.

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Groß", "large@example.test");
const owner = { id: uid, name: "Groß", email: "large@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
const wid = await createWorkspace(owner.id, "Groß");
const space = (await bootstrap(owner, wid)).spaces[0].id;
const page = async (title: string, html = "") => {
  const pid = ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title, kind: "document" })) as { id: string }).id;
  if (html) await run("UPDATE documents SET html=?,state=NULL WHERE page_id=?", html, pid);
  return pid;
};
const link = (pid: string, text: string) => `<p><a href="/#page=${pid}">${text}</a></p>`;
const html = async (pid: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pid))!.html;
const rename = (pid: string, title: string) => command(owner, { action: "page.update", pageId: pid, patch: { title } });

test("a rename changes link texts from the links table and in texts changed since", async () => {
  const target = await page("Ziel");
  const known = await page("Bekannt", link(target, "Ziel"));
  const own = await page("Eigener Text", link(target, "siehe dort"));
  await drainTextLinks();
  const fresh = await page("Gerade geändert", link(target, "Ziel"));
  assert.ok(await one("SELECT 1 FROM text_link_dirty WHERE page_id=?", fresh), "not in the links table yet");
  await rename(target, "Neues Ziel");
  assert.match(await html(known), />Neues Ziel</);
  assert.match(await html(fresh), />Neues Ziel</);
  assert.match(await html(own), />siehe dort</);
});

test("a rename does not search every text of the workspace", { skip: sqliteOnly }, async () => {
  const target = await page("Anker");
  await page("Quelle", link(target, "Anker"));
  await drainTextLinks();
  const statements: string[] = [];
  const execute = StatementSync.prototype.all;
  StatementSync.prototype.all = function (this: StatementSync, ...args: Parameters<typeof execute>) {
    statements.push(this.sourceSQL);
    return execute.apply(this, args);
  } as typeof execute;
  try {
    await rename(target, "Anker 2");
  } finally {
    StatementSync.prototype.all = execute;
  }
  assert.ok(statements.some((s) => s.includes("FROM text_links WHERE target=?")), "the statements are seen");
  assert.deepEqual(statements.filter((s) => /instr\(d\.html/.test(s) && !s.includes("json_each")), []);
});

test("move destinations keep the order of a level with thousands of pages", () => {
  const pages = Array.from({ length: 6000 }, (_, i) => ({ id: `p${i}`, title: `Seite ${i}`, space_id: "s", parent_id: null, position: 6000 - i, kind: "document", deleted_at: null }));
  const targets = moveTargets({ spaces: [{ id: "s", name: "Bereich" }], pages, untitled: "Ohne Titel" });
  assert.equal(targets.length, 6001);
  assert.deepEqual([targets[0].value, targets[1].value, targets[6000].value], ["space:s", "page:p5999", "page:p0"]);
});
