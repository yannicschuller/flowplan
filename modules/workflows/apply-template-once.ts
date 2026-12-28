// A template on a record, once per rule (or node) and record, and the
// scheduled rules' new record with its template: cut verbatim out of
// ./nodes/records.ts so the inline walker (./inline.ts, flush) takes
// applyTemplateOnce from here instead of importing the node implementations
// file. ./nodes/records.ts imports legacyCreate back and re-exports
// applyTemplateOnce.
import { eq, sql } from "drizzle-orm";
import { id, nowText, one } from "@/modules/platform/db";
import { changes, orm } from "@/modules/platform/orm";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { withRowActivity } from "@/modules/platform/row-activity-context";
import { automationRunsTable } from "./db-schema/automation-runs";
import { databaseSettings } from "@/modules/databases/database-settings-store";
import { applyTemplate, auditApply, fillNewRecord } from "@/modules/databases/record-template-apply";
import { recordStatusChange } from "./status-log";
import { hasPlaceholders, renderValue } from "./placeholders";
import { databaseFields, isWorkflowText } from "./nodes/data";
import { unwritableFieldIds } from "@/modules/record-access/field-access";
import { withDefaults } from "@/modules/database-model/field-defaults";
import { replaceRowDocument } from "@/modules/document-model/row-document";
import type { ApplyMode } from "@/modules/database-model/record-placeholders";
import type { RowTemplate } from "@/modules/document-model/row-documents-types";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import type { NodeRun } from "./nodes/types";

// The scheduled rules' record (processScheduledAutomations, unchanged):
// template + fixed values + relative dates, as the rule's creator.
export async function legacyCreate(ctx: NodeRun): Promise<{ port: string; output: unknown }> {
  const c = ctx.config;
  const templateId = c.template || "";
  if (!isWorkflowText(c.database) || !isWorkflowText(templateId)) throw new TypeError("Invalid scheduled record reference");
  const who = ctx.runner!;
  // raw: whole-row reads (Page, RowTemplate), as other modules read them
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", c.database))!;
  const template = templateId ? await one<RowTemplate>("SELECT * FROM row_templates WHERE id=? AND page_id=?", templateId, c.database) : undefined;
  const cells: Row["cells"] = { ...(!!template && JSON.parse(template.cells)) };
  const entries: [string, Row["cells"][string]][] = Object.entries(c.values || {});
  const fields = await databaseFields(c.database);
  for (const [fieldId, raw] of entries) cells[fieldId] = isWorkflowText(raw) && hasPlaceholders(raw) ? renderValue(raw, ctx.scope) : raw;
  // Only what they may change now, as with row.create.
  for (const fieldId of await unwritableFieldIds(who, page, fields)) delete cells[fieldId];
  const rid = id();
  await orm.insert(rowsTable).values({
    id: rid,
    page_id: c.database,
    // Properties without a value get their default (#411), as with row.create.
    cells: JSON.stringify(withDefaults(fields, cells, { creator: who.id, timeZone: ctx.scope.timeZone })),
    position: Date.now() + (ctx.legacy?.created.n ?? 0),
    created_by: who.id,
    updated_by: who.id,
  });
  if (template?.html) await replaceRowDocument(rid, await fillNewRecord({ page, rowId: rid, template, actor: who, zone: ctx.scope.timeZone }), who.id);
  if (ctx.legacy) {
    ctx.legacy.created.n++;
    ctx.legacy.created.ids.push(rid);
  }
  return { port: "out", output: { record: { id: rid }, created: rid } };
}

// A template on the triggering record, once per rule (or node) and record:
// the rules' applyTemplateOnce, unchanged.
export async function applyTemplateOnce(page: Page, rowId: string, key: string, label: string, templateId: string, mode: ApplyMode, actor: Identity | null, fields: Field[], by: string | null = null, locked: ReadonlySet<string> = new Set()) {
  const settings = await databaseSettings(page.id);
  // raw: whole-row reads (RowTemplate, Row), as other modules read them
  const template = await one<RowTemplate>("SELECT * FROM row_templates WHERE id=? AND page_id=?", templateId, page.id);
  if (!template) return;
  const fresh = await changes(orm.insert(automationRunsTable).values({ automation_id: key, row_id: rowId, key: `template:${templateId}`, at: Date.now() }).onConflictDoNothing());
  if (!fresh) return;
  const raw = await one<Omit<Row, "cells"> & { cells: string }>("SELECT * FROM rows WHERE id=? AND page_id=?", rowId, page.id);
  if (!raw) return;
  const row: Row = { ...raw, cells: JSON.parse(raw.cells) };
  // Without the properties the rule's or workflow's person may not change.
  const applied = await applyTemplate({ page, row, template, actor, mode, keep: (field, value) => (locked.has(field.id) ? undefined : value) });
  if (Object.keys(applied.cells).length) {
    const next = { ...row.cells, ...applied.cells };
    // The record's activity names the rule or workflow (#1091).
    await withRowActivity(
      { k: "automation", name: label },
      async () =>
        await orm
          .update(rowsTable)
          .set({ cells: JSON.stringify(next), version: sql`${rowsTable.version}+1`, updated_at: nowText() })
          .where(eq(rowsTable.id, row.id)),
      by ?? actor?.id ?? null,
    );
    await recordStatusChange(page.id, row.id, fields, settings, row.cells, next, by);
  }
  await auditApply(actor?.id || "system", row.id, template, `${label} · ${applied.document}`);
}
