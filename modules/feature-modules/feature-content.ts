// What exists of each building block (#836, modules/feature-modules/feature-blocks.ts), for the
// warning before switching one off: "Du hast 3 Stapel – trotzdem
// ausblenden?" (Settings → Funktionen), "Dieser Arbeitsbereich hat 12
// Whiteboards …" (workspace) and the same for the instance. Only counts –
// no titles, no names. Command features.counts:
//
//   scope "me"         what the person made, in every workspace
//   scope "workspace"  what exists in one workspace (its owners)
//   scope "instance"   everything (administrators)
//
// Blocks without anything countable (draw.io diagrams live inside
// documents, the AI makes nothing of its own) are left out; the warning
// then just does not show. Pages in the trash do not count.
import { z } from "zod";
import { and, count, eq, inArray, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { orm } from "@/modules/platform/orm";
import { caldavAccessesTable } from "@/modules/platform/db-schema/caldav-accesses";
import { calendarFeedsTable } from "@/modules/platform/db-schema/calendar-feeds";
import { calendarSyncMappingsTable } from "@/modules/platform/db-schema/calendar-sync-mappings";
import { chatChannelsTable } from "@/modules/platform/db-schema/chat-channels";
import { chatMessagesTable } from "@/modules/platform/db-schema/chat-messages";
import { collectLinksTable } from "@/modules/platform/db-schema/collect-links";
import { commentsTable } from "@/modules/platform/db-schema/comments";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { fileInkTable } from "@/modules/platform/db-schema/file-ink";
import { filesTable } from "@/modules/platform/db-schema/files";
import { inlineThreadsTable } from "@/modules/platform/db-schema/inline-threads";
import { meetingsTable } from "@/modules/platform/db-schema/meetings";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { pluginsTable } from "@/modules/platform/db-schema/plugins";
import { recordSharesTable } from "@/modules/platform/db-schema/record-shares";
import { shareLinksTable } from "@/modules/platform/db-schema/share-links";
import { timeEntriesTable } from "@/modules/platform/db-schema/time-entries";
import { HttpError } from "@/modules/platform/http-error";
import { requireAdmin, requireMember } from "@/modules/workspaces/permissions";
import { FEATURE_MODULES, PAGE_KIND_MODULE, VIEW_MODULE, type FeatureModule } from "@/modules/instance/feature-modules";
import type { Identity } from "@/modules/shared/types";

export const featureCountsInput = z.object({ scope: z.enum(["me", "workspace", "instance"]), workspaceId: z.uuid().optional() });
export type FeatureCounts = Partial<Record<FeatureModule, number>>;

// A filter on pages for the scope (undefined: every page).
type Scope = { kind: "me"; userId: string } | { kind: "workspace"; workspaceId: string } | { kind: "instance" };
const pageFilter = (s: Scope): SQL | undefined =>
  s.kind === "me"
    ? sql`coalesce(${pagesTable.owner_id}, ${pagesTable.created_by}) = ${s.userId}`
    : s.kind === "workspace"
      ? eq(pagesTable.workspace_id, s.workspaceId)
      : undefined;
// The same for rows that name their author in `author`; the workspace is
// the page's unless `workspace` names another column.
const authored = (s: Scope, author: PgColumn, workspace: PgColumn = pagesTable.workspace_id): SQL | undefined =>
  s.kind === "me" ? eq(author, s.userId) : s.kind === "workspace" ? eq(workspace, s.workspaceId) : undefined;
const total = async (rows: PromiseLike<{ n: number }[]>) => Number((await rows)[0]?.n || 0);
const onPage = (column: PgColumn) => eq(pagesTable.id, column);

const pageModules: Partial<Record<string, FeatureModule>> = PAGE_KIND_MODULE;
const viewModules: Partial<Record<string, FeatureModule>> = VIEW_MODULE;
export async function countFeatureContent(s: Scope): Promise<FeatureCounts> {
  const out: FeatureCounts = {};
  const where = pageFilter(s);
  const live = isNull(pagesTable.deleted_at);
  // Pages of a kind (journal days are pages of their journal, not counted).
  const kinds = await orm
    .select({ kind: pagesTable.kind, n: count() })
    .from(pagesTable)
    .where(and(live, isNull(pagesTable.journal_date), where))
    .groupBy(pagesTable.kind);
  for (const k of kinds) {
    const module = k.kind === null ? undefined : pageModules[k.kind];
    if (module) out[module] = (out[module] || 0) + Number(k.n);
  }
  // Databases with a view of a block's type, once per database and block.
  const dbs = await orm
    .select({ views: databasesTable.views })
    .from(databasesTable)
    .innerJoin(pagesTable, onPage(databasesTable.page_id))
    .where(and(live, where));
  for (const d of dbs) {
    let types: string[] = [];
    try {
      const views: unknown = JSON.parse(d.views);
      if (!Array.isArray(views)) continue;
      types = views.map((v) => v.type);
    } catch {}
    for (const module of new Set(types.map((t) => viewModules[t]).filter((m) => m !== undefined))) out[module] = (out[module] || 0) + 1;
  }
  const n = { n: count() };
  out.comments =
    (await total(orm.select(n).from(commentsTable).innerJoin(pagesTable, onPage(commentsTable.page_id)).where(and(live, authored(s, commentsTable.author_id))))) +
    (await total(orm.select(n).from(inlineThreadsTable).innerJoin(pagesTable, onPage(inlineThreadsTable.page_id)).where(and(live, authored(s, inlineThreadsTable.author_id)))));
  out.meetings = await total(orm.select(n).from(meetingsTable).innerJoin(pagesTable, onPage(meetingsTable.page_id)).where(authored(s, meetingsTable.created_by)));
  out.pdf = await total(
    orm
      .select(n)
      .from(fileInkTable)
      .innerJoin(filesTable, eq(filesTable.id, fileInkTable.file_id))
      .innerJoin(pagesTable, onPage(filesTable.page_id))
      .where(and(isNull(filesTable.deleted_at), authored(s, fileInkTable.updated_by))),
  );
  out.calendar =
    (await total(orm.select(n).from(calendarFeedsTable).innerJoin(pagesTable, onPage(calendarFeedsTable.page_id)).where(authored(s, calendarFeedsTable.user_id)))) +
    (await total(orm.select(n).from(caldavAccessesTable).innerJoin(pagesTable, onPage(caldavAccessesTable.page_id)).where(authored(s, caldavAccessesTable.user_id)))) +
    (await total(
      orm.select(n).from(calendarSyncMappingsTable).innerJoin(pagesTable, onPage(calendarSyncMappingsTable.page_id)).where(authored(s, calendarSyncMappingsTable.user_id)),
    ));
  out.timetracking = await total(orm.select(n).from(timeEntriesTable).innerJoin(pagesTable, onPage(timeEntriesTable.page_id)).where(authored(s, timeEntriesTable.user_id)));
  out.publishing =
    (await total(orm.select(n).from(shareLinksTable).innerJoin(pagesTable, onPage(shareLinksTable.root_id)).where(authored(s, shareLinksTable.created_by)))) +
    (await total(orm.select(n).from(collectLinksTable).innerJoin(pagesTable, onPage(collectLinksTable.page_id)).where(authored(s, collectLinksTable.created_by)))) +
    (await total(
      orm
        .select(n)
        .from(recordSharesTable)
        .innerJoin(pagesTable, onPage(recordSharesTable.page_id))
        .where(and(inArray(recordSharesTable.kind, ["link", "publication"]), authored(s, recordSharesTable.created_by))),
    )) +
    (await total(orm.select(n).from(pagesTable).where(and(isNotNull(pagesTable.public_token), live, where))));
  // Chat messages (#951): the channels' workspace stands in for the page's.
  out.chat = await total(
    orm
      .select(n)
      .from(chatMessagesTable)
      .innerJoin(chatChannelsTable, eq(chatChannelsTable.id, chatMessagesTable.channel_id))
      .where(and(isNull(chatMessagesTable.deleted_at), authored(s, chatMessagesTable.author_id, chatChannelsTable.workspace_id))),
  );
  // A Flowlet nobody but its author sees yet (#1318) only counts for them.
  const published = s.kind === "me" ? undefined : or(ne(pluginsTable.kind, "bundle"), isNotNull(pluginsTable.active_version));
  out.marketplace = await total(orm.select(n).from(pluginsTable).where(and(authored(s, pluginsTable.created_by, pluginsTable.workspace_id), published)));
  return Object.fromEntries(FEATURE_MODULES.filter((m) => out[m] !== undefined).map((m) => [m, out[m]!]));
}

export async function featureContentCounts(user: Identity, input: Parameters<typeof featureCountsInput.parse>[0]): Promise<{ counts: FeatureCounts }> {
  const b = featureCountsInput.parse(input);
  if (b.scope === "instance") {
    // Like admin.*: never with an API token.
    if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht erlaubt.");
    requireAdmin(user);
    return { counts: await countFeatureContent({ kind: "instance" }) };
  }
  if (b.scope === "workspace") {
    if (!b.workspaceId) throw new HttpError(400, "Arbeitsbereich fehlt.");
    await requireMember(user, b.workspaceId, "owner");
    return { counts: await countFeatureContent({ kind: "workspace", workspaceId: b.workspaceId }) };
  }
  return { counts: await countFeatureContent({ kind: "me", userId: user.id }) };
}
