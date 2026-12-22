import { roleWithGrants, type RowGrant } from "@/modules/record-access/row-access";
import type { Identity, Page } from "@/modules/shared/types";
import type { rowsTable } from "@/modules/platform/db-schema/rows";
import type { commentsTable } from "@/modules/platform/db-schema/comments";
import type { sharedCommentsTable } from "@/modules/platform/db-schema/shared-comments";
import type { commentReactionsTable } from "@/modules/platform/db-schema/comment-reactions";
import type { TrashedSubPages } from "./record-pages";
import type { TrashedEntries } from "./record-entries-trash";
import type { TrashedActivity } from "./row-activity";

export type Payload = {
  row: typeof rowsTable.$inferSelect;
  document: { state: string; html: string; generation: string } | null;
  comments: (typeof commentsTable.$inferSelect)[];
  grants?: RowGrant[];
  // Removed with the record by the foreign keys; kept so a restore is
  // lossless (entries trashed before have none).
  snapshots?: { id: string; state: string; html: string; created_by: string | null; created_at: string; kind: string }[];
  // `token`: the link it was written through; missing in records trashed before it was kept.
  sharedComments?: (Pick<typeof sharedCommentsTable.$inferSelect, "id" | "name" | "body" | "resolved" | "created_at"> & { token?: string | null })[];
  reactions?: (typeof commentReactionsTable.$inferSelect)[];
  // Its sub-pages, moved to the trash with it (#231, modules/databases/record-pages.ts).
  subPages?: TrashedSubPages;
  // Its activity (#1091, modules/databases/row-activity.ts); none before schema 201.
  activity?: TrashedActivity;
  // Its calls, meetings, notes and attached mails (#1440).
  entries?: TrashedEntries;
};
export const trashedRole = async (user: Identity, page: Page, payload: Payload) =>
  await roleWithGrants(
    user,
    page,
    {
      id: String(payload.row.id),
      access: String(payload.row.access || "inherit"),
      created_by: payload.row.created_by ?? null,
    },
    payload.grants || [],
  );
