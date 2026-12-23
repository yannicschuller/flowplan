// Moving pages into another workspace. The pages keep their ids (links keep
// working); everything tied to the old workspace is checked or cleaned up.
// Runs inside the command transaction.
import { all, audit, one, run } from "./db";
import { HttpError } from "./auth";
import { enforceQuota } from "./instance-ops";
import type { Field, Identity } from "./types";

export async function transferPages(
  user: Identity,
  ids: string[],
  fromWorkspace: string,
  toWorkspace: string,
) {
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
