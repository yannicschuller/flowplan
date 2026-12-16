import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../modules/shared/types";
import { z } from "zod";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-desk-"));
process.env.SMTP_HOST = "smtp.test.invalid";
process.env.APP_URL = "https://flowplan.test";
const { id, run, all, one, transaction } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { formSettings, getForm, saveFormSubmission } = await import("../modules/forms/forms");
const { createTicket, customerTicket, customerReply, teamThread, teamReply } = await import("../modules/forms/service-desk");
const { withContentLocale } = await import("../modules/platform/content-locale");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("Olivia"),
  stranger = await user("Stranger");
const wid = await createWorkspace(owner.id, "Support"),
  boot = await bootstrap(owner, wid);
const act = async <Input extends { action: string }>(body: Input, who = owner): Promise<any> => await command(who, body);
const desk = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title: "Support" })).id;
const fields: Field[] = [
  { id: "title", name: "Subject", type: "text" },
  { id: "mail", name: "E-mail", type: "email" },
  { id: "status", name: "Status", type: "select", options: ["New", "Done"] },
  { id: "owner", name: "Assignee", type: "person" },
  { id: "notes", name: "Internal notes", type: "text" },
];
await act({ action: "database.update", pageId: desk, version: (await database(desk)).version, fields, views: (await database(desk)).views });
await act({ action: "form.update", pageId: desk, enabled: true, internal: false, anonymous: true, config: { hiddenFields: ["status", "notes"], portal: true, portalFields: ["status", "owner"] } });
const { token: formToken } = (await formSettings(desk))!;
const mails = async () => await all<{ recipient: string; subject: string; text: string }>("SELECT recipient,subject,text FROM mail_queue");

// What the form route does inside its transaction.
async function submit(cells: { title: string; mail?: string }, locale: "de" | "en" = "en") {
  return await withContentLocale(locale, async () =>
    await transaction(async () => {
      const form = await getForm(formToken, null);
      const saved = await saveFormSubmission(desk, null, cells);
      if (!form.config.portal) return { ok: true };
      const ticket = await createTicket({ pageId: desk, rowId: saved.id, title: form.title, fields: form.fields, cells });
      return { ok: true, ticket: ticket.token, mailed: ticket.mailed };
    }),
  );
}

test("a form answer gets a private link, e-mailed in the sender's language", async () => {
  const result = await submit({ title: "Printer is on fire", mail: "kim@example.com" });
  assert.ok(result.ticket, JSON.stringify(result));
  assert.equal(result.mailed, true);
  const mail = (await mails()).find((m) => m.recipient === "kim@example.com")!;
  assert.match(mail.subject, /^Your request/);
  assert.match(mail.text, new RegExp(`https://flowplan.test/ticket/${result.ticket}`));

  const ticket = await customerTicket(result.ticket);
  assert.equal(ticket.subject, "Printer is on fire");
  // Status shows; people never reach the customer.
  assert.deepEqual(ticket.status.map((s) => s.name), ["Status"]);
  assert.deepEqual(ticket.answers.map((a) => a.name), ["Subject", "E-mail"]);
  await assert.rejects(async () => await customerTicket("x".repeat(32)), /Anfrage nicht gefunden/);
});

test("customer and team talk through the record", async () => {
  const token = (await submit({ title: "Login broken", mail: "lee@example.com" }, "de")).ticket!;
  const row = (await one<{ row_id: string }>("SELECT row_id FROM tickets WHERE token=?", token))!.row_id;
  // The customer writes: the database owner hears about it.
  await transaction(async () => await customerReply(token, { body: "Still broken." }));
  const note = (await one<{ body: string; row_id: string }>("SELECT body,row_id FROM notifications WHERE user_id=? ORDER BY created_at DESC", owner.id))!;
  assert.equal(note.body, "Neue Kundenantwort zu „Login broken“");
  assert.equal(note.row_id, row);
  // The team answers from the record: e-mailed in German, as the request was.
  const thread = await act({ action: "ticket.reply", pageId: desk, rowId: row, body: "We are on it." });
  assert.deepEqual(thread.messages.map((m: { team: boolean }) => m.team), [false, true]);
  assert.ok(thread.ticket.url.endsWith(token));
  const mail = (await mails()).filter((m) => m.recipient === "lee@example.com").at(-1)!;
  assert.match(mail.subject, /^Neue Antwort zu deiner Anfrage „Login broken“/);
  assert.match(mail.text, /We are on it\./);
  const seen = await withContentLocale("de", async () => await customerTicket(token));
  assert.deepEqual(seen.messages.map((m) => [m.team, m.name]), [[false, ""], [true, "Olivia"]]);
  // Outsiders see nothing.
  await assert.rejects(async () => await teamThread(stranger, desk, row));
  await assert.rejects(async () => await teamReply(stranger, desk, row, "hi"));
  await assert.rejects(async () => await customerReply(token, { body: "   " }));
});

test("switching the portal off closes the links", async () => {
  const token = (await submit({ title: "Later" })).ticket!;
  const config = (await formSettings(desk))!.config;
  await act({ action: "form.update", pageId: desk, config: { ...config, portal: false } });
  await assert.rejects(async () => await customerTicket(token), /Anfrage nicht gefunden/);
  // Without the portal there is no link.
  const result = await submit({ title: "No portal" });
  assert.equal(result.ticket, undefined);
});

test("a customer may send 20 replies an hour; team replies and older ones do not count; messages keep their order", async () => {
  const config = (await formSettings(desk))!.config;
  await act({ action: "form.update", pageId: desk, config: { ...config, portal: true } });
  const token = (await submit({ title: "Many replies" })).ticket!;
  const row = (await one<{ row_id: string }>("SELECT row_id FROM tickets WHERE token=?", token))!.row_id;
  const now = Date.now();
  // Older than an hour, and from the team: not counted.
  for (let i = 0; i < 5; i++) await run("INSERT INTO ticket_messages(id,row_id,author_id,author_name,body,created_at) VALUES(?,?,NULL,'',?,?)", `old${i}`, row, "old", now - 2 * 3600_000);
  for (let i = 0; i < 5; i++) await run("INSERT INTO ticket_messages(id,row_id,author_id,author_name,body,created_at) VALUES(?,?,?,?,?,?)", `team${i}`, row, owner.id, "Olivia", "team", now - 60_000);
  // Inserted in reverse id order: the order below comes from ORDER BY id, not from the insert.
  for (let i = 18; i >= 0; i--) await run("INSERT INTO ticket_messages(id,row_id,author_id,author_name,body,created_at) VALUES(?,?,NULL,'',?,?)", `new${String(i).padStart(2, "0")}`, row, "new", now - 30_000);
  await transaction(async () => await customerReply(token, { body: "Twentieth." }));
  await assert.rejects(async () => await transaction(async () => await customerReply(token, { body: "One more." })), /Zu viele Nachrichten/);
  const messages = (await customerTicket(token)).messages;
  assert.equal(messages.length, 30);
  // By time, then by id among messages of the same time.
  assert.deepEqual(messages.slice(0, 7).map((m) => m.body), ["old", "old", "old", "old", "old", "team", "team"]);
  assert.deepEqual(messages.slice(10, 12).map((m) => [m.body, m.team, m.name]), [["new", false, ""], ["new", false, ""]]);
  assert.deepEqual(messages.slice(10, 29).map((m) => m.id), Array.from({ length: 19 }, (_, i) => `new${String(i).padStart(2, "0")}`));
  assert.equal(messages.at(-1)!.body, "Twentieth.");
  assert.deepEqual(messages.filter((m) => m.team).map((m) => m.name), Array(5).fill("Olivia"));
});

test("a survey's ticket shows only the questions it asked, not a property added after the survey was saved", async () => {
  const { newQuestion } = await import("../modules/database-model/survey");
  const survey = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title: "Feedback" })).id;
  const q = newQuestion("short", "en");
  const saved = await act({
    action: "survey.save",
    pageId: survey,
    version: (await database(survey)).version,
    survey: { enabled: true, items: [q.question] },
    questions: { [q.question.id]: { title: "Your name" } },
    form: {},
  });
  const asked = z.string().parse(saved.fields[q.question.field]);
  const config = (await formSettings(survey))!.config;
  await act({ action: "form.update", pageId: survey, enabled: true, internal: false, anonymous: true, config: { ...config, portal: true, portalFields: [] } });
  // The team adds a property afterwards: the survey never asks it.
  const db = await database(survey);
  await act({
    action: "database.update",
    pageId: survey,
    version: db.version,
    views: db.views,
    fields: [...db.fields, { id: "prio", name: "Internal priority", type: "select", options: ["Normal", "Ignore this customer"] }],
  });
  const form = await getForm((await formSettings(survey))!.token, null);
  const ticket = await transaction(async () => {
    const answer = await saveFormSubmission(survey, null, { [asked]: "Kim" });
    return await createTicket({ pageId: survey, rowId: answer.id, title: form.title, fields: form.fields, cells: answer.cells });
  });
  const row = (await one<{ row_id: string }>("SELECT row_id FROM tickets WHERE token=?", ticket.token))!.row_id;
  const version = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", row))!.version;
  await act({ action: "row.update", pageId: survey, rowId: row, version, cells: { prio: "Ignore this customer" } });
  const seen = await customerTicket(ticket.token);
  assert.deepEqual(seen.answers.map((a) => [a.id, a.value]), [[asked, "Kim"]]);
});
