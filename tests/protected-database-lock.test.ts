// A locked database shows the lock screen, not the error screen (#950):
// the server sends a locked page of any protectable kind – a database, a
// whiteboard, a notebook, a dashboard – with `locked` and without its
// content (no rows, no schema), and every frame that shows a page (the
// main frame, the split pane, a related record) picks the lock screen
// before the kind's view. The database view used to come first and read the
// missing rows, so the view's error boundary showed "Etwas ist
// schiefgelaufen." instead of the password field.
import { test } from "node:test";
import assert from "node:assert/strict";
import { shellSource } from "./helpers/shell-source";
import { createdResult } from "./helpers/created-result";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-protected-database-"));
process.env.APP_URL = "https://flowplan.example.test";
const { id, run } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const { sessionUnlockKey } = await import("../modules/auth/auth");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Olga", "olga@example.test");
const olga: Identity = { id: uid, name: "Olga", email: "olga@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "", unlockKey: sessionUnlockKey(`${uid}-a`) };
const wid = await createWorkspace(uid, "Firma");
const act = async <Input extends { action: string }>(input: Input) => await api.command(olga, input);
const space = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Team" })).id;
const create = async (input: { title: string; kind?: string; databaseKind?: string; parentId?: string }) => createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, ...input })).id;
type Data = { locked?: { journalId: string; protected?: { spaceId: string; password: boolean } }; rows?: unknown[]; database?: unknown; whiteboard?: unknown; notebook?: unknown; dashboard?: unknown };
const data = (pageId: string): Promise<Data> => api.pageData(olga, pageId);

const db = await create({ title: "Gehälter", kind: "database", databaseKind: "empty" });
const titleField = (await api.database(db)).fields[0].id;
await act({ action: "row.create", pageId: db, cells: { [titleField]: "SECRET-ROW" } });
const board = await create({ title: "Tafel", kind: "whiteboard" });
const notebook = await create({ title: "Heft", kind: "notebook" });
const dashboard = await create({ title: "Übersicht", kind: "dashboard" });
// A database below a protected document is locked with it.
const doc = await create({ title: "Akte" });
const inner = await create({ title: "Darunter", kind: "database", parentId: doc, databaseKind: "empty" });

test("a locked page of every protectable kind comes with the lock screen's data and without its content", async () => {
  await act({ action: "protection.set", spaceId: space, password: "geheim-und-lang" });
  for (const pageId of [db, board, notebook, dashboard, doc]) await act({ action: "protection.page", pageId, protected: true });
  await act({ action: "protection.lock", spaceId: space });
  for (const pageId of [db, board, notebook, dashboard, inner]) {
    const locked = await data(pageId);
    assert.equal(locked.locked?.protected?.spaceId, space, pageId);
    assert.equal(locked.locked?.protected?.password, true);
    // What the views read is not there: the client must show the lock screen first.
    for (const key of ["rows", "database", "whiteboard", "notebook", "dashboard"] as const) assert.equal(locked[key], undefined, `${pageId} ${key}`);
    assert.doesNotMatch(JSON.stringify(locked), /SECRET-ROW/);
  }
  // Unlocked straight from the database's lock screen: the rows come.
  await act({ action: "protection.unlock", spaceId: space, password: "geheim-und-lang" });
  const open = await data(db);
  assert.equal(open.locked, undefined);
  assert.match(JSON.stringify(open.rows), /SECRET-ROW/);
  assert.ok(open.database);
  assert.ok((await data(board)).whiteboard);
  assert.ok((await data(dashboard)).dashboard);
  assert.ok((await data(inner)).rows);
});

// A database below a journal with a PIN takes the same way (the journal's
// lock screen).
test("a database below a journal with a PIN comes locked without its rows", async () => {
  const journal = await create({ title: "Tagebuch", kind: "journal" });
  const pinned = await create({ title: "Gewohnheiten", kind: "database", parentId: journal, databaseKind: "empty" });
  const field = (await api.database(pinned)).fields[0].id;
  await act({ action: "row.create", pageId: pinned, cells: { [field]: "SECRET-HABIT" } });
  await act({ action: "journal.lock", pageId: journal, pin: "471108" });
  await act({ action: "journal.relock", pageId: journal });
  const locked = await data(pinned);
  assert.equal(locked.locked?.journalId, journal);
  assert.equal(locked.locked?.protected, undefined);
  assert.equal(locked.rows, undefined);
  assert.equal(locked.database, undefined);
  assert.doesNotMatch(JSON.stringify(locked), /SECRET-HABIT/);
});

// The order of the branches that pick a page's view: the lock screens
// before the database view (and before every other kind's view).
const source = (file: string) => readFileSync(join(import.meta.dirname, "..", file), "utf8");
const before = (text: string, first: RegExp, then: RegExp, from = 0) => {
  const a = text.slice(from).search(first),
    b = text.slice(from).search(then);
  return a >= 0 && b >= 0 && a < b;
};

test("the main frame shows the lock screens before the database view", () => {
  const app = shellSource();
  const view = app.indexOf("<ViewBoundary key={`view-${data.page.id}`}>");
  assert.ok(view > 0);
  assert.ok(before(app, /data\.locked\?\.protected \? \(\s*<ProtectedLockScreen/, /isOpenDatabase\(data\) \? \(/, view));
  assert.ok(before(app, /<JournalLockScreen/, /<DatabaseView/, view));
  assert.ok(before(app, /<ProtectedLockScreen/, /<Whiteboard\b/, view));
});

test("the split pane shows the lock screens instead of the page's view", () => {
  const pane = source("modules/app-shell/ui/split-pane.tsx");
  const body = pane.indexOf("let body: React.ReactNode;");
  assert.ok(body > 0);
  assert.ok(before(pane, /else if \(data\.locked\?\.protected\) body = <ProtectedLockScreen/, /else if \(data\.page\.kind === "database"\)/, body));
  assert.ok(before(pane, /else if \(data\.locked\) body = <JournalLockScreen/, /else if \(data\.page\.kind === "database"\)/, body));
});

test("a related record of a locked database shows the protection's lock screen, not the journal's", () => {
  const related = source("modules/databases/ui/related-record.tsx");
  assert.ok(before(related, /data\?\.locked\?\.protected \?/, /data\?\.locked \? \(\s*<JournalLockScreen/));
  assert.match(related, /<ProtectedLockScreen info=\{data\.locked\.protected\}/);
});
