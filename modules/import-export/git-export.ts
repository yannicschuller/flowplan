// Git for the scheduled Markdown export: Flowplan keeps a working copy of a
// repository (Forgejo, Gitea, GitHub, GitLab …), writes every exported page
// into its own folder, commits and pushes. Optionally it first takes over
// what people changed in the repository since the last run: records by
// their flowplan.id (or new ones), documents by the id in their file name.
//
// Configured by the administrator of the server, not in the interface, so
// the access token never lands in the database or a backup:
//   EXPORT_GIT_URL      https://git.example.org/family/notes.git
//   EXPORT_GIT_TOKEN    a token with write access to that repository
//   EXPORT_GIT_USERNAME the user name for the token (default "flowplan")
//   EXPORT_GIT_BRANCH   default "main"
//   EXPORT_GIT_IMPORT   "true": take over changes made in the repository
//
// Deprecated in favour of the Git export each space owner sets up for
// their space (modules/import-export/space-git-export.ts, SPACE_GIT_EXPORT); keeps working.
import { z } from "zod";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import * as fs from "node:fs";
import { dirname, posix, resolve } from "node:path";
import git from "isomorphic-git";
import { commitAndPush, gitErrorMessage, prepareRepo, type GitTarget } from "./git-transport";

export { commitAndPush, prepareRepo, type GitTarget };
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { id, transaction, nowText } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { documentsTable } from "@/modules/platform/db-schema/documents";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { snapshotsTable } from "@/modules/platform/db-schema/snapshots";
import { requirePage } from "@/modules/workspaces/permissions";
import { requireUnlocked } from "@/modules/page-locks/page-locks";
import { htmlState } from "@/modules/document-model/document-server";
import { documentChanged } from "@/modules/document-model/document-live";
import { replacedState } from "@/modules/document-model/document-lineage";
import { markdownToHtmlAsync } from "./markdown-import";
import { splitFrontmatter } from "./frontmatter";
import { SUBPAGE_WORDS } from "./export-words";
import { numberedInFrontmatter } from "@/modules/document-model/block-captions";
import { frontmatterAliases, pageAliases, storedAliases } from "@/modules/shared/aliases";
import { syncMetaFromFrontmatter } from "@/modules/documents/page-properties-server";
import { importMarkdownRecords } from "./markdown-records";
import type { Identity } from "@/modules/shared/types";
import { readMarkdownExport } from "./markdown-export";
import { gitConfig, type GitConfig, type GitRun } from "@/modules/instance/git-export-config";

// The configuration (GitConfig, gitConfig, GitRun) is in modules/instance/git-export-config.ts.
const dir = () => resolve(process.env.FLOWPLAN_DATA_DIR || "./data", "git-export");

const prepare = (config: GitConfig) => prepareRepo({ ...config, dir: dir() });

// Markdown files that changed in the repository between two commits, read
// from Git's object store (never from the working copy: a symlink there
// could point anywhere on the server). Only regular files count, and only
// what Flowplan exported itself at `from`: existing files, or new records in
// a database folder that was part of the export – a repository cannot reach
// other pages or databases by naming their ids in a path.
async function changedFiles(from: string, to: string) {
  const changed: { path: string; text: string }[] = [];
  const known = new Set<string>(),
    folders = new Set<string>();
  const candidates: { path: string; existed: boolean }[] = [];
  await git.walk({
    fs,
    dir: dir(),
    trees: [git.TREE({ ref: from }), git.TREE({ ref: to })],
    map: async (path, [a, b]) => {
      if (path === ".") return true;
      const [typeA, typeB] = [await a?.type(), await b?.type()];
      if (typeA === "tree" || typeB === "tree") return true;
      if (typeA === "blob" && (await a?.mode()) !== 0o120000) {
        known.add(path);
        folders.add(posix.dirname(path));
      }
      // 0o120000: a symbolic link.
      if (typeB !== "blob" || (await b?.mode()) === 0o120000 || !path.endsWith(".md")) return true;
      if ((await a?.oid()) !== (await b?.oid())) candidates.push({ path, existed: typeA === "blob" });
      return true;
    },
  });
  for (const { path, existed } of candidates) {
    const newRecord = !existed && /\/records\/[0-9a-f-]{36}$/.test(posix.dirname(path)) && folders.has(posix.dirname(path));
    if (!(existed && known.has(path)) && !newRecord) continue;
    const { blob } = await git.readBlob({ fs, dir: dir(), oid: to, filepath: path });
    if (blob.length > 2_000_000) continue;
    changed.push({ path, text: Buffer.from(blob).toString("utf8") });
  }
  return changed;
}

async function readableBoard(user: Identity, id: string) {
  try {
    return (await requirePage(user, id)).kind === "whiteboard";
  } catch {
    return false;
  }
}
// A document page from its exported file: the text below the title, without
// the list of sub-pages. The previous state is kept as a version.
// A link of an exported file back to what it named (#88): other pages of
// the export by their path (index.md of a folder, pages/<title>-<id>.md),
// a block by its marker ("other.md#^id"). Links leaving the export stay
// as they are when they are web addresses or Flowplan links.
export function exportedLink(href: string, file: string, folders: Map<string, string>): string | null {
  if (/^(https?:|mailto:|\/#page=)/i.test(href)) return href;
  if (/^[a-z]+:/i.test(href) || href.startsWith("//")) return null;
  const [rawPath, anchor = ""] = href.split("#", 2);
  let target = file;
  if (rawPath) {
    try {
      target = posix.normalize(posix.join(posix.dirname(file), decodeURIComponent(rawPath)));
    } catch {
      return null;
    }
  }
  const [folder, ...rest] = target.split("/");
  const rootId = folders.get(folder.split("-").pop() || "");
  const inside = rest.join("/");
  const pageId = !rootId ? null : inside === "index.md" ? rootId : /^pages\/[^/]*-([0-9a-f-]{36})\.md$/.exec(inside)?.[1];
  if (!pageId) return null;
  const block = /^\^([A-Za-z0-9-]{1,64})$/.exec(decodeURIComponent(anchor))?.[1];
  return `/#page=${pageId}${block ? `&block=${block}` : ""}`;
}
const SUBPAGES = new RegExp(`\\n+## (?:${SUBPAGE_WORDS.join("|")})\\n[\\s\\S]*$`);
async function updateDocument(user: Identity, pageId: string, markdown: string, link: (href: string) => string | null = (href) => (/^(https?:|mailto:|\/#page=)/i.test(href) ? href : null)) {
  const page = await requirePage(user, pageId, true);
  if (page.kind !== "document" || page.locked) return false;
  // Journal days behind a PIN stay untouched.
  await requireUnlocked(user, page);
  const { data, body: text } = splitFrontmatter(markdown);
  // Aliases come back from the frontmatter (the export writes them there).
  const aliases = frontmatterAliases(data);
  const aliasesChanged = JSON.stringify(aliases) !== JSON.stringify(pageAliases(page));
  const thePage = eq(pagesTable.id, page.id);
  if (aliasesChanged) await orm.update(pagesTable).set({ aliases: storedAliases(aliases) }).where(thePage);
  // So do tags and property values (#70) and numbered captions (#84).
  let metaChanged = await syncMetaFromFrontmatter(user, page, data);
  const numbered = numberedInFrontmatter(data) ? 1 : 0;
  if (numbered !== (page.caption_numbers || 0)) {
    await orm.update(pagesTable).set({ caption_numbers: numbered }).where(thePage);
    metaChanged = true;
  }
  const body = text.replace(/^\s*#\s+[^\n]*\n+/, "")
    .replace(SUBPAGES, "");
  const html = await markdownToHtmlAsync(
    body.replace(/^!\[Cover\]\([^)]*\)\n+/, ""),
    (href, kind) => (kind === "image" ? (/^(https?:|mailto:|\/#page=)/i.test(href) ? href : null) : link(href)),
    // Embedded boards come back as embeds when this person may read them.
    {
      whiteboard: async (id) =>
        (await orm.select({ workspace_id: pagesTable.workspace_id }).from(pagesTable).where(and(eq(pagesTable.id, id), isNull(pagesTable.deleted_at))).limit(1))[0]
          ?.workspace_id === page.workspace_id && await readableBoard(user, id),
    },
  );
  const d = documentsTable;
  // html as the raw read typed it (the column has a default, never NULL in practice).
  const [current] = await orm.select({ html: d.html, state: d.state }).from(d).where(eq(d.page_id, page.id)).limit(1);
  if (!current || current.html === html) return aliasesChanged || metaChanged;
  await orm.insert(snapshotsTable).values({
    id: id(),
    page_id: page.id,
    state: current.state || htmlState(current.html ?? ""),
    html: current.html,
    title: page.title,
    created_by: user.id,
    kind: "manual",
  });
  // A new generation that keeps the lineage: what a device has not sent
  // yet still merges (#943, modules/document-model/document-lineage.ts).
  const imported = replacedState(current.state, html);
  await orm.update(d).set({ state: imported.state, html: imported.html, generation: id(), updated_at: nowText() }).where(eq(d.page_id, page.id));
  await orm.update(pagesTable).set({ updated_at: nowText() }).where(thePage);
  documentChanged(page.id);
  return true;
}

// A journal day by its path (modules/import-export/markdown-export.ts: <journal folder>/
// 2026/10/2026-10-27.md, the folder of the export's root page or
// pages/<title>-<journal id>/): the journal's day of that date. The id in
// the file's frontmatter decides when it names a day of the same journal.
export async function journalDayOf(rootId: string, inside: string, text: string) {
  const match = /^(?:pages\/[^/]*-([0-9a-f-]{36})\/)?(\d{4})\/(\d{2})\/((\d{4})-(\d{2})-\d{2})\.md$/.exec(inside);
  if (!match || match[2] !== match[5] || match[3] !== match[6]) return undefined;
  const journalId = match[1] || rootId;
  const flowplan = splitFrontmatter(text).data.flowplan;
  const stored = z.util.isObject(flowplan) ? String(flowplan.id || "") : "";
  const byId = /^[0-9a-f-]{36}$/.test(stored)
    ? (
        await orm
          .select({ id: pagesTable.id })
          .from(pagesTable)
          .where(and(eq(pagesTable.id, stored), eq(pagesTable.parent_id, journalId), isNotNull(pagesTable.journal_date), isNull(pagesTable.deleted_at)))
          .limit(1)
      )[0]?.id
    : undefined;
  const p = pagesTable;
  const j = alias(pagesTable, "j");
  return (
    byId ||
    (
      await orm
        .select({ id: p.id })
        .from(p)
        .innerJoin(j, eq(j.id, p.parent_id))
        .where(and(eq(p.parent_id, journalId), eq(j.kind, "journal"), eq(p.journal_date, match[4]), isNull(p.deleted_at)))
        .limit(1)
    )[0]?.id
  );
}

// Takes over files changed in the repository: records (by flowplan.id, or
// new ones) and document pages. Database tables (index.md of a database)
// and comment and version files are read-only copies.
async function importChanges(user: Identity, folders: Map<string, string>, from: string, to: string) {
  let imported = 0;
  for (const { path, text } of await changedFiles(from, to)) {
    const [folder, ...rest] = path.split("/");
    // Folders end with the start of the page id; the title part may change.
    const rootId = folders.get(folder.split("-").pop() || "");
    if (!rootId || /\.comments\.md$|\.versions\//.test(path)) continue;
    const inside = rest.join("/");
    try {
      const record = /^records\/([0-9a-f-]{36})\/[^/]+\.md$/.exec(inside);
      if (record) {
        const result = await importMarkdownRecords(user, record[1], new Map([[posix.basename(inside), Buffer.from(text)]]), { updateExisting: true });
        imported += (result.created || 0) + (result.updated || 0);
        continue;
      }
      const page =
        inside === "index.md" ? rootId : /^pages\/[^/]*-([0-9a-f-]{36})\.md$/.exec(inside)?.[1] || await journalDayOf(rootId, inside, text);
      if (page && await transaction(async () => await updateDocument(user, page, text, (href) => exportedLink(href, path, folders)), user)) imported++;
    } catch (error) {
      console.error("Git import skipped", path, gitErrorMessage(error));
    }
  }
  return imported;
}

// Exports go into <folder>/ of the working copy; folders of pages no longer
// exported are left alone.
export async function syncGit(
  user: Identity,
  exports: { pageId: string; folder: string; bytes: Buffer }[],
  last: GitRun | null,
): Promise<GitRun> {
  const at = Date.now();
  const config = gitConfig();
  if (!config) return { at, commit: null, pushed: false, imported: 0, error: null };
  try {
    if (!config.token) throw new Error("EXPORT_GIT_TOKEN fehlt.");
    const { options, remote } = await prepare(config);
    let imported = 0;
    if (config.importChanges && remote && last?.commit && last.commit !== remote)
      imported = await importChanges(user, new Map(exports.map((e) => [e.pageId.slice(0, 8), e.pageId])), last.commit, remote);
    for (const item of exports) {
      const target = resolve(dir(), item.folder);
      // The previous copy of this page, also under an older title.
      for (const old of readdirSync(dir()))
        if (old !== ".git" && old.endsWith(`-${item.pageId.slice(0, 8)}`)) rmSync(resolve(dir(), old), { recursive: true, force: true });
      for (const [name, data] of await readMarkdownExport(item.bytes)) {
        const path = resolve(target, name);
        if (!path.startsWith(target + "/")) continue;
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, data);
      }
    }
    const pushed = await commitAndPush({ ...config, dir: dir() }, options, at, !remote);
    const commit = pushed.commit ?? remote;
    const changes = pushed.changes;
    return { at, commit, pushed: !!changes || !remote, imported, error: null };
  } catch (error) {
    return { at, commit: last?.commit ?? null, pushed: false, imported: 0, error: String(gitErrorMessage(error) || error).slice(0, 300) };
  }
}
