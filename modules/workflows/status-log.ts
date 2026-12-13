import { eq } from "drizzle-orm";
import { id } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { rowStatusLogTable } from "@/modules/platform/db-schema/row-status-log";
import { usersTable } from "@/modules/platform/db-schema/users";
import { doneRule, isDone, type DatabaseSettings } from "@/modules/database-model/database-settings-schema";
import type { Field, Row } from "@/modules/shared/types";

type Cells = Row["cells"];

// When a record became done or open again, for sprint charts, and who did
// it (schema 96, "Nur meine" below a journal day, modules/journal/journal-completed.ts):
// the acting person; for an automation the person who set the rule up;
// null for share links, the Git connection and rules nobody set up. An
// account that no longer exists counts as nobody.
export async function recordStatusChange(pageId: string, rowId: string, fields: Field[], settings: DatabaseSettings, before: Cells, after: Cells, userId: string | null = null) {
  const rule = doneRule(fields, settings);
  if (!rule) return;
  const was = isDone(rule, before),
    now = isDone(rule, after);
  if (was === now) return;
  const by = userId && (await orm.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, userId)).limit(1)).length ? userId : null;
  await orm.insert(rowStatusLogTable).values({ id: id(), page_id: pageId, row_id: rowId, done: now ? 1 : 0, at: Date.now(), user_id: by });
}
