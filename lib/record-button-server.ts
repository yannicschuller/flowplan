// Pressing a button property (#2087, command row.button): the automations
// and workflows with this button as their trigger run for the one record, in
// the command's transaction like those of any other trigger
// (lib/workflows/inline.ts) – each with the rights of the person it runs
// for, its conditions, its immediate part at once.
//
// Allowed is exactly who could change this property of this record: lib/api.ts
// asks for edit rights on an unlocked page, here the record's own rights and
// the property's permissions are checked as in row.update. A property hidden
// from the person is answered like one that does not exist.
import { all, one } from "./db";
import { HttpError } from "./auth";
import { rowPressed } from "./automations";
import { databaseSettings } from "./database-settings";
import { assertFieldsWritable, hiddenFieldsFor, stripCells } from "./field-access";
import { moduleOff } from "./instance-modules";
import { isGuest, pageRole } from "./permissions";
import { isButton, type PressResult } from "./record-button";
import { noteRowEvent } from "./row-activity";
import { assertRowAccess } from "./row-access";
import type { Field, Identity, Page, Row } from "./types";

// The schema as saved (database.update): a property has values and a button
// none, so neither becomes the other; only a button has a label.
export function cleanButtons(fields: Field[], before: readonly Field[]) {
  for (const f of fields) {
    const old = before.find((o) => o.id === f.id);
    if (old && old.type !== f.type && (isButton(old) || isButton(f)))
      throw new HttpError(400, "Eine Eigenschaft kann nicht in einen Knopf umgewandelt werden und ein Knopf nicht in eine andere Eigenschaft.");
    if (!isButton(f) || !f.buttonLabel) delete f.buttonLabel;
  }
}

// The active workflows with a trigger on this button: those with an
// immediate part are counted when they start, the others when their event
// went into the outbox (lib/workflows/hooks.ts).
async function buttonWorkflows(page: Page, fieldId: string) {
  if (await moduleOff("workflows")) return { any: false, queued: 0 };
  const triggers = await all<{ config: string; inline: number }>(
    `SELECT t.config,t.inline FROM workflow_triggers t JOIN workflows w ON w.page_id=t.page_id AND w.status='active' AND w.active_version_id=t.version_id
       JOIN pages p ON p.id=t.page_id AND p.deleted_at IS NULL WHERE t.workspace_id=? AND t.kind='record.button' AND t.scope_id=?`,
    page.workspace_id,
    page.id,
  );
  const own = triggers.filter((t) => (JSON.parse(t.config || "{}") as { field?: unknown }).field === fieldId);
  return { any: own.length > 0, queued: own.filter((t) => !Number(t.inline)).length };
}

// For the property's settings: the workflows each button starts, of those
// this person may read.
export async function buttonWorkflowNames(user: Identity, page: Page, fields: Field[]) {
  if (!fields.some(isButton) || (await moduleOff("workflows")) || (await isGuest(user, page.workspace_id))) return {};
  const rows = await all<{ config: string } & Page>(
    `SELECT t.config,p.* FROM workflow_triggers t JOIN workflows w ON w.page_id=t.page_id AND w.status='active' AND w.active_version_id=t.version_id
       JOIN pages p ON p.id=t.page_id AND p.deleted_at IS NULL WHERE t.workspace_id=? AND t.kind='record.button' AND t.scope_id=? ORDER BY p.title,p.id`,
    page.workspace_id,
    page.id,
  );
  const out: Record<string, { id: string; title: string }[]> = {};
  for (const { config, ...workflow } of rows) {
    const field = (JSON.parse(config || "{}") as { field?: string }).field;
    if (!field || !fields.some((f) => f.id === field && isButton(f)) || !(await pageRole(user, workflow))) continue;
    if (!out[field]?.some((w) => w.id === workflow.id)) (out[field] ??= []).push({ id: workflow.id, title: workflow.title });
  }
  return out;
}

export async function pressButton(user: Identity, page: Page, rowId: string, fieldId: string): Promise<PressResult> {
  const row = await one<Row & { cells: string }>("SELECT * FROM rows WHERE id=? AND page_id=?", rowId, page.id);
  if (!row) throw new HttpError(404, "Datensatz fehlt.");
  await assertRowAccess(user, page, row, true);
  const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))!.fields) as Field[];
  const field = fields.find((f) => f.id === fieldId);
  const hidden = await hiddenFieldsFor(user, page, fields);
  if (!field || hidden.has(field.id)) throw new HttpError(404, "Diese Eigenschaft gibt es nicht.");
  await assertFieldsWritable(user, page, fields, [field.id]);
  if (!isButton(field)) throw new HttpError(400, "Diese Eigenschaft ist kein Knopf.");

  const rules = ((await databaseSettings(page.id)).automations || []).some((a) => a.enabled && !a.workflow && a.trigger.type === "button" && a.trigger.field === field.id);
  const workflows = await buttonWorkflows(page, field.id);
  if (!rules && !workflows.any) return { ran: 0, workflows: 0, used: false };

  // First in the record's activity, before what the press changes (changes
  // are noted by the second).
  await noteRowEvent(row.id, "pressed", user.id, Math.floor(Date.now() / 1000) * 1000, field.id);
  const did = await rowPressed(user, page, row.id, JSON.parse(row.cells), fields, field.id);
  const after = (await one<Row & { cells: string }>("SELECT * FROM rows WHERE id=? AND page_id=?", row.id, page.id))!;
  return {
    ran: did.ran,
    workflows: did.started + workflows.queued,
    used: true,
    ...(after.version !== row.version
      ? { record: { id: after.id, version: after.version, updated_at: after.updated_at, cells: stripCells(JSON.parse(after.cells) as Record<string, unknown>, hidden, fields) } }
      : {}),
  };
}
