// Checking the links of a bookmarks database (#1176, modules/capture/link-check.ts)
// with a stub probe: the result properties, the classification, the rights
// of records and properties, a record changed while its link was probed,
// the rate limit and a locked database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, View } from "../modules/shared/types";
import type { Probe } from "../modules/platform/safe-fetch";
import { rejectionStatus } from "./helpers/rejection";
import { z } from "zod";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-link-check-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace, createPage } = await import("../modules/workspaces/seed");
const { bootstrap } = await import("../modules/api/api");
const { allow } = await import("../modules/platform/action-limits");
const { checkBookmarkLinks, classify, LINK_STATUS } = await import("../modules/capture/link-check");
const { bookmarksDatabase } = await import("../modules/capture/web-clip");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const statusOf = async <T>(fn: () => Promise<T>) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    return rejectionStatus(e);
  }
};
const owner = await account("check-owner"),
  editor = await account("check-editor");
const wid = await createWorkspace(owner.id, "Links");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
const space = (await bootstrap(owner, wid)).spaces[0].id;

const BASE: Field[] = [
  { id: "title", name: "Titel", type: "text" },
  { id: "bm_url", name: "Link", type: "url" },
  { id: "bm_note", name: "Notiz", type: "text" },
];
async function database(fields: Field[] = BASE) {
  const pageId = await createPage(wid, space, owner.id, "Lesezeichen", "database");
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), pageId);
  return pageId;
}
async function record(pageId: string, url: string, extra: { access?: string; createdBy?: string } = {}) {
  const rid = id();
  await run(
    "INSERT INTO rows(id,page_id,cells,position,created_by,access) VALUES(?,?,?,?,?,?)",
    rid,
    pageId,
    JSON.stringify({ title: url, bm_url: url }),
    0,
    extra.createdBy ?? owner.id,
    extra.access ?? "inherit",
  );
  return rid;
}
const fieldsOf = async (pageId: string): Promise<Field[]> => JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))!.fields);
const versionOf = async (pageId: string) => Number((await one<{ version: number }>("SELECT version FROM databases WHERE page_id=?", pageId))!.version);
const storedCells = z.object({ title: z.string(), bm_url: z.string(), bm_status: z.string().optional(), bm_checked: z.string().optional(), bm_final: z.string().optional() }).strict();
const cellsOf = async (rowId: string) => storedCells.parse(JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!.cells));
// A stub probe answering by address.
function stub(answers: Record<string, Probe>, seen: string[] = []) {
  return async (url: string) => {
    seen.push(url);
    return answers[url] ?? { status: 200, finalUrl: url, redirects: 0 };
  };
}
const today = new Date().toISOString().slice(0, 10);

test("classification: status, redirects and failures", () => {
  const url = "https://a.example/x";
  const cases: [Probe, string][] = [
    [{ status: 200, finalUrl: url, redirects: 0 }, LINK_STATUS.ok],
    [{ status: 204, finalUrl: url, redirects: 0 }, LINK_STATUS.ok],
    [{ status: 200, finalUrl: "https://b.example/", redirects: 1 }, LINK_STATUS.redirect],
    // Only a trailing slash apart: not a redirect, with or without a hop.
    [{ status: 200, finalUrl: `${url}/`, redirects: 1 }, LINK_STATUS.ok],
    [{ status: 200, finalUrl: "https://b.example/", redirects: 0 }, LINK_STATUS.ok],
    [{ status: 404, finalUrl: url, redirects: 0 }, LINK_STATUS.notFound],
    [{ status: 410, finalUrl: "https://b.example/", redirects: 2 }, LINK_STATUS.notFound],
    [{ status: 429, finalUrl: url, redirects: 0 }, LINK_STATUS.unreachable],
    [{ status: 503, finalUrl: url, redirects: 0 }, LINK_STATUS.unreachable],
    [{ status: null, finalUrl: url, redirects: 0, failure: "timeout" }, LINK_STATUS.unreachable],
    [{ status: null, finalUrl: url, redirects: 0, failure: "network" }, LINK_STATUS.unreachable],
    [{ status: 403, finalUrl: url, redirects: 0 }, LINK_STATUS.error],
    // A terminal 3xx without a Location.
    [{ status: 302, finalUrl: url, redirects: 0 }, LINK_STATUS.error],
    [{ status: 302, finalUrl: url, redirects: 0, failure: "invalid" }, LINK_STATUS.error],
    [{ status: null, finalUrl: "http://10.0.0.1/", redirects: 1, failure: "blocked" }, LINK_STATUS.error],
    [{ status: 302, finalUrl: url, redirects: 5, failure: "too_many_redirects" }, LINK_STATUS.error],
  ];
  for (const [probe, expected] of cases) assert.equal(classify(url, probe).status, expected, JSON.stringify(probe));
  assert.equal(classify("https://a.example", { status: 200, finalUrl: "https://a.example/", redirects: 1 }).status, LINK_STATUS.ok);
});

test("result properties are added once, after the existing ones, which stay as they were", async () => {
  const pageId = await database([...BASE, { id: "bm_status", name: "Status", type: "select", options: ["OK", "Eigene"] }]);
  const views: View[] = JSON.parse((await one<{ views: string }>("SELECT views FROM databases WHERE page_id=?", pageId))!.views);
  const rid = await record(pageId, "https://ok.example/");
  const answer = await checkBookmarkLinks(editor, pageId, [rid], stub({}));
  assert.deepEqual(answer.results.map((r) => r.status), [LINK_STATUS.ok]);
  const fields = await fieldsOf(pageId);
  assert.deepEqual(fields.map((f) => f.id), ["title", "bm_url", "bm_note", "bm_status", "bm_checked", "bm_final"]);
  const status = fields.find((f) => f.id === "bm_status")!;
  assert.equal(status.name, "Status");
  assert.deepEqual(status.options, ["OK", "Eigene", "Weiterleitung", "Nicht gefunden", "Nicht erreichbar", "Fehler"]);
  assert.deepEqual(JSON.parse((await one<{ views: string }>("SELECT views FROM databases WHERE page_id=?", pageId))!.views).map((v: View) => v.id), views.map((v) => v.id));
  const version = await versionOf(pageId);
  await checkBookmarkLinks(editor, pageId, [rid], stub({}));
  assert.equal(await versionOf(pageId), version, "no second schema change");
  assert.deepEqual(await cellsOf(rid), { title: "https://ok.example/", bm_url: "https://ok.example/", bm_status: "OK", bm_checked: today, bm_final: "" });
});

test("a result property of another type refuses the check before any probe", async () => {
  const pageId = await database([...BASE, { id: "bm_status", name: "Status", type: "text" }]);
  const rid = await record(pageId, "https://ok.example/");
  const seen: string[] = [];
  assert.equal(await statusOf(() => checkBookmarkLinks(editor, pageId, [rid], stub({}, seen))), 409);
  assert.deepEqual(seen, []);
  assert.equal((await fieldsOf(pageId)).length, 4);
});

test("a redirect sets the target link, a later plain answer clears it", async () => {
  const pageId = await database();
  const rid = await record(pageId, "https://old.example/a");
  await checkBookmarkLinks(editor, pageId, [rid], stub({ "https://old.example/a": { status: 200, finalUrl: "https://new.example/a", redirects: 1 } }));
  let cells = await cellsOf(rid);
  assert.equal(cells.bm_status, LINK_STATUS.redirect);
  assert.equal(cells.bm_final, "https://new.example/a");
  await checkBookmarkLinks(editor, pageId, [rid], stub({ "https://old.example/a": { status: 404, finalUrl: "https://old.example/a", redirects: 0 } }));
  cells = await cellsOf(rid);
  assert.equal(cells.bm_status, LINK_STATUS.notFound);
  assert.equal(cells.bm_final, "");
});

test("hidden records, read-only records and records without a web link are skipped", async () => {
  const pageId = await database();
  const hidden = await record(pageId, "https://hidden.example/", { access: "private" });
  const readOnly = await record(pageId, "https://readonly.example/", { access: "readonly" });
  const mailto = await record(pageId, "mailto:someone@example.test");
  const fine = await record(pageId, "https://fine.example/");
  const elsewhere = await record(await database(), "https://elsewhere.example/");
  const seen: string[] = [];
  const answer = await checkBookmarkLinks(editor, pageId, [hidden, readOnly, mailto, fine, elsewhere], stub({}, seen));
  assert.deepEqual(seen, ["https://fine.example/"]);
  assert.deepEqual(answer.results.map((r) => r.rowId), [fine]);
  assert.deepEqual(new Set(answer.skipped), new Set([hidden, readOnly, mailto, elsewhere]));
  assert.equal((await cellsOf(hidden)).bm_status, undefined);
  assert.equal((await cellsOf(readOnly)).bm_status, undefined);
});

test("a record changed while its link is probed is reported and keeps its cells", async () => {
  const pageId = await database();
  const edited = await record(pageId, "https://before.example/");
  const other = await record(pageId, "https://other.example/");
  const probe = async (url: string): Promise<Probe> => {
    if (url === "https://before.example/")
      await run("UPDATE rows SET cells=?, version=version+1 WHERE id=?", JSON.stringify({ title: "x", bm_url: "https://after.example/" }), edited);
    return { status: 404, finalUrl: url, redirects: 0 };
  };
  const answer = await checkBookmarkLinks(editor, pageId, [edited, other], probe);
  assert.deepEqual(answer.changed, [edited]);
  assert.deepEqual(answer.results.map((r) => r.rowId), [other]);
  assert.deepEqual(await cellsOf(edited), { title: "x", bm_url: "https://after.example/" });
});

test("the rate limit ends the batch", async () => {
  const busy = await account("check-busy");
  await run("INSERT INTO members VALUES(?,?,?)", wid, busy.id, "editor");
  const pageId = await database();
  const rows = [await record(pageId, "https://one.example/"), await record(pageId, "https://two.example/")];
  for (let i = 0; i < 299; i++) allow(`link-check:${busy.id}`, 300, 10 * 60_000);
  const seen: string[] = [];
  const answer = await checkBookmarkLinks(busy, pageId, rows, stub({}, seen));
  assert.equal(answer.rateLimited, true);
  assert.equal(seen.length, 1);
  assert.equal(answer.results.length, 1);
});

test("a locked database and a viewer are refused before any probe", async () => {
  const pageId = await database();
  const rid = await record(pageId, "https://ok.example/");
  const seen: string[] = [];
  await run("UPDATE pages SET locked=1 WHERE id=?", pageId);
  assert.equal(await statusOf(() => checkBookmarkLinks(editor, pageId, [rid], stub({}, seen))), 409);
  await run("UPDATE pages SET locked=0 WHERE id=?", pageId);
  const viewer = await account("check-viewer");
  await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
  assert.equal(await statusOf(() => checkBookmarkLinks(viewer, pageId, [rid], stub({}, seen))), 403);
  assert.deepEqual(seen, []);
});

test("a link with a read rule: the target is written only into a property with the same rule", async () => {
  const restricted: Field[] = [BASE[0], { ...BASE[1], access: { read: "editors" } }, BASE[2]];
  const redirect = (url: string) => ({ [url]: { status: 200, finalUrl: "https://moved.example/", redirects: 1 } });
  // An existing target property everyone reads: status yes, target no.
  const open = await database([...restricted, { id: "bm_final", name: "Ziel", type: "url" }]);
  const a = await record(open, "https://a.example/");
  const answer = await checkBookmarkLinks(editor, open, [a], stub(redirect("https://a.example/")));
  assert.equal(answer.results[0].status, LINK_STATUS.redirect);
  assert.equal(answer.results[0].finalUrl, undefined);
  assert.equal((await cellsOf(a)).bm_final, undefined);
  // Added by an editor: no target property (only owners set read rules).
  const byEditor = await database(restricted);
  const b = await record(byEditor, "https://b.example/");
  await checkBookmarkLinks(editor, byEditor, [b], stub(redirect("https://b.example/")));
  assert.equal((await fieldsOf(byEditor)).some((f) => f.id === "bm_final"), false);
  assert.equal((await cellsOf(b)).bm_status, LINK_STATUS.redirect);
  // Added by the owner: with the link's read rule, and written.
  const byOwner = await database(restricted);
  const c = await record(byOwner, "https://c.example/");
  await checkBookmarkLinks(owner, byOwner, [c], stub(redirect("https://c.example/")));
  assert.deepEqual((await fieldsOf(byOwner)).find((f) => f.id === "bm_final")!.access, { read: "editors" });
  assert.equal((await cellsOf(c)).bm_final, "https://moved.example/");
});

test("a new bookmarks database has the result properties and the broken links view", async () => {
  // A workspace of its own: the space above already has bookmark databases.
  const fresh = await createWorkspace(owner.id, "Neu");
  const pageId = await bookmarksDatabase(fresh, (await bootstrap(owner, fresh)).spaces[0].id, owner.id);
  const fields = await fieldsOf(pageId);
  for (const id of ["bm_status", "bm_checked", "bm_final"]) assert.ok(fields.some((f) => f.id === id), id);
  const views: View[] = JSON.parse((await one<{ views: string }>("SELECT views FROM databases WHERE page_id=?", pageId))!.views);
  const broken = views.find((v) => v.id === "bm_broken")!;
  assert.deepEqual(broken.filters[0].values, [LINK_STATUS.notFound, LINK_STATUS.error]);
});

test("a result property the person may not change refuses the check before any probe", async () => {
  const pageId = await database([...BASE, { id: "bm_status", name: "Status", type: "select", options: [], access: { write: "owners" } }]);
  const rid = await record(pageId, "https://ok.example/");
  const seen: string[] = [];
  assert.equal(await statusOf(() => checkBookmarkLinks(editor, pageId, [rid], stub({}, seen))), 403);
  assert.deepEqual(seen, []);
});

test("a read rule set on the link while it is probed: the record is reported changed, nothing written", async () => {
  const pageId = await database();
  const rid = await record(pageId, "https://moved.example/");
  // The probe runs after the result properties exist; the owner restricts the link meanwhile.
  const probe = async (): Promise<Probe> => {
    const fields = await fieldsOf(pageId);
    // As database.update does: the schema version goes up.
    await run("UPDATE databases SET fields=?,version=version+1 WHERE page_id=?", JSON.stringify(fields.map((f) => (f.id === "bm_url" ? { ...f, access: { read: "editors" } } : f))), pageId);
    return { status: 200, finalUrl: "https://secret-target.example/", redirects: 1 };
  };
  const answer = await checkBookmarkLinks(editor, pageId, [rid], probe);
  const cells = await cellsOf(rid);
  assert.deepEqual(answer.changed, [rid]);
  assert.equal(answer.results.length, 0);
  assert.equal(cells.bm_status, undefined);
  assert.equal(cells.bm_final, undefined);
});

test("refusals do not name a result property hidden from the person", async () => {
  const hiddenStatus: Field = { id: "bm_status", name: "Geheimer Status", type: "select", options: [], access: { read: "owners" } };
  for (const field of [hiddenStatus, { ...hiddenStatus, type: "text" as const }]) {
    const pageId = await database([...BASE, field]);
    const rid = await record(pageId, "https://ok.example/");
    let message = "";
    try {
      await checkBookmarkLinks(editor, pageId, [rid], stub({}));
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    assert.ok(message);
    assert.equal(message.includes("Geheimer Status"), false, message);
  }
});
