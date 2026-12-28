// A record's title as people read it, for places outside the app's own views:
// notifications, reminders, widgets, calendars. The first property is usually
// text, but may be a person, a date or a number – then the person's name and
// the value in its format, not what the cell stores.
import { cellLabel } from "./cell-label";
import { contentLocale } from "./content-locale";
import { one } from "./db";
import { mapAsync } from "./each-async";
import { localeTag, type Locale } from "./i18n";
import { personIds } from "./person-values";
import type { Field } from "./types";

export async function recordTitle(fields: Field[], cells: Record<string, unknown>, locale: Locale = contentLocale()): Promise<string> {
  const field: Field = fields[0] ?? { id: "title", name: "", type: "text" };
  const value = cells[field.id];
  if (field.type === "person")
    return (await mapAsync(personIds(value).slice(0, 20), async (uid) => (await one<{ name: string }>("SELECT name FROM users WHERE id=?", uid))?.name ?? ""))
      .filter(Boolean)
      .join(", ");
  // Titles of other databases follow their own rights: none here.
  if (field.type === "relation") return "";
  return cellLabel(field, value, { fields, tag: localeTag(locale) });
}
