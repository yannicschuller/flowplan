import { test } from "node:test";
import assert from "node:assert/strict";
import { translate } from "../modules/i18n/i18n";
import { ensureCatalog } from "../modules/i18n/i18n-catalogs-server";
import { databaseSetup } from "../modules/shared/database-setup";
import { doneRule, isDone } from "../modules/shared/done-rule";

test("the built-in Japanese task database recognizes only 完了 as done", async () => {
  await ensureCatalog("ja");
  const { fields } = databaseSetup("tasks", translate("ja"));
  const status = fields.find((field) => field.id === "status");
  assert.ok(status);
  assert.deepEqual(status.options, ["未開始", "進行中", "完了"]);

  const rule = doneRule(fields, undefined);
  assert.equal(rule?.field.id, "status");
  assert.equal(isDone(rule, {}), false);
  assert.equal(isDone(rule, { status: "未開始" }), false);
  assert.equal(isDone(rule, { status: "進行中" }), false);
  assert.equal(isDone(rule, { status: "完了" }), true);

  status.options = ["未完了", "進行中"];
  assert.equal(doneRule(fields, undefined), null);
});
