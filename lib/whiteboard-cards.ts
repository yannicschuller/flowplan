// Database records shown as cards on a whiteboard: title and a few
// properties, read live (only records the person may see). Dates and numbers
// go out as raw values with their format, so the browser writes them in the
// person's language and time zone (components/whiteboard/render.tsx); an
// empty title stays empty and the card says "Untitled" in their language.
//
// Pins (#1071, lib/whiteboard-pins.ts) also need the record's own icon and
// the colour its mentions show (#1066, lib/mention-colors.ts): `color`
// only when the database colours its mentions, the reader may read that
// property and the record's value has a colour.
import { all, one } from "./db";
import { pageRole } from "./permissions";
import { journalLocked } from "./journal-extras";
import { hiddenRowIds } from "./row-access";
import { visibleFields } from "./field-access";
import { recordTitle } from "./record-title";
import { cellText } from "./cell-text";
import { isFormattedText, toPlain } from "./inline-markdown";
import { databaseSettings } from "./database-settings";
import { mentionColorField, mentionColorOf } from "./mention-colors";
import { hasOwnIcon } from "./page-link-icons";
import type { OptionColor } from "./option-colors";
import type { Field, Identity, Page } from "./types";

const shown: Field["type"][] = ["select", "multiselect", "date", "person", "number", "checkbox", "text", "url"];

export type RowCardProp = {
  name: string;
  value: string;
  // Dates and numbers: the stored value and how the property formats it.
  raw?: string | number;
  format?: Pick<Field, "type" | "format" | "timeFormat" | "decimals" | "unit">;
};
export type RowCardData = { title: string; database: string; props: RowCardProp[]; icon?: string; color?: OptionColor };

export async function whiteboardRowCards(user: Identity, refs: { pageId: string; rowId: string }[]) {
  const out: Record<string, RowCardData> = {};
  const pages = new Map<string, { page: Page; fields: Field[]; hidden: Set<unknown>; colorField?: Field } | null>();
  const names = new Map((await all<{ id: string; name: string }>("SELECT id,name FROM users")).map((u) => [u.id, u.name]));
  for (const ref of refs.slice(0, 200)) {
    if (!pages.has(ref.pageId)) {
      const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL AND kind='database'", ref.pageId);
      if (page && await pageRole(user, page) && !(await journalLocked(user, page))) {
        // Without properties hidden from this person (lib/field-access.ts).
        const fields = await visibleFields(user, page, JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))?.fields || "[]"));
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
    const row = await one<{ cells: string; icon: string | null }>("SELECT cells,icon FROM rows WHERE id=? AND page_id=?", ref.rowId, ref.pageId);
    if (!row) continue;
    const cells = JSON.parse(row.cells) as Record<string, unknown>;
    const rest = db.fields.slice(1);
    const props: RowCardProp[] = [];
    for (const field of rest) {
      if (props.length >= 3 || !shown.includes(field.type)) continue;
      const value = cells[field.id];
      if (value === undefined || value === null || value === "" || (Array.isArray(value) && !value.length)) continue;
      if ((field.type === "date" && typeof value === "string") || (field.type === "number" && typeof value === "number")) {
        const { type, format, timeFormat, decimals, unit } = field;
        props.push({ name: field.name, value: cellText(value), raw: value, format: { type, format, timeFormat, decimals, ...(unit ? { unit } : {}) } });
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
      title: await recordTitle(db.fields, cells, undefined, { reader: user, names }),
      database: db.page.title,
      props,
      ...(row.icon && hasOwnIcon(row.icon) ? { icon: row.icon } : {}),
      ...(color ? { color } : {}),
    };
  }
  return out;
}
