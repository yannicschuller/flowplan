import { test } from "node:test";
import { z } from "zod";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sqliteOnly } from "./helpers/backend";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-storage-tables-"));
await (await import("../modules/platform/db-driver")).startOpening();
const { sqliteRun } = await import("../modules/platform/db");
const { storageOverview, OTHER_TABLES } = await import("../modules/admin/storage-overview");

// The usage card's catch-all group "Konten, Rechte und Verwaltung" names its
// largest tables, so growth there can be traced to one table.
test("the catch-all group lists its largest tables, largest first", { skip: sqliteOnly }, async () => {
  sqliteRun("CREATE TABLE IF NOT EXISTS zz_big_probe(id INTEGER PRIMARY KEY, v TEXT)");
  for (let i = 0; i < 400; i++) sqliteRun("INSERT INTO zz_big_probe(v) VALUES(?)", "x".repeat(2000));
  const overview = await storageOverview();
  const other = overview.local.database.find((g) => g.key === "other");
  assert.ok(other, "catch-all group present");
  const tables = z.array(z.object({ table: z.string(), bytes: z.number() }));
  const hasTables = (group: typeof other): group is typeof other & { tables: z.infer<typeof tables> } =>
    "tables" in group && tables.safeParse(group.tables).success;
  assert.ok(hasTables(other) && other.tables.length > 0 && other.tables.length <= OTHER_TABLES);
  assert.equal(other.tables[0].table, "zz_big_probe");
  for (let i = 1; i < other.tables.length; i++) assert.ok(other.tables[i - 1].bytes >= other.tables[i].bytes);
  // Only tables of the catch-all group: none of the named groups' tables.
  assert.ok(!other.tables.some((r) => r.table === "documents" || r.table === "rows" || r.table.startsWith("search_")));
});
