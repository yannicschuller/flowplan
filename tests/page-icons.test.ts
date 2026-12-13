import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-icons-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { pageIconSchema } = await import("../modules/ui/page-appearance");

const uid = id();
await run(
  "INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)",
  uid,
  uid,
  "icons",
  "icons@example.test",
);
const owner: Identity = {
  id: uid,
  name: "icons",
  email: "icons@example.test",
  groups: [],
  isAdmin: false,
  disabled: 0,
  created_at: "",
};
const wid = await createWorkspace(owner.id, "Symbole");

test("library icons are validated and icon sizes survive copies", async () => {
  assert.ok(pageIconSchema.safeParse("icon:Rocket:#d44c47").success);
  for (const bad of [
    "icon:Unknown:#d44c47",
    "icon:Rocket:#123456",
    "icon:Rocket:red",
  ])
    assert.equal(pageIconSchema.safeParse(bad).success, false, bad);
  const page = createdResult(
    await command(owner, {
      action: "page.create",
      workspaceId: wid,
      spaceId: (await bootstrap(owner, wid)).spaces[0].id,
      title: "Start",
    }),
  ).id;
  await command(owner, {
    action: "page.update",
    pageId: page,
    patch: { icon: "icon:Rocket:#d44c47", icon_size: "large" },
  });
  await assert.rejects(async () =>
    await command(owner, {
      action: "page.update",
      pageId: page,
      patch: { icon_size: "huge" },
    }),
  );
  const copy = createdResult(await command(owner, { action: "page.duplicate", pageId: page })).id;
  assert.deepEqual(await one("SELECT icon,icon_size FROM pages WHERE id=?", copy), {
    icon: "icon:Rocket:#d44c47",
    icon_size: "large",
  });
});

// Records take the same icons as pages (#788): the icon library's symbols in
// one of its ten colours, the legacy names stored before, emojis.
test("record icons accept library symbols and keep legacy names", async () => {
  const db = createdResult(
    await command(owner, {
      action: "page.create",
      workspaceId: wid,
      spaceId: (await bootstrap(owner, wid)).spaces[0].id,
      title: "Einträge",
      kind: "database",
    }),
  ).id;
  const row = createdResult(await command(owner, { action: "row.create", pageId: db, cells: {} })).id;
  const stored = async () => (await one<{ icon: string; version: number }>("SELECT icon,version FROM rows WHERE id=?", row))!;
  const setIcon = async (icon: string) =>
    await command(owner, {
      action: "row.appearance",
      pageId: db,
      rowId: row,
      version: (await stored()).version,
      icon,
    });
  await setIcon("icon:Target:#d44c47");
  assert.equal((await stored()).icon, "icon:Target:#d44c47");
  for (const bad of ["icon:Unknown:#d44c47", "icon:Target:#123456", "icon:Target:red", "icon:Target:#D44C47", "icon:Target"])
    await assert.rejects(async () => await setIcon(bad), Error, bad);
  assert.equal((await stored()).icon, "icon:Target:#d44c47");
  // Legacy names from the emoji picker's former symbol section still save.
  await setIcon("rocket");
  assert.equal((await stored()).icon, "rocket");
  await setIcon("🚀");
  assert.equal((await stored()).icon, "🚀");
  await setIcon("");
  assert.equal((await stored()).icon, "");
});
