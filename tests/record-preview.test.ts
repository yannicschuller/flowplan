// The preview of a link to a record (#2146): the record itself, with its
// rights, in place of its database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-record-preview-"));
const { run, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap, database } = await import("../lib/api");
const { recordPreview } = await import("../lib/page-preview");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const owner = await account("Olga"),
  member = await account("Mia"),
  stranger = await account("Sven");
const wid = await createWorkspace(owner.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, member.id, "editor");
const act = async (input: Record<string, unknown>) => (await command(owner, input)) as { id: string };
const team = (await bootstrap(owner, wid)).spaces[0].id;
const db = (await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Glossar", kind: "database", databaseKind: "empty" })).id;
const title = (await database(db)).fields[0].id;
const row = async (name: string, content = "") => {
  const made = (await act({ action: "row.create", pageId: db, cells: { [title]: name } })).id;
  if (content) await run("UPDATE rows SET content=? WHERE id=?", content, made);
  return made;
};

test("title, database and the beginning of the text", async () => {
  const preview = await recordPreview(member, db, await row("Abend", `<p>Nach <strong>Sonnenuntergang</strong></p><p>${"lang ".repeat(100)}</p>`));
  assert.equal(preview.title, "Abend");
  assert.equal(preview.kind, "record");
  assert.equal(preview.space, "Glossar");
  assert.match(preview.excerpt, /^Nach Sonnenuntergang/);
  assert.equal([...preview.excerpt].length, 241);
  assert.equal((await recordPreview(member, db, await row("Leer"))).excerpt, "");
});

test("only for people who may read the record", async () => {
  const secret = await row("Geheim", "<p>Nur für mich</p>");
  await act({ action: "row.access", pageId: db, rowId: secret, access: "private", grants: [] });
  assert.equal((await recordPreview(owner, db, secret)).title, "Geheim");
  await assert.rejects(recordPreview(member, db, secret));
  await assert.rejects(recordPreview(stranger, db, await row("Offen")));
  await assert.rejects(recordPreview(owner, db, id()), /Eintrag nicht gefunden/);
});
