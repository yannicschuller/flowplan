import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-wb-cards-"));
const { id, run, one } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { whiteboardRowCards } = await import("../modules/whiteboards/whiteboard-cards");
const { displayText } = await import("../modules/database-model/field-format");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.com`);
  return { id: uid, name, email: `${name}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  wid = await createWorkspace(owner.id, "Cards"),
  boot = await bootstrap(owner, wid);
const act = async <Input extends { action: string }>(body: Input): Promise<any> => await command(owner, body);

test("record cards send dates and numbers raw, for the reader's language", async () => {
  const page = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Projects", kind: "database" })).id;
  const version = (await one<{ version: number }>("SELECT version FROM databases WHERE page_id=?", page))!.version;
  const views = JSON.parse((await one<{ views: string }>("SELECT views FROM databases WHERE page_id=?", page))!.views);
  await act({
    action: "database.update",
    pageId: page,
    version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "due", name: "Due", type: "date" },
      { id: "budget", name: "Budget", type: "number", format: "eur" },
      { id: "state", name: "State", type: "select", options: ["Open"] },
    ],
    views,
  });
  const named = createdResult(await act({ action: "row.create", pageId: page, cells: { title: "Launch", due: "2026-10-20", budget: 1234.5, state: "Open" } })).id;
  const untitled = createdResult(await act({ action: "row.create", pageId: page, cells: { due: "2026-10-21" } })).id;

  const cards = await whiteboardRowCards(owner, [
    { pageId: page, rowId: named },
    { pageId: page, rowId: untitled },
  ]);
  const card = cards[named];
  assert.equal(card.title, "Launch");
  assert.equal(card.database, "Projects");
  const due = card.props.find((p) => p.name === "Due")!;
  assert.equal(due.raw, "2026-10-20");
  assert.equal(due.format?.type, "date");
  // No server-side German: the browser formats it ("20 Oct 2026" in English).
  assert.doesNotMatch(due.value, /Okt/);
  const budget = card.props.find((p) => p.name === "Budget")!;
  assert.equal(budget.raw, 1234.5);
  assert.equal(budget.format?.format, "eur");
  assert.ok(displayText(budget.format!, budget.raw).includes("1"));
  assert.deepEqual(card.props.find((p) => p.name === "State"), { name: "State", value: "Open" });
  // An empty title stays empty; the card says "Untitled" in the reader's language.
  assert.equal(cards[untitled].title, "");
});
