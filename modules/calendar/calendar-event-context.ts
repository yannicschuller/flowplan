// The event text of a view (#844, modules/database-model/calendar-event-text.ts) for one
// reader: only properties they may read, people by name, related records
// by title (only those they may see), computed properties computed. Null
// when the view adds nothing, so events stay byte for byte as before.
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { usersTable } from "@/modules/platform/db-schema/users";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { relatedData } from "@/modules/database-model/related-data";
import { computedCells } from "@/modules/database-model/database";
import { databaseSettings } from "@/modules/databases/database-settings-store";
import { ct } from "@/modules/platform/content-locale";
import { cellText } from "@/modules/shared/cell-text";
import type { CellLabelContext } from "@/modules/database-model/cell-label";
import {
  MAX_TEXT,
  cut,
  descriptionLines,
  documentText,
  eventTextActive,
  eventTextFields,
  eventTextSchema,
  eventTitle,
  eventValues,
  linkDescription,
  stripEventTitle,
  syncDescription,
  titleAffix,
  type TitleAffix,
} from "@/modules/database-model/calendar-event-text";
import type { Field, Identity, Page, Row, View } from "@/modules/shared/types";

const COMPUTED = new Set<Field["type"]>(["formula", "rollup", "created_at", "updated_at", "created_by", "updated_by", "id", "progress", "time", "sla", "last_contact", "next_step"]);
const PEOPLE = new Set<Field["type"]>(["person", "created_by", "updated_by"]);

export type EventDecor = {
  affix(row: Row): TitleAffix;
  lines(row: Row): string[];
  // The event's title from the record's title.
  title(row: Row, base: string): string;
  // A title from the calendar back to the record's title.
  stripTitle(row: Row, incoming: string): string;
  // Subscription and CalDAV: lines, the record's text if chosen, the link.
  description(row: Row, link: string): string;
  // Two-way sync: lines and the record's whole text (it goes only to the calendar, #979).
  syncDescription(row: Row, text: string): string;
  // Changes whenever the generated title or description does (CalDAV ETag).
  fingerprint(row: Row): string;
};

export async function eventDecor(user: Identity, page: Page, fields: Field[], view: View, zone: string): Promise<EventDecor | null> {
  const parsed = eventTextSchema.safeParse(view.eventText);
  if (!parsed.success || !eventTextActive(parsed.data)) return null;
  const config = parsed.data;
  const readable = new Set((await visibleFields(user, page, fields)).map((f) => f.id));
  const chosen = eventTextFields(config, fields, readable);
  const used = [...chosen.title, ...chosen.description];
  const ctx: CellLabelContext = { fields, zone, t: ct };
  let related: Record<string, Row[]> = {},
    schemas: Record<string, Field[]> = {};
  if (used.some((f) => f.type === "relation" || f.type === "rollup" || f.type === "formula")) {
    ({ related, relatedSchemas: schemas } = await relatedData(user, page));
    ctx.schemas = schemas;
    ctx.related = Object.fromEntries(
      Object.entries(related).map(([pid, rows]) => {
        const key = schemas[pid]?.[0]?.id || "title";
        return [pid, rows.map((r) => ({ id: r.id, cells: { title: cellText(r.cells[key]) } }))];
      }),
    );
  }
  if (used.some((f) => PEOPLE.has(f.type)))
    ctx.members = await orm
      .select({ id: usersTable.id, name: usersTable.name })
      .from(membersTable)
      .innerJoin(usersTable, eq(usersTable.id, membersTable.user_id))
      .where(eq(membersTable.workspace_id, page.workspace_id));
  if (used.some((f) => f.type === "sprint")) ctx.sprints = (await databaseSettings(page.id)).sprints || [];
  const computes = used.some((f) => COMPUTED.has(f.type));
  const cellsOf = new WeakMap<Row, Row["cells"]>();
  const cells = (row: Row) => {
    let c = cellsOf.get(row);
    if (!c) {
      c = computes ? computedCells(row, fields, related, schemas) : row.cells;
      cellsOf.set(row, c);
    }
    return c;
  };
  const values = (row: Row) => (field: Field) => eventValues(field, cells(row)[field.id], ctx);
  const affix = (row: Row) => titleAffix(config.style, chosen.title.flatMap(values(row)));
  const lines = (row: Row) => descriptionLines(chosen.description, values(row));
  const text = (row: Row) => (config.text ? cut(documentText(row.content), MAX_TEXT) : "");
  return {
    affix,
    lines,
    title: (row, base) => eventTitle(base, affix(row)),
    stripTitle: (row, incoming) => stripEventTitle(incoming, affix(row)),
    description: (row, link) => linkDescription(lines(row), text(row), link),
    syncDescription: (row, whole) => syncDescription(lines(row), whole),
    fingerprint: (row) =>
      createHash("sha256")
        .update(JSON.stringify([affix(row), lines(row), text(row)]))
        .digest("hex")
        .slice(0, 8),
  };
}
