// A folder with its subfolders on its way into Flowplan (#1660): dropped on
// a folder, a page or a space, or chosen with "Ordner hochladen …". The
// browser reads the tree (modules/folders/tree-files.ts), asks here what is there
// already (folder.checkTree), makes the missing folders in one step
// (folder.createTree) and sends each file through the one upload there is
// (POST /api/upload), with its limits and checks.
//
// Folders are normal pages of the kind "folder", made with the rights of
// "Neue Seite" at that place. A subfolder the target already has under that
// name (ignoring case) is used, not doubled – also when the same tree comes
// a second time after an interruption, or two people send it at once
// (lockFor). One the person may not see counts as not there, and nothing
// says that it is; one they see but may not change is refused.
//
// Going on after an interruption: folder.checkTree answers for each file that
// has a file of its name there with that file's hashes – as stored and as
// sent (files.source_sha256: a photo loses its location) –, so the browser
// leaves out what has already arrived.
//
// Paths are never trusted: cleaned like page titles, refused when absolute,
// with "..", with empty parts or deeper than TREE_LIMITS.depth.
import { z } from "zod";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { all, lockFor, sql } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { filePagePlace } from "@/modules/databases/file-pages";
import { splitFileName } from "@/modules/files/file-rename";
import { versionLimits } from "@/modules/file-versions/file-versions";
import { cleanFolderName, folderKey, storedNameKey, treePath, TREE_LIMITS, type PathProblem } from "./folder-paths";
import { workspaceBytes, workspaceQuotaMb } from "@/modules/instance/workspace-quota";
import { lockedPageIds } from "@/modules/workspaces/page-locks";
import { setFollowing } from "@/modules/document-model/page-activity";
import { pageRole, requirePage, workspaceRoles } from "@/modules/workspaces/permissions";
import { createPage } from "@/modules/workspaces/seed";
import type { Identity, Page } from "@/modules/shared/types";
import { effectiveUserLimits, maxUploadMbFor, userBytes } from "@/modules/admin/user-limits";
import { emitWebhook } from "@/modules/notifications/webhooks";
import { pageCreatedEvent } from "@/modules/platform/workflow-page-hooks";
import { pagesChanged } from "@/modules/workspaces/workspace-live";
import { requireModuleIn } from "@/modules/feature-modules/workspace-modules";

export const TREE_REFUSED = {
  absolute: "Ordnerpfade müssen innerhalb des Ziels liegen.",
  traversal: "Ordnerpfade müssen innerhalb des Ziels liegen.",
  empty: "Ein Ordner in diesem Pfad hat keinen Namen.",
  deep: "Höchstens 20 Ordner ineinander.",
} satisfies Record<PathProblem, string>;

const place = { spaceId: z.uuid(), parentId: z.uuid().nullish() };
const path = z.string().min(1).max(10_000);
export const folderCreateInput = z.object({ ...place, paths: z.array(path).min(1).max(TREE_LIMITS.foldersPerCall) });
export const folderCheckInput = z.object({
  ...place,
  paths: z.array(path).max(TREE_LIMITS.foldersPerCall).default([]),
  // Files by the path of their folder ("": the target itself).
  files: z.array(z.object({ path: z.string().max(10_000), name: z.string().min(1).max(1_000) })).max(TREE_LIMITS.filesPerCall).default([]),
});

type Node = { name: string; children: Map<string, Node>; paths: string[]; id: string | null; blocked: boolean; created: boolean };
const node = (name: string): Node => ({ name, children: new Map(), paths: [], id: null, blocked: false, created: false });

type Target = { workspaceId: string; spaceId: string; parent: Page | null };
// Where the tree goes: the rights of making a page there; nothing into a
// locked folder.
async function treeTarget(user: Identity, input: { spaceId: string; parentId?: string | null }): Promise<Target> {
  const { workspaceId, spaceId, parentId } = await filePagePlace(user, { spaceId: input.spaceId, parentId: input.parentId ?? null }, "folder");
  await requireModuleIn("folders", workspaceId);
  const parent = parentId ? await requirePage(user, parentId, true) : null;
  if (parent?.kind === "folder" && parent.locked) throw new HttpError(409, "Diese Seite ist schreibgeschützt.");
  return { workspaceId, spaceId, parent };
}

function treeOf(paths: string[]) {
  const root = node("");
  for (const raw of paths) {
    const parsed = treePath(raw);
    if ("problem" in parsed) throw new HttpError(400, TREE_REFUSED[parsed.problem]);
    let at = root;
    for (const name of parsed.names) {
      const key = folderKey(name);
      let next = at.children.get(key);
      if (!next) at.children.set(key, (next = node(name)));
      at = next;
    }
    at.paths.push(raw);
  }
  return root;
}

// The folders of the tree that are there already, level by level: one query
// per level.
async function findExisting(user: Identity, target: Target, root: Node) {
  root.id = target.parent?.id ?? null;
  // The roles of all pages at once (modules/workspaces/permissions.ts).
  await workspaceRoles(user, target.workspaceId);
  const locked = await lockedPageIds(user, target.workspaceId);
  let level = [root];
  while (level.length) {
    const byParent = new Map(level.filter((n) => n.children.size).map((n) => [n.id, n]));
    if (!byParent.size) return;
    const top = byParent.has(null);
    const rows = await all<Page>(
      `SELECT * FROM pages WHERE ${top ? "parent_id IS NULL" : `parent_id IN ${sql.jsonValues()}`} AND space_id=? AND kind='folder' AND parent_row_id IS NULL
       AND deleted_at IS NULL AND archived_at IS NULL AND template_draft IS NULL AND COALESCE(synced,0)=0 ORDER BY position,id`,
      ...(top ? [] : [JSON.stringify([...byParent.keys()])]),
      target.spaceId,
    );
    const best = new Map<Node, number>();
    for (const row of rows) {
      const found = byParent.get(row.parent_id)?.children.get(folderKey(cleanFolderName(row.title) ?? ""));
      if (!found || locked.has(row.id)) continue;
      const role = await pageRole(user, row);
      if (!role) continue;
      const blocked = (role !== "editor" && role !== "owner") || !!row.locked;
      // Of several: one that may be changed, then the exact name, then the first.
      const rank = (blocked ? 0 : 2) + (row.title === found.name ? 1 : 0);
      if (rank <= (best.get(found) ?? -1)) continue;
      best.set(found, rank);
      found.id = row.id;
      found.blocked = blocked;
    }
    level = [...best.keys()];
  }
}

function* nodesOf(root: Node): Generator<Node> {
  for (const child of root.children.values()) {
    yield child;
    yield* nodesOf(child);
  }
}

export type CreatedFolder = { path: string; id: string; created: boolean };
// folder.createTree: the missing folders of these paths (and the ones between),
// all or none. The live signal of the tree goes out once, like for every
// change of it (modules/workspaces/workspace-live.ts).
export async function createTree(user: Identity, raw: Parameters<CommandRunner>[1], after?: (() => void)[]): Promise<{ folders: CreatedFolder[] }> {
  const input = folderCreateInput.parse(raw);
  const root = treeOf(input.paths);
  const target = await treeTarget(user, input);
  // Two uploads into the same place take turns, so a folder is made once.
  await lockFor(`folder-tree:${target.parent?.id ?? target.spaceId}`);
  await findExisting(user, target, root);
  const made: { id: string; title: string; parentId: string | null }[] = [];
  const start = Date.now();
  const create = async (parent: Node) => {
    if (parent.blocked && parent.children.size) throw new HttpError(409, `Den Ordner „${parent.name}“ kannst du nicht ändern.`);
    const children = [...parent.children.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
    for (const child of children) {
      if (!child.id) {
        // Below a new folder there are no siblings to sort behind.
        const position = parent.created ? { position: start + made.length } : {};
        child.id = await createPage(target.workspaceId, target.spaceId, user.id, child.name, "folder", parent.id, undefined, undefined, position);
        child.created = true;
        made.push({ id: child.id, title: child.name, parentId: parent.id });
        // As every new page (page.create in modules/api/api.ts): its creator
        // follows it, workflows and webhooks hear of it.
        if (!user.apiScope) await setFollowing(user, child.id, true);
        await pageCreatedEvent(child.id, user.id);
      }
      await create(child);
    }
  };
  if ([...nodesOf(root)].filter((n) => !n.id).length > TREE_LIMITS.folders) throw new HttpError(400, "Höchstens 2.000 Ordner auf einmal.");
  await create(root);
  if (made.length) {
    const tell = async () => {
      if (target.parent) pagesChanged([target.parent.id]);
      for (const page of made) await emitWebhook(target.workspaceId, "page.created", { pageId: page.id, title: page.title, kind: "folder", parentId: page.parentId }, user.name);
    };
    if (after) after.push(tell);
    else await tell();
  }
  const folders: CreatedFolder[] = [];
  for (const n of nodesOf(root)) for (const p of n.paths) folders.push({ path: p, id: n.id!, created: n.created });
  return { folders };
}

export type TreeMatch = {
  path: string;
  name: string;
  file: { id: string; name: string; mime: string; size: number; annotated: boolean };
  // SHA-256 of its content, and of what was sent when a photo lost its
  // location.
  hashes: string[];
  // The same of "Name (2).pdf" …: kept beside it by an earlier upload.
  copies: string[];
};
export type TreeCheck = {
  // Of the paths asked about, those that exist; `blocked`: the person may
  // see the folder but not change it.
  folders: { path: string; id: string; blocked: boolean }[];
  files: TreeMatch[];
  limits: {
    maxFileBytes: number;
    // Left in the workspace and in the person's own storage, the smaller of
    // the two; null: no limit.
    freeBytes: number | null;
    folders: number;
    files: number;
    depth: number;
    versions: { max: number; days: number };
  };
};
// folder.checkTree: changes nothing; refuses what folder.createTree would refuse.
export async function checkTree(user: Identity, raw: Parameters<CommandRunner>[1]): Promise<TreeCheck> {
  const input = folderCheckInput.parse(raw);
  const target = await treeTarget(user, input);
  const root = treeOf([...input.paths, ...new Set(input.files.map((f) => f.path).filter(Boolean))]);
  await findExisting(user, target, root);
  const asked = new Set(input.paths);
  const ids = new Map<string, string>();
  if (target.parent?.kind === "folder") ids.set("", target.parent.id);
  const folders: TreeCheck["folders"] = [];
  for (const n of nodesOf(root))
    for (const p of new Set(n.paths)) {
      if (!n.id) continue;
      if (!n.blocked) ids.set(p, n.id);
      if (asked.has(p)) folders.push({ path: p, id: n.id, blocked: n.blocked });
    }
  return { folders, files: await matches(input.files, ids), limits: await treeLimits(user, target.workspaceId) };
}

type Stored = { id: string; page_id: string; name: string; mime: string; size: number; sha256: string | null; source_sha256: string | null; inked: number };
async function matches(files: { path: string; name: string }[], folders: Map<string, string>): Promise<TreeMatch[]> {
  const wanted = files.filter((f) => folders.has(f.path));
  if (!wanted.length) return [];
  const stored = await all<Stored>(
    `SELECT f.id,f.page_id,f.name,f.mime,f.size,f.sha256,f.source_sha256,CASE WHEN EXISTS(SELECT 1 FROM file_ink i WHERE i.file_id=f.id AND i.data NOT LIKE '%"pages":{}%') THEN 1 ELSE 0 END inked
     FROM files f WHERE f.in_folder=1 AND f.deleted_at IS NULL AND f.page_id IN ${sql.jsonValues()} ORDER BY f.id`,
    JSON.stringify([...new Set(wanted.map((f) => folders.get(f.path)!))]),
  );
  const byName = new Map<string, Stored>(),
    byStem = new Map<string, Stored[]>();
  for (const file of stored) {
    byName.set(`${file.page_id}/${(file.name || "").toLowerCase()}`, file);
    const { base, extension } = splitFileName(file.name || "");
    const stem = /^(.*\S) \(\d{1,4}\)$/u.exec(base)?.[1];
    if (!stem) continue;
    const key = `${file.page_id}/${(stem + extension).toLowerCase()}`;
    byStem.set(key, [...(byStem.get(key) ?? []), file]);
  }
  const hashes = (file: Stored) => [file.sha256, file.source_sha256].filter((h): h is string => !!h);
  const out: TreeMatch[] = [];
  for (const { path: at, name } of wanted) {
    const key = `${folders.get(at)}/${storedNameKey(name)}`;
    const file = byName.get(key);
    if (!file) continue;
    out.push({
      path: at,
      name,
      file: { id: file.id, name: file.name, mime: file.mime || "application/octet-stream", size: Number(file.size || 0), annotated: Number(file.inked) > 0 },
      hashes: hashes(file),
      copies: (byStem.get(key) ?? []).flatMap(hashes),
    });
  }
  return out;
}

export async function treeLimits(user: Identity, workspaceId: string): Promise<TreeCheck["limits"] & { usedBytes: number }> {
  const free: number[] = [];
  const quota = await workspaceQuotaMb(workspaceId);
  const used = quota ? await workspaceBytes(workspaceId) : 0;
  if (quota) free.push(quota * 1024 * 1024 - used);
  const own = user.isAdmin ? 0 : (await effectiveUserLimits(user.id)).storageMb;
  const mine = own ? await userBytes(user.id) : 0;
  if (own) free.push(own * 1024 * 1024 - mine);
  return {
    maxFileBytes: (await maxUploadMbFor(user)) * 1024 * 1024,
    freeBytes: free.length ? Math.max(0, Math.min(...free)) : null,
    usedBytes: used || mine,
    folders: TREE_LIMITS.folders,
    files: TREE_LIMITS.files,
    depth: TREE_LIMITS.depth,
    versions: await versionLimits(),
  };
}
