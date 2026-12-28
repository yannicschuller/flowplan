// Database records shown as cards on a whiteboard: title and a few
// properties, read live (only records the person may see). Dates and numbers
// go out as raw values with their format, so the browser writes them in the
// person's language and time zone (modules/whiteboards/ui/render.tsx); an
// empty title stays empty and the card says "Untitled" in their language.
import { isCellNumber, isCellText } from "@/modules/database-model/empty-value";
import { and, eq } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { usersTable } from "@/modules/platform/db-schema/users";
import { pageRole } from "@/modules/workspaces/permissions";
import { journalLocked } from "@/modules/page-locks/page-locks";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { cellText } from "@/modules/shared/cell-text";
import { isFormattedText, toPlain } from "@/modules/shared/inline-markdown";
import { databaseSettings } from "@/modules/databases/database-settings-store";
import { mentionColorField, mentionColorOf } from "@/modules/document-model/mention-colors";
import { hasOwnIcon } from "@/modules/document-model/page-link-icons";
import type { OptionColor } from "@/modules/shared/option-colors";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";

const shown: Field["type"][] = ["select", "multiselect", "date", "person", "number", "checkbox", "text", "url"];

export type RowCardProp = {
  name: string;
  value: string;
  // Dates and numbers: the stored value and how the property formats it.
  raw?: string | number;
  format?: Pick<Field, "type" | "format" | "timeFormat" | "decimals" | "unit">;
};
export type RowCardData = { title: string; database: string; props: RowCardProp[]; icon?: string; color?: OptionColor };

const databaseFields = async (pageId: string) =>
  (await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1))[0]?.fields;
export async function whiteboardRowCards(user: Identity, refs: { pageId: string; rowId: string }[]) {
  const out: Record<string, RowCardData> = {};
  const pages = new Map<string, { page: Page; fields: Field[]; hidden: Set<unknown>; colorField?: Field } | null>();
  const names = new Map((await orm.select({ id: usersTable.id, name: usersTable.name }).from(usersTable)).map((u) => [u.id, u.name]));
  for (const ref of refs.slice(0, 200)) {
    if (!pages.has(ref.pageId)) {
      // Raw: read as a Page.
      const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL AND kind='database'", ref.pageId);
      if (page && await pageRole(user, page) && !(await journalLocked(user, page))) {
        // Without properties hidden from this person (modules/record-access/field-access.ts).
        const fields = await visibleFields(user, page, JSON.parse((await databaseFields(page.id)) || "[]"));
        pages.set(ref.pageId, {
          page,
          fields,
          hidden: await hiddenRowIds(user, page),
          // Among the visible properties only: a hidden one colours nothing.
          colorField: mentionColorField(fields, await databaseSettings(page.id)),
        });
      } else pages.set(ref.pageId, null);
    }
    const db = pages.get(ref.pageId);
    if (!db || db.hidden.has(ref.rowId)) continue;
    const [row] = await orm
      .select({ cells: rowsTable.cells, icon: rowsTable.icon })
      .from(rowsTable)
      .where(and(eq(rowsTable.id, ref.rowId), eq(rowsTable.page_id, ref.pageId)))
      .limit(1);
    if (!row) continue;
    const cells: Row["cells"] = JSON.parse(row.cells);
    const [titleField, ...rest] = db.fields;
    const props: RowCardProp[] = [];
    for (const field of rest) {
      if (props.length >= 3 || !shown.includes(field.type)) continue;
      const value = cells[field.id];
      if (value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length)) continue;
      if ((field.type === "date" && isCellText(value)) || (field.type === "number" && isCellNumber(value))) {
        const { type, format, timeFormat, decimals, unit } = field;
        props.push({ name: field.name, value: cellText(value), raw: value, format: { type, format, timeFormat, decimals, ...(!!unit && { unit }) } });
        continue;
      }
      const text =
        field.type === "checkbox"
          ? value
            ? `✓ ${field.name}`
            : ""
          : field.type === "person"
            ? (Array.isArray(value) ? value : [value]).map((id) => names.get(String(id)) || "").filter(Boolean).join(", ")
            : isFormattedText(field, db.fields)
              ? toPlain(cellText(value))
              : cellText(value);
      if (text) props.push({ name: field.name, value: text.slice(0, 60) });
    }
    const color = db.colorField ? mentionColorOf(db.colorField, cells[db.colorField.id]) : undefined;
    out[ref.rowId] = {
      title: cellText(cells[titleField?.id || ""]),
      database: db.page.title,
      props,
      ...(!!row.icon && hasOwnIcon(row.icon) && { icon: row.icon }),
      ...(!!color && { color }),
    };
  }
  return out;
}
