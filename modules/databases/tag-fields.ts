// Multi-select properties of databases whose options are the workspace's
// tags (issue #79). Such a property stays a "multiselect" (filters, sorting,
// groups, formulas, board columns, automations, imports and exports keep
// working) with `tagOptions: true`; its cells keep the tag NAMES, its
// `options` mirror the workspace's tags in their order (kept in step here,
// without a new database version: what reads `options` sees the tags).
//
// - Renaming, merging or deleting a tag rewrites the cells of every
//   tag-backed property of the workspace in the same transaction (records,
//   record templates, records in the trash, filters and board columns of
//   views); a version of each database changed is kept first.
// - A value that is no tag yet creates it, as on pages: members with edit
//   rights may, viewers, guests and read tokens may not.
// - Records carry their tags into the tag view and the search (#tag, -#tag),
//   with every access rule of records (private records, hidden properties,
//   journal PIN, trash).
// - Guests learn only the tags used in records shared with them.
// - End-to-end encrypted spaces have no tags: the option is refused there.
import { isCellNumber, isCellText } from "@/modules/database-model/empty-value";
import { all, one, run, nowText } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { isGuest } from "@/modules/workspaces/permissions";
import { guestKnownTags } from "@/modules/record-access/guest-tags";
import {
  rewriteTagValues,
  syncTagFieldOptions,
  syncTagFieldOptionsAsync,
  tagNames,
  taggedRecords,
  type TaggedRecord,
} from "./tag-fields-sync";
import { canCreateTags } from "@/modules/document-model/tag-rights";
import { resolveTag, scopeOf } from "./tag-resolve";
import { contextTags } from "@/modules/document-model/page-meta-read";
import { cleanTagName, MAX_OPTIONS } from "@/modules/document-model/page-properties";
import { isTagField } from "@/modules/shared/tag-field";
import { foldName } from "@/modules/shared/fold-name";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { flatMapAsync } from "@/modules/shared/each-async";
import { tagPath } from "@/modules/shared/tag-paths";

export { isTagField, rewriteTagValues, syncTagFieldOptions, syncTagFieldOptionsAsync, taggedRecords, type TaggedRecord };
export const TAG_FIELD_LIMIT = 100;
const NEW_TAG_REFUSED = "Neue Tags erstellen nur Mitglieder mit Bearbeitungsrechten.";



// ---- Values ----

// The tag names for values entered into a tag-backed property: an existing
// tag (any case) by its exact name, a new name creates the tag when `user`
// may (always for `user` null: imports run with their own checks). Guests
// only use the tags they know (`known`, folded names). `strict` refuses what
// may not be created; otherwise it is left out.
export async function tagValues(
  user: Identity | null,
  page: Pick<Page, "workspace_id" | "space_id">,
  values: Row["cells"][string],
  options: { strict: boolean; known?: Set<string> },
): Promise<string[]> {
  const workspaceId = page.workspace_id;
  const list = (Array.isArray(values) ? values : values === null || values === undefined || values === "" ? [] : [values]).filter(
    (v): v is string | number => isCellText(v) || isCellNumber(v),
  );
  // The tags of the database's context; new ones belong to its space (#136).
  const tags = new Map((await contextTags(workspaceId, page.space_id)).map((t) => [foldName(t.name), t.name]));
  const mayCreate = (user ? await canCreateTags(user, workspaceId, page.space_id) && !(await isGuest(user, workspaceId)) : true) && !options.known;
  const out: string[] = [];
  let created = false;
  for (const raw of list) {
    const cleaned = cleanTagName(String(raw));
    if (!cleaned) continue;
    // A path (#1045) is stored without spaces around "/".
    const name = tags.has(foldName(cleaned)) ? cleaned : tagPath(cleaned);
    if (!name) continue;
    const folded = foldName(name);
    let tag = tags.get(folded);
    if (tag && options.known && !options.known.has(folded)) tag = undefined;
    if (!tag) {
      if (!mayCreate) {
        if (options.strict) throw new HttpError(403, NEW_TAG_REFUSED);
        continue;
      }
      try {
        await resolveTag(null, scopeOf(page), name);
      } catch (error) {
        if (options.strict || !(error instanceof HttpError)) throw error;
        continue;
      }
      tags.set(folded, name);
      tag = name;
      created = true;
    }
    if (!out.some((o) => foldName(o) === folded)) out.push(tag);
  }
  if (out.length > MAX_OPTIONS) throw new HttpError(400, "Höchstens 100 Optionen.");
  if (created) await syncTagFieldOptions(workspaceId);
  return out;
}

// A cell of a tag-backed property as stored (validateCellPatch).
export async function tagCell(user: Identity, page: Page, field: Field, value: Row["cells"][string]): Promise<string[]> {
  const known = (await isGuest(user, page.workspace_id)) ? (await guestKnownTags(user, page, field)) : undefined;
  return await tagValues(user, page, value, { strict: true, known });
}

// The tag-backed cells of new records (row.create, rows.import, imports).
export async function tagCells<T extends Row["cells"]>(
  user: Identity | null,
  page: Page,
  fields: Field[],
  cells: T,
  strict: boolean,
): Promise<T> {
  let out = cells;
  for (const f of fields) {
    if (!isTagField(f) || cells[f.id] === undefined) continue;
    const known = user && await isGuest(user, page.workspace_id) ? (await guestKnownTags(user, page, f)) : undefined;
    out = { ...out, [f.id]: await tagValues(user, page, cells[f.id], { strict, known }) };
  }
  return out;
}

// ---- Renaming, merging, deleting tags ----


// ---- Switching a property, copies ----

// database.update: a multi-select switched to the workspace's tags maps its
// options to tags (case-insensitive, missing ones created) and keeps its
// values under the tags' exact names; switched back, the tags it uses and
// offers become its own options (values kept). Own lists keep at most 100
// options. Runs in the command's transaction, before the schema is stored.
export async function prepareTagFields(user: Identity, page: Page, fields: Field[], before: Field[]) {
  for (const f of fields) if (f.tagOptions && f.type !== "multiselect") delete f.tagOptions;
  if (fields.some(isTagField) && await isEncryptedPage(page))
    throw new HttpError(409, "Seiten verschlüsselter Bereiche haben keine Tags und Eigenschaften.");
  const switched = fields.filter((f) => isTagField(f) && !before.some((b) => b.id === f.id && isTagField(b)));
  for (const f of switched) {
    const old = before.find((b) => b.id === f.id);
    // Existing options become tags (with the permission to create them).
    const wanted = [...(old?.options || []), ...(f.options || [])].filter((o) => !!cleanTagName(o));
    await tagValues(user, page, wanted.slice(0, 1000), { strict: true });
    // Values of the records: under the tags' names (new ones created).
    if (old)
      for (const row of await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=?", page.id)) {
        const cells: Row["cells"] = JSON.parse(row.cells);
        const value = cells[f.id];
        if (value === undefined || value === null || value === "") continue;
        const next = await tagValues(user, page, value, { strict: true });
        if (JSON.stringify(next) === JSON.stringify(value)) continue;
        cells[f.id] = next;
        await run(
          "UPDATE rows SET cells=?,version=version+1,updated_at=?,updated_by=? WHERE id=?",
          JSON.stringify(cells), nowText(),
          user.id,
          row.id,
        );
      }
  }
  const names = await tagNames(page.workspace_id, page.space_id);
  for (const f of fields) {
    const old = before.find((b) => b.id === f.id);
    if (isTagField(f)) f.options = names;
    else if (old && isTagField(old) && (f.type === "multiselect" || f.type === "select")) {
      // Back to an own list: the tags in use first, then the others offered.
      const used = new Set<string>();
      for (const row of await all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=?", page.id)) {
        const cells: Row["cells"] = JSON.parse(row.cells);
        const value = cells[f.id];
        for (const v of Array.isArray(value) ? value : [value]) if (isCellText(v)) used.add(foldName(v));
      }
      const ordered = [...names.filter((n) => used.has(foldName(n))), ...names.filter((n) => !used.has(foldName(n)))];
      f.options = ordered.slice(0, TAG_FIELD_LIMIT);
      // The options keep the tags' colours (#242).
      const colors = new Map((await contextTags(page.workspace_id, page.space_id)).map((t) => [t.name, t.color]));
      f.optionColors = Object.fromEntries(f.options.flatMap((o) => (colors.has(o) ? [[o, colors.get(o)!]] : [])));
    } else if ((f.options?.length || 0) > TAG_FIELD_LIMIT) throw new HttpError(400, "Höchstens 100 Optionen.");
  }
}

// A database copied or restored (templates, archives, duplicates, versions):
// its tag-backed values become tags of this workspace where allowed (names
// that may not be created stay as they are) and its options follow.
export async function reconcileTagFields(user: Identity | null, pageId: string) {
  const db = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId);
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
  if (!db || !page) return;
  const fields: Field[] = JSON.parse(db.fields);
  if (!fields.some(isTagField)) return;
  if (await isEncryptedPage(page)) {
    await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields.map(({ tagOptions: _drop, ...f }) => f)), pageId);
    return;
  }
  const mayCreate = !user || (await canCreateTags(user, page.workspace_id, page.space_id) && !(await isGuest(user, page.workspace_id)));
  const tags = new Map((await contextTags(page.workspace_id, page.space_id)).map((t) => [foldName(t.name), t.name]));
  for (const row of await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=?", pageId)) {
    const cells: Row["cells"] = JSON.parse(row.cells);
    let changed = false;
    for (const f of fields.filter(isTagField)) {
      const value = cells[f.id];
      if (!Array.isArray(value) || !value.length) continue;
      const next = await flatMapAsync(value, async (v) => {
        if (!isCellText(v)) return [];
        const known = tags.get(foldName(v));
        if (known) return [known];
        const name = cleanTagName(v);
        if (!mayCreate || !name) return [v];
        try {
          await resolveTag(null, scopeOf(page), name);
          tags.set(foldName(name), name);
          return [name];
        } catch {
          return [v];
        }
      });
      if (JSON.stringify(next) !== JSON.stringify(value)) {
        cells[f.id] = [...new Set(next)];
        changed = true;
      }
    }
    if (changed) await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify(cells), row.id);
  }
  await syncTagFieldOptions(page.workspace_id);
}

// ---- Records with tags (tag view, search, guests) ----


