// Page layout per person: the automatic sub-page list (#1283,
// modules/ui/linked-pages.ts, "Unterseiten-Liste"), the page's comments above the
// text (#1282, "Seitenkommentare") – both in modules/shared/page-layout-prefs.ts, saved
// with modules/document-model/user-page-layout.ts – and when "Textkommentare (n)" shows (#1284,
// modules/comments/text-comments-button.ts). Above the text only the page's own comments,
// and "Kommentar hinzufügen" in the header without any (#1332).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { linkedPages, listedSubPages, NOTHING_LINKED } from "../modules/ui/linked-pages";
import { textCommentsButtonShown } from "../modules/comments/text-comments-button";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-page-layout-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const prefs = await import("../modules/shared/page-layout-prefs");
const client = await import("../modules/ui/page-layout-prefs-client");
const { commandActions } = await import("../modules/api/openapi");
const { HttpError } = await import("../modules/platform/http-error");

const A = "11111111-1111-4111-8111-111111111111",
  B = "22222222-2222-4222-8222-222222222222",
  C = "33333333-3333-4333-8333-333333333333",
  D = "44444444-4444-4444-8444-444444444444",
  E = "55555555-5555-4555-8555-555555555555",
  R = "99999999-9999-4999-8999-999999999999";
const ids = (html: string) => [...linkedPages(html).ids].sort();

test("links, chips, block links, embeds, boards and linked views count as linked", () => {
  // A link mark, a page chip (mention / [[…]]), a full address of the instance.
  assert.deepEqual(ids(`<p><a href="#page=${A}">A</a> and <a href="#page=${B}" data-page-link="">B</a></p>`), [A, B]);
  assert.deepEqual(ids(`<p><a href="https://flowplan.example/#page=${C}" target="_blank">C</a></p>`), [C]);
  // A block link points to the page; a record link to the record, not the database.
  assert.deepEqual(ids(`<p><a href="#page=${A}&amp;block=b-1">A</a></p>`), [A]);
  assert.deepEqual(ids(`<p><a href="#page=${D}&amp;row=${R}">record</a></p>`), []);
  assert.deepEqual(ids(`<p><a href="#page=${D}&row=${R}">record</a></p>`), []);
  // A live embed of the page or a section of it.
  assert.deepEqual(ids(`<div data-page-embed="/#page=${E}" data-embed-block="h1" data-embed-v="1"></div>`), [E]);
  // An embedded whiteboard and a linked view of a database.
  assert.deepEqual(ids(`<div data-whiteboard="${B}" data-whiteboard-height="360"></div>`), [B]);
  assert.deepEqual(ids(`<div data-linked-database="x" data-linked-source="${D}" data-linked-views="[]"></div>`), [D]);
  // Upper case ids match the tree's lower case ones.
  assert.deepEqual(ids(`<a href="#page=${A.toUpperCase()}">A</a>`), [A]);
  // Plain text naming a page is not a link.
  assert.deepEqual(ids(`<p>See page=${A} and ${B}</p>`), []);
  assert.equal(linkedPages("").all, false);
  assert.equal(linkedPages(null), NOTHING_LINKED);
});

test("a sub-pages block without a tag filter lists every sub-page in the text", () => {
  assert.equal(linkedPages(`<div data-sub-pages="{&quot;depth&quot;:1,&quot;sort&quot;:&quot;tree&quot;}" class="page-list-block"></div>`).all, true);
  assert.equal(linkedPages(`<div data-sub-pages='{"depth":2,"sort":"title"}'></div>`).all, true);
  assert.equal(linkedPages(`<div data-sub-pages="{&quot;depth&quot;:1,&quot;sort&quot;:&quot;tree&quot;,&quot;tag&quot;:&quot;howto&quot;}"></div>`).all, false);
});

test("the sub-page list: all, only the unlinked, or none", () => {
  const children = [{ id: A }, { id: B }, { id: C }];
  const linked = linkedPages(`<p><a href="#page=${A}">A</a> <a href="#page=${C}" data-page-link="">C</a></p>`);
  assert.deepEqual(listedSubPages(children, "all", linked).map((p) => p.id), [A, B, C]);
  assert.deepEqual(listedSubPages(children, "unlinked", linked).map((p) => p.id), [B]);
  assert.deepEqual(listedSubPages(children, "hide", linked), []);
  // Every sub-page linked: nothing left, the list goes.
  const every = linkedPages(`<a href="#page=${A}">A</a><a href="#page=${B}">B</a><div data-page-embed="/#page=${C}"></div>`);
  assert.deepEqual(listedSubPages(children, "unlinked", every), []);
  assert.deepEqual(listedSubPages(children, "unlinked", { ids: new Set(), all: true }), []);
  // Nothing known about the text (another kind of page, still loading): all of them.
  assert.deepEqual(listedSubPages(children, "unlinked", NOTHING_LINKED).map((p) => p.id), [A, B, C]);
});

test("defaults and lenient reading of stored values", () => {
  assert.equal(prefs.DEFAULT_SUBPAGE_LIST, "unlinked");
  assert.equal(prefs.DEFAULT_PAGE_COMMENTS, "side");
  for (const value of [null, undefined, "", "none", 1]) {
    assert.equal(prefs.subpageListOf(value), "unlinked", String(value));
    assert.equal(prefs.pageCommentsOf(value), "side", String(value));
  }
  assert.equal(prefs.subpageListOf("hide"), "hide");
  assert.equal(prefs.subpageListOf("all"), "all");
  assert.equal(prefs.pageCommentsOf("above"), "above");
  // Above the text: open with a few open comments, one line with none or many.
  assert.equal(prefs.pageCommentsStartOpen(0), false);
  assert.equal(prefs.pageCommentsStartOpen(1), true);
  assert.equal(prefs.pageCommentsStartOpen(prefs.PAGE_COMMENTS_OPEN_MAX), true);
  assert.equal(prefs.pageCommentsStartOpen(prefs.PAGE_COMMENTS_OPEN_MAX + 1), false);
  assert.equal(prefs.pageCommentsStartOpen(0, true), true, "from a comment's notification");
  assert.equal(prefs.pageCommentsStartOpen(40, true), true);
});

test("above the text only the page's own open comments, oldest first; the header's action while there are none (#1332)", () => {
  const c = (id: string, created_at: string, more: { row_id?: string | null; resolved?: number } = {}) => ({ id, created_at, row_id: null, resolved: 0, ...more });
  const comments = [
    c("late", "2026-12-18 10:00:00"),
    c("early", "2026-12-17 09:00:00"),
    c("done", "2026-12-16 09:00:00", { resolved: 1 }),
    c("record", "2026-12-15 09:00:00", { row_id: R }),
  ];
  // A text comment is no page comment at all (it lives in its thread, beside
  // the passage): the list never asks for threads.
  assert.deepEqual(prefs.commentsAboveText(comments).map((x) => x.id), ["early", "late"]);
  assert.deepEqual(prefs.commentsAboveText([]), []);
  assert.equal(comments[0].id, "late", "the list given stays as it was");
  // "Kommentar hinzufügen" beside "Cover hinzufügen": only without open page
  // comments, and only where the header is shown.
  assert.equal(prefs.addCommentInHeader(0, true), true);
  assert.equal(prefs.addCommentInHeader(1, true), false);
  assert.equal(prefs.addCommentInHeader(0, false), false, "the compact header keeps the section's own line");
});

test("the browser keeps the choices and what each document links", () => {
  assert.equal(client.subpageListPref(), "unlinked");
  client.setSubpageListLocal("hide");
  assert.equal(client.subpageListPref(), "hide");
  client.setSubpageListLocal(undefined);
  assert.equal(client.subpageListPref(), "unlinked", "a bootstrap without the field means the default");
  client.setPageCommentsLocal("above");
  assert.equal(client.pageCommentsPlace(), "above");
  client.setPageCommentsLocal("bogus");
  assert.equal(client.pageCommentsPlace(), "side");
  const key = client.documentKey(A),
    record = client.documentKey(D, R);
  assert.equal(record, `${D}:${R}`);
  client.publishDocumentLinks(key, `<a href="#page=${B}">B</a>`);
  assert.deepEqual([...client.documentLinks(key).ids], [B]);
  assert.equal(client.documentLinks(record), NOTHING_LINKED, "each document on its own");
  client.forgetDocumentLinks(key);
  assert.equal(client.documentLinks(key), NOTHING_LINKED);
});

test("Text comments (n) shows only while there is something to open", () => {
  const open = { resolved: 0 },
    done = { resolved: 1 };
  // Nothing yet: no button, on pages and records.
  assert.equal(textCommentsButtonShown({ open: false, threads: [], overview: true }), false);
  assert.equal(textCommentsButtonShown({ open: false, threads: [], overview: false }), false);
  // The first open thread brings it.
  assert.equal(textCommentsButtonShown({ open: false, threads: [open, done], overview: true }), true);
  // Only resolved ones: on a page they stay in the page's comments, so the
  // button goes; a record has no such overview, so it stays there.
  assert.equal(textCommentsButtonShown({ open: false, threads: [done], overview: true }), false);
  assert.equal(textCommentsButtonShown({ open: false, threads: [done], overview: false }), true);
  // While its panel is open (a link to a thread, "New" without a selection).
  assert.equal(textCommentsButtonShown({ open: true, threads: [], overview: true }), true);
  // Text comments in the margin (#1332): on a page no button and no panel
  // below the document, even with open threads – they stand in the margin,
  // every thread is in the page's comments. Opened from there, it shows.
  assert.equal(textCommentsButtonShown({ open: false, threads: [open, done], overview: true, margin: true }), false);
  assert.equal(textCommentsButtonShown({ open: false, threads: [done], overview: true, margin: true }), false);
  assert.equal(textCommentsButtonShown({ open: true, threads: [open], overview: true, margin: true }), true);
  // Without the margin (the setting off, no room, phones) as before.
  assert.equal(textCommentsButtonShown({ open: false, threads: [open], overview: true, margin: false }), true);
  // A record has no overview: the panel stays its way to every thread.
  assert.equal(textCommentsButtonShown({ open: false, threads: [open], overview: false, margin: true }), true);
});

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  const identity: Identity = { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
  return identity;
}
const rejects = async (fn: () => ReturnType<typeof command>) =>
  await assert.rejects(fn, (cause) => (cause instanceof HttpError && cause.status === 400) || (cause instanceof Error && cause.name === "ZodError"));

test("each person saves both choices; values are validated; the commands are documented", async () => {
  const anna = await account("layout-anna"),
    ben = await account("layout-ben");
  const wid = await createWorkspace(anna.id, "Layout");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  let boot = await bootstrap(anna, wid);
  assert.equal(boot.subpageList, "unlinked", "never chosen: the default");
  assert.equal(boot.pageComments, "side");
  assert.deepEqual(await command(anna, { action: "profile.subpageList", subpageList: "hide" }), { subpageList: "hide" });
  assert.deepEqual(await command(anna, { action: "profile.pageComments", pageComments: "above" }), { pageComments: "above" });
  boot = await bootstrap(anna, wid);
  assert.equal(boot.subpageList, "hide");
  assert.equal(boot.pageComments, "above");
  const other = await bootstrap(ben, wid);
  assert.equal(other.subpageList, "unlinked", "only for that person");
  assert.equal(other.pageComments, "side");
  for (const bad of ["never", "", null, undefined, true, 1])
    await rejects(() => command(anna, { action: "profile.subpageList", subpageList: bad }));
  for (const bad of ["left", "below", null, undefined, false])
    await rejects(() => command(anna, { action: "profile.pageComments", pageComments: bad }));
  assert.equal((await bootstrap(anna, wid)).subpageList, "hide", "a rejected value changes nothing");
  // Back to the default: stored as "never chosen".
  await command(anna, { action: "profile.subpageList", subpageList: "unlinked" });
  await command(anna, { action: "profile.pageComments", pageComments: "side" });
  const row = await one<{ subpage_list: string | null; page_comments: string | null }>("SELECT subpage_list,page_comments FROM users WHERE id=?", anna.id);
  assert.deepEqual({ ...row }, { subpage_list: null, page_comments: null });
  await command(anna, { action: "profile.subpageList", subpageList: "all" });
  assert.equal((await one<{ subpage_list: string }>("SELECT subpage_list FROM users WHERE id=?", anna.id))?.subpage_list, "all");
  for (const [action, field, good, bad] of [
    ["profile.subpageList", "subpageList", "all", "some"],
    ["profile.pageComments", "pageComments", "above", "below"],
  ] as const) {
    const doc = commandActions.find((a) => a.action === action);
    assert.ok(doc, action);
    assert.equal(doc!.input.safeParse({ action, [field]: good }).success, true);
    assert.equal(doc!.input.safeParse({ action, [field]: bad }).success, false);
  }
});
