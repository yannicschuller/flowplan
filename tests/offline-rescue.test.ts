import { test } from "node:test";
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import type { z } from "zod";
import {
  offlineNotebook,
  parseStoreName,
  planRescue,
  rescueParts,
  rescueReadme,
  rescueRefusal,
  rescueSegment,
  type RescueEntry,
  type RescueInput,
  type RescuePlan,
} from "../modules/offline/offline-rescue-plan";
import { RescueZip } from "../modules/offline/offline-rescue-zip";

const id = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
const USER = "user-1";
const WS = "ws-1";
const SPACE = "space-1";
const SECRET = "space-secret";
const [DOC, DB, BOARD, CHILD, SECRET_PAGE, LOCKED, NEW_PAGE, DUP] = [1, 2, 3, 4, 5, 6, 7, 8].map(id);
const [ROW_A, ROW_B, ROW_HIDDEN] = [11, 12, 13].map(id);
const [FILE_DOC, FILE_CELL, FILE_ORPHAN, FILE_MISSING, UPLOAD, UPLOAD_GONE] = [21, 22, 23, 24, 25, 26].map(id);
const en = (_de: string, english: string) => english;

const page = (pageId: string, title: string, kind: string, parent: string | null = null, space = SPACE) => ({
  id: pageId,
  title,
  kind,
  parent_id: parent,
  space_id: space,
  workspace_id: WS,
  position: 0,
});
const bootstrap = {
  user: { id: USER },
  workspace: { id: WS, name: "Team" },
  members: [{ id: USER, name: "Ada" }],
  spaces: [{ id: SPACE, encrypted: 0 }, { id: SECRET, encrypted: 1 }],
  pages: [
    page(DOC, "Plan: Q1/Q2?", "document"),
    page(CHILD, "Notes", "document", DOC),
    page(DB, "Tasks", "database"),
    page(BOARD, "Board", "whiteboard"),
    page(SECRET_PAGE, "c1ph3r", "document", null, SECRET),
    page(LOCKED, "Diary", "journal"),
    page(DUP, "Notes", "document"),
  ],
};
const fields = [
  { id: "title", name: "Name", type: "text" },
  { id: "done", name: "Done", type: "checkbox" },
  { id: "files", name: "Files", type: "files" },
];
const answers = new Map<string, z.JSONType>([
  [
    DOC,
    {
      page: { kind: "document" },
      html: `<p><a href="/#page=${CHILD}">child</a> <a href="/#page=${BOARD}">board</a> <img src="/api/files/${FILE_DOC}"> <a href="/api/files/${FILE_MISSING}">gone</a></p><p>/api/files/${FILE_DOC} as text</p>`,
      files: [{ url: `/api/files/${FILE_DOC}`, name: "photo.png" }],
      shareLinks: [{ token: "share-secret" }],
    },
  ],
  [CHILD, { page: { kind: "document" }, html: `<p>child</p>` }],
  [DUP, { page: { kind: "document" }, html: `<p>other notes</p>` }],
  [
    DB,
    {
      page: { kind: "database" },
      html: "",
      database: { fields },
      rows: [
        { id: ROW_A, cells: { title: "Write =SUM(A1)", done: true, files: [`/api/files/${FILE_CELL}`], secret: "hidden value" } },
        { id: ROW_B, cells: { title: "Read", done: false } },
      ],
      files: [{ url: `/api/files/${FILE_CELL}`, name: "report.pdf" }],
    },
  ],
  [BOARD, { page: { kind: "whiteboard" }, html: "<p>board text</p>", whiteboard: { generation: "g1", token: "board-secret" } }],
  [SECRET_PAGE, { page: { kind: "document" }, html: "", encrypted: { spaceId: SECRET }, state: null }],
  [LOCKED, { page: { kind: "journal" }, html: "", state: null, locked: { journalId: LOCKED } }],
]);
const rows = new Map<string, z.JSONType>([
  [`${DB}/${ROW_A}`, { html: `<p>doc of A <img src="/api/files/${FILE_CELL}"></p>` }],
  // Cached, but no longer among the database's visible rows.
  [`${DB}/${ROW_HIDDEN}`, { html: "<p>hidden record</p>" }],
]);
const store = (pageId: string, slot: string, generation: string) => parseStoreName(`flowplan:${USER}:${pageId}:${slot}:${generation}`, USER)!;
const bytes = (n: number) => new Uint8Array(n).fill(7);

function input(overrides: Partial<RescueInput> = {}): RescueInput {
  return {
    userId: USER,
    workspaceId: WS,
    bootstrap,
    pages: answers,
    rows,
    cachedFiles: new Set([FILE_DOC, FILE_CELL, FILE_ORPHAN]),
    study: true,
    queue: [
      { id: "q1", kind: "update", pageId: DB, rowId: ROW_B, version: 1, cells: { done: true }, base: { done: false }, at: 1 },
      { id: "q2", kind: "page", pageId: NEW_PAGE, workspaceId: WS, spaceId: SPACE, parentId: null, pageKind: "document", title: "Offline page", icon: "", at: 2 },
      { id: "q3", kind: "upload", pageId: NEW_PAGE, fileId: UPLOAD, name: "scan.jpg", type: "image/jpeg", size: 3, at: 3 },
      { id: "q4", kind: "upload", pageId: NEW_PAGE, fileId: UPLOAD_GONE, name: "lost.jpg", type: "image/jpeg", size: 3, at: 4 },
      { id: "q5", kind: "update", pageId: SECRET_PAGE, rowId: ROW_A, version: 1, cells: {}, base: {}, at: 5 },
      { id: "q6", kind: "update", pageId: id(99), rowId: ROW_A, version: 1, cells: {}, base: {}, at: 6 },
      { id: "q7", kind: "page", pageId: id(98), workspaceId: "other-ws", spaceId: "x", parentId: null, pageKind: "document", title: "elsewhere", icon: "", at: 7 },
    ],
    failed: [{ change: { id: "f1", kind: "delete", pageId: DB, rowId: ROW_A, at: 8 }, reason: "refused" }],
    conflicts: [{ change: { id: "c1", kind: "update", pageId: LOCKED, rowId: ROW_A, version: 1, cells: {}, base: {}, at: 9 }, current: null, fields: [] }],
    uploads: [{ fileId: UPLOAD, name: "scan.jpg", size: 3 }],
    stores: [
      { store: store(DOC, "page", "5"), bytes: bytes(4), unsent: true },
      { store: store(DOC, "page", "6"), bytes: bytes(4), unsent: false },
      { store: store(NEW_PAGE, "page", "1"), bytes: bytes(5), unsent: false },
      { store: store(DB, ROW_B, "9"), bytes: bytes(2), unsent: true },
      { store: store(SECRET_PAGE, "page", "1"), bytes: bytes(2), unsent: true },
      { store: store(LOCKED, "page", "1"), bytes: bytes(2), unsent: true },
      { store: store(id(99), "page", "1"), bytes: bytes(2), unsent: true },
    ],
    ink: new Map(),
    storesUnknown: false,
    unreadableStores: [],
    lang: "en",
    t: en,
    ...overrides,
  };
}
const paths = (plan: RescuePlan) => plan.entries.map((e) => e.path);
const textOf = (plan: RescuePlan, path: string) => {
  const entry = plan.entries.find((e) => e.path === path);
  assert.ok(entry, `no entry ${path}`);
  assert.equal(entry.source.kind, "text");
  return entry.source.kind === "text" ? entry.source.text : "";
};
const docPath = (title: string, pageId: string) => `pages/${rescueSegment(title, pageId, "Untitled")}.html`;

test("a document becomes HTML whose links to exported pages and files point into the ZIP", () => {
  const plan = planRescue(input());
  const html = textOf(plan, docPath("Plan: Q1/Q2?", DOC));
  assert.ok(html.includes(`href="../pages/${rescueSegment("Notes", CHILD, "Untitled")}.html"`));
  assert.match(html, new RegExp(`src="\\.\\./files/${FILE_DOC}-photo\\.png"`));
  // A page not exported (a board) and a file not cached keep their links;
  // text outside attributes stays as written.
  assert.ok(html.includes(`href="/#page=${BOARD}"`));
  assert.ok(html.includes(`href="/api/files/${FILE_MISSING}"`));
  assert.ok(html.includes(`<p>/api/files/${FILE_DOC} as text</p>`));
  assert.ok(!html.includes("share-secret"));
  assert.ok(paths(plan).includes(`files/${FILE_DOC}-photo.png`));
  assert.equal(plan.report.filesNotCached, 1);
});

test("a database becomes a CSV of its visible properties and rows, with the documents of visible cached records", () => {
  const plan = planRescue(input());
  const csv = textOf(plan, `databases/${rescueSegment("Tasks", DB, "Untitled")}.csv`);
  assert.equal(csv.split("\r\n")[0], "Name,Done,Files,Flowplan ID");
  assert.ok(csv.includes("Write =SUM(A1),Yes"));
  assert.ok(csv.includes(`Yes,report.pdf,${ROW_A}`));
  assert.ok(csv.includes(`Read,No,,${ROW_B}`));
  assert.ok(!csv.includes("hidden value"));
  const folder = `databases/${rescueSegment("Tasks", DB, "Untitled")}`;
  const recordHtml = textOf(plan, `${folder}/${rescueSegment("Write =SUM(A1)", ROW_A, "Untitled")}.html`);
  assert.match(recordHtml, new RegExp(`src="\\.\\./\\.\\./files/${FILE_CELL}-report\\.pdf"`));
  assert.ok(recordHtml.includes("<th>Done</th><td>Yes</td>"));
  // Row B has no cached document; the hidden row's cached document and the
  // file nothing exported refers to stay out.
  assert.ok(!paths(plan).some((p) => p.includes(ROW_B) && p.startsWith("databases/")));
  assert.ok(!paths(plan).some((p) => p.includes(ROW_HIDDEN)));
  assert.ok(!paths(plan).some((p) => p.includes(FILE_ORPHAN)));
  assert.equal(plan.report.records, 1);
});

test("encrypted spaces, encrypted answers with their subtree and locked pages are skipped and listed", () => {
  const pages = new Map(answers);
  pages.set(DOC, { page: { kind: "document" }, html: "", encrypted: { spaceId: SPACE }, state: null });
  const plan = planRescue(input({ pages }));
  assert.deepEqual(plan.report.encrypted.map((p) => p.id).sort(), [DOC, CHILD, SECRET_PAGE].sort());
  assert.deepEqual(plan.report.locked.map((p) => p.id), [LOCKED]);
  assert.ok(!paths(plan).some((p) => p.includes(DOC) || p.includes(CHILD) || p.includes(SECRET_PAGE) || p.includes(LOCKED)));
  assert.ok(!plan.index.includes("c1ph3r"));
  const readme = rescueReadme(plan.report, { deviceTime: "now", appVersion: "1.0", part: 1, parts: 1, tooLarge: [], unreadable: [] }, en);
  assert.ok(readme.includes(SECRET_PAGE));
  assert.ok(readme.includes(`Diary (${LOCKED})`));
  assert.ok(readme.includes("Flashcard study data is not exported."));
});

test("other kinds of pages are listed, not exported", () => {
  const plan = planRescue(input());
  assert.deepEqual(plan.report.otherKinds, [{ id: BOARD, title: "Board", kind: "whiteboard" }]);
  assert.ok(!paths(plan).some((p) => p.includes(BOARD)));
  assert.ok(!plan.entries.some((e) => e.source.kind === "text" && e.source.text.includes("board-secret")));
});

test("pages not in the copy are listed as not cached", () => {
  const pages = new Map(answers);
  pages.delete(CHILD);
  const plan = planRescue(input({ pages }));
  assert.deepEqual(plan.report.notCached, [{ id: CHILD, title: "Notes" }]);
});

test("equal titles keep distinct paths; titles are cleaned for paths", () => {
  const plan = planRescue(input());
  const notes = paths(plan).filter((p) => p.startsWith("pages/Notes--"));
  assert.equal(notes.length, 2);
  assert.notEqual(notes[0], notes[1]);
  assert.equal(rescueSegment("..a/b\\c:d*e?f\"g<h>i|j", DOC, "Untitled"), `-a-b-c-d-e-f-g-h-i-j--${DOC}`);
  assert.equal(rescueSegment("   ", DOC, "Untitled"), `Untitled--${DOC}`);
  assert.ok(rescueSegment("x".repeat(200), DOC, "Untitled").length <= 80 + 2 + DOC.length);
  for (const path of paths(plan)) assert.doesNotMatch(path, /[:*?"<>|\\]/);
});

test("waiting work of this workspace goes to pending/ raw, with missing content listed", () => {
  const plan = planRescue(input());
  const changes = JSON.parse(textOf(plan, "pending/changes.json"));
  assert.deepEqual(changes.queue.map((c: { id: string }) => c.id), ["q1", "q2", "q3", "q4"]);
  assert.deepEqual(changes.failed.map((c: { change: { id: string } }) => c.change.id), ["f1"]);
  // A conflict of a locked page is not exported.
  assert.deepEqual(changes.conflicts, []);
  const pending = paths(plan).filter((p) => p.startsWith("pending/"));
  assert.deepEqual(pending.sort(), [
    "pending/changes.json",
    `pending/documents/${DB}--${ROW_B}--g9.yjs`,
    `pending/documents/${DOC}--g5.yjs`,
    `pending/documents/${NEW_PAGE}--g1.yjs`,
    `pending/uploads/${UPLOAD}-scan.jpg`,
  ].sort());
  assert.deepEqual(plan.report.missing, [`File “lost.jpg” (${UPLOAD_GONE})`]);
  assert.equal(plan.entries.find((e) => e.path.endsWith("scan.jpg"))?.source.kind, "upload");
});

test("a whiteboard and handwriting made offline are kept raw", () => {
  const plan = planRescue(
    input({
      queue: [{ id: "w", kind: "page", pageId: NEW_PAGE, workspaceId: WS, spaceId: SPACE, parentId: null, pageKind: "notebook", title: "Ink", icon: "", at: 1 }],
      stores: [{ store: store(NEW_PAGE, "whiteboard", "offline"), bytes: bytes(3), unsent: false }],
      ink: new Map([[NEW_PAGE, `{"s1":[]}`]]),
    }),
  );
  assert.ok(paths(plan).includes(`pending/whiteboards/${NEW_PAGE}--goffline.yjs`));
  assert.ok(paths(plan).includes(`pending/ink/${NEW_PAGE}.json`));
});

test("store names: only this person's, with page, record or board and generation", () => {
  assert.equal(parseStoreName(`flowplan:other:${DOC}:page:1`, USER), null);
  assert.equal(parseStoreName(`flowplan:${USER}:${DOC}:page`, USER), null);
  assert.equal(parseStoreName(`flowplan:${USER}:not-an-id:page:1`, USER), null);
  assert.deepEqual(parseStoreName(`flowplan:${USER}:${DOC}:${ROW_A}:7`, USER), { name: `flowplan:${USER}:${DOC}:${ROW_A}:7`, pageId: DOC, rowId: ROW_A, slot: "row", generation: "7" });
});

test("another person's or another workspace's copy is refused", () => {
  const owner = { markerUser: USER, markerWorkspace: WS, userId: USER, workspaceId: WS, bootUser: USER, bootWorkspace: WS };
  assert.equal(rescueRefusal(owner), null);
  assert.equal(rescueRefusal({ ...owner, markerUser: null }), "no-copy");
  assert.equal(rescueRefusal({ ...owner, markerUser: "someone" }), "other-person");
  assert.equal(rescueRefusal({ ...owner, bootUser: "someone" }), "other-person");
  assert.equal(rescueRefusal({ ...owner, markerWorkspace: "ws-2" }), "other-workspace");
  assert.equal(rescueRefusal({ ...owner, bootWorkspace: "ws-2" }), "other-workspace");
  assert.equal(rescueRefusal({ ...owner, bootUser: null }), "no-workspace-copy");
});

test("parts stay under the limit; an entry larger than a part is left out and listed", () => {
  const entry = (path: string, size: number): RescueEntry => ({ path, source: { kind: "bytes", bytes: new Uint8Array() }, size, compress: false });
  const { parts, tooLarge } = rescueParts([entry("a", 400), entry("b", 400), entry("huge", 5000), entry("c", 100)], 1200, 100);
  assert.deepEqual(parts.map((p) => p.map((e) => e.path)), [["a", "b"], ["c"]]);
  assert.deepEqual(tooLarge.map((e) => e.path), ["huge"]);
  assert.equal(rescueParts([entry("a", 10 ** 12)], Number.POSITIVE_INFINITY, 0).parts[0].length, 1);
  const readme = rescueReadme(planRescue(input()).report, { deviceTime: "t", appVersion: "v", part: 2, parts: 3, tooLarge, unreadable: ["files/x"] }, en);
  assert.ok(readme.includes("Part 2 / 3"));
  assert.ok(readme.includes("huge (5000 B)"));
  assert.ok(readme.includes("- files/x"));
});

test("the ZIP is written entry by entry and unzips to the same content", async () => {
  const chunks: Uint8Array[] = [];
  let writes = 0;
  const zip = new RescueZip(async (chunk) => {
    writes++;
    chunks.push(chunk);
  });
  const picture = new Uint8Array(70_000).map((_, i) => (i * 7919) % 251);
  await zip.add("pages/a--1.html", new TextEncoder().encode("<p>Hällo</p>".repeat(1000)), true);
  await zip.add("files/1-pic.png", picture, false);
  await zip.add("README.txt", new TextEncoder().encode("readme"), true);
  await zip.end();
  assert.ok(writes > 1);
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  assert.equal(zip.bytes, all.length);
  const files = unzipSync(all);
  assert.deepEqual(Object.keys(files), ["pages/a--1.html", "files/1-pic.png", "README.txt"]);
  assert.equal(strFromU8(files["pages/a--1.html"]), "<p>Hällo</p>".repeat(1000));
  assert.deepEqual(files["files/1-pic.png"], picture);
  assert.equal(strFromU8(files["README.txt"]), "readme");
});

test("waiting work keeps only what the copy shows: hidden records and properties stay out, records made here stay in", () => {
  const ROW_NEW = id(14);
  const plan = planRescue(
    input({
      queue: [
        { id: "u1", kind: "update", pageId: DB, rowId: ROW_A, version: 1, cells: { done: true, secret: "mine" }, base: { done: false, secret: "theirs" }, at: 1 },
        { id: "u2", kind: "update", pageId: DB, rowId: ROW_HIDDEN, version: 1, cells: { title: "gone" }, base: { title: "hidden title" }, at: 2 },
        { id: "u3", kind: "create", pageId: DB, rowId: ROW_NEW, cells: { title: "new", secret: "x" }, at: 3 },
      ],
      failed: [],
      conflicts: [{ change: { id: "c2", kind: "update", pageId: DB, rowId: ROW_B, version: 1, cells: { done: true }, base: { done: false }, at: 4 }, current: { done: true, secret: "server value" }, fields: ["done", "secret"] }],
      stores: [
        { store: store(DB, ROW_HIDDEN, "1"), bytes: bytes(2), unsent: true },
        { store: store(DB, ROW_NEW, "1"), bytes: bytes(2), unsent: false },
      ],
    }),
  );
  const text = textOf(plan, "pending/changes.json");
  const changes = JSON.parse(text);
  assert.deepEqual(changes.queue.map((c: { id: string }) => c.id), ["u1", "u3"]);
  assert.deepEqual(changes.queue[0].cells, { done: true });
  assert.deepEqual(changes.queue[0].base, { done: false });
  assert.deepEqual(changes.queue[1].cells, { title: "new" });
  assert.deepEqual(changes.conflicts[0].current, { done: true });
  assert.deepEqual(changes.conflicts[0].fields, ["done"]);
  assert.ok(!text.includes("hidden title") && !text.includes("server value") && !text.includes("theirs"));
  const pending = paths(plan).filter((p) => p.startsWith("pending/documents/"));
  assert.deepEqual(pending, [`pending/documents/${DB}--${ROW_NEW}--g1.yjs`]);
});

test("a page made offline that the copy now shows as locked or encrypted stays out", () => {
  const made = (pageId: string) => ({ id: `m-${pageId}`, kind: "page", pageId, workspaceId: WS, spaceId: SPACE, parentId: null, pageKind: "document", title: "made", icon: "", created: true, at: 1 });
  const plan = planRescue(
    input({
      queue: [made(LOCKED), made(SECRET_PAGE), { id: "x", kind: "upload", pageId: LOCKED, fileId: UPLOAD, name: "scan.jpg", type: "image/jpeg", size: 3, at: 2 }],
      failed: [],
      conflicts: [],
      stores: [{ store: store(LOCKED, "page", "1"), bytes: bytes(2), unsent: true }],
    }),
  );
  assert.ok(!paths(plan).some((p) => p.startsWith("pending/")));
});

test("files only a waiting change refers to go in", () => {
  const plan = planRescue(
    input({ queue: [{ id: "f", kind: "update", pageId: DB, rowId: ROW_B, version: 1, cells: { files: [`/api/files/${FILE_ORPHAN}`] }, base: {}, at: 1 }], failed: [], conflicts: [] }),
  );
  assert.ok(paths(plan).some((p) => p.startsWith(`files/${FILE_ORPHAN}`)));
});

test("a queued or failed notebook is found with its page; a store that could not be read is listed", () => {
  const notebook = { id: "n", kind: "page", pageId: NEW_PAGE, workspaceId: WS, spaceId: SPACE, parentId: null, pageKind: "notebook", title: "Ink", icon: "", at: 1 };
  assert.equal(offlineNotebook(notebook)?.pageId, NEW_PAGE);
  assert.equal(offlineNotebook({ change: notebook, reason: "x" })?.pageId, NEW_PAGE);
  assert.equal(offlineNotebook({ ...notebook, pageKind: "document" }), null);
  const plan = planRescue(input({ unreadableStores: [store(DOC, "page", "3"), store(SECRET_PAGE, "page", "1")] }));
  assert.ok(plan.report.missing.some((m) => m.includes(`flowplan:${USER}:${DOC}:page:3`)));
  assert.ok(!plan.report.missing.some((m) => m.includes(SECRET_PAGE)));
});

test("a part holds at most the given number of entries", () => {
  const entry = (path: string): RescueEntry => ({ path, source: { kind: "bytes", bytes: new Uint8Array() }, size: 1, compress: false });
  const { parts } = rescueParts(["a", "b", "c", "d", "e"].map(entry), Number.POSITIVE_INFINITY, 0, 2);
  assert.deepEqual(parts.map((p) => p.length), [2, 2, 1]);
});

test("a record made here and sent already follows the copy: hidden, it stays out", () => {
  const plan = planRescue(
    input({
      queue: [{ id: "s1", kind: "create", pageId: DB, rowId: ROW_HIDDEN, cells: { title: "made here" }, sent: true, at: 1 }],
      failed: [],
      conflicts: [],
      stores: [{ store: store(DB, ROW_HIDDEN, "2"), bytes: bytes(2), unsent: true }],
    }),
  );
  assert.ok(!paths(plan).some((p) => p.startsWith("pending/")));
});
