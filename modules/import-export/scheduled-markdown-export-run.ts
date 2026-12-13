// The run of the scheduled Markdown export (choice and status:
// modules/admin/scheduled-markdown-export.ts, which the daily backup of admin
// reads): each chosen page becomes a Markdown ZIP with its sub-pages
// (modules/import-export/markdown-export.ts), as the administrator who set it
// up may read it, into <prefix>/exports/ in the S3 bucket or exports/ in the
// data folder; the copy pushed to Git is not encrypted. Cut verbatim out of
// modules/admin/scheduled-markdown-export.ts: it used the export, the Git
// work and the page locks of the features above admin.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { eq } from "drizzle-orm";
import { all, one } from "@/modules/platform/db";
import { errorText } from "@/modules/platform/error-message";
import { orm } from "@/modules/platform/orm";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { pageRole } from "@/modules/workspaces/permissions";
import { lockedPageIds } from "@/modules/page-locks/page-locks";
import { exportFolder, exportMarkdown } from "./markdown-export";
import { instanceSettings } from "@/modules/instance/instance-settings";
import { bucketFetch, storageConfig } from "@/modules/platform/storage";
import { withContentLocale } from "@/modules/platform/content-locale";
import { retryWhenBusy } from "@/modules/platform/worker-pool";
import { fixedLanguage, userLocale } from "@/modules/platform/user-locale";
import { gitConfig, type GitRun } from "@/modules/instance/git-export-config";
import { syncGit } from "./git-export";
import { encryptionEnabled, seal } from "@/modules/platform/encryption";
import type { Identity, Page, User } from "@/modules/shared/types";
import { filterAsync } from "@/modules/shared/each-async";
import { state, store, type Config, type ExportRun } from "@/modules/admin/scheduled-markdown-export";

const dataDir = () => resolve(/*turbopackIgnore: true*/ process.env.FLOWPLAN_DATA_DIR || "./data");

// Pages the administrator may choose: everything they may read.
export async function exportablePages(admin: Identity) {
  const workspaces = await orm.select({ id: workspacesTable.id, name: workspacesTable.name }).from(workspacesTable);
  const result: { id: string; title: string; kind: string; workspace: string; parent: string }[] = [];
  for (const workspace of workspaces) {
    const locked = await lockedPageIds(admin, workspace.id);
    // Whole page rows go to pageRole: raw, so no column is left out.
    const pages = await filterAsync(await all<Page>(
      "SELECT * FROM pages WHERE workspace_id=? AND deleted_at IS NULL AND synced=0 AND journal_date IS NULL ORDER BY position",
      workspace.id,
    ), async (page) => !locked.has(page.id) && await pageRole(admin, page));
    const titles = new Map(pages.map((p) => [p.id, p.title]));
    for (const page of pages)
      if (["document", "database", "journal"].includes(page.kind))
        result.push({ id: page.id, title: page.title, kind: page.kind, workspace: workspace.name, parent: page.parent_id ? titles.get(page.parent_id) || "" : "" });
    if (result.length > 2000) break;
  }
  return result;
}

// The stored administrator as they would be signed in, without SSO groups:
// reading pages depends on memberships and grants, not on groups.
async function exporter(userId: string): Promise<Identity | null> {
  // The whole user row becomes an Identity: raw, so no column is left out.
  const user = await one<User>("SELECT * FROM users WHERE id=? AND disabled=0", userId);
  return user ? { ...user, groups: [], isAdmin: false } : null;
}

async function listBucket(prefix: string) {
  const response = await bucketFetch(`?list-type=2&prefix=${encodeURIComponent(prefix)}`, { method: "GET" });
  if (!response.ok) throw new Error(`Liste der Exporte: HTTP ${response.status}`);
  return [...(await response.text()).matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]);
}
const zipName = (name: string) => name.endsWith(".zip") || name.endsWith(".zip.enc");

// `busy`: how a full worker queue is waited out (modules/platform/worker-pool.ts
// retryWhenBusy); "Run now" of the administration does not wait.
export async function runMarkdownExports(now = Date.now(), busy: { attempts?: number; delayMs?: number } = {}): Promise<ExportRun[]> {
  const config = await state<Config>("markdownExport");
  if (!config?.pageIds.length) return [];
  const keep = Math.max(1, (await instanceSettings()).backupKeep ?? 7);
  const user = await exporter(config.userId);
  // README, labels, comment and version files in the language of the
  // administrator who set the export up (German if never known).
  const locale = await fixedLanguage(config.userId) ?? await userLocale(config.userId);
  const stamp = new Date(now).toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const storage = storageConfig();
  const runs: ExportRun[] = [];
  const done: { pageId: string; folder: string; bytes: Buffer }[] = [];
  for (const pageId of config.pageIds) {
    const title = (await orm.select({ title: pagesTable.title }).from(pagesTable).where(eq(pagesTable.id, pageId)).limit(1))[0]?.title || pageId;
    // Stable per page (the id), readable (the title), sortable (the date).
    const base = exportFolder({ id: pageId, title });
    let name = `${base}-${stamp}.zip`;
    try {
      if (!user) throw new Error("Das Konto, das den Export eingerichtet hat, gibt es nicht mehr oder es ist deaktiviert.");
      const encrypted = encryptionEnabled();
      if (encrypted) name += ".enc";
      // Work of the instance: no owner in the worker queue (modules/platform/worker-pool.ts,
      // #504), and tried again when the queue is full.
      const { bytes } = await retryWhenBusy(() => withContentLocale(locale, () => exportMarkdown(user, { pageId, format: "zip", includeSubpages: true, history: true })), busy);
      const stored = seal(bytes);
      if (storage) {
        const response = await bucketFetch(`exports/${name}`, {
          method: "PUT",
          body: new Uint8Array(stored),
          headers: { "Content-Type": encrypted ? "application/octet-stream" : "application/zip" },
        });
        if (!response.ok) throw new Error(`Hochladen: HTTP ${response.status}`);
        const prefix = storage.prefix ? `${storage.prefix}/` : "";
        const keys = (await listBucket(`${prefix}exports/${base}-`)).filter(zipName).sort();
        for (const key of keys.slice(0, Math.max(0, keys.length - keep))) await bucketFetch(key.slice(prefix.length), { method: "DELETE" });
      } else {
        const folder = resolve(dataDir(), "exports");
        mkdirSync(folder, { recursive: true });
        writeFileSync(resolve(folder, name), stored);
        const files = readdirSync(folder)
          .filter((f) => f.startsWith(`${base}-`) && zipName(f))
          .sort();
        for (const file of files.slice(0, Math.max(0, files.length - keep))) rmSync(resolve(folder, file));
      }
      runs.push({ pageId, name, at: now, bytes: stored.length, error: null });
      done.push({ pageId, folder: base, bytes });
    } catch (error) {
      runs.push({ pageId, name, at: now, bytes: 0, error: errorText(error).slice(0, 300) });
    }
  }
  await store("markdownExportRuns", runs);
  // Into the Git repository, when one is configured (modules/import-export/git-export.ts).
  let config_: Awaited<ReturnType<typeof gitConfig>> = null;
  try {
    config_ = gitConfig();
  } catch (error) {
    await store("gitExportRun", { at: now, commit: null, pushed: false, imported: 0, error: errorText(error) } satisfies GitRun);
  }
  if (config_ && user && done.length) await store("gitExportRun", await syncGit(user, done, await state<GitRun>("gitExportRun")));
  return runs;
}
