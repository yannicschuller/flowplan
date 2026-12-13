import { z } from "zod";
// A list view's title width (#932): view.listTitleWidth – validated by the
// view schema, stored with the view through database.update, read back by
// everyone who sees the database, removed again by "automatic", and
// described in the API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, View } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-list-title-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, database, pageData } = await import("../modules/api/api");
const { view: viewSchema } = await import("../modules/databases/database-schema");
const { openApiDocument } = await import("../modules/api/openapi");
const { LIST_TITLE_MAX, LIST_TITLE_MIN, LIST_TITLE_STEP, clampListTitleWidth, listTitleStart, listTitleWidthAfterKey } = await import("../modules/databases/list-title-width");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  viewer = await user("viewer"),
  wid = await createWorkspace(owner.id, "List title"),
  space = (await bootstrap(owner, wid)).spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const base: View = { id: "v", name: "List", type: "list", filters: [], sorts: [] };

test("the view schema takes whole pixel widths between the limits", () => {
  assert.equal(viewSchema.safeParse(base).success, true, "unset: automatic, as before");
  for (const listTitleWidth of [LIST_TITLE_MIN, 300, LIST_TITLE_MAX]) {
    const parsed = viewSchema.safeParse({ ...base, listTitleWidth });
    assert.equal(parsed.success, true, String(listTitleWidth));
    assert.equal(parsed.data?.listTitleWidth, listTitleWidth);
  }
  for (const listTitleWidth of [LIST_TITLE_MIN - 1, LIST_TITLE_MAX + 1, 200.5, "300", null, -1, Number.NaN])
    assert.equal(viewSchema.safeParse({ ...base, listTitleWidth }).success, false, String(listTitleWidth));
});

test("dragging and the arrow keys stay within the limits", () => {
  assert.equal(clampListTitleWidth(10), LIST_TITLE_MIN);
  assert.equal(clampListTitleWidth(5000), LIST_TITLE_MAX);
  assert.equal(clampListTitleWidth(250.6), 251);
  assert.equal(clampListTitleWidth(Number.NaN), LIST_TITLE_MIN);
  assert.equal(listTitleWidthAfterKey(300, "ArrowRight"), 300 + LIST_TITLE_STEP);
  assert.equal(listTitleWidthAfterKey(300, "ArrowLeft"), 300 - LIST_TITLE_STEP);
  assert.equal(listTitleWidthAfterKey(LIST_TITLE_MIN, "ArrowLeft"), LIST_TITLE_MIN);
  assert.equal(listTitleWidthAfterKey(LIST_TITLE_MAX, "ArrowRight"), LIST_TITLE_MAX);
  assert.equal(listTitleWidthAfterKey(300, "Enter"), null);
  // Every width a drag or key can produce passes the schema.
  for (const width of [clampListTitleWidth(1), clampListTitleWidth(99999), listTitleWidthAfterKey(790, "ArrowRight")!])
    assert.equal(viewSchema.safeParse({ ...base, listTitleWidth: width }).success, true, String(width));
});

test("a drag starts at the titles' edge on screen, also when they are shorter than the least width", () => {
  // Automatic, the widest title 80 px wide: the handle sits at 80 px. Moved
  // 220 px to the right, the edge is at 300 px – not 340 px, as when the
  // drag started from the least width (120 px) instead.
  const start = listTitleStart(80, undefined);
  assert.equal(start, 80);
  assert.equal(clampListTitleWidth(start + 220), 300);
  // Moved left of the least width: the least width.
  assert.equal(clampListTitleWidth(start - 30), LIST_TITLE_MIN);
  // The arrow keys from there: one step, at least the least width.
  assert.equal(listTitleWidthAfterKey(listTitleStart(80, undefined), "ArrowRight"), LIST_TITLE_MIN);
  assert.equal(listTitleWidthAfterKey(listTitleStart(200, undefined), "ArrowRight"), 220);
  // A saved width, cut short where the list is narrower.
  assert.equal(listTitleStart(300, 300), 300);
  assert.equal(listTitleStart(250, 300), 250);
  // No title on screen: the saved width, or the least one.
  assert.equal(listTitleStart(0, 300), 300);
  assert.equal(listTitleStart(0, undefined), LIST_TITLE_MIN);
});

test("the width is stored with its view, seen by everyone, and removed by automatic", async () => {
  const pageId = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Reading list", kind: "database" })).id;
  const before = await database(pageId);
  const list: View = { ...base, id: id() };
  const save = async (views: (Omit<View, "listTitleWidth"> & { listTitleWidth?: View["listTitleWidth"] | string })[]) =>
    await command(owner, { action: "database.update", pageId, version: (await database(pageId)).version, fields: before.fields, views });
  await save([...before.views, list]);
  assert.equal((await database(pageId)).views.find((v) => v.id === list.id)?.listTitleWidth, undefined, "automatic by default");
  const withWidth = async (width: number | string | undefined) =>
    (await database(pageId)).views.map((v) => (v.id === list.id ? { ...v, listTitleWidth: width } : v));
  await save(await withWidth(320));
  assert.equal((await database(pageId)).views.find((v) => v.id === list.id)?.listTitleWidth, 320);
  // Other views keep theirs.
  for (const v of (await database(pageId)).views.filter((v) => v.id !== list.id)) assert.equal(v.listTitleWidth, undefined, v.name);
  // A viewer sees the list as it was saved, and cannot change it.
  const seen = await pageData(viewer, pageId);
  if (!("database" in seen) || !seen.database) throw new Error("Expected database page");
  assert.equal(seen.database.views.find((v) => v.id === list.id)?.listTitleWidth, 320);
  await assert.rejects(
    async () =>
      await command(viewer, { action: "database.update", pageId, version: (await database(pageId)).version, fields: before.fields, views: await withWidth(400) }),
  );
  // Out of range: refused, nothing changes.
  for (const wrong of [LIST_TITLE_MAX + 1, LIST_TITLE_MIN - 1, "320"])
    await assert.rejects(async () => await save(await withWidth(wrong)), String(wrong));
  assert.equal((await database(pageId)).views.find((v) => v.id === list.id)?.listTitleWidth, 320);
  // Double-click: back to automatic, the field is left out.
  await save(await withWidth(undefined));
  assert.equal((await database(pageId)).views.find((v) => v.id === list.id)?.listTitleWidth, undefined);
});

test("the API document describes listTitleWidth on View", () => {
  const properties = z.object({ listTitleWidth: z.object({ type: z.string(), minimum: z.number(), maximum: z.number() }) });
  const doc = z.object({
    components: z.object({ schemas: z.object({ View: z.object({ properties }) }) }),
  }).parse(openApiDocument());
  const property = doc.components.schemas.View.properties.listTitleWidth;
  assert.equal(property?.type, "integer");
  assert.equal(property?.minimum, LIST_TITLE_MIN);
  assert.equal(property?.maximum, LIST_TITLE_MAX);
});
