import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-synced-"));
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, pageData } = await import("../modules/api/api");
const { htmlState } = await import("../modules/document-model/document-server");
const { listSyncedBlocks } = await import("../modules/documents/synced-blocks");
const { searchWorkspace } = await import("../modules/search/search-index");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Anna", "anna@example.test");
const anna: Identity = { id: uid, name: "Anna", email: "anna@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(anna.id, "Team");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const page = async (title: string) =>
  createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title, kind: "document" })).id;
const first = await page("Onboarding");
const second = await page("Handbuch");

test("a synced block is a page outside the tree, shown on several pages", async () => {
  const { id: synced } = createdResult(await command(anna, {
    action: "synced.create",
    pageId: first,
    html: "<p>Kontakt: support@example.test</p><script>x</script>",
  }));
  assert.equal((await bootstrap(anna, wid)).pages.some((p) => p.id === synced), false, "not in the page tree");
  const embed = `<div data-synced-block="${synced}"></div>`;
  for (const host of [first, second])
    await run("UPDATE documents SET html=?,state=? WHERE page_id=?", `<p>Text</p>${embed}`, htmlState(`<p>Text</p>${embed}`), host);
  // The reference survives the document schema.
  assert.match(z.object({ html: z.string() }).parse(await pageData(anna, second)).html, new RegExp(`data-synced-block="${synced}"`));
  const data = z.object({
    html: z.string(),
    syncedUsage: z.object({ count: z.number(), origin: z.object({ title: z.string() }) }),
  }).parse(await pageData(anna, synced));
  assert.doesNotMatch(data.html, /script/);
  assert.equal(data.syncedUsage.count, 2);
  assert.equal(data.syncedUsage.origin.title, "Onboarding");
  const listed = await listSyncedBlocks(anna, wid);
  assert.equal(listed[0].id, synced);
  assert.match(listed[0].preview, /Kontakt/);
  assert.equal(listed[0].origin, "Onboarding");
});

test("search finds synced text on the page it was created on", async () => {
  const results = await searchWorkspace(anna, wid, "support@example");
  assert.equal(results.length, 1);
  const result = z.object({ id: z.string(), title: z.string() }).parse(results[0]);
  assert.equal(result.id, first);
  assert.equal(result.title, "Onboarding");
});
