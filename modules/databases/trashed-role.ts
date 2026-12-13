import { roleWithGrants, type RowGrant } from "@/modules/record-access/row-access";
import type { Identity, Page } from "@/modules/shared/types";
import type { TrashedSubPages } from "./record-pages";

export type Payload = {
  row: Record<string, unknown>;
  document: { state: string; html: string; generation: string } | null;
  comments: Record<string, unknown>[];
  grants?: RowGrant[];
  // Removed with the record by the foreign keys; kept so a restore is
  // lossless (entries trashed before have none).
  snapshots?: { id: string; state: string; html: string; created_by: string | null; created_at: string; kind: string }[];
  sharedComments?: Record<string, unknown>[];
  reactions?: Record<string, unknown>[];
  // Its sub-pages, moved to the trash with it (#231, modules/databases/record-pages.ts).
  subPages?: TrashedSubPages;
};
export const trashedRole = async (user: Identity, page: Page, payload: Payload) =>
  await roleWithGrants(
    user,
    page,
    {
      id: String(payload.row.id),
      access: String(payload.row.access || "inherit"),
      created_by: (payload.row.created_by as string | null) ?? null,
    },
    payload.grants || [],
  );
