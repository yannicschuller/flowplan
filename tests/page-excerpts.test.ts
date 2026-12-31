// The document list's previews (#1010, lib/page-excerpts.ts): the start of
// a document's text, only for pages the person reads – nothing from the
// trash, a private space of someone else, an encrypted space, a PIN
// journal or a protected page, and nothing for other kinds of pages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-page-excerpts-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const api = await import("../lib/api");
const { htmlState } = await import("../lib/document-server");
const { pageExcerpts, excerptOf, EXCERPT_LENGTH, EXCERPTS_LIMIT } = await import("../lib/page-excerpts");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const owner = await account("Olga"),
  member = await account("Max"),
  stranger = await account("Eve");
const wid = await createWorkspace(owner.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, member.id, "editor");
const act = async (input: Record<string, unknown>, as = owner) => (await api.command(as, input)) as { id: string };
const team = (await act({ action: "space.create", workspaceId: wid, name: "Team" })).id;
const secret = (await act({ action: "space.create", workspaceId: wid, name: "Privat", private: true })).id;
const vault = (await act({ action: "space.create", workspaceId: wid, name: "Tresor" })).id;
const create = async (input: Record<string, unknown>, as = owner) => (await act({ action: "page.create", workspaceId: wid, spaceId: team, ...input }, as)).id;
const write = async (pageId: string, html: string) => await run("UPDATE documents SET state=?,html=? WHERE page_id=?", htmlState(html), html, pageId);

const plain = await create({ title: "Notiz" });
await write(plain, "<h1>Überschrift</h1><p>Erster&nbsp;Absatz mit <strong>fett</strong>.</p>");
const empty = await create({ title: "Leer" });
const database = await create({ title: "DB", kind: "database", databaseKind: "empty" });
const trashed = await create({ title: "Weg" });
await write(trashed, "<p>TRASHED</p>");
await act({ action: "page.delete", pageId: trashed });
const privateDoc = await create({ title: "Privat", spaceId: secret });
await write(privateDoc, "<p>PRIVATE</p>");
const encrypted = await create({ title: "Geheim", spaceId: vault });
await write(encrypted, "<p>ENCRYPTED</p>");
await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
const shield = await create({ title: "Geschützt" });
const below = await create({ title: "Darunter", parentId: shield });
await write(below, "<p>PROTECTED</p>");
await run("UPDATE pages SET protected_at=? WHERE id=?", "2026-12-01 00:00:00", shield);
const synced = await create({ title: "Synchron" });
await write(synced, "<p>SYNCED</p>");
await run("UPDATE pages SET synced=1 WHERE id=?", synced);

test("the start of a document's text, as plain text on one line", async () => {
  const out = await pageExcerpts(member, [plain, empty, database]);
  assert.deepEqual(out, { [plain]: "Überschrift · Erster Absatz mit fett." });
});

test("nothing the person may not read or the server may not show", async () => {
  const all = [plain, trashed, privateDoc, encrypted, shield, below, synced];
  const asMember = await pageExcerpts(member, all);
  assert.deepEqual(Object.keys(asMember), [plain]);
  // The private space's owner reads it; the rest stays out for them too.
  const asOwner = await pageExcerpts(owner, all);
  assert.deepEqual(Object.keys(asOwner).sort(), [plain, privateDoc].sort());
  // Someone outside the workspace gets nothing at all.
  assert.deepEqual(await pageExcerpts(stranger, all), {});
});

test("ids that are no page ids, and more than the limit, are left out", async () => {
  assert.deepEqual(await pageExcerpts(member, ["x", "'; DROP TABLE pages; --", ""]), {});
  const many = [...Array.from({ length: EXCERPTS_LIMIT }, () => id()), plain];
  assert.deepEqual(await pageExcerpts(member, many), {});
});

test("a document cut inside a tag shows no half tag", async () => {
  const long = await create({ title: "Lang" });
  await write(long, `<p>${"x".repeat(5990)}</p><p class="later">NEVER</p>`);
  const text = (await pageExcerpts(member, [long]))[long] || "";
  assert.ok(!text.includes("<") && !text.includes("NEVER"));
});

test("a long text is cut at a word", () => {
  const out = excerptOf("Wort ".repeat(100));
  assert.ok([...out].length <= EXCERPT_LENGTH + 1);
  assert.ok(out.endsWith("Wort…"));
  assert.equal(excerptOf("  kurz \n und  knapp "), "kurz und knapp");
});

test("a preview's text separates headings, list items and paragraphs", async () => {
  const { excerptText } = await import("../lib/search-index");
  assert.equal(
    excerptText("<h2>Ziele</h2><p>Wir starten im <strong>Herb</strong>st.</p><ul><li><p>Plan</p></li><li><p>Einkauf:</p><ul><li><p>Milch</p></li></ul></li></ul><p></p><p>Ende</p>"),
    "Ziele · Wir starten im Herbst. Plan · Einkauf: Milch · Ende",
  );
  assert.equal(excerptText("<p></p>"), "");
  assert.equal(excerptText("nur Text"), "nur Text");
});
