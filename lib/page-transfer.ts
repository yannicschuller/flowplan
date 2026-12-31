// Moving pages into another workspace. The pages keep their ids (links keep
// working); everything tied to the old workspace is checked or cleaned up.
// Runs inside the command transaction.
import { storedLinkConfig } from "./page-property-links";
import { all, audit, one, run } from "./db";
import { HttpError } from "./auth";
import { enforceQuota } from "./instance-ops";
import { hasFieldAccess } from "./field-access";
import { pageRole } from "./permissions";
import { forgetVocabularySpaces } from "./vocabulary-spaces";
import { versionHtml, type StoredVersionContent } from "./version-payload";
import type { Field, Identity, Page } from "./types";

// In the other workspace the rights of whoever moves the pages may be
// higher than here, and groups and people of this one no longer count. So a
// database with properties or records only some people may read or change
// leaves its workspace only with an owner – as for restoring a version
// (lib/api.ts snapshot.restore). Records in the trash and saved versions
// come along and count too; so do pages of the subtree in the trash.
async function assertMayCarry(user: Identity, ids: string[]) {
  for (const pageId of ids) {
    const page = await one<Page>("SELECT * FROM pages WHERE id=? AND kind='database'", pageId);
    if (!page || (await pageRole(user, page)) === "owner") continue;
    if (await hasOwnRights(pageId))
      throw new HttpError(403, `„${page.title || "Datenbank"}“ enthält Eigenschaften oder Einträge mit eigenen Rechten. Nur Besitzer verschieben sie in einen anderen Arbeitsbereich.`);
  }
}
type StoredDatabase = { database?: { fields?: Pick<Field, "access">[] }; rows?: { access?: unknown }[] };
const ownAccess = (access: unknown) => typeof access === "string" && !!access && access !== "inherit";
async function hasOwnRights(pageId: string) {
  const stored = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId);
  if (hasFieldAccess(JSON.parse(stored?.fields || "[]") as Field[])) return true;
  if (await one("SELECT 1 FROM rows WHERE page_id=? AND access<>'inherit' LIMIT 1", pageId)) return true;
  for (const { id } of await all<{ id: string }>("SELECT id FROM row_trash WHERE page_id=?", pageId)) {
    const trashed = await one<{ payload: string }>("SELECT payload FROM row_trash WHERE id=?", id);
    if (trashed && ownAccess((JSON.parse(trashed.payload) as { row?: { access?: unknown } }).row?.access)) return true;
  }
  // One version at a time (each may hold many records), and parsed only
  // when it names any access at all.
  for (const { id } of await all<{ id: string }>("SELECT id FROM snapshots WHERE page_id=? ORDER BY created_at DESC", pageId)) {
    const version = await one<StoredVersionContent>("SELECT html,html_gzip FROM snapshots WHERE id=?", id);
    const json = version ? versionHtml(version) : "";
    if (!/"access"\s*:\s*(?:\{|"(?!inherit"|"))/.test(json)) continue;
    const data = JSON.parse(json) as StoredDatabase;
    if (hasFieldAccess(data.database?.fields || []) || (data.rows || []).some((r) => ownAccess(r.access))) return true;
  }
  return false;
}

export async function transferPages(
  user: Identity,
  ids: string[],
  fromWorkspace: string,
  toWorkspace: string,
) {
  await assertMayCarry(user, ids);
  const moving = new Set(ids);
  const placeholders = ids.map(() => "?").join(",");
  // Relations would point across workspaces: refuse instead of losing them.
  for (const db of await all<{ page_id: string; title: string; fields: string }>(
    "SELECT d.page_id,p.title,d.fields FROM databases d JOIN pages p ON p.id=d.page_id WHERE p.workspace_id=?",
    fromWorkspace,
  )) {
    for (const field of JSON.parse(db.fields) as Field[]) {
      if (field.type !== "relation" || !field.relationPage) continue;
      if (moving.has(db.page_id) !== moving.has(field.relationPage)) {
        const inside = moving.has(db.page_id)
          ? db.title
          : (await one<{ title: string }>("SELECT title FROM pages WHERE id=?", field.relationPage))?.title;
        throw new HttpError(
          409,
          `„${inside || "Datenbank"}“ ist über die Eigenschaft „${field.name}“ mit einer Datenbank verknüpft, die nicht mitverschoben wird. Löse die Relation, bevor du in einen anderen Arbeitsbereich verschiebst.`,
        );
      }
    }
  }
  // So would relations of pages that stay (#1972); those of the moved pages
  // are part of the choice what becomes of their properties.
  for (const link of await all<{ page_id: string; name: string; config: string | null }>(
    "SELECT v.page_id,d.name,d.config FROM page_property_values v JOIN page_property_defs d ON d.id=v.property_id WHERE d.workspace_id=? AND d.type='relation'",
    fromWorkspace,
  )) {
    const target = storedLinkConfig(link.config).relationPage;
    if (!target || moving.has(link.page_id) || !moving.has(target)) continue;
    const database = await one<{ title: string }>("SELECT title FROM pages WHERE id=?", target);
    throw new HttpError(
      409,
      `„${database?.title || "Datenbank"}“ ist über die Seiteneigenschaft „${link.name}“ mit Seiten verknüpft, die nicht mitverschoben werden. Leere sie dort, bevor du in einen anderen Arbeitsbereich verschiebst.`,
    );
  }
  // The files come along into the other workspace's quota.
  const bytes = Number(
    (await one<{ n: number }>(
      // With their earlier versions (#1659).
      `SELECT COALESCE(SUM(size),0)+COALESCE((SELECT SUM(v.size) FROM file_versions v JOIN files f ON f.id=v.file_id WHERE f.page_id IN (${placeholders})),0) n FROM files WHERE page_id IN (${placeholders})`,
      ...ids,
      ...ids,
    ))?.n || 0,
  );
  await enforceQuota(toWorkspace, bytes);

  const member = `SELECT user_id FROM members WHERE workspace_id=?`;
  // Rights for groups of the old workspace and for people who are not in
  // the new one no longer apply.
  await run(
    `DELETE FROM grants WHERE resource_id IN (${placeholders}) AND (
       (group_id IS NOT NULL AND group_id!='' AND group_id NOT IN (SELECT id FROM groups WHERE workspace_id=?))
       OR (user_id IS NOT NULL AND user_id!='' AND user_id NOT IN (${member})))`,
    ...ids,
    toWorkspace,
    toWorkspace,
  );
  await run(
    `DELETE FROM row_grants WHERE row_id IN (SELECT id FROM rows WHERE page_id IN (${placeholders})) AND (
       (group_id!='' AND group_id NOT IN (SELECT id FROM groups WHERE workspace_id=?))
       OR (user_id!='' AND user_id NOT IN (${member})))`,
    ...ids,
    toWorkspace,
    toWorkspace,
  );
  await run(
    `DELETE FROM favorites WHERE page_id IN (${placeholders}) AND user_id NOT IN (${member})`,
    ...ids,
    toWorkspace,
  );
  await run(
    `DELETE FROM row_favorites WHERE page_id IN (${placeholders}) AND user_id NOT IN (${member})`,
    ...ids,
    toWorkspace,
  );
  await run(
    `DELETE FROM today_favorites WHERE page_id IN (${placeholders}) AND user_id NOT IN (${member})`,
    ...ids,
    toWorkspace,
  );
  await run(
    `UPDATE pages SET workspace_id=? WHERE id IN (${placeholders})`,
    toWorkspace,
    ...ids,
  );
  await forgetVocabularySpaces(ids);
  // The rights that remain belong to the pages in their new workspace.
  await run(
    `UPDATE grants SET workspace_id=? WHERE resource_kind='page' AND resource_id IN (${placeholders})`,
    toWorkspace,
    ...ids,
  );
  // Stored vectors of the pages and their records (semantic search) follow.
  await run(
    `UPDATE ai_embeddings SET workspace_id=? WHERE page_id IN (${placeholders})`,
    toWorkspace,
    ...ids,
  );
  // "Für KI gesperrt" and personal AI rules on the moved pages keep applying
  // in the new workspace (lib/ai/access.ts lists them per workspace).
  await run(
    `UPDATE ai_blocks SET workspace_id=? WHERE target_id IN (${placeholders})`,
    toWorkspace,
    ...ids,
  );
  await run(
    `UPDATE ai_access_rules SET workspace_id=? WHERE target_id IN (${placeholders})`,
    toWorkspace,
    ...ids,
  );
  // Tasks of the documents ("Meine Aufgaben") and trashed records of the
  // databases are listed per workspace as well.
  await run(
    `UPDATE doc_tasks SET workspace_id=? WHERE page_id IN (${placeholders})`,
    toWorkspace,
    ...ids,
  );
  await run(
    `UPDATE row_trash SET workspace_id=? WHERE page_id IN (${placeholders})`,
    toWorkspace,
    ...ids,
  );
  await audit(user.id, "page.transfer", ids[0], toWorkspace);
}
