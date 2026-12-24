import { isCellText } from "@/modules/database-model/empty-value";
import { all, run, nowText } from "@/modules/platform/db";
import { db } from "@/modules/platform/db-driver";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { pageRole } from "@/modules/workspaces/permissions";
import { lockedPageIds } from "@/modules/page-locks/page-locks";
import { rowRoleResolver } from "@/modules/record-access/row-access";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { followInPickerFilters } from "@/modules/database-model/relation-default-filter-server";
import { databaseSnapshot } from "./database-snapshot";
import { groupKey } from "@/modules/database-model/database-groups";
import { cellText } from "@/modules/shared/cell-text";
import { contextTags, listTags, workspaceTags } from "@/modules/document-model/page-meta-read";
import { isTagField } from "@/modules/shared/tag-field";
import { foldName } from "@/modules/shared/fold-name";
import type { Field, FilterGroup, FilterNode, Identity, Page, Row, View } from "@/modules/shared/types";

type TagDatabase = { page: Page; fields: Field[]; views: View[] };

// Databases of a workspace with a tag-backed property (also those in the
// trash: restoring them shows the current names).
async function tagDatabases(workspaceId: string): Promise<TagDatabase[]> {
  return (await all<Page & { db_fields: string; db_views: string }>(
    `SELECT p.*,d.fields db_fields,d.views db_views FROM databases d JOIN pages p ON p.id=d.page_id
     WHERE p.workspace_id=? AND ${db.dialect.instr("d.fields", `'"tagOptions":true'`)}>0`,
    workspaceId,
  )).flatMap(({ db_fields, db_views, ...page }) => {
    const fields: Field[] = JSON.parse(db_fields);
    return fields.some(isTagField) ? [{ page, fields, views: JSON.parse(db_views) }] : [];
  });
}

// The tags a database of `spaceId` offers: the workspace's and its space's
// (#136).
export const tagNames = async (workspaceId: string, spaceId: string | null) => (await contextTags(workspaceId, spaceId)).map((t) => t.name);

// The options of every tag-backed property follow the tags of its
// database's context.
export async function syncTagFieldOptions(workspaceId: string) {
  const bySpace = new Map<string, string[]>();
  for (const db of await tagDatabases(workspaceId)) {
    const names = bySpace.get(db.page.space_id) ?? await tagNames(workspaceId, db.page.space_id);
    bySpace.set(db.page.space_id, names);
    let changed = false;
    const fields = db.fields.map((f) => {
      if (!isTagField(f) || JSON.stringify(f.options || []) === JSON.stringify(names)) return f;
      changed = true;
      return { ...f, options: names };
    });
    if (changed) await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), db.page.id);
  }
}

// The same on the asynchronous database (modules/platform/db-driver), for tag.save
// there (saveTag in modules/documents/page-properties-server.ts). One statement per
// changed database, inside the caller's transaction.
export async function syncTagFieldOptionsAsync(workspaceId: string) {
  const bySpace = new Map<string, string[]>();
  const databases = await db.all<Page & { db_fields: string }>(
    `SELECT p.*,d.fields db_fields FROM databases d JOIN pages p ON p.id=d.page_id
     WHERE p.workspace_id=? AND ${db.dialect.instr("d.fields", "'\"tagOptions\":true'")}>0`,
    workspaceId,
  );
  for (const { db_fields, ...page } of databases) {
    const fields: Field[] = JSON.parse(db_fields);
    if (!fields.some(isTagField)) continue;
    const names = bySpace.get(page.space_id) ?? (await listTags(workspaceId, page.space_id ?? null)).map((t) => t.name);
    bySpace.set(page.space_id, names);
    let changed = false;
    const next = fields.map((f) => {
      if (!isTagField(f) || JSON.stringify(f.options || []) === JSON.stringify(names)) return f;
      changed = true;
      return { ...f, options: names };
    });
    if (changed) await db.run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(next), page.id);
  }
}

const changedList = (values: Row["cells"][string], map: (name: string) => string | null | undefined): string[] | null => {
  if (!Array.isArray(values)) return null;
  let changed = false;
  const out: string[] = [];
  for (const v of values) {
    const next = isCellText(v) ? map(v) : undefined;
    if (next !== undefined) changed = true;
    const value = next === undefined ? v : next;
    if (value === null || value === undefined) continue;
    if (!out.some((o) => foldName(String(o)) === foldName(String(value)))) out.push(value);
    else changed = true;
  }
  return changed ? out : null;
};

function rewriteCells(cells: Row["cells"], fields: Field[], map: (name: string) => string | null | undefined) {
  let changed = false;
  for (const f of fields) {
    if (!isTagField(f)) continue;
    const next = changedList(cells[f.id], map);
    if (next) {
      cells[f.id] = next;
      changed = true;
    }
  }
  return changed;
}

// A filter condition on a tag-backed property (`tagIds`); one whose list of
// tags became empty goes (a deleted tag).
function rewriteCondition<F extends { field: string; value: string; values?: string[] }>(f: F, tagIds: Set<string>, map: (name: string) => string | null | undefined): F | null {
  if (!tagIds.has(f.field)) return f;
  let next = f;
  const value = map(f.value);
  if (isCellText(value)) next = { ...next, value };
  if (f.values) {
    const values = changedList(f.values, map);
    if (values) next = { ...next, values };
  }
  return next.values && !next.values.length ? null : next;
}

// Filters and board columns of views on a tag-backed property follow too.
function rewriteViews(views: View[], fields: Field[], map: (name: string) => string | null | undefined) {
  const tagIds = new Set(fields.filter(isTagField).map((f) => f.id));
  let changed = false;
  const condition = <F extends { field: string; value: string; values?: string[] }>(f: F): F | null => {
    const next = rewriteCondition(f, tagIds, map);
    if (next !== f) changed = true;
    return next;
  };
  const group = (g: FilterGroup): FilterGroup => ({
    ...g,
    rules: g.rules.flatMap((r: FilterNode) => {
      const next = r.kind === "group" ? group(r) : condition(r);
      return next ? [next] : [];
    }),
  });
  const keyMap = (key: string): string | null | undefined => {
    let value: unknown;
    try {
      value = JSON.parse(key);
    } catch {
      return undefined;
    }
    if (!isCellText(value)) return undefined;
    const next = map(value);
    return next === undefined ? undefined : next === null ? null : groupKey(next);
  };
  const keys = (list: string[] | undefined) => {
    if (!list) return list;
    const next = list.flatMap((k) => {
      const mapped = keyMap(k);
      return mapped === undefined ? [k] : mapped === null ? [] : [mapped];
    });
    if (JSON.stringify(next) === JSON.stringify(list)) return list;
    changed = true;
    return [...new Set(next)];
  };
  const record = <V>(entries: Record<string, V> | undefined) => {
    if (!entries) return entries;
    const next: Record<string, V> = {};
    let moved = false;
    for (const [k, v] of Object.entries(entries)) {
      const mapped = keyMap(k);
      if (mapped === undefined) next[k] = v;
      else {
        moved = true;
        if (mapped !== null && !(mapped in next)) next[mapped] = v;
      }
    }
    if (moved) changed = true;
    return moved ? next : entries;
  };
  const next = views.map((v) => {
    const grouped = [v.groupBy, v.subGroupBy, ...(v.groupLevels || [])].some((fid) => !!fid && tagIds.has(fid));
    return {
      ...v,
      filters: v.filters.flatMap((f) => {
        const next = condition(f);
        return next ? [next] : [];
      }),
      ...(!!v.filterGroup && { filterGroup: group(v.filterGroup) }),
      ...(grouped && !!v.groupSettings &&
          { groupSettings: { ...v.groupSettings, collapsed: keys(v.groupSettings.collapsed)!, ...(!!v.groupSettings.order && { order: keys(v.groupSettings.order) }), ...(!!v.groupSettings.hidden && { hidden: keys(v.groupSettings.hidden) }) } }),
      ...(grouped && !!v.wip && { wip: record(v.wip) }),
      ...(grouped && !!v.groupRowOrder && { groupRowOrder: record(v.groupRowOrder) }),
    };
  });
  return changed ? next : null;
}

// A tag renamed (`from` → `to`), merged (the source's name → the target's)
// or deleted (`to` null): every tag-backed cell where the tag is known
// follows – in the whole workspace, or for a space's tag (#136) in that
// space; `only` limits it to some databases (pages moved, modules/documents/meta-scope-server.ts).
export async function rewriteTagValues(user: Identity, workspaceId: string, from: string, to: string | null, spaceId: string | null = null, only?: Set<string>) {
  const gone = foldName(from);
  const map = (name: string) => (foldName(name) === gone ? to : undefined);
  for (const db of await tagDatabases(workspaceId)) {
    if (spaceId && db.page.space_id !== spaceId) continue;
    if (only && !only.has(db.page.id)) continue;
    let kept = false,
      touched = false;
    for (const row of await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=?", db.page.id)) {
      const cells: Row["cells"] = JSON.parse(row.cells);
      if (!rewriteCells(cells, db.fields, map)) continue;
      // The state before is kept as a version of the database (as bulk
      // changes of records do).
      if (!kept) {
        await databaseSnapshot(user, db.page);
        kept = true;
      }
      await run(
        "UPDATE rows SET cells=?,version=version+1,updated_at=?,updated_by=? WHERE id=?",
        JSON.stringify(cells), nowText(),
        user.id,
        row.id,
      );
      touched = true;
    }
    for (const template of await all<{ id: string; cells: string }>("SELECT id,cells FROM row_templates WHERE page_id=?", db.page.id)) {
      const cells: Row["cells"] = JSON.parse(template.cells);
      if (rewriteCells(cells, db.fields, map)) await run("UPDATE row_templates SET cells=? WHERE id=?", JSON.stringify(cells), template.id);
    }
    for (const trashed of await all<{ id: string; payload: string }>("SELECT id,payload FROM row_trash WHERE page_id=?", db.page.id)) {
      const payload: { row?: { cells?: string | Row["cells"] } } = JSON.parse(trashed.payload);
      if (!payload.row?.cells) continue;
      const stored = payload.row.cells;
      const cells: Row["cells"] = isCellText(stored) ? JSON.parse(stored) : stored;
      if (!rewriteCells(cells, db.fields, map)) continue;
      payload.row.cells = isCellText(stored) ? JSON.stringify(cells) : cells;
      await run("UPDATE row_trash SET payload=? WHERE id=?", JSON.stringify(payload), trashed.id);
    }
    const views = rewriteViews(db.views, db.fields, map);
    if (views) {
      await run("UPDATE databases SET views=?,version=version+1 WHERE page_id=?", JSON.stringify(views), db.page.id);
      touched = true;
    }
    const tagIds = new Set(db.fields.filter(isTagField).map((f) => f.id));
    await followInPickerFilters(db.page, (c) => rewriteCondition(c, tagIds, map));
    if (touched) await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), db.page.id);
  }
}

export type TaggedRecord = {
  pageId: string;
  rowId: string;
  title: string;
  icon: string;
  databaseTitle: string;
  spaceId: string;
  updatedAt: string;
  createdBy: string | null;
  // Tag ids, in the order of the workspace's tags.
  tags: string[];
};

// The records a person may read that carry tags in a tag-backed property
// they may read: no private records of others, no hidden properties, no
// databases behind a journal PIN, in the trash or end-to-end encrypted.
export async function taggedRecords(user: Identity, workspaceId: string): Promise<TaggedRecord[]> {
  const databases = (await tagDatabases(workspaceId)).filter((db) => !db.page.deleted_at && !db.page.synced);
  if (!databases.length) return [];
  const tags = await workspaceTags(workspaceId);
  // A name means the tag of the database's context (#136).
  const byName = (spaceId: string, name: string) => tags.find((t) => (!t.spaceId || t.spaceId === spaceId) && foldName(t.name) === name)?.id;
  const locked = await lockedPageIds(user, workspaceId);
  const out: TaggedRecord[] = [];
  for (const db of databases) {
    if (locked.has(db.page.id) || await isEncryptedPage(db.page)) continue;
    const role = await pageRole(user, db.page);
    if (!role) continue;
    const hidden = await hiddenFieldsFor(user, db.page, db.fields, role);
    const tagFields = db.fields.filter((f) => isTagField(f) && !hidden.has(f.id));
    if (!tagFields.length) continue;
    const resolve = await rowRoleResolver(user, db.page, role);
    const titleField = db.fields[0]?.id || "title";
    for (const row of await all<{ id: string; cells: string; access: string; created_by: string; updated_at: string; icon: string | null }>(
      "SELECT id,cells,access,created_by,updated_at,icon FROM rows WHERE page_id=? ORDER BY position",
      db.page.id,
    )) {
      const cells: Row["cells"] = JSON.parse(row.cells);
      const ids = new Set<string>();
      for (const f of tagFields) {
        const value = cells[f.id];
        if (Array.isArray(value))
          for (const v of value) {
            const tagId = isCellText(v) ? byName(db.page.space_id, foldName(v)) : undefined;
            if (tagId) ids.add(tagId);
          }
      }
      if (!ids.size || !resolve(row)) continue;
      out.push({
        pageId: db.page.id,
        rowId: row.id,
        title: cellText(cells[titleField]) || "",
        icon: row.icon || "",
        databaseTitle: db.page.title,
        spaceId: db.page.space_id,
        updatedAt: row.updated_at,
        createdBy: row.created_by,
        tags: tags.filter((t) => ids.has(t.id)).map((t) => t.id),
      });
    }
  }
  return out;
}
