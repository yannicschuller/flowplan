import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { migrateWorkspaceModules } from "../modules/platform/db";

test("workspace migration reads the current SQLite columns on every run and respects rollback", (t) => {
  const d = new DatabaseSync(":memory:");
  t.after(() => d.close());
  d.exec("CREATE TABLE workspaces(id TEXT PRIMARY KEY, modules_off TEXT); INSERT INTO workspaces VALUES ('w', '[1]')");
  d.exec("BEGIN");
  migrateWorkspaceModules(d);
  migrateWorkspaceModules(d);
  assert.equal(d.prepare("SELECT modules_off_by FROM workspaces").get()?.modules_off_by, null);
  d.exec("ROLLBACK");
  assert.throws(() => d.prepare("SELECT modules_off_by FROM workspaces"), /no such column/);
  migrateWorkspaceModules(d);
  assert.equal(d.prepare("SELECT modules_off FROM workspaces").get()?.modules_off, "[1]");
  assert.equal(d.prepare("SELECT modules_off_by FROM workspaces").get()?.modules_off_by, null);
});

test("workspace migration rejects a malformed SQLite column name before altering the table", (t) => {
  class MalformedMetadata extends DatabaseSync {
    override prepare(sql: string) {
      if (sql === "PRAGMA table_info(workspaces)") return super.prepare("SELECT 'id' AS name UNION ALL SELECT 42");
      return super.prepare(sql);
    }
  }
  const d = new MalformedMetadata(":memory:");
  t.after(() => d.close());
  d.exec("CREATE TABLE workspaces(id TEXT PRIMARY KEY)");
  assert.throws(() => migrateWorkspaceModules(d), /Invalid column name in PRAGMA table_info\(workspaces\)/);
  assert.throws(() => d.prepare("SELECT modules_off FROM workspaces"), /no such column/);
});
