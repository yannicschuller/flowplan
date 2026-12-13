// "Seiten öffnen zum" (#938, modules/shared/page-mode.ts, modules/document-model/read-mode.ts,
// modules/document-model/page-mode-client.ts): documents and records open for editing or
// reading – the person's own switch of a page on this device first, then
// the space's default, then the personal setting, then editing; a page the
// person has just created opens for editing. The personal setting is kept
// per account (users.page_mode), the space's default by who manages the
// space (spaces.page_mode, schema 164).
import { test } from "node:test";
import { Window } from "happy-dom";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Space } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-page-mode-"));
const { run, id, one, SCHEMA_VERSION } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const mode = await import("../modules/shared/page-mode");
const readMode = await import("../modules/document-model/read-mode");
const client = await import("../modules/document-model/page-mode-client");
const { commandActions } = await import("../modules/api/openapi");
const { SETTINGS_SECTIONS } = await import("../modules/settings-kit/settings-sections");
const { exportArchive, importArchive } = await import("../modules/import-export/archive");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const act = async <Input extends { action: string }>(who: Identity, input: Input): Promise<any> => await command(who, input);
const space = async (sid: string) => (await one<Space>("SELECT * FROM spaces WHERE id=?", sid))!;
async function rejects(promise: Promise<unknown>, status?: number) {
  await assert.rejects(promise, (e: { status?: number; name?: string }) => (status ? e.status === status : e.status === 400 || e.name === "ZodError"));
}
// A localStorage for one test.
function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, String(value)); },
    removeItem: (key: string) => { data.delete(key); },
  };
}

test("resolution order: own switch > space > personal > editing; a new page edits", () => {
  const r = mode.resolvePageMode;
  assert.equal(r({}), "edit", "nothing set: editing, as before #938");
  assert.equal(r({ personal: "read" }), "read");
  assert.equal(r({ personal: "edit" }), "edit");
  assert.equal(r({ space: "read", personal: "edit" }), "read", "the space comes before the personal setting");
  assert.equal(r({ space: "edit", personal: "read" }), "edit");
  assert.equal(r({ space: null, personal: "read" }), "read", "a space “as personal” leaves it to the person");
  assert.equal(r({ explicit: "edit", space: "read", personal: "read" }), "edit", "the switch beats a read default");
  assert.equal(r({ explicit: "read", space: "edit", personal: "edit" }), "read");
  assert.equal(r({ justCreated: true, space: "read", personal: "read" }), "edit", "a page just created opens for editing");
  assert.equal(r({ justCreated: true, explicit: "read", space: "read" }), "read", "…unless the person switched it to reading");
});

test("stored values are read leniently", () => {
  for (const value of [null, undefined, "", "READ", "reading", "edit", 1, {}]) assert.equal(mode.pageModeOf(value), "edit", String(value));
  assert.equal(mode.pageModeOf("read"), "read");
  for (const value of [null, undefined, "", "personal", "READ", 0]) assert.equal(mode.spacePageModeOf(value), null, String(value));
  assert.equal(mode.spacePageModeOf("read"), "read");
  assert.equal(mode.spacePageModeOf("edit"), "edit");
  assert.equal(mode.spacePageModeColumn("personal"), null);
  assert.equal(mode.spacePageModeColumn("read"), "read");
});

test("the device's switches: read and edit, the latest 200, the old list taken over", () => {
  // The list from before #938 (ids opened for reading) becomes "read" entries.
  const store = memoryStorage({ [readMode.READ_MODE_KEY]: JSON.stringify(["a", "b", 7, "c"]) });
  assert.deepEqual(readMode.loadPageModes(store), [["a", "read"], ["b", "read"], ["c", "read"]]);
  assert.equal(store.data.has(readMode.READ_MODE_KEY), false, "the old key is removed once taken over");
  assert.deepEqual(JSON.parse(store.data.get(readMode.PAGE_MODES_KEY)!), [["a", "read"], ["b", "read"], ["c", "read"]]);
  // A switch to editing is kept as such and moves to the end.
  assert.deepEqual(readMode.savePageMode("a", "edit", store), [["b", "read"], ["c", "read"], ["a", "edit"]]);
  assert.deepEqual(readMode.savePageMode("d", "edit", store).at(-1), ["d", "edit"]);
  // At most MAX_PAGE_MODES, the oldest drop out.
  for (let i = 0; i < 250; i++) readMode.savePageMode(`p${i}`, i % 2 ? "read" : "edit", store);
  const list = readMode.loadPageModes(store);
  assert.equal(list.length, readMode.MAX_PAGE_MODES);
  assert.deepEqual(list.at(-1), ["p249", "read"]);
  assert.equal(list.some(([id]) => id === "a"), false);
  // Damaged or foreign values read as nothing.
  for (const bad of ["{", "{}", '[["x","write"],[1,"read"],"y"]'])
    assert.deepEqual(readMode.loadPageModes(memoryStorage({ [readMode.PAGE_MODES_KEY]: bad })), [], bad);
  assert.deepEqual(readMode.loadPageModes(memoryStorage({ [readMode.READ_MODE_KEY]: "nonsense" })), []);
  assert.deepEqual(readMode.loadPageModes(null), [], "no storage (private mode, server)");
});

test("in the browser: defaults from the bootstrap; pages made here open for editing", (t) => {
  const defaults = (personal: "read" | "edit", spaces: Record<string, "read" | "edit"> = {}) => ({ personal, spaces });
  client.setPageModeLocal("read");
  client.setSpacePageModes([{ id: "wiki", page_mode: "read" }, { id: "project", page_mode: "edit" }, { id: "own", page_mode: null }]);
  assert.deepEqual(client.pageModeDefaults(), { personal: "read", spaces: { wiki: "read", project: "edit" } });
  client.setPageModeLocal(undefined);
  assert.equal(client.pageModeDefaults().personal, "edit", "a bootstrap without the field means editing");

  assert.equal(client.openModeOf({ id: "p1", spaceId: "wiki" }, defaults("edit", { wiki: "read" }), {}), "read");
  assert.equal(client.openModeOf({ id: "p1", spaceId: "wiki" }, defaults("edit", { wiki: "read" }), { p1: "edit" }), "edit", "the switch beats the space");
  assert.equal(client.openModeOf({ id: "p2", spaceId: "own" }, defaults("read"), {}), "read");
  assert.equal(client.openModeOf({ id: "p2", spaceId: "project" }, defaults("read", { project: "edit" }), {}), "edit");
  assert.equal(client.openModeOf({ id: "p2", spaceId: null }, defaults("read", { project: "edit" }), {}), "read");
  // Records have no space of their own: they take their database's.
  assert.equal(client.openModeOf({ id: "row", spaceId: "wiki" }, defaults("edit", { wiki: "read" }), {}), "read");

  // Made in this tab (the answer of page.create / row.create): editing.
  const tab = new Window({ url: "https://flowplan.test/" });
  const browserGlobals = ["window", "sessionStorage"] as const;
  for (const key of browserGlobals) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, get: () => tab[key] });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  t.after(() => {
    client.forgetCreated();
    return tab.happyDOM.close();
  });
  client.forgetCreated();
  client.noteCreated({ action: "page.create", title: "Neu" }, { id: "new" });
  client.noteCreated({ action: "row.create", pageId: "db" }, { id: "new-row" });
  client.noteCreated({ action: "page.update", pageId: "p1" }, { id: "p1" });
  client.noteCreated({ action: "page.create" }, null);
  assert.equal(client.openModeOf({ id: "new", spaceId: "wiki" }, defaults("read", { wiki: "read" }), {}), "edit");
  assert.equal(client.openModeOf({ id: "new-row", spaceId: "wiki" }, defaults("read", { wiki: "read" }), {}), "edit");
  assert.equal(client.openModeOf({ id: "p1", spaceId: "wiki" }, defaults("read", { wiki: "read" }), {}), "read", "only what was created");
  assert.equal(client.openModeOf({ id: "new", spaceId: "wiki" }, defaults("read", { wiki: "read" }), { new: "read" }), "read", "a switch still counts");
  // Made offline on this device: editing too.
  assert.equal(client.openModeOf({ id: "off", spaceId: "wiki", offline: "pending" }, defaults("read", { wiki: "read" }), {}), "edit");
  // A reload of the tab keeps them (sessionStorage); a new tab does not.
  client.forgetCreated();
  assert.equal(client.createdHere({ id: "new" }), true);
  tab.sessionStorage.clear();
  client.forgetCreated();
  assert.equal(client.createdHere({ id: "new" }), false);
  for (const key of browserGlobals) assert.ok(Reflect.deleteProperty(globalThis, key));
  assert.ok(!("sessionStorage" in globalThis));
  client.forgetCreated();
  assert.equal(client.createdHere({ id: "new" }), false, "no storage: nothing remembered, nothing breaks");
  client.markCreated("x");
  assert.equal(client.createdHere({ id: "x" }), true);
});

test("each person keeps the setting in the account; values are validated", async () => {
  const anna = await account("mode-anna"),
    ben = await account("mode-ben");
  const wid = await createWorkspace(anna.id, "Lesen");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  assert.equal((await bootstrap(anna, wid)).pageMode, "edit", "never chosen: editing");
  assert.deepEqual(await act(anna, { action: "profile.pageMode", pageMode: "read" }), { pageMode: "read" });
  assert.equal((await bootstrap(anna, wid)).pageMode, "read");
  assert.equal((await bootstrap(ben, wid)).pageMode, "edit", "only for that person");
  for (const bad of ["reading", "", "READ", "personal", null, undefined, true, 1])
    await rejects(act(anna, { action: "profile.pageMode", pageMode: bad }));
  assert.equal((await bootstrap(anna, wid)).pageMode, "read", "a rejected value changes nothing");
  await act(anna, { action: "profile.pageMode", pageMode: "edit" });
  assert.equal((await one<{ page_mode: string | null }>("SELECT page_mode FROM users WHERE id=?", anna.id))?.page_mode, null, "editing is stored as none");
  await run("UPDATE users SET page_mode=? WHERE id=?", "purple", ben.id);
  assert.equal((await bootstrap(ben, wid)).pageMode, "edit", "a value written outside Flowplan reads as editing");
});

test("a space's default: set by who manages it, delivered, copied; rights unchanged", async () => {
  assert.ok(SCHEMA_VERSION >= 164);
  const owner = await account("space-owner"),
    editor = await account("space-editor"),
    viewer = await account("space-viewer");
  const wid = await createWorkspace(owner.id, "Wiki", false, false);
  await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
  await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
  const wiki = createdResult(await act(owner, { action: "space.create", workspaceId: wid, name: "Wiki" })).id;
  assert.equal((await space(wiki)).page_mode, null, "a new space: as in the personal settings");

  const update = async (who: Identity, extra: { pageMode?: string; name?: string }) => {
    const s = await space(wiki);
    return await act(who, { action: "space.update", spaceId: wiki, name: s.name, version: s.version, ...extra });
  };
  await update(owner, { pageMode: "read" });
  assert.equal((await space(wiki)).page_mode, "read");
  const delivered = (await bootstrap(editor, wid)).spaces.find((s: Space) => s.id === wiki);
  assert.ok(delivered);
  assert.equal(delivered.page_mode, "read", "every member gets the space's default with the bootstrap");
  // Saving the space without the field keeps it (an older client, the API).
  await update(owner, { name: "Wiki" });
  assert.equal((await space(wiki)).page_mode, "read");
  await update(owner, { pageMode: "edit" });
  assert.equal((await space(wiki)).page_mode, "edit");
  await update(owner, { pageMode: "personal" });
  assert.equal((await space(wiki)).page_mode, null);
  await rejects(update(owner, { pageMode: "reading" }));
  // Only who manages the space: not an editor of the workspace, not a viewer.
  await rejects(update(editor, { pageMode: "read" }), 403);
  await rejects(update(viewer, { pageMode: "read" }), 403);
  assert.equal((await space(wiki)).page_mode, null);

  // Sub-spaces start like their parent; duplicates keep the choice.
  await update(owner, { pageMode: "read" });
  const sub = createdResult(await act(owner, { action: "space.create", workspaceId: wid, name: "Kapitel", parentId: wiki })).id;
  assert.equal((await space(sub)).page_mode, "read");
  const s = await space(wiki);
  const copy = createdResult(await act(owner, { action: "space.duplicate", spaceId: wiki, version: s.version, name: "Wiki 2", visibility: "team" })).id;
  assert.equal((await space(copy)).page_mode, "read");
  // …and so do workspace exports brought in elsewhere.
  const dest = await createWorkspace(owner.id, "Wiki-Import", false, false);
  await importArchive(owner, dest, await exportArchive(owner, wid));
  assert.equal((await one<Space>("SELECT * FROM spaces WHERE workspace_id=? AND name=?", dest, "Wiki (Import)"))?.page_mode, "read");

  // Display only: in a space that opens for reading, editors still edit
  // through the API and viewers still cannot.
  const pageId = createdResult(await act(owner, { action: "page.create", workspaceId: wid, spaceId: wiki, title: "Start", kind: "document" })).id;
  await act(editor, { action: "page.update", pageId, patch: { title: "Start (bearbeitet)" } });
  assert.equal((await one<{ title: string }>("SELECT title FROM pages WHERE id=?", pageId))?.title, "Start (bearbeitet)");
  await rejects(act(viewer, { action: "page.update", pageId, patch: { title: "Nein" } }), 403);
});

test("documented in the API and found in the settings search", () => {
  const doc = commandActions.find((a) => a.action === "profile.pageMode");
  assert.ok(doc);
  assert.equal(doc!.input.safeParse({ action: "profile.pageMode", pageMode: "read" }).success, true);
  assert.equal(doc!.input.safeParse({ action: "profile.pageMode", pageMode: "peek" }).success, false);
  const spaceUpdate = commandActions.find((a) => a.action === "space.update")!;
  const base = { action: "space.update", spaceId: id(), name: "W" };
  assert.equal(spaceUpdate.input.safeParse({ ...base, pageMode: "personal" }).success, true);
  assert.equal(spaceUpdate.input.safeParse(base).success, true, "optional: additive");
  assert.equal(spaceUpdate.input.safeParse({ ...base, pageMode: "never" }).success, false);
  const appearance = SETTINGS_SECTIONS.find((s) => s.id === "appearance");
  assert.ok(appearance?.entries?.some((e) => e.anchor === "page-mode"));
});
