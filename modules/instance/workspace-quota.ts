// The storage quota of a workspace: how much it holds, the default for
// workspaces without their own figure, and the refusal before a write that
// would pass it. Cut verbatim out of modules/admin/instance-ops.ts, whose
// metrics keep reading the same figures from here; the writers that only
// need the quota (uploads, imports, copies) no longer load the metrics.
import { and, eq, isNull, sql } from "drizzle-orm";
import { lockFor } from "@/modules/platform/db";
import { orm, prepared } from "@/modules/platform/orm";
import { chatChannelsTable } from "@/modules/platform/db-schema/chat-channels";
import { fileVersionsTable } from "@/modules/platform/db-schema/file-versions";
import { filesTable } from "@/modules/platform/db-schema/files";
import { notebookStickersTable } from "@/modules/platform/db-schema/notebook-stickers";
import { notebookTemplatesTable } from "@/modules/platform/db-schema/notebook-templates";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { templateFilesTable } from "@/modules/platform/db-schema/template-files";
import { templatesTable } from "@/modules/platform/db-schema/templates";
import { workspaceFontsTable } from "@/modules/platform/db-schema/workspace-fonts";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { HttpError } from "@/modules/platform/http-error";
import { instanceSettings } from "@/modules/instance/instance-settings";

// Storage quota in MB: per-workspace override or FLOWPLAN_WORKSPACE_QUOTA_MB;
// 0 or unset means unlimited.
export async function defaultQuotaMb() {
  const stored = (await instanceSettings()).defaultQuotaMb;
  if (stored !== null) return stored;
  const value = Number(process.env.FLOWPLAN_WORKSPACE_QUOTA_MB || 0);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}
// The one figure `n` a query reads (null without rows), as a number.
export const figure = async (query: PromiseLike<{ n: unknown }[]>) => Number((await query)[0]?.n || 0);
// Prepared once: every copy (each page of a duplicated selection, #675)
// reads the quota and these sums before and after, and building their SQL
// each time cost more than running it.
const workspaceFigures = prepared(() => {
  const f = filesTable,
    fv = fileVersionsTable,
    p = pagesTable,
    tf = templateFilesTable,
    t = templatesTable,
    ns = notebookStickersTable,
    nt = notebookTemplatesTable,
    wf = workspaceFontsTable,
    c = chatChannelsTable,
    workspaceId = sql.placeholder("workspaceId");
  return [
    orm.select({ n: sql`sum(${f.size})` }).from(f).innerJoin(p, eq(p.id, f.page_id)).where(eq(p.workspace_id, workspaceId)),
    // Their earlier versions (#1659, modules/file-versions/file-versions.ts).
    orm
      .select({ n: sql`sum(${fv.size})` })
      .from(fv)
      .innerJoin(f, eq(f.id, fv.file_id))
      .innerJoin(p, eq(p.id, f.page_id))
      .where(eq(p.workspace_id, workspaceId)),
    orm.select({ n: sql`sum(length(${tf.data}))` }).from(tf).innerJoin(t, eq(t.id, tf.template_id)).where(eq(t.workspace_id, workspaceId)),
    // Notebook stickers and paper templates (modules/notebooks/notebook-library.ts).
    orm.select({ n: sql`sum(coalesce(length(${ns.data}),0))` }).from(ns).where(eq(ns.workspace_id, workspaceId)),
    orm.select({ n: sql`sum(length(${nt.data}))` }).from(nt).where(eq(nt.workspace_id, workspaceId)),
    // Faces uploaded for the workspace's look (modules/appearance/workspace-fonts.ts).
    orm.select({ n: sql`sum(length(${wf.data}))` }).from(wf).where(eq(wf.workspace_id, workspaceId)),
    // Files uploaded into chat conversations (#951, modules/chat/chat-files.ts).
    orm
      .select({ n: sql`sum(${f.size})` })
      .from(f)
      .innerJoin(c, eq(c.id, f.chat_channel_id))
      .where(and(isNull(f.page_id), eq(c.workspace_id, workspaceId))),
    // Office files being edited: what is not in them yet (modules/office/office-live.ts).
    orm
      .select({ n: sql`sum(office_updates.size)` })
      .from(sql`office_updates`)
      .innerJoin(f, eq(f.id, sql`office_updates.file_id`))
      .innerJoin(p, eq(p.id, f.page_id))
      .where(eq(p.workspace_id, workspaceId)),
    orm
      .select({ n: sql`sum(office_rooms.state_size)` })
      .from(sql`office_rooms`)
      .innerJoin(f, eq(f.id, sql`office_rooms.file_id`))
      .innerJoin(p, eq(p.id, f.page_id))
      .where(eq(p.workspace_id, workspaceId)),
  ].map((query, i) => query.prepare(`workspace_bytes_${i}`));
});
export async function workspaceBytes(workspaceId: string) {
  let bytes = 0;
  for (const query of workspaceFigures()) bytes += await figure(query.execute({ workspaceId }));
  return bytes;
}
const ownQuota = prepared(() =>
  orm
    .select({ quota_mb: workspacesTable.quota_mb })
    .from(workspacesTable)
    .where(eq(workspacesTable.id, sql.placeholder("workspaceId")))
    .limit(1)
    .prepare("workspace_quota"),
);
export async function workspaceQuotaMb(workspaceId: string) {
  const own = (await ownQuota().execute({ workspaceId }))[0]?.quota_mb;
  return own ?? await defaultQuotaMb();
}
// Throws before a write that would exceed the workspace quota.
// Inside a transaction, writes into one workspace with a quota take turns
// until the commit (PostgreSQL, several instances): two uploads cannot
// both pass the check against the same "used". Outside one, the check
// stands alone (as before; at most the concurrent uploads overshoot).
export async function enforceQuota(workspaceId: string, addBytes: number) {
  const quota = await workspaceQuotaMb(workspaceId);
  if (!quota) return;
  await lockFor(`quota:${workspaceId}`);
  const used = await workspaceBytes(workspaceId);
  if (used + addBytes > quota * 1024 * 1024)
    throw new HttpError(
      413,
      `Speicherkontingent des Arbeitsbereichs erschöpft (${formatMb(used)} von ${quota} MB belegt).`,
    );
}
// For copies and imports: call before writing, run the returned check after
// writing. Only growth beyond the quota is refused, inside the transaction.
export async function quotaCheckpoint(workspaceId: string) {
  if (await workspaceQuotaMb(workspaceId)) await lockFor(`quota:${workspaceId}`);
  const before = await workspaceBytes(workspaceId);
  return async () => {
    const quota = await workspaceQuotaMb(workspaceId);
    if (!quota) return;
    const after = await workspaceBytes(workspaceId);
    if (after > before && after > quota * 1024 * 1024)
      throw new HttpError(
        413,
        `Speicherkontingent des Arbeitsbereichs reicht nicht (${formatMb(before)} von ${quota} MB belegt, benötigt zusätzlich ${formatMb(after - before)}).`,
      );
  };
}
// German, as the message: modules/i18n/i18n-errors.ts writes the numbers again in the
// reader's notation (#769).
const formatMb = (bytes: number) =>
  `${(bytes / 1024 / 1024).toLocaleString("de-DE", { maximumFractionDigits: 1 })} MB`;
