// What the addresses of the API are tried with besides tests/rights/world.ts:
// one of everything they can read, on both sides, made by the owner. The open
// side has things of its own that only the owner reads: properties, views, a
// record. These carry the word SECRET there, too.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { as, dir, extend, owner, people, SECRET, version, workspace, type Content } from "./world";
import { AMOUNT } from "./routes-common";
import type { Row } from "../../lib/types";
const { all, id, one, run } = await import("../../lib/db");
const { htmlState } = await import("../../lib/document-server");
const { database, pageData } = await import("../../lib/api");
const { ensureRowDocument } = await import("../../lib/row-documents");
const { withCommentDocument } = await import("../../lib/inline-comments");
const { indexPageTasks } = await import("../../lib/doc-tasks");
const { commentAnchor } = await import("../../lib/comment-positions");

await as(owner, { action: "workspace.modules", workspaceId: workspace, turnOn: ["chat", "scheduling", "calls", "guestlinks", "meetings", "timetracking"] });

export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
export const BLOCK = "rightsBlock1";
export const today = new Date().toISOString().slice(0, 10);
const dayFromNow = (days: number) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);
// For the time entries of two hours ago: early on the first of a month they
// are last month's, and the reports show "this month" unless told otherwise.
export const daysAroundNow = { period: "custom", from: dayFromNow(-1), to: dayFromNow(1) };
export const LATER = Date.now() + 86400e3;

export async function write(page: string, html: string) {
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), page);
}
export async function upload(page: string, name: string, mime: string, data: Buffer | string, folder = false) {
  const fid = id();
  writeFileSync(join(dir, "uploads", fid), data);
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by,in_folder) VALUES(?,?,?,?,?,?,?)", fid, page, name, mime, data.length, owner.id, folder ? 1 : 0);
  return fid;
}
const ownersOnly = { read: "owners", write: "owners" } as const;
const flowGraph = (label: string) => ({
  format: "flowplan.workflow", version: 1,
  nodes: [
    { id: "n_start1", type: "trigger.manual", config: {} },
    { id: "n_step01", type: "logic.set", config: { values: [{ name: "x", value: "1", type: "text" }] } },
  ].map((n, i) => ({ typeVersion: 1, note: "", label: `${label} ${i + 1}`, position: { x: i * 10, y: 0 }, disabled: false, ...n })),
  edges: [{ id: "e_1", from: { node: "n_start1", port: "out" }, to: { node: "n_step01", port: "in" } }],
});

await extend(async (side: Content) => {
  const { word, space } = side;
  const page = async (title: string, kind = "document", more: Record<string, unknown> = {}) =>
    (await as(owner, { action: "page.create", workspaceId: workspace, spaceId: space, title: `${word} ${title}`, kind, ...more })).id;

  // A text with a block that has a link of its own, a task, a link to
  // `doc` and – not linked – the name of `board`.
  const text = await page("text");
  await write(
    text,
    `<h2>${word} heading</h2><p data-block-id="${BLOCK}">${word} words of a text</p><p><a href="/?page=${side.doc}">link</a> and ${word} whiteboard</p>` +
      `<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p><span data-mention="${owner.id}">@owner</span> ${word} task</p></li></ul>`,
  );
  await as(owner, { action: "page.snapshot", pageId: text });
  const textSnapshot = (await one<{ id: string }>("SELECT id FROM snapshots WHERE page_id=? ORDER BY seq DESC", text))!.id;
  const thread = id();
  const anchor = await withCommentDocument(text, null, (b, g) => commentAnchor(b, 1, 6, g));
  await run("INSERT INTO inline_threads(id,page_id,row_id,author_id,anchor) VALUES(?,?,NULL,?,?)", thread, text, owner.id, JSON.stringify(anchor));
  await run("INSERT INTO inline_messages(id,thread_id,author_id,author_name,body) VALUES(?,?,?,?,?)", id(), thread, owner.id, owner.name, `${word} text comment`);

  // A database whose readers do not read everything.
  const plan = await page("plan", "database");
  const table = (await database(plan)).views[0];
  const view = (more: Record<string, unknown>) => ({ filters: [], sorts: [], type: "table", ...more });
  await as(owner, {
    action: "database.update", pageId: plan, version: await version(plan),
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "state", name: "State", type: "select", options: ["Open", "Done"] },
      { id: "start", name: "Start", type: "date" },
      { id: "after", name: "After", type: "relation", relationPage: plan },
      { id: "who", name: "Who", type: "person" },
      { id: "hours", name: "Hours", type: "time" },
      { id: "key", name: "Key", type: "id", prefix: word === SECRET ? SECRET : "OPEN" },
      { id: "files", name: "Files", type: "files" },
      { id: "amount", name: `${SECRET} amount`, type: "number", access: ownersOnly },
      { id: "remark", name: `${SECRET} remark`, type: "text", access: ownersOnly },
      { id: "stage", name: `${SECRET} stage`, type: "select", options: [`${SECRET} early`, `${SECRET} late`], access: ownersOnly },
    ],
    views: [
      { ...table, id: "table" },
      view({ id: "filtered", name: "Filtered", filters: [{ field: "remark", op: "contains", value: "value kept in the view" }] }),
      view({ id: "sorted", name: "Sorted", sorts: [{ field: "amount", direction: "asc" }] }),
      view({ id: "days", name: "Days", type: "calendar", dateField: "start" }),
      view({ id: "stages", name: "Stages", type: "board", groupBy: "stage" }),
    ],
  });
  const record = async (title: string, cells: Record<string, unknown> = {}) =>
    (await as(owner, { action: "row.create", pageId: plan, cells: { title, state: "Open", start: today, who: [owner.id], amount: AMOUNT, remark: `${SECRET} remark`, stage: `${SECRET} early`, ...cells } })).id;
  const first = await record(`${word} first`);
  const locked = await record(`${SECRET} locked record`, { after: [first] });
  await as(owner, { action: "row.access", pageId: plan, rowId: locked, access: "private", grants: [] });
  const second = await record(`${word} second`, { after: [first, locked] });
  for (const rowId of [side.row, first, locked]) await ensureRowDocument((await one<Row>("SELECT * FROM rows WHERE id=?", rowId))!);
  await as(owner, { action: "row.snapshot", pageId: side.db, rowId: side.row });
  const rowSnapshot = (await one<{ id: string }>("SELECT id FROM row_snapshots WHERE row_id=?", side.row))!.id;
  const thrownRow = await record(`${word} thrown record`);
  await as(owner, { action: "row.delete", pageId: plan, rowId: thrownRow, version: 1 });

  const dash = await page("dashboard", "dashboard");
  const journal = await page("journal", "journal");
  const { dayId: day } = await as<{ dayId: string }>(owner, { action: "journal.roll", pageId: journal, date: today, write: true });
  const flow = await page("workflow", "workflow");
  await as(owner, { action: "workflow.draft", pageId: flow, graph: flowGraph(`${word} step`) });
  const active = await as<{ ok: boolean; issues: unknown }>(owner, { action: "workflow.activate", pageId: flow });
  if (!active.ok) throw new Error(`The workflow is not active: ${JSON.stringify(active.issues)}`);
  await as(owner, { action: "synced.create", pageId: text, html: `<p>${word} synced</p>` });
  await as(owner, { action: "template.save", pageId: text, name: `${word} template`, spaceId: space });
  const template = (await one<{ id: string }>("SELECT id FROM templates WHERE workspace_id=? AND name=?", workspace, `${word} template`))!.id;
  const tag = (await as(owner, { action: "tag.save", workspaceId: workspace, name: `${word} tag`, spaceId: space })).id;
  await as(owner, { action: "page.properties", pageId: text, addTags: [tag] });

  const image = await upload(text, `${word} picture.png`, "image/png", PNG);
  const same = await upload(text, `${word} same.txt`, "text/plain", `${word} twice`);
  await upload(text, `${word} same too.txt`, "text/plain", `${word} twice`);
  const html = await upload(text, `${word} site.html`, "text/html", `<p>${word} html</p>`);
  const pdf = await upload(text, `${word} paper.pdf`, "application/pdf", "%PDF-1.4\n%%EOF");
  const placed = await upload(side.folder, `${word} placed.txt`, "text/plain", `${word} placed`, true);
  const thrownFile = await upload(side.folder, `${word} thrown.txt`, "text/plain", `${word} thrown`, true);
  await as(owner, { action: "file.delete", fileIds: [thrownFile] });
  const thrown = await page("thrown away");
  await as(owner, { action: "page.delete", pageId: thrown });

  const site = await page("published");
  await write(site, `<p>${word} for everyone</p>`);
  const channel = (await as(owner, { action: "chat.channel.create", spaceId: space, name: `${word} channel` })).id;
  const { message } = await as<{ message: { id: string } }>(owner, { action: "chat.send", channelId: channel, text: `${word} message` });
  const meeting = (await as(owner, { action: "scheduling.create", workspaceId: workspace, spaceId: space, title: `${word} meeting`, start: "2031-01-14T10:00", timeZone: "Europe/Berlin", duration: 30 })).id;
  await as(owner, { action: "notebook.sheet.add", pageId: side.notebook, count: 1 });
  const sheet = (await all<{ id: string }>("SELECT id FROM notebook_sheets WHERE page_id=? ORDER BY position", side.notebook))[0].id;
  await pageData(owner, side.board);

  // A deck of cards, which is a vocabulary too; one card is the owner's.
  const deck = await page("deck", "database");
  await as(owner, {
    action: "database.update", pageId: deck, version: await version(deck), views: (await database(deck)).views,
    fields: [{ id: "title", name: "Front", type: "text" }, { id: "back", name: "Back", type: "text" }, { id: "kind", name: "Kind", type: "select", options: ["Basic"] }],
  });
  await as(owner, { action: "study.settings", pageId: deck, settings: { version: 1, type: { field: "kind" }, front: { field: "title" }, back: { field: "back" } } });
  await as(owner, { action: "database.settings", pageId: deck, settings: { vocabulary: {} } });
  const card = (await as(owner, { action: "row.create", pageId: deck, cells: { title: `${word} front`, back: `${word} back`, kind: "Basic" } })).id;
  const lockedCard = (await as(owner, { action: "row.create", pageId: deck, cells: { title: `${SECRET} front`, back: `${SECRET} back`, kind: "Basic" } })).id;
  await as(owner, { action: "row.access", pageId: deck, rowId: lockedCard, access: "private", grants: [] });

  // Traces of use: everybody was here once, whoever may come back.
  await indexPageTasks(text, false);
  await as(owner, { action: "collection.create", workspaceId: workspace, name: `${word} own collection`, query: word, shared: false });
  for (const who of Object.values(people)) {
    for (const [pageId, rowId] of [[side.doc, ""], [side.db, side.row], [plan, locked]])
      await run("INSERT INTO search_visits(user_id,page_id,row_id,visits,last_at) VALUES(?,?,?,3,?)", who.id, pageId, rowId, Date.now());
  }
  await run("INSERT INTO page_visits(user_id,page_id,seen_at) VALUES(?,?,?) ON CONFLICT DO NOTHING", owner.id, text, Date.now());
  await run("UPDATE files SET former_names=? WHERE id=?", JSON.stringify([`${word} earlier.txt`]), same);
  await as(owner, { action: "study.queue", pageId: deck, zone: "UTC" });
  const now = Date.now();
  // Begun now: hours ago is the month before in the first hours of a month, and reports show the current one.
  for (const rowId of [first, locked])
    await run("INSERT INTO time_entries(id,page_id,row_id,field_id,user_id,start,\"end\",note) VALUES(?,?,?,'hours',?,?,?,?)", id(), plan, rowId, owner.id, now, now + 3600e3, rowId === locked ? `${SECRET} time` : `${word} time`);
  await run("INSERT INTO notifications(id,user_id,body,page_id,created_at,kind) VALUES(?,?,?,?,?,'comment')", id(), owner.id, `${word} notification`, side.doc, new Date().toISOString().slice(0, 19).replace("T", " "));
  const call = id();
  await run("INSERT INTO call_history(call_id,workspace_id,context_kind,context_id,started_by,started_at,ended_at) VALUES(?,?,'channel',?,?,?,?)", call, workspace, channel, owner.id, now - 60e3, now - 30e3);
  const link = `${word}Link`.padEnd(32, "0");
  await run("INSERT INTO share_links(token,root_id,name,role,created_by) VALUES(?,?,?,'viewer',?)", link, site, `${word} link`, owner.id);
  await run("UPDATE spaces SET library=1 WHERE id=?", space);
  await as(owner, { action: "favorite", pageId: side.doc, value: true });
  return {
    text, textSnapshot, thread, plan, first, locked, second, rowSnapshot, thrownRow, dash, journal, day, flow, template, tag,
    image, same, html, pdf, placed, thrownFile, thrown, site, channel, message: message.id, meeting, sheet, deck, card, lockedCard, link,
  };
});
// Lists to look through again are worked off by the next request, so they
// would change in the middle of a case.
for (const table of ["text_link_dirty", "ai_embed_dirty"]) await run(`DELETE FROM ${table}`);
