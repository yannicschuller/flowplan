// What the record view shows around a record, in one request
// (GET /api/pages/:id/rows/:rowId/context, modules/databases/record-context.ts
// names the parts): it asks the features that own each part.
import { boardBacklinks } from "@/modules/whiteboards/whiteboard-backlinks";
import type { Identity } from "@/modules/shared/types";
import { recordBacklinks } from "@/modules/databases/relation-backlinks";
import { unlinkedMentions } from "@/modules/documents/page-graph";
import { relatedPages } from "@/modules/documents/related-pages";
import { issueLinkOf } from "@/modules/issues/issue-connections";
import { teamThread } from "@/modules/forms/service-desk";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { requireRow } from "@/modules/record-access/require-row";
import { RECORD_CONTEXT_PARTS, type RecordContext, type RecordContextPart } from "@/modules/databases/record-context";

export async function recordContext(user: Identity, pageId: string, rowId: string): Promise<RecordContext> {
  const parts = {
    backlinks: async () => await recordBacklinks(user, pageId, rowId),
    unlinked: async () => {
      const page = await requirePage(user, pageId);
      await requireUnlocked(user, page);
      await requireRow(user, page.id, rowId);
      return { mentions: await unlinkedMentions(user, page, rowId) };
    },
    related: async () => await relatedPages(user, pageId, rowId),
    issue: async () => await issueLinkOf(user, pageId, rowId),
    ticketThread: async () => await teamThread(user, pageId, rowId),
    whiteboards: async () => ({ boards: await boardBacklinks(user, pageId, rowId) }),
  } satisfies Record<RecordContextPart, () => Promise<RecordContext[RecordContextPart]>>;
  const out: RecordContext = { failed: [] };
  // One after the other: on SQLite they would not run side by side anyway.
  for (const name of RECORD_CONTEXT_PARTS)
    try {
      out[name] = await parts[name]();
    } catch {
      out.failed.push(name);
    }
  return out;
}
