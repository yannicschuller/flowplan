// #104: a change of some properties against an older version of the record
// still applies when exactly those properties are as the person saw them.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { patchBase, patchStillApplies, sameCell } from "../modules/databases/row-patch";
import { createdResult } from "./helpers/created-result";
import type { Identity } from "../modules/shared/types";
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

test("cells compare by value; empty values are alike", () => {
  assert.ok(sameCell(undefined, null));
  assert.ok(sameCell("", null));
  assert.ok(sameCell([], undefined));
  assert.ok(sameCell({ start: "2026-11-04", end: "2026-11-05" }, { end: "2026-11-05", start: "2026-11-04" }));
  assert.ok(sameCell(["a", "b"], ["a", "b"]));
  assert.ok(!sameCell(["a", "b"], ["b", "a"]));
  assert.ok(!sameCell("In Arbeit", "Erledigt"));
  assert.ok(!sameCell(0, null));
  assert.ok(!sameCell(false, null));
});

test("a patch applies when its properties are unchanged, not otherwise", () => {
  const stored = { title: "test", status: "In Arbeit" };
  // Saw the old title, changes the priority: the title is not touched.
  assert.ok(patchStillApplies(stored, { priority: null }, { priority: "Hoch" }));
  // Changes the status it saw as "In Arbeit".
  assert.ok(patchStillApplies(stored, { status: "In Arbeit" }, { status: "Erledigt" }));
  // Someone else set the status meanwhile.
  assert.ok(!patchStillApplies(stored, { status: null }, { status: "Erledigt" }));
  // No base, or none for a changed property: a conflict as before.
  assert.ok(!patchStillApplies(stored, undefined, { priority: "Hoch" }));
  assert.ok(!patchStillApplies(stored, {}, { priority: "Hoch" }));
  assert.ok(!patchStillApplies(stored, { priority: null }, { priority: "Hoch", status: "Erledigt" }));
  assert.ok(!patchStillApplies(stored, [], { priority: "Hoch" }));
  assert.ok(!patchStillApplies(stored, { priority: null }, {}));
});

test("the base holds the shown values of the changed properties", () => {
  assert.deepEqual(patchBase({ title: "a", status: "x" }, { status: "y", priority: "Hoch" }), { status: "x", priority: null });
  assert.deepEqual(patchBase(undefined, { status: "y" }), { status: null });
});

test("row.update: answers with the version, applies an untouched patch, refuses a real conflict", async () => {
  process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-row-patch-"));
  const { id, run } = await import("../modules/platform/db");
  const { bootstrap, command, pageData } = await import("../modules/api/api");
  const { createWorkspace } = await import("../modules/workspaces/seed");
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Alex", "alex@test.invalid");
  const owner: Identity = { id: uid, name: "Alex", email: "alex@test.invalid", groups: [], isAdmin: false, disabled: 0, created_at: "" };
  const wid = await createWorkspace(owner.id, "Quick edits");
  const boot = await bootstrap(owner, wid);
  const act = async <Input extends { action: string }>(body: Input) => command(owner, body);
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Aufgaben", kind: "database" })).id;
  const rowId = createdResult(await act({ action: "row.create", pageId, cells: { title: "Neue Aufgabe" } })).id;
  const row = async () => {
    const data = await pageData(owner, pageId);
    assert.ok("rows" in data && data.rows);
    const match = data.rows.find((r) => r.id === rowId);
    assert.ok(match);
    return match;
  };
  const versioned = z.object({ rowVersion: z.number() });
  assert.equal((await row()).version, 1);

  // The title: the answer says the version after it.
  assert.deepEqual(await act({ action: "row.update", pageId, rowId, version: 1, cells: { title: "test" }, base: { title: "Neue Aufgabe" } }), {
    ok: true,
    rowVersion: 2,
  });
  // The status, still on version 1: the title it did not touch changed.
  assert.equal(
    versioned.parse(await act({ action: "row.update", pageId, rowId, version: 1, cells: { status: "In Arbeit" }, base: { status: null } })).rowVersion,
    3,
  );
  assert.deepEqual([(await row()).cells.title, (await row()).cells.status, (await row()).version], ["test", "In Arbeit", 3]);
  // Without a base an older version stays refused (API clients as before).
  await assert.rejects(async () => await act({ action: "row.update", pageId, rowId, version: 1, cells: { priority: "Hoch" } }), /Datensatz wurde geändert/);
  // The status changed since the person saw it: a real conflict.
  await assert.rejects(
    async () => await act({ action: "row.update", pageId, rowId, version: 2, cells: { status: "Erledigt" }, base: { status: null } }),
    /Datensatz wurde geändert/,
  );
  assert.equal((await row()).cells.status, "In Arbeit");
  // Other changes of the record answer with its version too.
  assert.equal(versioned.parse(await act({ action: "row.appearance", pageId, rowId, version: 3, icon: "Star" })).rowVersion, 4);

  const queued = { action: "row.update", pageId, rowId, version: 4 };
  await act({ ...queued, cells: { priority: "Hoch" }, base: { priority: null } });
  await act({ ...queued, cells: { priority: "Mittel" }, base: { priority: "Hoch" } });
  assert.deepEqual([(await row()).cells.priority, (await row()).version], ["Mittel", 6]);
  await act({ ...queued, cells: { status: "Erledigt" }, base: { status: "In Arbeit" } });
  await act({ action: "row.update", pageId, rowId, version: 7, cells: { status: "Nicht begonnen" } });
  await assert.rejects(async () => await act({ ...queued, cells: { status: "In Arbeit" }, base: { status: "Erledigt" } }), /Datensatz wurde geändert/);
  assert.equal((await row()).cells.status, "Nicht begonnen");
});
