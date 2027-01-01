// "Seiten öffnen" (#859, lib/page-open-pref.ts, lib/user-page-open.ts): how
// a click in overviews, database views and the search opens a page or a
// record – full (the default), in the middle or beside – saved per person
// on the server, validated and delivered with the bootstrap.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-page-open-"));
const { run, id, one } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");
const pref = { ...(await import("../lib/page-open-pref")), ...(await import("../lib/page-open-pref-client")) };
const { commandActions } = await import("../lib/openapi");
const { SETTINGS_SECTIONS } = await import("../lib/settings-sections");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const rejects = async (fn: () => Promise<unknown>) =>
  await assert.rejects(fn, (e: unknown) => (e as { status?: number }).status === 400 || (e as Error).name === "ZodError");
const plain = { metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, button: 0 };

test("full by default; only the known choices count", () => {
  assert.equal(pref.DEFAULT_PAGE_OPEN, "full");
  for (const value of [null, undefined, "", "full", "CENTER", "beside", "peek", 0, 1, {}]) assert.equal(pref.pageOpenOf(value), "full", String(value));
  assert.equal(pref.pageOpenOf("center"), "center");
  assert.equal(pref.pageOpenOf("side"), "side");
});

test("a plain click opens as chosen; modifier clicks keep their meaning", () => {
  const wide = { beside: true },
    narrow = { beside: false };
  for (const choice of pref.PAGE_OPEN_PREFS) assert.equal(pref.pageClickOpen(choice, plain, wide), choice);
  assert.equal(pref.pageClickOpen("center", null, wide), "center", "Enter or a callback without the event");
  assert.equal(pref.pageClickOpen("center", undefined, narrow), "center", "phones: in the middle (full screen)");
  assert.equal(pref.pageClickOpen("side", plain, narrow), "full", "no room beside: the page itself");
  // ⌘/Ctrl-click: a new tab; with Shift the other frame; the middle button: a new tab.
  assert.equal(pref.pageClickOpen("center", { ...plain, metaKey: true }, wide), null);
  assert.equal(pref.pageClickOpen("center", { ...plain, ctrlKey: true, shiftKey: true }, wide), null);
  assert.equal(pref.pageClickOpen("side", { ...plain, button: 1 }, wide), null);
  assert.equal(pref.pageClickOpen("center", { ...plain, shiftKey: true }, wide), null, "Shift-click (selection) is no plain click");
  assert.equal(pref.pageClickOpen("center", { ...plain, altKey: true }, wide), null);
});

test("records: the person's choice over the view's, except the default", () => {
  for (const view of ["center", "side", "full"] as const) {
    assert.equal(pref.recordOpenFor("full", view), view, "the default leaves the view's choice");
    assert.equal(pref.recordOpenFor("center", view), "center");
    assert.equal(pref.recordOpenFor("side", view), "side");
  }
});

test("the right-click menu offers centred, beside (where there is room) and full", () => {
  assert.deepEqual(pref.openChoices({ beside: true }), ["center", "side", "full"]);
  assert.deepEqual(pref.openChoices({ beside: false }), ["center", "full"]);
});

test("the address keeps the page in the middle, the hash stays the page underneath", () => {
  const page = "0b0e8c7a-1d2e-4f50-9a6b-7c8d9e0f1a2b";
  assert.equal(pref.centerPageOf(`?center=${page}`), page);
  assert.equal(pref.centerPageOf(`?split=x&center=${page.toUpperCase()}`), page);
  for (const bad of ["", "?center=", "?center=abc", "?center=javascript:alert(1)", "?split=" + page]) assert.equal(pref.centerPageOf(bad), null, bad);
  assert.equal(pref.withCenterPage(`http://x/app?split=a#page=b`, page), `/app?split=a&center=${page}#page=b`);
  assert.equal(pref.withCenterPage(`http://x/app?center=${page}#page=b`, null), "/app#page=b");
});

test("the browser's copy changes with the bootstrap and tells its listeners", () => {
  assert.equal(pref.pageOpen(), "full");
  pref.setPageOpenLocal("center");
  assert.equal(pref.pageOpen(), "center");
  pref.setPageOpenLocal(undefined);
  assert.equal(pref.pageOpen(), "full", "a bootstrap without the field means the default");
});

test("each person saves the choice; values are validated", async () => {
  const anna = await account("open-anna"),
    ben = await account("open-ben");
  const wid = await createWorkspace(anna.id, "Öffnen");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  assert.equal((await bootstrap(anna, wid)).pageOpen, "full", "never chosen: the default");

  assert.deepEqual(await command(anna, { action: "profile.pageOpen", pageOpen: "center" }), { pageOpen: "center" });
  assert.equal((await bootstrap(anna, wid)).pageOpen, "center");
  assert.equal((await bootstrap(ben, wid)).pageOpen, "full", "only for that person");
  await command(anna, { action: "profile.pageOpen", pageOpen: "side" });
  assert.equal((await bootstrap(anna, wid)).pageOpen, "side");

  for (const bad of ["beside", "", "CENTER", null, undefined, true, 1, { value: "center" }])
    await rejects(() => command(anna, { action: "profile.pageOpen", pageOpen: bad }));
  assert.equal((await bootstrap(anna, wid)).pageOpen, "side", "a rejected value changes nothing");

  await command(anna, { action: "profile.pageOpen", pageOpen: "full" });
  assert.equal((await one<{ page_open: string | null }>("SELECT page_open FROM users WHERE id=?", anna.id))?.page_open, null, "the default is stored as none");
  assert.equal((await bootstrap(anna, wid)).pageOpen, "full");
  // A value written outside Flowplan reads as the default.
  await run("UPDATE users SET page_open=? WHERE id=?", "purple", ben.id);
  assert.equal((await bootstrap(ben, wid)).pageOpen, "full");
});

test("the command is documented in the API", () => {
  const doc = commandActions.find((a) => a.action === "profile.pageOpen");
  assert.ok(doc);
  assert.equal(doc!.input.safeParse({ action: "profile.pageOpen", pageOpen: "center" }).success, true);
  assert.equal(doc!.input.safeParse({ action: "profile.pageOpen", pageOpen: "peek" }).success, false);
});

test("the setting can be found in the settings search", () => {
  const appearance = SETTINGS_SECTIONS.find((s) => s.id === "appearance");
  assert.ok(appearance?.entries?.some((e) => e.anchor === "page-open"));
});

test("the overviews' pages offer the right-click menu", () => {
  const overview = readFileSync(new URL("../components/subspace-overview.tsx", import.meta.url), "utf8");
  assert.match(overview, /data-open-page=\{p\.id\}/, "page entries carry data-open-page (components/workspace-app.tsx answers)");
});

test("a record from the start page or a Flowlet shows over it only where records open in the middle (#2075)", () => {
  const db = (view?: "center" | "side" | "full", open: "center" | "side" | "full" = "center") => ({ views: [{ recordOpen: view }], recordLayout: { open } });
  assert.equal(pref.recordsOpenOver("full", db()), true);
  assert.equal(pref.recordsOpenOver("full", db("side")), false);
  assert.equal(pref.recordsOpenOver("full", db(undefined, "full")), false);
  assert.equal(pref.recordsOpenOver("center", db("full")), true, "the person's choice comes first");
  assert.equal(pref.recordsOpenOver("side", db()), false);
  assert.equal(pref.recordsOpenOver("full", { views: [] }), true);
});
