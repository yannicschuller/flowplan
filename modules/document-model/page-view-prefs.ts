// How a person looks at a page, stored in their account (schema 83, table
// page_view_prefs) and therefore the same on all their devices – unlike the
// folded headings (modules/ui/heading-folds.ts), which stay on the device.
//
// Whether the bar with tags and properties under the title is collapsed
// (#83). NULL (or no row) means the person never chose; then the default of
// modules/document-model/page-properties.ts isBarCollapsed applies.
//
// On a database page (#186, schema 99): whether the properties of its
// records are folded – one choice for all records of the database,
// separately for phones and larger screens (record_properties_phone /
// _desktop; the default: modules/databases/record-properties.ts isRecordFolded). And
// whether "Verwandte Seiten" below a record's properties is folded
// (related_collapsed; one choice for all records of the database; NULL:
// never chosen, folded).
// Looking is not changing: anyone who may open the page may choose, and the
// choice is nobody else's business (no notification, no version, no event).
import { z } from "zod";
import { and, eq, isNull, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { pageViewPrefsTable } from "@/modules/platform/db-schema/page-view-prefs";
import { requirePage } from "@/modules/workspaces/permissions";
import { HttpError } from "@/modules/platform/http-error";
import type { Identity } from "@/modules/shared/types";

const v = pageViewPrefsTable;
const prefsOf = (userId: string, pageId: string) => and(eq(v.user_id, userId), eq(v.page_id, pageId));
const isDatabase = async (pageId: string) =>
  (await orm.select({ ok: sql`1` }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1)).length > 0;
// Nothing chosen any more: no row.
const dropEmptyPrefs = async (userId: string, pageId: string) =>
  await orm
    .delete(v)
    .where(
      and(
        prefsOf(userId, pageId),
        isNull(v.properties_collapsed),
        isNull(v.completed_mine),
        isNull(v.record_properties_phone),
        isNull(v.record_properties_desktop),
        isNull(v.related_collapsed),
        isNull(v.feed_folds),
      ),
    );

// The person's choice for the page's property bar (null: none yet).
export async function propertiesCollapsed(user: Pick<Identity, "id">, pageId: string): Promise<boolean | null> {
  const [row] = await orm.select({ properties_collapsed: v.properties_collapsed }).from(v).where(prefsOf(user.id, pageId)).limit(1);
  return row && row.properties_collapsed !== null ? row.properties_collapsed === 1 : null;
}

const input = z.object({ pageId: z.string().uuid(), collapsed: z.boolean().nullable() });

// The command `page.collapseProperties`: { pageId, collapsed } – null
// forgets the choice (the default applies again).
export async function setPropertiesCollapsed(user: Identity, body: Parameters<typeof input.parse>[0]): Promise<{ collapsed: boolean | null }> {
  const b = input.parse(body);
  const page = await requirePage(user, b.pageId);
  if (b.collapsed === null) {
    await orm.update(v).set({ properties_collapsed: null, updated_at: Date.now() }).where(prefsOf(user.id, page.id));
    await dropEmptyPrefs(user.id, page.id);
  } else
    await orm
      .insert(v)
      .values({ user_id: user.id, page_id: page.id, properties_collapsed: b.collapsed ? 1 : 0, updated_at: Date.now() })
      .onConflictDoUpdate({
        target: [v.user_id, v.page_id],
        set: { properties_collapsed: sql`excluded.properties_collapsed`, updated_at: sql`excluded.updated_at` },
      });
  return { collapsed: b.collapsed };
}

// The person's choices for the records of a database (null: none yet).
export type RecordPropertiesChoice = { phone: boolean | null; desktop: boolean | null };
const bool = (value: number | null | undefined) => (value === null || value === undefined ? null : Number(value) === 1);
export async function recordPropertiesCollapsed(user: Pick<Identity, "id">, databaseId: string): Promise<RecordPropertiesChoice> {
  const [row] = await orm
    .select({ record_properties_phone: v.record_properties_phone, record_properties_desktop: v.record_properties_desktop })
    .from(v)
    .where(prefsOf(user.id, databaseId))
    .limit(1);
  return { phone: bool(row?.record_properties_phone), desktop: bool(row?.record_properties_desktop) };
}

const recordInput = z.object({ pageId: z.string().uuid(), device: z.enum(["phone", "desktop"]), collapsed: z.boolean().nullable() });

// The command `database.collapseRecordProperties`: { pageId (the database),
// device ("phone" | "desktop"), collapsed } – null forgets the choice for
// that kind of device. Like the bar: anyone who may open the database.
export async function setRecordPropertiesCollapsed(user: Identity, body: Parameters<typeof recordInput.parse>[0]): Promise<{ device: "phone" | "desktop"; collapsed: boolean | null }> {
  const b = recordInput.parse(body);
  const page = await requirePage(user, b.pageId);
  if (!(await isDatabase(page.id))) throw new HttpError(400, "Keine Datenbank.");
  const column = b.device === "phone" ? "record_properties_phone" : "record_properties_desktop";
  const value = b.collapsed === null ? null : b.collapsed ? 1 : 0;
  await orm
    .insert(v)
    .values({ user_id: user.id, page_id: page.id, [column]: value, updated_at: Date.now() })
    .onConflictDoUpdate({
      target: [v.user_id, v.page_id],
      set: { [column]: sql`excluded.${sql.identifier(column)}`, updated_at: sql`excluded.updated_at` },
    });
  if (value === null) await dropEmptyPrefs(user.id, page.id);
  return { device: b.device, collapsed: b.collapsed };
}

// "Verwandte Seiten" below the properties of a database's records, folded
// or open: the person's choice for all records of the database (null: none
// yet – then folded, showing only the count).
export async function recordRelatedCollapsed(user: Pick<Identity, "id">, databaseId: string): Promise<boolean | null> {
  const [row] = await orm.select({ related_collapsed: v.related_collapsed }).from(v).where(prefsOf(user.id, databaseId)).limit(1);
  return bool(row?.related_collapsed);
}

const relatedInput = z.object({ pageId: z.string().uuid(), collapsed: z.boolean().nullable() });

// The command `database.collapseRelated`: { pageId (the database),
// collapsed } – null forgets the choice. Like the properties: anyone who
// may open the database.
export async function setRecordRelatedCollapsed(user: Identity, body: Parameters<typeof relatedInput.parse>[0]): Promise<{ collapsed: boolean | null }> {
  const b = relatedInput.parse(body);
  const page = await requirePage(user, b.pageId);
  if (!(await isDatabase(page.id))) throw new HttpError(400, "Keine Datenbank.");
  const value = b.collapsed === null ? null : b.collapsed ? 1 : 0;
  await orm
    .insert(v)
    .values({ user_id: user.id, page_id: page.id, related_collapsed: value, updated_at: Date.now() })
    .onConflictDoUpdate({
      target: [v.user_id, v.page_id],
      set: { related_collapsed: sql`excluded.related_collapsed`, updated_at: sql`excluded.updated_at` },
    });
  if (value === null) await dropEmptyPrefs(user.id, page.id);
  return { collapsed: b.collapsed };
}
