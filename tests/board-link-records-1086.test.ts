import { createdResult } from "./helpers/created-result";
// #1086: "Seite verknüpfen" on a whiteboard finds records by title (the
// workspace search, only what the reader may read – private records,
// databases below a journal behind a PIN, private spaces, encrypted spaces),
// and mentions in board texts show their page's or record's icon – on the
// board from the link icon store (GET /api/link-targets), in the server's
// SVG export from the export's own lookups.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-board-1086-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { searchWorkspace } = await import("../modules/search/search-index");
const { linkTargets } = await import("../modules/document-model/link-targets");
const { boardRecordHits, boardRecordSearchUrl, BOARD_RECORD_HITS } = await import("../modules/whiteboards/board-record-search");
const { richTextHtml, mentionIconHtml } = await import("../modules/whiteboards/whiteboard-richtext");
const { whiteboardSvg } = await import("../modules/whiteboards/whiteboard-svg");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await account("Olga"),
  member = await account("Max"),
  stranger = await account("Sven");
const wid = await createWorkspace(owner.id, "Agentur");
await run("INSERT INTO members VALUES(?,?,?)", wid, member.id, "editor");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(input: Input, as = owner) => await command(as, input);
const create = async (input: { title: string; kind: "database" | "journal"; parentId?: string }) => createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: team, ...input })).id;
const record = async (pageId: string, title: string) => createdResult(await act({ action: "row.create", pageId, cells: { title } })).id;

// Records whose title holds "Heizung" in every corner the reader may or may not see.
const places = await create({ title: "Orte", kind: "database" });
const open = await record(places, "Heizung Keller");
await run("UPDATE rows SET icon=? WHERE id=?", "🔥", open);
const secret = await record(places, "Heizung Chefbüro");
await act({ action: "row.access", pageId: places, rowId: secret, access: "private", grants: [] });
const journal = await create({ title: "Tagebuch", kind: "journal" });
const diary = await create({ title: "Tagebuch-DB", kind: "database", parentId: journal });
const locked = await record(diary, "Heizung Tagebuch");
await act({ action: "journal.lock", pageId: journal, pin: "471108" });
await act({ action: "journal.relock", pageId: journal });
const privateSpace = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Privat", private: true })).id;
const own = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: privateSpace, title: "Meine DB", kind: "database" })).id;
const mine = await record(own, "Heizung privat");
const found = async (who: Identity) =>
  boardRecordHits(await searchWorkspace(who, wid, "Heizung", { kind: "row" }))
    .map((h) => h.rowId)
    .sort();

test("the search finds records by title, with their database and icon", async () => {
  const hits = boardRecordHits(await searchWorkspace(member, wid, "Heizung", { kind: "row" }));
  const hit = hits.find((h) => h.rowId === open);
  assert.deepEqual(hit, { pageId: places, rowId: open, title: "Heizung Keller", database: "Orte", icon: "🔥" });
});

test("only what the reader may read: private records, PIN journals, private spaces", async () => {
  // A member: not the private record, nothing below the locked journal,
  // nothing of the owner's private space.
  assert.deepEqual(await found(member), [open]);
  // Strangers to the workspace get nothing at all (the route also
  // refuses them, requireMember).
  assert.deepEqual(await found(stranger), []);
  // After the PIN the journal's records are found too.
  await act({ action: "journal.unlock", pageId: journal, pin: "471108" }, member);
  assert.ok((await found(member)).includes(locked));
  await act({ action: "journal.relock", pageId: journal }, member);
  assert.ok(!(await found(member)).includes(locked));
  // The owner of the private space finds their own record.
  assert.ok((await found(owner)).includes(mine));
  assert.ok((await found(owner)).includes(secret));
});

test("encrypted spaces hold no records the search could find", async () => {
  const sealed = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Tresor" })).id;
  const vault = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: sealed, title: "Tresor-DB", kind: "database" })).id;
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", sealed);
  await assert.rejects(async () => await run("INSERT INTO rows(id,page_id,cells,position) VALUES(?,?,?,?)", id(), vault, '{"title":"Heizung Tresor"}', 0), /plaintext refused/);
  assert.ok((await searchWorkspace(owner, wid, "Heizung", { kind: "row" })).every((h) => h.id !== vault));
});

test("hits for the dialog: records only, each once, at most 20", () => {
  const P = "0b9d2a4e-8c1f-4c3e-9b7a-1f2e3d4c5b6a";
  const hits = boardRecordHits([
    { id: P, kind: "document", title: "Seite" },
    { id: P, rowId: "r1", kind: "row", title: "Eins", pageTitle: "DB", icon: "" },
    { id: P, rowId: "r1", kind: "row", title: "Eins (Alias)", pageTitle: "DB" },
    { id: P, rowId: "r2", title: "", pageTitle: "" },
  ]);
  assert.deepEqual(hits, [
    { pageId: P, rowId: "r1", title: "Eins", database: "DB", icon: "" },
    { pageId: P, rowId: "r2", title: "", database: "", icon: "" },
  ]);
  const many = Array.from({ length: 50 }, (_, i) => ({ id: P, rowId: `r${i}`, kind: "row", title: `R${i}` }));
  assert.equal(boardRecordHits(many).length, BOARD_RECORD_HITS);
  assert.equal(boardRecordSearchUrl(undefined, "x"), null);
  assert.equal(boardRecordSearchUrl(wid, "   "), null);
  assert.equal(boardRecordSearchUrl(wid, " Heizung & Co "), `/api/search?workspace=${wid}&kind=row&q=Heizung+%26+Co`);
});

test("icon lookup for board mentions: only for readers, records with their own icon", async () => {
  const keys = [`${places}:${open}`, `${places}:${secret}`, `${diary}:${locked}`, `${own}:${mine}`, places];
  const seen = await linkTargets(member, keys);
  assert.equal(seen[`${places}:${open}`]?.icon, "🔥");
  assert.equal(seen[places]?.kind, "database");
  for (const key of [`${places}:${secret}`, `${diary}:${locked}`, `${own}:${mine}`]) assert.equal(seen[key], undefined, key);
});

test("the SVG export draws a mention's own icon: emoji, library ring, picture", () => {
  const P = "0b9d2a4e-8c1f-4c3e-9b7a-1f2e3d4c5b6a",
    R = "1c8e3b5f-9d2a-4b4f-8c8b-2a3f4e5d6c7b",
    Q = "2c8e3b5f-9d2a-4b4f-8c8b-2a3f4e5d6c7b";
  const text = `[Plan](/#page=${P}) [Heizung](/#page=${P}&row=${R}) [Weg](/#page=${Q}) [@Ada](mention:u-1)`;
  const icons = new Map([[P, "icon:Rocket:#337ea9"], [`${P}:${R}`, "🔥"], [Q, "file"]]);
  const html = richTextHtml(text, { mentionIcon: (m) => icons.get(m.rowId ? `${m.pageId}:${m.rowId}` : m.pageId) });
  assert.ok(html.includes("🔥"), html);
  assert.ok(html.includes("border:0.12em solid #337ea9"), html);
  // A kind's default ("file") and a person: no icon.
  assert.equal((html.match(/margin-right:0\.25em/g) || []).length, 2, html);
  // Without lookups the export is what it was.
  assert.ok(!richTextHtml(text).includes("🔥"));
  // Pictures only through the export's own address for them.
  assert.equal(mentionIconHtml("/api/files/abc"), "");
  assert.ok(mentionIconHtml("/api/files/abc", (src) => `assets/${src.slice(11)}.png`).includes('<img src="assets/abc.png"'));
  assert.equal(mentionIconHtml("<b>"), "");
  // The whole board: from the context's page and record lookups.
  const item = { id: "n", type: "sticky" as const, x: 0, y: 0, w: 200, h: 120, z: 1, text };
  const svg = whiteboardSvg([item], {
    image: () => null,
    page: (pageId) => (pageId === P ? { title: "Plan", kind: "document", icon: "🚀" } : null),
    record: () => ({ title: "Heizung", database: "Orte", icon: "🔥" }),
    label: (_de, en) => en,
  })!;
  assert.ok(svg.includes("🚀") && svg.includes("🔥"), svg);
  const unread = whiteboardSvg([item], { image: () => null, page: () => null, record: () => null, label: (_de, en) => en })!;
  assert.ok(!unread.includes("🚀") && !unread.includes("🔥"));
});
