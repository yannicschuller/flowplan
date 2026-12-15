// The Drizzle schema (scripts/db-drizzle-schema.mjs) is generated from
// postgres-schema.json and kept current: a migration or an upstream sync
// that changes the schema regenerates it. Its columns are the database's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getTableColumns, getTableName } from "drizzle-orm";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-drizzle-schema-"));
const { database } = await import("../modules/platform/db-driver");
const { generate, tableSource } = (await import("../scripts/db-drizzle-schema.mjs")) as {
  generate(): Map<string, string>;
  tableSource(table: { name: string; primaryKey: string[]; columns: { name: string; type: string; notNull: boolean; default: string | null }[] }): string;
};

test("the generated files are current", () => {
  execFileSync(process.execPath, ["scripts/db-drizzle-schema.mjs", "--check"], { stdio: "pipe" });
});

test("every table's columns are the database's, in its order", async () => {
  const files = [...generate().keys()];
  assert.ok(files.length > 300);
  for (const file of files) {
    const module = (await import(`../${file}`)) as Record<string, PgTable>;
    const [table] = Object.values(module);
    const columns = Object.values(getTableColumns(table)).map((c) => c.name);
    assert.deepEqual(columns, await database().columns(getTableName(table)), file);
  }
});

// A primary key's columns are NOT NULL in PostgreSQL whatever the column
// says; the schema says so too, so an inferred row type has no null there.
test("every primary-key column is NOT NULL", async () => {
  const composite = tableSource({
    name: "pk_probe",
    primaryKey: ["a", "b"],
    columns: [
      { name: "a", type: "text", notNull: false, default: null },
      { name: "b", type: "text", notNull: false, default: null },
      { name: "c", type: "text", notNull: false, default: null },
    ],
  });
  assert.match(composite, /a: text\(\)\.notNull\(\),/);
  assert.match(composite, /b: text\(\)\.notNull\(\),/);
  assert.match(composite, /c: text\(\),/);
  const [members] = Object.values((await import("../modules/platform/db-schema/members")) as Record<string, PgTable>);
  const config = getTableConfig(members);
  const keyColumns = config.primaryKeys.flatMap((k) => k.columns);
  assert.ok(keyColumns.length === 2);
  for (const column of keyColumns) assert.equal(column.notNull, true, column.name);
});

// A table is exported as `<camelName>Table`, so it never shares a name with
// a function of the module that queries it (studyPrefs, studyCards).
test("every table is exported as <camelName>Table", async () => {
  assert.match(tableSource({ name: "study_prefs", primaryKey: [], columns: [{ name: "a", type: "text", notNull: true, default: null }] }), /export const studyPrefsTable = pgTable\("study_prefs"/);
  for (const file of generate().keys()) {
    const module = (await import(`../${file}`)) as Record<string, PgTable>;
    const [name] = Object.keys(module);
    const camel = getTableName(module[name]).replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
    assert.equal(name, `${camel}Table`, file);
  }
});
