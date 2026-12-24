// A database without an icon of its own is stored with the icon "file":
// lists show the database symbol for it, not a sheet of paper (#1577).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-db-icons-"));
const { id, run } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { homeData } = await import("../modules/home/home-widgets");

test("the server's lists name the database symbol", async () => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", "ana@example.test");
  const ana: Identity = { id: uid, name: "Ana", email: "ana@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
  const wid = await createWorkspace(uid, "Listen");
  const space = (await bootstrap(ana, wid)).spaces[0].id;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const act = async (body: Record<string, unknown>): Promise<any> => await command(ana, body);
  const db = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Kontakte", databaseKind: "empty" })).id;
  // A reminder of the page (My tasks) …
  const { reminder } = await act({ action: "pageReminder.set", pageId: db, at: Date.now() + 86_400_000, timeZone: "UTC" });
  assert.equal(reminder.icon, "table");
  const { reminders } = await act({ action: "pageReminder.list" });
  assert.deepEqual(reminders.map((r: { icon: string }) => r.icon), ["table"]);
  // … and the home page's activity.
  await run("DELETE FROM page_edits");
  await run("INSERT INTO page_edits(page_id,user_id,at) VALUES(?,?,?)", db, uid, Date.now());
  const home = await homeData(ana, { workspaceId: wid, today: new Date().toISOString().slice(0, 10), zone: "UTC", widgets: [{ id: "a", kind: "activity", config: {} }] });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const items = (home.widgets[0] as any).data.items as { pageId: string; icon: string }[];
  assert.equal(items.find((i) => i.pageId === db)?.icon, "table");
});

test("no component falls back to the document symbol for a page of any kind", () => {
  const root = new URL("../modules/", import.meta.url);
  const bare = /<PageIcon\s+name=\{\s*(?:p|page|source|item|task\.source|linkPages\.find\([^{}]*\)\?)\.icon(?:\s*\|\|\s*"file")?\s*\}/;
  for (const file of readdirSync(root, { recursive: true }) as string[])
    if (file.endsWith(".tsx")) assert.doesNotMatch(readFileSync(new URL(file, root), "utf8"), bare, file);
});
