import { z } from "zod";
import { eq, sql } from "drizzle-orm";
import { id, nowText } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { dateRemindersTable } from "@/modules/platform/db-schema/date-reminders";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { rowGrantsTable } from "@/modules/platform/db-schema/row-grants";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { HttpError } from "@/modules/platform/http-error";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { replaceRowDocument } from "@/modules/document-model/row-document";
import { requireRow } from "@/modules/record-access/require-row";
import { maintainRowOrders } from "@/modules/databases/row-order-server";
import { Temporal, validZone } from "@/modules/shared/date-values";
import {
  localDay,
  occurrenceDates,
  occurrenceValue,
  parseRecurrence,
  type Recurrence,
} from "@/modules/shared/recurrence";
import type { CommandRunner } from "@/modules/platform/command-runner";
import type { Field, Identity, Row } from "@/modules/shared/types";

const input = z.object({
  pageId: z.string().uuid(),
  rowId: z.string().uuid(),
  version: z.number().int().positive(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startField: z.string().min(1).max(200),
  endField: z.string().min(1).max(200).optional(),
  // "single": only this occurrence; "following": this and all later ones.
  mode: z.enum(["single", "following"]).default("single"),
  // The zone `date` is a day in (the calendar's); timed occurrences keep
  // their local time there across a clock change.
  timeZone: z.string().max(100).refine(validZone, "Ungültige Zeitzone.").default("UTC"),
});

// "Only this occurrence": the occurrence becomes its own record with the
// series' properties, document, icon and reminders, and the series skips
// that date. "This and following" splits the series at that date instead.
// Both happen in the surrounding command transaction.
export async function detachOccurrence(user: Identity, raw: Parameters<CommandRunner>[1]) {
  const b = input.parse(raw);
  const { row, page } = await requireRow(user, b.pageId, b.rowId, true);
  if (row.version !== b.version)
    throw new HttpError(
      409,
      "Der Eintrag wurde inzwischen geändert. Bitte erneut versuchen.",
    );
  const rule = parseRecurrence(row.recurrence);
  if (!rule) throw new HttpError(400, "Der Eintrag wiederholt sich nicht.");
  const fields: Field[] = JSON.parse(
    (await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, b.pageId)).limit(1))[0]!.fields,
  );
  const hidden = await hiddenFieldsFor(user, page, fields);
  const dateField = (fid?: string) =>
    fid ? fields.find((f) => f.id === fid && f.type === "date" && !hidden.has(f.id)) : undefined;
  const start = dateField(b.startField),
    end = dateField(b.endField);
  if (!start || (b.endField && (!end || end.id === start.id)))
    throw new HttpError(400, "Ungültiges Datumsfeld.");
  const cells: Row["cells"] = JSON.parse(String(row.cells));
  const first = z.string().safeParse(cells[start.id]).data,
    zone = b.timeZone;
  if (
    !first ||
    !occurrenceDates(first, rule, b.date, b.date, 1, zone).includes(b.date)
  )
    throw new HttpError(409, "Diesen Termin gibt es in der Serie nicht.");
  if (b.mode === "single" && (rule.exclude?.length || 0) >= 200)
    throw new HttpError(409, "Diese Serie hat bereits 200 Ausnahmen.");
  const copy: Row["cells"] = { ...cells, [start.id]: occurrenceValue(first, first, b.date, zone) };
  const last = end && z.string().safeParse(cells[end.id]).data;
  if (end && last) copy[end.id] = occurrenceValue(last, first, b.date, zone);
  // Splitting a series: the old one ends the day before, the new record
  // continues the rule (remaining count, later exclusions) from this date.
  let tail = "",
    head: Recurrence | null = null;
  if (b.mode === "following") {
    const plain = { ...rule, exclude: undefined };
    const before = occurrenceDates(
      first,
      plain,
      localDay(first, zone),
      Temporal.PlainDate.from(b.date).subtract({ days: 1 }).toString(),
      100000,
      zone,
    ).length;
    // Occurrences before this date, including the stored first one.
    const done = before + 1;
    const later = rule.exclude?.filter((d) => d > b.date);
    const remaining = rule.count ? rule.count - done : undefined;
    // A month-end series split at a clamped date (28 Feb of a series on
    // the 31st) keeps its day of the month.
    const anchor = rule.day ?? Temporal.PlainDate.from(localDay(first, zone)).day;
    const day =
      (rule.freq === "monthly" || rule.freq === "yearly") &&
      anchor !== Temporal.PlainDate.from(b.date).day
        ? anchor
        : undefined;
    if (remaining === undefined || remaining >= 2)
      tail = JSON.stringify({
        ...rule,
        count: remaining,
        exclude: later?.length ? later : undefined,
        day,
      });
    const earlier = rule.exclude?.filter((d) => d < b.date);
    head =
      done >= 2
        ? {
            ...rule,
            count: rule.count ? done : undefined,
            until: rule.count
              ? undefined
              : Temporal.PlainDate.from(b.date)
                  .subtract({ days: 1 })
                  .toString(),
            exclude: earlier?.length ? earlier : undefined,
          }
        : null;
  }
  const rid = id();
  await orm.insert(rowsTable).values({
    id: rid,
    page_id: b.pageId,
    cells: JSON.stringify(copy),
    position: row.position + 0.5,
    // The occurrence keeps the series' creator (its manager) and record
    // permissions: a grantee who detaches must not become its manager, and
    // a private series must not turn into a record everyone can see (#486).
    created_by: row.created_by ?? null,
    updated_by: user.id,
    icon: row.icon || "",
    cover: row.cover || "",
    recurrence: tail,
    access: row.access || "inherit",
  });
  await orm.insert(rowGrantsTable).select(
    orm
      .select({ row_id: sql<string>`${rid}`.as("row_id"), user_id: rowGrantsTable.user_id, group_id: rowGrantsTable.group_id, role: rowGrantsTable.role })
      .from(rowGrantsTable)
      .where(eq(rowGrantsTable.row_id, row.id)),
  );
  await replaceRowDocument(
    rid,
    String(
      (await orm.select({ html: rowDocumentsTable.html }).from(rowDocumentsTable).where(eq(rowDocumentsTable.row_id, row.id)).limit(1))[0]?.html ||
        row.content ||
        "",
    ),
    user.id,
  );
  // Reminders of the series keep working for the detached occurrence.
  for (const r of await orm
    .select({
      user_id: dateRemindersTable.user_id,
      field_id: dateRemindersTable.field_id,
      offset_minutes: dateRemindersTable.offset_minutes,
      time_zone: dateRemindersTable.time_zone,
    })
    .from(dateRemindersTable)
    .where(eq(dateRemindersTable.row_id, row.id)))
    await orm.insert(dateRemindersTable).values({
      user_id: r.user_id,
      page_id: b.pageId,
      row_id: rid,
      field_id: r.field_id,
      offset_minutes: r.offset_minutes,
      time_zone: r.time_zone,
      observed_value: String(copy[r.field_id] ?? ""),
      armed_at: Date.now(),
    });
  await orm
    .update(rowsTable)
    .set({
      recurrence:
        b.mode === "following"
          ? head
            ? JSON.stringify(head)
            : ""
          : JSON.stringify({
              ...rule,
              exclude: [...(rule.exclude || []), b.date].sort(),
            }),
      version: sql`${rowsTable.version} + 1`,
      updated_by: user.id,
      updated_at: nowText(),
    })
    .where(eq(rowsTable.id, row.id));
  await maintainRowOrders(b.pageId, new Map([[row.id, rid]]));
  return { id: rid };
}
