// #1564: a form takes no completely empty answer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-form-empty-"));
const { run, one, id } = await import("../modules/platform/db");
const { createWorkspace, createPage } = await import("../modules/workspaces/seed");
const { EMPTY_FORM_ANSWER, emptyFormAnswer, formConfigSchema } = await import("../modules/database-model/form-settings");
const { saveFormSubmission } = await import("../modules/forms/forms");
const { englishMessage } = await import("../modules/i18n/i18n-errors");

const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "mail", name: "E-Mail", type: "email" },
  { id: "ok", name: "Einverstanden", type: "checkbox" },
  { id: "file", name: "Anhang", type: "files" },
  { id: "tags", name: "Themen", type: "multiselect", options: ["A", "B"] },
  { id: "score", name: "Zahl", type: "number" },
];
const plain = formConfigSchema.parse({});

test("what counts as an answer", () => {
  const empty = (values: Record<string, unknown>, config = plain, of = fields) => emptyFormAnswer(of, config, values);
  assert.equal(empty({}), true);
  assert.equal(empty({ title: "", mail: "  \n", ok: false, file: [], tags: [], score: null }), true);
  assert.equal(empty({ title: "Kim" }), false);
  assert.equal(empty({ ok: true }), false);
  assert.equal(empty({ score: 0 }), false);
  assert.equal(empty({ file: [{ id: "f", name: "a.pdf" }] }), false);
  assert.equal(empty({ tags: ["A"] }), false);
  // Unknown keys and questions the form does not show do not count.
  assert.equal(empty({ other: "x" }), true);
  assert.equal(empty({ mail: "a@example.test" }, formConfigSchema.parse({ hiddenFields: ["mail"] })), true);
});

test("a form that asks only checkboxes, or nothing, can be sent unticked", () => {
  assert.equal(emptyFormAnswer([fields[2]], plain, {}), false);
  assert.equal(emptyFormAnswer([fields[2]], plain, { ok: false }), false);
  assert.equal(emptyFormAnswer([], plain, {}), false);
});

test("the server refuses it and creates no record, defaults or not", async () => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", "ana@example.test");
  const wid = await createWorkspace(uid, "Team");
  const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
  const page = await createPage(wid, space, uid, "Anfragen", "database");
  const stored = [...fields, { id: "state", name: "Status", type: "select", options: ["Offen"], defaultValue: { kind: "value", value: "Offen" } }];
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(stored), page);
  await run("INSERT INTO forms(page_id,token,enabled,internal,anonymous,config) VALUES(?,?,1,0,1,?)", page, id(), JSON.stringify({ title: "Anfrage", hiddenFields: ["state"] }));
  const rows = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM rows WHERE page_id=?", page))!.n);
  const before = await rows();
  await assert.rejects(saveFormSubmission(page, null, {}), (e: { status?: number; message: string }) => e.status === 400 && e.message === EMPTY_FORM_ANSWER);
  await assert.rejects(saveFormSubmission(page, null, { title: "   ", ok: false }), (e: { status?: number }) => e.status === 400);
  assert.equal(await rows(), before);
  await saveFormSubmission(page, null, { mail: "kim@example.test" });
  assert.equal(await rows(), before + 1);
  assert.equal(englishMessage(EMPTY_FORM_ANSWER), "Please fill in at least one field.");
});
