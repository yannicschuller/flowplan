// A record titled by a linked record: the linked record's name follows the
// rights of its own database. Where the title becomes part of something others
// read (a meeting note, a page, a task, a diagram's frame, a link's text), it
// has no name one of them may not read (#2081). Bob is the world's viewer, the
// linked database lies in the owner's private space.
import { test } from "node:test";
import assert from "node:assert/strict";
import { write } from "./rights/pages-content";
import { as, editor, hidden, open, owner, version, viewer, workspace } from "./rights/world";
import type { Identity, Page } from "../lib/types";
const { one, run, id } = await import("../lib/db");
const { database, pageData } = await import("../lib/api");
const { databaseEvents } = await import("../lib/journal-extras");
const { chosenTitle } = await import("../lib/meeting-ui");
const { relationGraphProperties } = await import("../lib/whiteboard-relation-graph-server");
const { linkTargets } = await import("../lib/link-targets");
const { publicLabels, commonLabels, withLinkLabels } = await import("../lib/link-labels-server");

const DATE = "2027-03-01";
const make = async (title: string, kind = "document") => (await as(owner, { action: "page.create", workspaceId: workspace, spaceId: open.space, title, kind })).id;
// Everybody in the workspace reads these visits; `row` is named after a
// record everybody reads, `secret` after one only the owner does.
const titledBy = async (relationPage: string) => {
  const db = await make("Visits", "database");
  await as(owner, {
    action: "database.update", pageId: db, version: await version(db), views: [{ ...(await database(db)).views[0], filters: [], sorts: [] }],
    fields: [
      { id: "title", name: "Customer", type: "relation", relationPage },
      { id: "state", name: "State", type: "select", options: ["Open", "Done"] },
      { id: "due", name: "Due", type: "date" },
    ],
  });
  return db;
};
const shown = await titledBy(open.db),
  secret = await titledBy(hidden.db);
const visit = async (db: string) => (await as(owner, { action: "row.create", pageId: db, cells: { title: [db === secret ? hidden.row : open.row], state: "Open", due: DATE } })).id;
const OPEN = `${open.word} record`,
  SECRET = `${hidden.word} record`;
const page = async (pageId: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pageId))!;
const html = async (pageId: string, user: Identity = owner) => ((await pageData(user, pageId)) as { html: string }).html;

test("a meeting note and a meeting block (#2081)", async () => {
  const journal = await make("Journal");
  await run("UPDATE pages SET kind='journal' WHERE id=?", journal);
  const day = id();
  await run("INSERT INTO pages(id,workspace_id,space_id,parent_id,title,journal_date,created_by) VALUES(?,?,?,?,?,?,?)", day, workspace, open.space, journal, DATE, DATE, owner.id);
  const rows = [await visit(shown), await visit(secret)];
  const events = (await databaseEvents(owner, workspace, DATE, "UTC")).filter((e) => rows.includes(e.rowId!));
  assert.deepEqual(events.map((e) => e.title).sort(), [OPEN, SECRET].sort());
  const notes: string[] = [];
  for (const event of [...events].sort((a) => (a.pageId === shown ? -1 : 1))) {
    const note = (await as(owner, { action: "meeting.note", pageId: day, event: { title: event.title, start: event.start, pageId: event.pageId, rowId: event.rowId } })).id;
    notes.push((await page(note)).title);
    assert.ok(!(await html(note)).includes(SECRET));
    // Nor does a meeting block for which the appointment is chosen.
    assert.equal(chosenTitle(event, "Kept"), "Kept");
  }
  assert.deepEqual(notes, [`${OPEN} – 01.03.2027`, "Besprechung – 01.03.2027"]);
  assert.equal(chosenTitle({ title: "Weekly" }, "Kept"), "Weekly");
  assert.equal(chosenTitle({ title: "" }, "Kept"), "Kept");
});

test("a record moved into a page as a task, or turned into a page (#2081)", async () => {
  for (const [db, title] of [[shown, OPEN], [secret, ""]]) {
    const target = await make("Tasks");
    await as(owner, { action: "task.move", source: { kind: "record", pageId: db, rowId: await visit(db) }, targetId: target });
    const text = await html(target, viewer);
    assert.match(text, /data-due="2027-03-01"/);
    assert.ok(title ? text.includes(title) : !text.includes(hidden.word), text);
    const turned = (await as(owner, { action: "record.toPage", pageId: db, rowId: await visit(db), spaceId: open.space, parentId: null, keepProperties: true })).id;
    assert.equal((await page(turned)).title, title);
  }
  // Where nobody else reads it, the page keeps the name.
  const own = (await as(owner, { action: "record.toPage", pageId: secret, rowId: await visit(secret), spaceId: hidden.space, parentId: null, keepProperties: false })).id;
  assert.equal((await page(own)).title, SECRET);
});

test("the frame of a diagram of relations (#2081)", async () => {
  const start = async (board: string, db: string) => (await relationGraphProperties(owner, board, { pageId: db, rowId: await visit(db) })).start;
  assert.equal((await start(open.board, shown)).frame, OPEN);
  assert.equal((await start(hidden.board, secret)).frame, SECRET);
  const theirs = await start(open.board, secret);
  assert.deepEqual([theirs.title, theirs.frame], [SECRET, ""], "who draws it reads the name in the dialog");
});

test("the text of a link, stored with the name as its author read it (#2081)", async () => {
  const link = (db: string, row: string, text: string) => `<a href="/#page=${db}&amp;row=${row}" data-page-link="">${text}</a>`;
  const [a, b] = [await visit(shown), await visit(secret)];
  const doc = await make("Linking page");
  const text = `<p>${link(shown, a, OPEN)} ${link(secret, b, SECRET)} ${link(secret, b, `${SECRET} › first words`)} ${link(secret, b, "my own words")} ${link(secret, b, "…")}</p>`;
  await write(doc, text);
  const texts = (stored: string) => [...stored.matchAll(/<a [^>]*>([^<]*)</g)].map((m) => m[1]);
  assert.deepEqual(texts(await html(doc)), [OPEN, SECRET, `${SECRET} › first words`, "my own words", SECRET]);
  for (const user of [editor, viewer])
    assert.deepEqual(texts(await html(doc, user)), [OPEN, "Nicht verfügbar", "Nicht verfügbar › first words", "my own words", "Nicht verfügbar"]);
  // Stored by somebody who reads only one of the two.
  const other = (await as(owner, { action: "row.create", pageId: hidden.db, cells: { title: "Other" } })).id;
  const two = (await as(owner, { action: "row.create", pageId: secret, cells: { title: [hidden.row, other] } })).id;
  const partly = await make("Linking page");
  await write(partly, `<p>${link(secret, two, `${SECRET}, Not available`)} ${link(secret, two, "Another name")}</p>`);
  assert.deepEqual(texts(await html(partly, viewer)), ["Nicht verfügbar, Nicht verfügbar", "Another name"]);
  assert.deepEqual(texts(await html(partly)), [`${SECRET}, Not available`, "Another name"]);
  // A visitor of a published page: no linked record.
  assert.deepEqual(texts(await withLinkLabels(text, publicLabels(new Set([doc, shown, secret])))), ["Ohne Titel", "Ohne Titel", "Ohne Titel", "my own words", "…"]);
  // One text for everybody (the search index, the AI's sources, a screen on
  // the wall): the name every reader may read stays.
  for (const options of [{}, { quick: true }]) {
    const read = commonLabels({ pageId: doc }, options);
    assert.deepEqual(texts(await withLinkLabels(text, read)), [OPEN, "Ohne Titel", "Ohne Titel", "my own words", "…"]);
    assert.deepEqual(texts(await withLinkLabels(text, read, "")).slice(0, 3), [OPEN, "", ""]);
  }
  // In a private place nobody else may open the visit: a neutral label there.
  await run("UPDATE rows SET access='private' WHERE id=?", b);
  assert.deepEqual(texts(await html(doc, viewer)).slice(1, 3), ["Seite ohne Zugriff", "Seite ohne Zugriff"]);
  await run("UPDATE rows SET access='inherit' WHERE id=?", b);
  // What the open editor asks for.
  const key = `${secret}:${b}`;
  assert.deepEqual([(await linkTargets(owner, [key], { titles: true }))[key], (await linkTargets(viewer, [key], { titles: true }))[key]].map((t) => [t.title, t.linked]), [
    [SECRET, true],
    ["Nicht verfügbar", true],
  ]);
});
