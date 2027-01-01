// The question before a page with a public link goes to the trash
// ("page.trashCheck", lib/page-trash.ts, and lib/trash-question.ts): asked
// exactly where the trash ends a link for good, never for another page, and
// nothing about pages the person may not change.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-trash-question-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.BETTER_AUTH_SECRET ||= Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
const { id, one, run } = await import("../lib/db");
const { command, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { trashQuestion } = await import("../lib/trash-question");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  return { id: uid, name, email: `${uid}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("Olga"),
  editor = await user("Ed"),
  viewer = await user("Vera");
const wid = await createWorkspace(owner.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const page = async (title: string, parentId?: string, kind = "document") =>
  ((await command(owner, { action: "page.create", workspaceId: wid, spaceId: team, title, kind, ...(parentId ? { parentId } : {}) })) as { id: string }).id;
const link = async (pageId: string, extra: Record<string, unknown> = {}) =>
  (await command(owner, { action: "share.create", pageId, name: "Link", role: "viewer", ...extra })) as { token: string };
const linked = async (pageIds: string[], who = owner) => ((await command(who, { action: "page.trashCheck", pageIds })) as { linked: string[] }).linked;
const HOUR = 3_600_000;

test("every public way into a page counts, and only while it opens", async () => {
  const plain = await page("Schlicht"),
    shared = await page("Geteilt"),
    published = await page("Veröffentlicht"),
    folder = await page("Ordner", undefined, "folder"),
    database = await page("Datenbank", undefined, "database");
  await link(shared);
  await command(owner, { action: "page.publish", pageId: published, enabled: true });
  const collect = (await command(owner, { action: "collect.create", pageId: folder, title: "Fotos" })) as { id: string };
  const row = (await command(owner, { action: "row.create", pageId: database, cells: { title: "Eintrag" } })) as { id: string };
  await command(owner, { action: "record.share.create", pageId: database, rowId: row.id, role: "viewer", name: "Link" });
  assert.deepEqual((await linked([plain, shared, published, folder, database])).sort(), [shared, published, folder, database].sort());

  await run("UPDATE share_links SET expires_at=? WHERE root_id=?", Date.now() - HOUR, shared);
  await run("UPDATE publications SET expires_at=? WHERE page_id=?", Date.now() - HOUR, published);
  await run("UPDATE record_shares SET expires_at=? WHERE page_id=?", Date.now() - HOUR, database);
  await command(owner, { action: "collect.update", pageId: folder, id: collect.id, enabled: false });
  assert.deepEqual(await linked([plain, shared, published, folder, database]), [], "expired and paused");
  await run("UPDATE share_links SET expires_at=? WHERE root_id=?", Date.now() + HOUR, shared);
  assert.deepEqual(await linked([shared]), [shared], "with an end date still ahead");
});

test("a link on a page below counts, one of a page above does not, and the check changes nothing", async () => {
  const root = await page("Handbuch"),
    child = await page("Kapitel", root),
    deep = await page("Abschnitt", child),
    beside = await page("Daneben", root);
  await link(root, { includeChildren: true });
  await link(deep);
  assert.deepEqual((await linked([root])).sort(), [root, deep].sort());
  assert.deepEqual(await linked([child]), [deep]);
  assert.deepEqual(await linked([beside]), [], "it only goes along in the link of the page above");
  assert.deepEqual((await linked([root, deep])).length, 2, "each page once");
  assert.ok(await one("SELECT 1 FROM share_links WHERE root_id=?", deep));
  assert.equal(await one("SELECT 1 FROM audit WHERE action='page.trashCheck'"), undefined, "no line in the activity log");

  // What the question says is what happens: gone, also after restoring.
  await command(owner, { action: "page.delete", pageId: child });
  await command(owner, { action: "page.restore", pageId: child });
  assert.deepEqual(await linked([child]), []);
  // Already in the trash: neither counted nor asked about.
  await link(deep);
  await run("UPDATE pages SET deleted_at='2026-01-01' WHERE id=?", deep);
  assert.deepEqual(await linked([child]), []);
});

test("a public form stays off after restoring, at the same address; one for members stays as it is", async () => {
  const open = await page("Anmeldung", undefined, "database"),
    members = await page("Intern", undefined, "database"),
    off = await page("Aus", undefined, "database");
  const form = async (pageId: string) => await one<{ enabled: number; token: string }>("SELECT enabled,token FROM forms WHERE page_id=?", pageId);
  await command(owner, { action: "form.update", pageId: open, enabled: true, internal: false });
  await command(owner, { action: "form.update", pageId: members, enabled: true, internal: true });
  await command(owner, { action: "form.update", pageId: off, enabled: false, internal: false });
  const check = (await command(owner, { action: "page.trashCheck", pageIds: [open, members, off] })) as { linked: string[]; forms: string[] };
  assert.deepEqual(check, { linked: [], forms: [open] });
  const { token } = (await form(open))!;
  for (const pageId of [open, members]) {
    await command(owner, { action: "page.delete", pageId });
    await command(owner, { action: "page.restore", pageId });
  }
  assert.deepEqual({ ...(await form(open)) }, { enabled: 0, token });
  assert.equal((await form(members))?.enabled, 1);
  await command(owner, { action: "form.update", pageId: open, enabled: true, internal: false });
  assert.deepEqual({ ...(await form(open)) }, { enabled: 1, token });
});

test("a read-only page is refused before the question, not after it", async () => {
  const parent = await page("Sammlung"),
    child = await page("Gesperrt", parent),
    shared = await page("Mit Link");
  await link(shared);
  await command(owner, { action: "page.update", pageId: child, patch: { locked: true } });
  await assert.rejects(linked([shared, child]), { status: 409 });
  assert.deepEqual(await linked([shared, parent, child]), [shared], "it goes along with the chosen page above");
  // Nothing to ask: the trash itself refuses.
  assert.deepEqual(await linked([child]), []);
});

test("nothing about links on pages the person may not see or change", async () => {
  const root = await page("Gemeinsam"),
    below = await page("Unterseite", root);
  await link(below);
  assert.deepEqual(await linked([root], editor), [below]);
  await assert.rejects(linked([root], viewer), { status: 403 });
  const secret = ((await command(owner, { action: "space.create", workspaceId: wid, name: "Privat", private: true })) as { id: string }).id;
  await run("UPDATE pages SET space_id=? WHERE id=?", secret, below);
  assert.deepEqual(await linked([root], editor), []);
  assert.deepEqual(await linked([root]), [below]);
});

test("the question names the page or the number, and what ends", () => {
  const one = [{ id: "a", title: "Plan" }],
    many = [{ id: "a", title: "Plan" }, { id: "b", title: "Notiz" }, { id: "c", title: "Liste" }];
  assert.equal(trashQuestion(one, []), null);
  assert.equal(trashQuestion(many, []), null);
  assert.equal(trashQuestion(one, ["a"]), "„Plan“ in den Papierkorb legen? Ihr öffentlicher Link endet endgültig, auch nach dem Wiederherstellen.");
  assert.equal(
    trashQuestion(one, ["x"]),
    "„Plan“ samt Unterseiten in den Papierkorb legen? 1 davon hat einen öffentlichen Link. Er endet endgültig, auch nach dem Wiederherstellen.",
  );
  assert.equal(
    trashQuestion(many, ["a", "c"]),
    "3 Seiten in den Papierkorb legen? 2 davon haben einen öffentlichen Link. Diese Links enden endgültig, auch nach dem Wiederherstellen.",
  );
  assert.equal(trashQuestion(one, [], ["a"]), "„Plan“ in den Papierkorb legen? Ihr öffentliches Formular bleibt danach aus, bis du es wieder einschaltest.");
  assert.equal(
    trashQuestion(many, ["a"], ["b", "x"]),
    "3 Seiten samt Unterseiten in den Papierkorb legen? 1 davon hat einen öffentlichen Link. Er endet endgültig, auch nach dem Wiederherstellen. 2 davon haben ein öffentliches Formular. Sie bleiben danach aus, bis du sie wieder einschaltest.",
  );
  assert.match(trashQuestion([{ id: "a", title: " " }], ["a"])!, /^„Ohne Titel“ /);
});
