// The choice and the status of the scheduled Markdown export (the run itself,
// and the pages an administrator may choose, are in
// modules/import-export/scheduled-markdown-export-run.ts, which needs the
// export and Git code of import-export and the page locks above this module).
// A readable copy of chosen pages and databases outside Flowplan: with the
// daily backup (and "Back up now"), each chosen page becomes a Markdown ZIP
// with its sub-pages (modules/import-export/markdown-export.ts), as the administrator who set
// it up may read it. With S3 into <prefix>/exports/ in the bucket, without
// into exports/ in the data folder; as many copies are kept as backups.
// Paths inside the ZIP carry ids, so unpacked into a Git working copy the
// diff between two runs stays clean. With FLOWPLAN_ENCRYPTION_KEY the ZIPs
// are encrypted (….zip.enc); the copy pushed to Git is not.
import { errorMessage } from "@/modules/platform/error-message";
import { z } from "zod";
import { and, eq, isNull, sql } from "drizzle-orm";
import { orm } from "@/modules/platform/orm";
import { instanceStateTable } from "@/modules/platform/db-schema/instance-state";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { usersTable } from "@/modules/platform/db-schema/users";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import { gitConfig, type GitRun } from "@/modules/instance/git-export-config";
import type { Identity } from "@/modules/shared/types";
import { filterAsync, mapAsync } from "@/modules/shared/each-async";

export type Config = { userId: string; pageIds: string[] };
export type ExportRun = { pageId: string; name: string; at: number; bytes: number; error: string | null };

export async function state<T>(key: string): Promise<T | null> {
  const [row] = await orm.select({ value: instanceStateTable.value }).from(instanceStateTable).where(eq(instanceStateTable.key, key)).limit(1);
  return row ? JSON.parse(row.value) : null;
}
export async function store(key: string, value: Config | ExportRun[] | GitRun) {
  await orm
    .insert(instanceStateTable)
    .values({ key, value: JSON.stringify(value) })
    .onConflictDoUpdate({ target: instanceStateTable.key, set: { value: sql`excluded.value` } });
}

// The administrator who saves the choice is the one the export reads as.
const pageSelection = z.array(z.uuid()).max(50);
export async function setMarkdownExport(admin: Identity, input: Parameters<typeof pageSelection.parse>[0]) {
  if (!admin.isAdmin) throw new HttpError(403, "Administrator-Gruppe erforderlich.");
  if (admin.apiScope) throw new HttpError(403, "Mit einem API-Token nicht möglich.");
  // Pages that were deleted since the choice was made drop out silently
  // (a page restored later has to be chosen again); the rest still has to
  // be readable by the administrator.
  const pageIds = await filterAsync([...new Set(pageSelection.parse(input))], async (pageId) =>
    (await orm.select({ id: pagesTable.id }).from(pagesTable).where(and(eq(pagesTable.id, pageId), isNull(pagesTable.deleted_at))).limit(1)).length > 0,
  );
  for (const pageId of pageIds) await requirePage(admin, pageId);
  if (pageIds.length) await store("markdownExport", { userId: admin.id, pageIds } satisfies Config);
  else await orm.delete(instanceStateTable).where(eq(instanceStateTable.key, "markdownExport"));
  return await markdownExportStatus();
}

export async function markdownExportStatus() {
  const config = await state<Config>("markdownExport");
  const owner = config ? (await orm.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, config.userId)).limit(1))[0] : null;
  const titles = new Map(
    await mapAsync((config?.pageIds || []), async (pid) => [pid, (await orm.select({ title: pagesTable.title }).from(pagesTable).where(and(eq(pagesTable.id, pid), isNull(pagesTable.deleted_at))).limit(1))[0]?.title ?? null]),
  );
  return {
    pages: (config?.pageIds || []).map((pid) => ({ id: pid, title: titles.get(pid) })),
    owner: owner?.name || null,
    runs: await state<ExportRun[]>("markdownExportRuns") || [],
    git: await gitStatus(),
  };
}

async function gitStatus() {
  let config: Awaited<ReturnType<typeof gitConfig>> = null;
  let problem = "";
  try {
    config = gitConfig();
  } catch (error) {
    problem = errorMessage(error) || "Unknown error";
  }
  return {
    configured: !!config,
    url: config?.url || null,
    branch: config?.branch || null,
    importChanges: !!config?.importChanges,
    problem: problem || (config && !config.token ? "EXPORT_GIT_TOKEN fehlt." : null),
    last: await state<GitRun>("gitExportRun"),
  };
}
export async function lastMarkdownExport() {
  return (await state<ExportRun[]>("markdownExportRuns"))?.[0]?.at ?? null;
}
