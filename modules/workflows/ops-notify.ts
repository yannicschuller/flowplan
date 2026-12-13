// One "workflow_ops" notification per member (modules/workflows/notices.ts
// builds the workflow's own messages on it): the sending half of the
// notices, cut out so a sender (the approval node,
// modules/workflows/nodes/logic.ts) need not load the throttling and
// failure-rate half. Inserts one notification per member (never a guest
// of the workspace).
import { and, eq, notExists, sql } from "drizzle-orm";
import { id, one, run } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { membersTable } from "@/modules/platform/db-schema/members";
import { notificationsTable } from "@/modules/platform/db-schema/notifications";
import { usersTable } from "@/modules/platform/db-schema/users";
import { workspaceGuestsTable } from "@/modules/platform/db-schema/workspace-guests";
import { translate } from "@/modules/i18n/i18n";
import { rememberApprovalTarget } from "@/modules/notifications/notification-targets";
import { userLocale } from "@/modules/platform/user-locale";
import type { Page } from "@/modules/shared/types";
import { NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES, notificationFields, type NotificationFields } from "@/modules/platform/notification-fields";

type Text = (tr: (de: string, en: string) => string) => string;

// `approvalId`: the notification asks for that approval – the apps show
// "Approve" / "Reject" on its push (modules/notifications/notification-targets.ts, §11.8).
// `fields`: what the inbox shows instead of the text (modules/platform/notification-fields.ts).
export async function opsNotify(userIds: (string | null | undefined)[], pageId: string, text: Text, rowId: string | null = null, approvalId: string | null = null, fields?: NotificationFields) {
  // raw: a whole-row read of the page (Page), as other modules read it
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
  if (!page) return 0;
  let sent = 0;
  for (const uid of new Set(userIds.filter((u): u is string => !!u))) {
    const m = membersTable;
    const g = workspaceGuestsTable;
    const [member] = await orm
      .select({ one: sql`1` })
      .from(m)
      .innerJoin(usersTable, eq(usersTable.id, m.user_id))
      .where(
        and(
          eq(m.workspace_id, page.workspace_id),
          eq(m.user_id, uid),
          eq(usersTable.disabled, 0),
          notExists(orm.select({ one: sql`1` }).from(g).where(and(eq(g.workspace_id, m.workspace_id), eq(g.user_id, m.user_id)))),
        ),
      )
      .limit(1);
    if (!member) continue;
    const tr = translate(await userLocale(uid));
    const notificationId = id();
    // raw: the column list of the notification fields comes from notifications (NOTIFICATION_FIELDS)
    if (fields)
      await run(
        `INSERT INTO notifications(id,user_id,body,page_id,row_id,kind,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,?,?,${NOTIFICATION_FIELD_VALUES})`,
        notificationId, uid, text(tr).slice(0, 500), page.id, rowId, "workflow_ops", ...notificationFields(fields),
      );
    else await orm.insert(notificationsTable).values({ id: notificationId, user_id: uid, body: text(tr).slice(0, 500), page_id: page.id, row_id: rowId, kind: "workflow_ops" });
    if (approvalId) await rememberApprovalTarget(notificationId, approvalId);
    sent++;
  }
  return sent;
}
