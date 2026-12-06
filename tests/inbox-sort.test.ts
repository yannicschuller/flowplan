// "Eingang sortieren" (#940, lib/inbox-sort.ts, lib/ai/inbox-sort.ts): the
// sort view's items with rule and learned suggestions, the unsorted count,
// applying (into a database, below a page, at a space's top level) with the
// server's checks – the person's own inbox, writable destinations, no
// encrypted spaces, no locked pages, no record changed meanwhile –, the
// version kept when the AI's text is taken, undo, the capped history and
// the AI suggestion against a stub provider (tests/helpers/ai-mock.ts).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-inbox-sort-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.FLOWPLAN_AI_REQUESTS_PER_HOUR = "100000";
delete process.env.FLOWPLAN_AI;
const { run, one, all, id } = await import("../lib/db");
const { createWorkspace, createPage } = await import("../lib/seed");
const { identityFromToken } = await import("../lib/auth");
const { command, bootstrap } = await import("../lib/api");
const { sortQueue, rememberSort, sortHistory, captureInboxBadge } = await import("../lib/inbox-sort");
const { HISTORY_MAX } = await import("../lib/inbox-sort-match");
const { suggestInboxSort } = await import("../lib/ai/inbox-sort");
const { replaceRowDocument } = await import("../lib/row-documents");
const { undoFor } = await import("../lib/undo");
const { startOllamaMock } = await import("./helpers/ai-mock");
import type { Bootstrap, Identity } from "../lib/types";

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
const admin = { ...(await person("Admin")), isAdmin: true };
const ada = await person("Ada");
const ben = await person("Ben");
const wid = await createWorkspace(admin.id, "Sortieren");
await run("INSERT INTO members VALUES(?,?,?)", wid, ada.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const inbox = await createPage(wid, space, ada.id, "Eingang", "database");
const finance = await createPage(wid, space, ada.id, "Finanzen", "database");
const projects = await createPage(wid, space, ada.id, "Projekte", "document");
const areas = ((await command(ada, { action: "space.create", workspaceId: wid, name: "Bereiche" })) as { id: string }).id;
const secret = ((await command(admin, { action: "space.create", workspaceId: wid, name: "Geheim", private: true })) as { id: string }).id;
const vault = ((await command(admin, { action: "space.create", workspaceId: wid, name: "Tresor" })) as { id: string }).id;
await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
const locked = await createPage(wid, space, ada.id, "Gesperrt", "document");
await run("UPDATE pages SET locked=1 WHERE id=?", locked);
await command(ada, { action: "capture.target", workspaceId: wid, pageId: inbox });

const capture = async (title: string, text = "") => ((await command(ada, { action: "capture.record", pageId: inbox, title, text })) as { rowId: string }).rowId;
const version = async (rowId: string) => Number((await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rowId))!.version);
const apply = (rowId: string, target: string, extra: Record<string, unknown> = {}) => command(ada, { action: "inbox.apply", pageId: inbox, rowId, target, ...extra });
const refused = async (promise: Promise<unknown>, status: number) =>
  await assert.rejects(promise, (e: { status?: number }) => {
    assert.equal(e.status, status);
    return true;
  });

test("the unsorted count: the person's inbox and its records, in the bootstrap", async () => {
  const before = (await captureInboxBadge(ada, wid))!;
  assert.equal(before.pageId, inbox);
  await capture("Zähler");
  assert.equal((await captureInboxBadge(ada, wid))!.unsorted, before.unsorted + 1);
  const boot = (await bootstrap(ada, wid)) as unknown as Bootstrap;
  assert.deepEqual(boot.captureInbox, { pageId: inbox, unsorted: before.unsorted + 1 });
  // Ben has no inbox; a locked inbox is none either.
  assert.equal(((await bootstrap(ben, wid)) as unknown as Bootstrap).captureInbox, null);
  await run("UPDATE pages SET locked=1 WHERE id=?", inbox);
  assert.equal(await captureInboxBadge(ada, wid), null);
  await run("UPDATE pages SET locked=0 WHERE id=?", inbox);
});

test("only the person whose inbox it is can sort it", async () => {
  await refused(sortQueue(ben, inbox), 403);
  const rowId = await capture("Nicht deins");
  await refused(command(ben, { action: "inbox.apply", pageId: inbox, rowId, target: `page:${finance}` }), 403);
});

test("the queue: destinations without the inbox and encrypted spaces, unwritable ones greyed out, a rule's suggestion", async () => {
  await command(ada, { action: "inbox.rules", workspaceId: wid, rules: [{ id: "r1", field: "title", contains: "rechnung, beleg", target: `page:${finance}` }] });
  const rowId = await capture("Stromrechnung März", "Bitte bis Freitag zahlen");
  const queue = await sortQueue(ada, inbox);
  const values = new Map(queue.destinations.map((d) => [d.value, d]));
  assert.ok(!values.has(`page:${inbox}`));
  assert.ok(!values.has(`space:${vault}`), "an encrypted space is no destination");
  assert.equal(values.get(`page:${finance}`)?.disabled, undefined);
  assert.equal(values.get(`space:${areas}`)?.disabled, undefined);
  assert.equal(values.get(`page:${locked}`)?.disabled, true);
  assert.ok(!values.has(`space:${secret}`) || values.get(`space:${secret}`)?.disabled);
  const item = queue.items.find((i) => i.rowId === rowId)!;
  assert.equal(item.title, "Stromrechnung März");
  assert.match(item.preview, /Freitag/);
  assert.deepEqual(item.suggestion, { target: `page:${finance}`, tier: "rule", ruleId: "r1" });
  assert.equal(queue.ai, false);
  assert.equal(queue.titleText, true);
});

test("applying into a database moves the record and remembers where it went; undo brings it back", async () => {
  const rowId = await capture("Rechnung Telefon", "Mobilfunk Oktober");
  const result = (await apply(rowId, `page:${finance}`, { version: await version(rowId) })) as { kind: string; pageId: string; rowId: string; inboxId: string };
  assert.equal(result.kind, "database");
  assert.equal((await one<{ page_id: string }>("SELECT page_id FROM rows WHERE id=?", rowId))!.page_id, finance);
  const history = await sortHistory(ada.id, wid);
  assert.equal(history[0].target, `page:${finance}`);
  assert.ok(history[0].words.includes("mobilfunk"));
  // Learned: a similar item later is suggested the same destination.
  await command(ada, { action: "inbox.rules", workspaceId: wid, rules: [] });
  const next = await capture("Mobilfunk November");
  assert.deepEqual((await sortQueue(ada, inbox)).items.find((i) => i.rowId === next)!.suggestion, { target: `page:${finance}`, tier: "learned" });
  // Undo (lib/undo.ts) – the same move back.
  const plan = undoFor({ action: "inbox.apply" }, { boot: { pages: [], spaces: [] } as unknown as Bootstrap, data: null }, null, result)!;
  for (const c of plan.commands({ boot: { pages: [], spaces: [] } as unknown as Bootstrap, data: null })) await command(ada, c);
  assert.equal((await one<{ page_id: string }>("SELECT page_id FROM rows WHERE id=?", rowId))!.page_id, inbox);
});

test("applying to a page or a space makes it a page there and trashes the record", async () => {
  const below = await capture("Website-Relaunch Ideen", "Farben, Logo");
  const asPage = (await apply(below, `page:${projects}`)) as { kind: string; pageId: string };
  assert.equal(asPage.kind, "page");
  const page = (await one<{ parent_id: string; space_id: string; title: string }>("SELECT parent_id,space_id,title FROM pages WHERE id=?", asPage.pageId))!;
  assert.equal(page.parent_id, projects);
  assert.equal(page.title, "Website-Relaunch Ideen");
  assert.equal(await one("SELECT 1 FROM rows WHERE id=?", below), undefined);
  assert.ok(await one("SELECT 1 FROM row_trash WHERE id=?", below));
  const top = await capture("Gesundheit", "Zahnarzt");
  const asTop = (await apply(top, `space:${areas}`)) as { pageId: string };
  const made = (await one<{ parent_id: string | null; space_id: string }>("SELECT parent_id,space_id FROM pages WHERE id=?", asTop.pageId))!;
  assert.deepEqual({ ...made }, { parent_id: null, space_id: areas });
  // Undo: page.toRecord into the inbox.
  const plan = undoFor({ action: "inbox.apply" }, { boot: { pages: [], spaces: [] } as unknown as Bootstrap, data: null }, null, { ...asTop, kind: "page", inboxId: inbox })!;
  const back = plan.commands({ boot: { pages: [], spaces: [] } as unknown as Bootstrap, data: null });
  assert.deepEqual(back, [{ action: "page.toRecord", pageId: asTop.pageId, databaseId: inbox }]);
  const before = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM rows WHERE page_id=?", inbox))!.n);
  for (const c of back) await command(ada, c);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM rows WHERE page_id=?", inbox))!.n), before + 1);
});

test("the server refuses destinations without write access, encrypted spaces, locked pages and changed records", async () => {
  const rowId = await capture("Prüfung");
  await refused(apply(rowId, `space:${secret}`), 400);
  await refused(apply(rowId, `space:${vault}`), 400);
  await refused(apply(rowId, `page:${locked}`), 409);
  await refused(apply(rowId, `page:${inbox}`), 400);
  // Not a destination value at all (the input check).
  await assert.rejects(apply(rowId, "page:not-an-id"));
  await refused(apply(rowId, `page:${finance}`, { version: (await version(rowId)) - 1 }), 409);
  // Nothing moved, nothing remembered.
  assert.equal((await one<{ page_id: string }>("SELECT page_id FROM rows WHERE id=?", rowId))!.page_id, inbox);
});

test("taking the AI's text keeps the old one as a version and the attachments", async () => {
  const rowId = await capture("sprachnotiz");
  const file = id();
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", file, inbox, "memo.m4a", "audio/mp4", 10, ada.id);
  await replaceRowDocument(rowId, `<p>ähm also morgen milch kaufen und anna anrufen</p><p><a href="/api/files/${file}">memo.m4a</a></p>`, ada.id);
  const versions = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM row_snapshots WHERE row_id=?", rowId))!.n);
  const before = await versions();
  assert.deepEqual((await sortQueue(ada, inbox)).items.find((i) => i.rowId === rowId)!.files, [{ id: file, name: "memo.m4a", kind: "audio" }]);
  const result = (await apply(rowId, `page:${finance}`, { title: "Einkauf und Anruf", content: "- [ ] Milch kaufen\n- [ ] Anna anrufen" })) as { titleChanged: boolean; contentChanged: boolean };
  assert.deepEqual([result.titleChanged, result.contentChanged], [true, true]);
  assert.equal(await versions(), before + 1);
  const snapshot = (await one<{ html: string }>("SELECT html FROM row_snapshots WHERE row_id=? ORDER BY created_at DESC LIMIT 1", rowId))!.html;
  assert.match(snapshot, /milch kaufen und anna/);
  const html = (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", rowId))!.html;
  assert.match(html, /data-type="taskItem"/);
  assert.match(html, /Anna anrufen/);
  assert.ok(html.includes(`/api/files/${file}`), "the voice note stays");
  const cells = JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!.cells);
  assert.ok(Object.values(cells).includes("Einkauf und Anruf"));
});

test("the history keeps at most HISTORY_MAX moves per person and workspace", async () => {
  const start = Date.now() - 1_000_000;
  for (let i = 0; i < HISTORY_MAX + 5; i++) await rememberSort(ben.id, wid, `space:${areas}`, [`w${i}`], start + i);
  const rows = await all<{ n: number }>("SELECT COUNT(*) n FROM inbox_sort_history WHERE user_id=? AND workspace_id=?", ben.id, wid);
  assert.equal(Number(rows[0].n), HISTORY_MAX);
  const kept = await sortHistory(ben.id, wid);
  assert.ok(!kept.some((h) => h.words.includes("w0")), "the oldest went");
  assert.ok(kept.some((h) => h.words.includes(`w${HISTORY_MAX + 4}`)));
});

test("rules are checked: known fields, a destination value, at most 50", async () => {
  await assert.rejects(command(ada, { action: "inbox.rules", workspaceId: wid, rules: [{ id: "x", field: "body", contains: "a", target: `page:${finance}` }] }));
  await assert.rejects(command(ada, { action: "inbox.rules", workspaceId: wid, rules: [{ id: "x", field: "title", contains: "a", target: "https://example.test" }] }));
  const many = Array.from({ length: 51 }, (_, i) => ({ id: `r${i}`, field: "title", contains: "a", target: `page:${finance}` }));
  await assert.rejects(command(ada, { action: "inbox.rules", workspaceId: wid, rules: many }));
});

test("the AI suggests a destination from the list, a title and cleaned-up text – checked, nothing applied", async () => {
  const mock = await startOllamaMock();
  after(() => mock.close());
  mock.answer = (request) => {
    const catalog = JSON.parse(request.prompt.split("Ziele (JSON):\n")[1].split("\n\nEintrag:")[0]) as { key: string; path: string }[];
    const key = catalog.find((c) => c.path.endsWith("Finanzen"))!.key;
    return JSON.stringify({ target: key, title: "Zahnarztrechnung bezahlen", content: "- [ ] Rechnung bis Freitag bezahlen" });
  };
  const rowId = await capture("zahnarzt rechnung", "muss ich noch zahlen bis freitag");
  // AI off: refused, and the queue says so.
  await refused(suggestInboxSort(ada, { pageId: inbox, rowId }), 403);
  await command(admin, { action: "admin.ai", settings: { enabled: true, provider: { kind: "ollama", baseUrl: mock.base, model: "chat", embeddingModel: "" } } });
  assert.equal((await sortQueue(ada, inbox)).ai, true);
  const chats = mock.chats.length;
  const { suggestion } = await suggestInboxSort(ada, { pageId: inbox, rowId });
  assert.deepEqual(suggestion, { target: `page:${finance}`, title: "Zahnarztrechnung bezahlen", content: "- [ ] Rechnung bis Freitag bezahlen" });
  const prompt = mock.chats[chats].prompt;
  assert.match(prompt, /Bereiche/);
  assert.ok(!prompt.includes("Tresor"), "encrypted spaces are not offered");
  assert.ok(!prompt.includes("Geheim"), "spaces the person cannot write to are not offered");
  assert.ok(!prompt.includes(ada.email), "nothing about the person");
  // A destination the model makes up is dropped.
  mock.answer = () => JSON.stringify({ target: "d999", title: "zahnarzt rechnung", content: "" });
  assert.deepEqual((await suggestInboxSort(ada, { pageId: inbox, rowId })).suggestion, { target: null, title: "", content: "" });
  // Nothing was applied by the suggestion.
  assert.equal((await one<{ page_id: string }>("SELECT page_id FROM rows WHERE id=?", rowId))!.page_id, inbox);
  // Ben may not ask for Ada's inbox.
  await refused(suggestInboxSort(ben, { pageId: inbox, rowId }), 403);
});

test("the queue's order is fixed: oldest first, then position, then id – also for records of the same moment", async () => {
  const ids = [await capture("Gleich 1"), await capture("Gleich 2"), await capture("Gleich 3")];
  // The same second and the same position: only the id tells them apart.
  for (const rowId of ids) await run("UPDATE rows SET created_at='2000-01-01 00:00:00', position=1 WHERE id=?", rowId);
  const order = async () => (await sortQueue(ada, inbox)).items.map((i) => i.rowId).filter((rowId) => ids.includes(rowId));
  assert.deepEqual(await order(), [...ids].sort());
  assert.deepEqual(await order(), [...ids].sort());
});
