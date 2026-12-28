import type { RowTemplate } from "@/modules/document-model/row-documents-types";
export type { RowTemplate } from "@/modules/document-model/row-documents-types";
import { z } from "zod";
import { all, one, run, id } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireRow } from "@/modules/record-access/require-row";
import { unwritableFieldIds } from "@/modules/record-access/field-access";
import { ensureRowDocument } from "@/modules/document-model/row-document";
import type { Identity, Field, Row } from "@/modules/shared/types";
import { mapHtmlPlaceholders, mapPlaceholders, mapTextCells, storeKey } from "@/modules/database-model/record-placeholders";
export async function rowTemplates(pageId: string) {
  return await all<{ id: string; name: string; is_default: number }>(
    "SELECT id,name,is_default FROM row_templates WHERE page_id=? ORDER BY created_at",
    pageId,
  );
}
const templateKey = z.string().uuid();
const templateName = z.string().trim().min(1).max(200);

export async function selectedRowTemplate(
  pageId: string,
  templateId: Parameters<typeof templateKey.parse>[0],
): Promise<RowTemplate | undefined> {
  if (templateId === null) return undefined;
  const template = templateId
    ? (await one<RowTemplate>(
        "SELECT * FROM row_templates WHERE id=? AND page_id=?",
        templateKey.parse(templateId),
        pageId,
      ))
    : (await one<RowTemplate>(
        "SELECT * FROM row_templates WHERE page_id=? AND is_default=1",
        pageId,
      ));
  if (templateId && !template)
    throw new HttpError(404, "Datensatzvorlage nicht gefunden.");
  return template;
}
export async function saveRowTemplate(
  user: Identity,
  pageId: string,
  rowId: string,
  name: Parameters<typeof templateName.parse>[0],
  replaceId?: Parameters<typeof templateKey.parse>[0],
) {
  const { page, row } = await requireRow(user, pageId, rowId, true),
    d = await ensureRowDocument(row);
  const raw = (await one<{ fields: string }>(
    "SELECT fields FROM databases WHERE page_id=?",
    pageId,
  ))!;
  const fields: Field[] = JSON.parse(raw.fields);
  const cells: Row["cells"] = JSON.parse(String(row.cells));
  for (const f of fields)
    if (
      [
        "formula",
        "rollup",
        "created_at",
        "updated_at",
        "created_by",
        "updated_by",
        "id",
        "progress",
        "time",
        "sla",
        "last_contact",
        "next_step",
      ].includes(f.type)
    )
      delete cells[f.id];
  // Only values this person may read and change go into the template: a
  // template must not carry a hidden value out of someone's record
  // (modules/record-access/field-access.ts).
  const unwritable = await unwritableFieldIds(user, page, fields);
  for (const key of unwritable) delete cells[key];
  // Placeholders name properties by id from now on, so renaming a
  // property keeps the template working (modules/database-model/record-placeholders.ts).
  const store = (key: string) => storeKey(key, fields);
  const html = mapHtmlPlaceholders(d.html, store);
  const stored = mapTextCells(cells, fields, (text) => mapPlaceholders(text, store));
  const title = templateName.parse(name);
  // An edited template replaces the one it came from (same id: default
  // template and automations keep pointing at it).
  if (replaceId) {
    const old = await selectedRowTemplate(pageId, replaceId);
    if (!old) throw new HttpError(404, "Datensatzvorlage nicht gefunden.");
    // Values of the old template this person may not change stay as they were.
    const previous: Row["cells"] = JSON.parse(old.cells);
    for (const key of unwritable) if (key in previous) stored[key] = previous[key];
    await run(
      "UPDATE row_templates SET name=?,cells=?,html=? WHERE id=?",
      title,
      JSON.stringify(stored),
      html,
      old.id,
    );
    return { id: old.id };
  }
  const tid = id();
  await run(
    "INSERT INTO row_templates(id,page_id,name,cells,html,created_by) VALUES(?,?,?,?,?,?)",
    tid,
    pageId,
    title,
    JSON.stringify(stored),
    html,
    user.id,
  );
  return { id: tid };
}
export async function manageRowTemplate(
  user: Identity,
  pageId: string,
  templateId: Parameters<typeof templateKey.parse>[0],
  operation: "default" | "delete",
  enabled = false,
) {
  const p = await requirePage(user, pageId, true);
  if (p.locked) throw new HttpError(409, "Seite ist schreibgeschützt.");
  const t = await selectedRowTemplate(pageId, templateId);
  if (!t) throw new HttpError(404, "Vorlage fehlt.");
  if (operation === "delete") await run("DELETE FROM row_templates WHERE id=?", t.id);
  else {
    await run("UPDATE row_templates SET is_default=0 WHERE page_id=?", pageId);
    if (enabled) await run("UPDATE row_templates SET is_default=1 WHERE id=?", t.id);
  }
}
