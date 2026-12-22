// The footer's calculations of a large database come by their own request
// (modules/api/row-window.ts `summaries`), kept per reader, view and state of the
// records: the same as columnSummary() over every record, computed only
// for the summed properties, and anew after a change of the records or of
// a related database a rollup sums up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, View } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-row-summaries-"));
const { id, run, one } = await import("../modules/platform/db");
const { bootstrap, command } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { windowRows } = await import("../modules/api/row-window");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", "ana@example.test");
const ana = { id: uid, name: "Ana", email: "ana@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as unknown as Identity;
const wid = await createWorkspace(ana.id, "Summen");
const space = (await bootstrap(ana, wid)).spaces[0].id;
const create = async (title: string) => ((await command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title, kind: "database" })) as { id: string }).id;
const customers = await create("Kunden");
const deals = await create("Deals");
await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify([{ id: "title", name: "Name", type: "text" }, { id: "budget", name: "Budget", type: "number" }]), customers);
const fields = [
  { id: "title", name: "Deal", type: "text" },
  { id: "amount", name: "Betrag", type: "number" },
  { id: "net", name: "Netto", type: "formula", formula: "Betrag * 2" },
  // Not summed (no calculation): never needed for the footer.
  { id: "label", name: "Label", type: "formula", formula: "concat(Deal, \"!\")" },
  { id: "customer", name: "Kunde", type: "relation", relationPage: customers },
  { id: "budget", name: "Budget", type: "rollup", relationField: "customer", rollupField: "budget", aggregate: "sum" },
] as Field[];
const views = [{ id: "t", name: "Tabelle", type: "table", filters: [], sorts: [], calculations: { label: "none" } }] as unknown as View[];
await run("UPDATE databases SET fields=?,views=? WHERE page_id=?", JSON.stringify(fields), JSON.stringify(views), deals);
const c1 = ((await command(ana, { action: "row.create", pageId: customers, cells: { title: "Ada", budget: 100 } })) as { id: string }).id;
const d1 = ((await command(ana, { action: "row.create", pageId: deals, cells: { title: "Eins", amount: 3, customer: [c1] } })) as { id: string }).id;
await command(ana, { action: "row.create", pageId: deals, cells: { title: "Zwei", amount: 4, customer: [c1] } });

type Summaries = { total: number; summaries: Record<string, { value?: unknown } | null>; rows?: unknown };
const footer = async () => (await windowRows(ana, deals, { view: "t", summaries: true })) as Summaries;
const value = (s: Summaries, f: string) => JSON.stringify(s.summaries[f]);

test("the window carries no footer, the footer comes by itself", async () => {
  const window = (await windowRows(ana, deals, { view: "t", offset: 0, limit: 10 })) as Record<string, unknown>;
  assert.equal(window.summaries, undefined);
  const s = await footer();
  assert.equal(s.total, 2);
  assert.equal(s.rows, undefined);
  assert.deepEqual(Object.keys(s.summaries).sort(), ["amount", "budget", "net"]);
  assert.match(value(s, "amount"), /7/);
  assert.match(value(s, "net"), /14/);
  assert.match(value(s, "budget"), /200/);
});

test("a change of the records or of a summed-up related record gives new calculations", async () => {
  const before = await footer();
  // Kept while nothing changed.
  assert.equal(await footer(), before);
  const version = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", d1))!.version;
  await command(ana, { action: "row.update", pageId: deals, rowId: d1, version, cells: { amount: 10 } });
  const edited = await footer();
  assert.match(value(edited, "amount"), /14/);
  assert.match(value(edited, "net"), /28/);
  const cv = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", c1))!.version;
  await command(ana, { action: "row.update", pageId: customers, rowId: c1, version: cv, cells: { budget: 1 } });
  const last = await footer();
  assert.notEqual(value(last, "budget"), value(before, "budget"));
  assert.match(value(last, "budget"), /\b2\b/);
});
