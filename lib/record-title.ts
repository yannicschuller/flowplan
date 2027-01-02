// A record's title as people read it, for places outside the app's own views:
// notifications, reminders, widgets, calendars. The first property is usually
// text, but may be a person, a date or a number – then the person's name and
// the value in its format, not what the cell stores.
import { cellLabel } from "./cell-label";
import { contentLocale } from "./content-locale";
import { one } from "./db";
import { mapAsync } from "./each-async";
import { visibleFields } from "./field-access";
import { localeTag, translate, type Locale } from "./i18n";
import { journalLocked } from "./journal-extras";
import { pageRole } from "./permissions";
import { personIds } from "./person-values";
import { visibleRows } from "./row-access";
import type { Field, Identity, Page } from "./types";

// Who reads it: `reader` for the titles of linked records, which follow the
// rights of their own database; `channel`: it goes to a channel of several
// people, never a private record's title.
// `names`: kept over the titles of a list, so that each person is read once.
export type TitleReader = { reader?: Identity | null; channel?: boolean; names?: Map<string, string> };
// A linked record titled by a linked record, and so on (also in a circle).
const DEEPEST = 3;

// Linked records by title, as far as `reader` may read them (not behind a
// PIN they have not entered, not hidden from them); the others are "Nicht
// verfügbar", as everywhere in the app.
export async function linkedTitles(field: Pick<Field, "relationPage">, value: unknown, locale: Locale, { reader, channel, names }: TitleReader, depth = 0): Promise<string[]> {
  const ids = (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === "string" && !!v).slice(0, 10);
  if (!reader || !ids.length) return [];
  const say = translate(locale);
  const titles = new Map<string, string>();
  const page = field.relationPage ? await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", field.relationPage) : undefined;
  if (page && (await pageRole(reader, page)) && !(await journalLocked(reader, page))) {
    const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))?.fields || "[]") as Field[];
    const shown = !fields[0] || (await visibleFields(reader, page, fields)).some((f) => f.id === fields[0].id);
    const stored = await mapAsync(ids, async (rid) => await one<{ id: string; cells: string; access: string; created_by: string | null }>("SELECT id,cells,access,created_by FROM rows WHERE id=? AND page_id=?", rid, page.id));
    if (shown)
      for (const r of await visibleRows(reader, page, stored.filter((r): r is NonNullable<typeof r> => !!r && !(channel && r.access === "private"))))
        titles.set(r.id, (depth < DEEPEST ? await recordTitle(fields, JSON.parse(r.cells), locale, { reader, channel, names }, depth + 1) : "") || say("Ohne Titel", "Untitled"));
  }
  return ids.map((rid) => titles.get(rid) ?? say("Nicht verfügbar", "Not available"));
}

export async function recordTitle(fields: Field[], cells: Record<string, unknown>, locale: Locale = contentLocale(), who: TitleReader = {}, depth = 0): Promise<string> {
  const field: Field = fields[0] ?? { id: "title", name: "", type: "text" };
  const value = cells[field.id];
  if (field.type === "person")
    return (await mapAsync(personIds(value).slice(0, 20), async (uid) => {
      const name = who.names?.get(uid) ?? (await one<{ name: string }>("SELECT name FROM users WHERE id=?", uid))?.name ?? "";
      who.names?.set(uid, name);
      return name;
    }))
      .filter(Boolean)
      .join(", ");
  // Titles of other databases follow their own rights: none without a reader.
  if (field.type === "relation") return (await linkedTitles(field, value, locale, who, depth)).join(", ");
  return cellLabel(field, value, { fields, tag: localeTag(locale) });
}
