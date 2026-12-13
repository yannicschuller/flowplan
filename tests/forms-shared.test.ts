// Values and rules of forms that several places share, each with one owner:
// the answer limits of anonymous forms (modules/database-model/form-settings.ts),
// a survey's page keys (modules/database-model/survey.ts), the "n files" text of
// confirmation mails and the customer portal, the e-mail address both send to,
// and a form whose database is gone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-forms-shared-"));
process.env.SMTP_HOST = "smtp.test.invalid";
const { id, run, all } = await import("../modules/platform/db");
const { HttpError } = await import("../modules/platform/http-error");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { fileCountText, formSettings, getForm, saveFormSubmission } = await import("../modules/forms/forms");
const { createTicket } = await import("../modules/forms/service-desk");
const { ANSWER_LIMITS, FORM_ANSWERS_PER_HOUR, formConfigSchema } = await import("../modules/database-model/form-settings");
const { surveyPages, surveySchema } = await import("../modules/database-model/survey");
const { translate } = await import("../modules/i18n/i18n");

test("the answer limits the share settings offer are the ones the schema takes", () => {
  assert.deepEqual(formConfigSchema.parse({}).answerLimits, { perSender: ANSWER_LIMITS.perSender.default, perHour: ANSWER_LIMITS.perHour.default });
  for (const key of ["perSender", "perHour"] as const) {
    const at = (n: number) => formConfigSchema.safeParse({ answerLimits: { ...formConfigSchema.parse({}).answerLimits, [key]: n } }).success;
    assert.ok(at(1) && at(ANSWER_LIMITS[key].max), key);
    assert.ok(!at(0) && !at(ANSWER_LIMITS[key].max + 1), key);
  }
  // An anonymous form may go up to what every other form has.
  assert.equal(ANSWER_LIMITS.perHour.max, FORM_ANSWERS_PER_HOUR);
});

test("the number of attached files is counted in the reader's language, empty for none", () => {
  const de = translate("de"),
    en = translate("en");
  assert.equal(fileCountText(de, 0), "");
  assert.equal(fileCountText(de, 1), "1 Datei");
  assert.equal(fileCountText(de, 3), "3 Dateien");
  assert.equal(fileCountText(en, 3), "3 files");
});

test("survey pages are keyed by their break, with and without answers", () => {
  const survey = surveySchema.parse({
    enabled: true,
    items: [
      { kind: "question", id: "q1", type: "short", field: "a", title: "A" },
      { kind: "page", id: "p2", title: "Zwei" },
      { kind: "question", id: "q2", type: "short", field: "b", title: "B" },
    ],
  });
  assert.deepEqual(surveyPages(survey).map((p) => p.key), ["", "p2"]);
  assert.deepEqual(surveyPages(survey, {}).map((p) => [p.key, p.title]), [["", ""], ["p2", "Zwei"]]);
});

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Olivia", "olivia@example.test");
const owner: Identity = { id: uid, name: "Olivia", email: "olivia@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(uid, "Forms");
const sid = (await bootstrap(owner, wid)).spaces[0].id;
// A members-only form on a new database.
async function formPage(title: string) {
  const pageId = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: sid, kind: "database", title })).id;
  await command(owner, { action: "form.update", pageId, enabled: true, internal: true, anonymous: false });
  return { pageId, token: (await formSettings(pageId))!.token };
}

test("the customer portal sends its link only to an address whose domain has a dot, as the confirmation does", async () => {
  const { pageId } = await formPage("Support");
  const fields: Field[] = [{ id: "mail", name: "E-mail", type: "email" }];
  const ticketFor = async (mail: string) => {
    const row = await saveFormSubmission(pageId, owner, { title: mail });
    return await createTicket({ pageId, rowId: row.id, title: "Support", fields, cells: { mail } });
  };
  const refused = await ticketFor("user@localhost");
  assert.equal(refused.email, null);
  assert.equal(refused.mailed, false);
  const taken = await ticketFor("kim@example.com");
  assert.equal(taken.email, "kim@example.com");
  assert.equal(taken.mailed, true);
  assert.deepEqual((await all<{ recipient: string }>("SELECT recipient FROM mail_queue")).map((m) => m.recipient), ["kim@example.com"]);
});

test("a form whose database row is gone fails as a server error, not as a bad answer", async () => {
  const { pageId, token } = await formPage("Anfragen");
  assert.ok(await getForm(token, owner));
  await run("DELETE FROM databases WHERE page_id=?", pageId);
  for (const attempt of [() => getForm(token, owner), () => saveFormSubmission(pageId, owner, { title: "x" })])
    await assert.rejects(attempt(), (e) => e instanceof Error && !(e instanceof HttpError) && /database of form page/.test(e.message));
});
