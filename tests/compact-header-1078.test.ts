// "Kompakter Kopf" / "Compact header" (#1078): a switch per database page,
// stored in the database settings (modules/database-model/compact-header.ts), that puts the
// title into the view tabs' row and hides cover, icon and properties – for
// the database opened as a page, in the split view and when published, never
// for an inline database in a document.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { COMPACT_HEADER_CLASS, compactHeaderCommand, compactHeaderOn } from "../modules/database-model/compact-header";
import { settingsSchema } from "../modules/database-model/database-settings-schema";
import { publicPageClass } from "../modules/publishing/public-page-class";
import { createdResult } from "./helpers/created-result";

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("on only for a database page whose settings say so", () => {
  assert.equal(compactHeaderOn({ kind: "database" }, { compactHeader: true }), true);
  assert.equal(compactHeaderOn({ kind: "database" }, {}), false);
  assert.equal(compactHeaderOn({ kind: "database" }, undefined), false);
  assert.equal(compactHeaderOn({ kind: "database" }, { compactHeader: false }), false);
  // A document never has one, whatever is stored.
  assert.equal(compactHeaderOn({ kind: "document" }, { compactHeader: true }), false);
});

test("the command stores true, and off removes the setting", () => {
  assert.deepEqual(compactHeaderCommand("p", true), { action: "database.settings", pageId: "p", settings: { compactHeader: true } });
  assert.deepEqual(compactHeaderCommand("p", false), { action: "database.settings", pageId: "p", settings: { compactHeader: null } });
  assert.equal(settingsSchema.parse({ compactHeader: true }).compactHeader, true);
  assert.throws(() => settingsSchema.parse({ compactHeader: "yes" }));
});

test("a published database follows it: one class on the page's root", () => {
  assert.match(publicPageClass({ wide: false, externalLinkIcon: true, database: true, compactHeader: true }), /\bpublic-compact-header\b/);
  assert.doesNotMatch(publicPageClass({ wide: false, externalLinkIcon: true, database: true }), /compact/);
  assert.doesNotMatch(publicPageClass({ wide: false, externalLinkIcon: true, compactHeader: true }), /compact/);
});

test("only the page frames pass a title into the view; inline databases stay as they were", () => {
  assert.match(source("modules/app-shell/ui/workspace-app.tsx"), /headTitle=\{\s*compactHead \?/);
  assert.match(source("modules/app-shell/ui/split-pane.tsx"), /headTitle=\{\s*compactHead \?/);
  for (const inline of ["modules/databases/ui/linked-database.tsx", "modules/home/ui/dashboard-view.tsx", "modules/databases/ui/related-record.tsx"])
    assert.doesNotMatch(source(inline), /headTitle/, inline);
  // The page menu's switch, in German and English.
  assert.match(source("modules/app-shell/ui/workspace-app.tsx"), /t\("Kompakter Kopf", "Compact header"\)/);
  // Classes, never a style attribute (strict CSP).
  const css = source("app/globals.css");
  for (const cls of [`.page-content.database-page.${COMPACT_HEADER_CLASS}`, ".database-compact-head", ".compact-page-title", ".public-compact-head"])
    assert.ok(css.includes(cls), cls);
  assert.doesNotMatch(source("modules/documents/ui/page-chrome.tsx").slice(source("modules/documents/ui/page-chrome.tsx").indexOf("export function CompactPageTitle")), /style=\{/);
});

test("the API documents the switch", async () => {
  const { openApiDocument } = await import("../modules/api/openapi");
  assert.match(JSON.stringify(openApiDocument()), /compactHeader/);
});

/* ---------- Stored with the database ---------- */

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-compact-header-"));
const { id, run } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "me", "me@test.invalid");
const me: Identity = { id: uid, name: "me", email: "me@test.invalid", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(me.id, "Records"),
  boot = await bootstrap(me, wid);
const act = async <Input extends { action: string }>(body: Input): Promise<any> => await command(me, body);
const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title: "60k" })).id;

test("switched on and off through database.settings; cover and icon are kept", async () => {
  await act({ action: "page.update", pageId, patch: { icon: "rocket", cover: "#336699" } });
  assert.equal((await database(pageId)).settings?.compactHeader, undefined);
  const on = await act(compactHeaderCommand(pageId, true));
  assert.equal(on.compactHeader, true);
  assert.equal((await database(pageId)).settings?.compactHeader, true);
  // Other settings stay as they are.
  await act({ action: "database.settings", pageId, settings: { pointsField: null } });
  assert.equal((await database(pageId)).settings?.compactHeader, true);
  const off = await act(compactHeaderCommand(pageId, false));
  assert.equal("compactHeader" in off, false);
  assert.equal("compactHeader" in ((await database(pageId)).settings || {}), false);
  // Only hidden while on: the page keeps its icon and cover.
  const { one } = await import("../modules/platform/db");
  const page = await one<{ icon: string; cover: string }>("SELECT icon,cover FROM pages WHERE id=?", pageId);
  assert.equal(page?.icon, "rocket");
  assert.equal(page?.cover, "#336699");
});

test("anything but true or null is refused", async () => {
  await assert.rejects(act({ action: "database.settings", pageId, settings: { compactHeader: "yes" } }));
});
