import { z } from "zod";
import { and, eq, ne, sql as q } from "drizzle-orm";
import { all, run, nowText, sql } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { dbContext } from "@/modules/platform/db-driver/context";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { twoWayRelationsTable } from "@/modules/platform/db-schema/two-way-relations";
import { relationChangesTable } from "./db-schema/relation-changes";
import { relationEndpointsTable } from "./db-schema/relation-endpoints";
import { relationInitializationsTable } from "./db-schema/relation-initializations";
import { relationSyncControlTable } from "./db-schema/relation-sync-control";
import { HttpError } from "@/modules/platform/http-error";
import { requirePage } from "@/modules/workspaces/permissions";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";
import { filterAsync } from "@/modules/shared/each-async";
export type RelationPair = {
  id: string;
  left_page: string;
  left_field: string;
  right_page: string;
  right_field: string;
};
export const relationPairSchema = z.object({
  id: z.string().uuid(),
  left_page: z.string().uuid(),
  left_field: z.string().min(1).max(500),
  right_page: z.string().uuid(),
  right_field: z.string().min(1).max(500),
});
// Raw: the whole pair, read as a RelationPair (archive manifests carry every column).
export async function relationPairs(pageId?: string) {
  return pageId
    ? await all<RelationPair>("SELECT * FROM two_way_relations WHERE left_page=? OR right_page=?", pageId, pageId)
    : await all<RelationPair>("SELECT * FROM two_way_relations");
}
export async function relationFields(pageId: string): Promise<Field[]> {
  const [row] = await orm
    .select({ fields: databasesTable.fields })
    .from(databasesTable)
    .where(eq(databasesTable.page_id, pageId))
    .limit(1);
  return JSON.parse(String(row?.fields || "[]"));
}
export async function insertRelationPair(pair: RelationPair) {
  if (
    pair.left_page === pair.right_page &&
    pair.left_field === pair.right_field
  )
    throw new HttpError(
      400,
      "Eine Rückrelation benötigt eine eigene Eigenschaft.",
    );
  for (const [page, field] of [
    [pair.left_page, pair.left_field],
    [pair.right_page, pair.right_field],
  ])
    if (
      (
        await orm
          .select({ pair_id: relationEndpointsTable.pair_id })
          .from(relationEndpointsTable)
          .where(and(eq(relationEndpointsTable.page_id, page), eq(relationEndpointsTable.field_id, field)))
          .limit(1)
      ).length
    )
      throw new HttpError(
        409,
        "Eigenschaft ist bereits bidirektional verknüpft.",
      );
  await orm.insert(twoWayRelationsTable).values({
    id: pair.id,
    left_page: pair.left_page,
    left_field: pair.left_field,
    right_page: pair.right_page,
    right_field: pair.right_field,
  });
  await orm.insert(relationEndpointsTable).values({ page_id: pair.left_page, field_id: pair.left_field, pair_id: pair.id });
  await orm.insert(relationEndpointsTable).values({ page_id: pair.right_page, field_id: pair.right_field, pair_id: pair.id });
}
// Initialize from the authoritative forward side. Existing independent relations are untouched.
export async function initializeRelationPair(pair: RelationPair) {
  const stored = (await relationPair(pair.id))!;
  await orm
    .insert(relationInitializationsTable)
    .values({
      pair_id: pair.id,
      reversed: stored.left_page === pair.left_page && stored.left_field === pair.left_field ? 0 : 1,
    })
    .onConflictDoUpdate({ target: relationInitializationsTable.pair_id, set: { reversed: q`excluded.reversed` } });
}
async function relationPair(id: string): Promise<RelationPair | undefined> {
  return (await orm.select().from(twoWayRelationsTable).where(eq(twoWayRelationsTable.id, id)).limit(1))[0];
}
const deleteRelationPair = (id: string) => orm.delete(twoWayRelationsTable).where(eq(twoWayRelationsTable.id, id));
const setSyncing = (syncing: number) =>
  orm.update(relationSyncControlTable).set({ syncing }).where(eq(relationSyncControlTable.id, 1));

const pairKeys = relationPairSchema.keyof().options;
export async function restoreRelationPairs(
  actor: Identity,
  pageId: string,
  input: z.util.JSONType | undefined,
) {
  if (input === undefined) return;
  const saved = z.array(relationPairSchema).max(80).parse(input);
  await flushRelationChanges(actor);
  for (const pair of saved) {
    if (pair.left_page !== pageId && pair.right_page !== pageId)
      throw new HttpError(400, "Ungültige Relationsversion.");
    for (const [page, field, target] of [
      [pair.left_page, pair.left_field, pair.right_page],
      [pair.right_page, pair.right_field, pair.left_page],
    ]) {
      const p = await requirePage(actor, page, true);
      if (p.locked)
        throw new HttpError(409, "Verknüpfte Datenbank ist schreibgeschützt.");
      const f = (await relationFields(page)).find((f) => f.id === field);
      if (f?.type !== "relation" || f.relationPage !== target)
        throw new HttpError(
          409,
          "Die Gegeneigenschaft wurde geändert. Relationsversion kann nicht wiederhergestellt werden.",
        );
    }
  }
  for (const pair of await relationPairs(pageId))
    if (!saved.some((p) => p.id === pair.id))
      await deleteRelationPair(pair.id);
  for (const pair of saved) {
    const existing = await relationPair(pair.id);
    if (existing && pairKeys.some((key) => existing[key] !== pair[key]))
      throw new HttpError(
        409,
        "Relationsversion kollidiert mit einer anderen Verknüpfung.",
      );
    if (!existing) await insertRelationPair(pair);
    await initializeRelationPair(
      pair.left_page === pageId
        ? pair
        : {
            ...pair,
            left_page: pair.right_page,
            left_field: pair.right_field,
            right_page: pair.left_page,
            right_field: pair.left_field,
          },
    );
  }
}
const ids = z.array(z.string().uuid()).max(500);
export async function flushRelationChanges(actor?: Identity) {
  // Removing/changing a relation property disconnects it, preserving the other property and values.
  const pairs = await relationPairs();
  const invalid = new Set(
    (await filterAsync(pairs, async (pair) => {
        const left = (await relationFields(pair.left_page)).find(
            (f) => f.id === pair.left_field,
          ),
          right = (await relationFields(pair.right_page)).find(
            (f) => f.id === pair.right_field,
          );
        return !(
          left?.type === "relation" &&
          left.relationPage === pair.right_page &&
          right?.type === "relation" &&
          right.relationPage === pair.left_page
        );
      }))
      .map((p) => p.id),
  );
  const initializations = new Map(
    (await orm.select().from(relationInitializationsTable)).map((p) => [p.pair_id, p.reversed]),
  );
  const changes = await orm.select().from(relationChangesTable);
  const patches = new Map<
    string,
    { id: string; page_id: string; cells: Row["cells"] }
  >();
  const writable = new Map<string, Page>();
  async function requireWrite(pageId: string) {
    if (writable.has(pageId)) return writable.get(pageId)!;
    if (!actor)
      throw new HttpError(403, "Relationsänderung erfordert eine Anmeldung.");
    const page = await requirePage(actor, pageId, true);
    if (page.locked)
      throw new HttpError(409, "Eine verknüpfte Datenbank ist schreibgeschützt.");
    writable.set(pageId, page);
    return page;
  }
  // A link mirrored into a record of the other side needs the same rights
  // as changing that record's property directly: the record (readonly,
  // private) and the property's write rule (#496).
  // Loaded on first use: modules/record-access/field-access.ts reaches this module through
  // modules/templates/page-templates.ts.
  const resolvers = new Map<string, (row: { id: string; access?: string; created_by?: string | null }) => string | null>();
  const fieldsChecked = new Set<string>();
  async function requireRowWrite(row: { id: string; page_id: string; access?: string; created_by?: string | null }, field: string) {
    const page = await requireWrite(row.page_id);
    const [{ rowRoleResolver }, { assertFieldsWritable }] = await Promise.all([import("@/modules/record-access/row-access"), import("@/modules/record-access/field-access")]);
    if (!resolvers.has(page.id)) resolvers.set(page.id, await rowRoleResolver(actor!, page));
    const role = resolvers.get(page.id)!(row);
    if (!role) throw new HttpError(404, "Datensatz nicht gefunden.");
    if (role === "viewer")
      throw new HttpError(403, "Dieser Eintrag ist für dich schreibgeschützt.");
    const key = page.id + ":" + field;
    if (fieldsChecked.has(key)) return;
    await assertFieldsWritable(actor!, page, await relationFields(page.id), [field]);
    fieldsChecked.add(key);
  }
  async function patchRow(rowId: string, pageId: string) {
    const key = pageId + ":" + rowId;
    if (!patches.has(key)) {
      const [row] = await orm
        .select({ id: rowsTable.id, page_id: rowsTable.page_id, cells: rowsTable.cells, access: rowsTable.access, created_by: rowsTable.created_by })
        .from(rowsTable)
        .where(and(eq(rowsTable.id, rowId), eq(rowsTable.page_id, pageId)))
        .limit(1)
        // Locked before it is read: a parallel sync that patches the same
        // record waits for this commit and reads its cells (READ COMMITTED),
        // instead of writing an older read back over this one's link.
        .for("update");
      if (!row) return undefined;
      // page_id matched pageId above.
      patches.set(key, { ...row, page_id: pageId, cells: JSON.parse(row.cells) });
    }
    return patches.get(key)!;
  }
  for (const pair of pairs) {
    // `source`: the record whose own change asks for the link (its other
    // side is checked like a direct edit); none for deletions and the
    // initialisation of a pair.
    const intents = new Map<
      string,
      { left: string; right: string; value: boolean; source?: string }
    >();
    if (initializations.has(pair.id) && !invalid.has(pair.id)) {
      await requireWrite(pair.left_page);
      await requireWrite(pair.right_page);
      const reversed = !!initializations.get(pair.id);
      const authoritativePage = reversed ? pair.right_page : pair.left_page,
        authoritativeField = reversed ? pair.right_field : pair.left_field;
      const inversePage = reversed ? pair.left_page : pair.right_page,
        inverseField = reversed ? pair.left_field : pair.right_field;
      // Clear stale edges first, then replace them from the restored/forward side.
      for (const row of await orm.select({ id: rowsTable.id, cells: rowsTable.cells }).from(rowsTable).where(eq(rowsTable.page_id, inversePage)))
        for (const target of ids.parse(
          JSON.parse(row.cells)[inverseField] || [],
        )) {
          const left = reversed ? row.id : target,
            right = reversed ? target : row.id;
          intents.set(left + ":" + right, { left, right, value: false });
        }
      for (const row of await orm.select({ id: rowsTable.id, cells: rowsTable.cells }).from(rowsTable).where(eq(rowsTable.page_id, authoritativePage)))
        for (const target of ids.parse(
          JSON.parse(row.cells)[authoritativeField] || [],
        )) {
          const left = reversed ? target : row.id,
            right = reversed ? row.id : target;
          intents.set(left + ":" + right, { left, right, value: true });
        }
    } else
      for (const change of changes)
        for (const reverse of [false, true]) {
          if (invalid.has(pair.id) && change.new_cells !== null) continue;
          const page = reverse ? pair.right_page : pair.left_page,
            field = reverse ? pair.right_field : pair.left_field;
          if (change.page_id !== page) continue;
          const old = change.old_cells
              ? JSON.parse(change.old_cells)[field]
              : [],
            next = change.new_cells ? JSON.parse(change.new_cells)[field] : [];
          if (JSON.stringify(old || []) === JSON.stringify(next || []))
            continue;
          const before = new Set(ids.parse(old || [])),
            after = new Set(ids.parse(next || []));
          for (const target of new Set([...before, ...after])) {
            if (before.has(target) === after.has(target)) continue;
            if (change.new_cells !== null) {
              await requireWrite(pair.left_page);
              await requireWrite(pair.right_page);
            }
            const left = reverse ? target : change.row_id,
              right = reverse ? change.row_id : target,
              key = left + ":" + right,
              value = after.has(target);
            const previous = intents.get(key);
            if (previous && previous.value !== value)
              throw new HttpError(409, "Widersprüchliche Relationsänderungen.");
            intents.set(key, {
              left,
              right,
              value,
              source: change.new_cells !== null ? change.row_id : undefined,
            });
          }
        }
    for (const intent of intents.values())
      for (const reverse of [false, true]) {
        const page = reverse ? pair.right_page : pair.left_page,
          field = reverse ? pair.right_field : pair.left_field;
        const row = await patchRow(reverse ? intent.right : intent.left, page),
          target = reverse ? intent.left : intent.right;
        if (!row) {
          if (intent.value)
            throw new HttpError(400, "Verknüpfter Eintrag fehlt.");
          continue;
        }
        const values = ids.parse(row.cells[field] || []);
        if (
          intent.source !== undefined &&
          row.id !== intent.source &&
          values.includes(target) !== intent.value
        )
          await requireRowWrite(row, field);
        const links = intent.value
          ? [...new Set([...values, target])]
          : values.filter((v) => v !== target);
        row.cells[field] = links;
        if (links.length > 500)
          throw new HttpError(400, "Maximal 500 Verknüpfungen pro Eintrag.");
      }
  }
  // Nothing to write: no write either. (Every transaction comes here before
  // its commit; toggling the control row each time would make all of them
  // write the same row – on PostgreSQL a REPEATABLE READ snapshot
  // (modules/platform/db-snapshot.ts) then fails with a serialization error whenever
  // another transaction committed meanwhile, and concurrent transactions
  // queue on that row.)
  if (!patches.size && !changes.length && !invalid.size && !initializations.size) return;
  await setSyncing(1);
  try {
    for (const row of patches.values()) {
      const cells = JSON.stringify(row.cells);
      if (cells.length > 200000)
        throw new HttpError(413, "Datensatz mit Rückrelationen ist zu groß.");
      await orm
        .update(rowsTable)
        .set({ cells, version: q`${rowsTable.version} + 1`, updated_at: nowText(), updated_by: actor?.id || null })
        .where(and(eq(rowsTable.id, row.id), ne(rowsTable.cells, cells)));
      await orm.update(pagesTable).set({ updated_at: nowText() }).where(eq(pagesTable.id, row.page_id));
    }
    for (const change of changes)
      if (change.old_version !== null)
        // Raw: sql.greatest is dialect SQL (MAX on SQLite).
        await run(
          `UPDATE rows SET version=${sql.greatest("version", "?")} WHERE id=?`,
          change.old_version + 1,
          change.row_id,
        );
    for (const pairId of invalid)
      await deleteRelationPair(pairId);
    await orm.delete(relationChangesTable);
    await orm.delete(relationInitializationsTable);
  } finally {
    await setSyncing(0);
  }
}
const actorId = z.string();
const transactionActor = z.custom<Identity>((actor) => z.util.isObject(actor) && actorId.safeParse(actor.id).success);

// Before every commit of both drivers (modules/platform/db-driver/context.ts).
// Registered here, where this module loads, not by modules/platform/db.ts –
// the platform must not import this higher layer. The opening of the
// database asserts the registration after the data steps and fails loudly
// without it (openSteps in modules/platform/db.ts), so an entry point that
// transacts without loading this module (through the data steps) does not
// skip the flush silently.
dbContext.hooks.beforeCommit = (actor) => flushRelationChanges(actor == null ? undefined : transactionActor.parse(actor));

// Portable archives/templates must contain a complete, symmetric relation graph.
export function validateRelationGraph(
  pairs: RelationPair[],
  databases: Map<
    string,
    { fields: Field[]; rows: { id: string; cells: Row["cells"] }[] }
  >,
) {
  const endpoints = new Set<string>(),
    pairIds = new Set<string>();
  for (const pair of pairs) {
    if (pairIds.has(pair.id))
      throw new HttpError(400, "Doppelte Relations-ID.");
    pairIds.add(pair.id);
    for (const reverse of [false, true]) {
      const page = reverse ? pair.right_page : pair.left_page,
        field = reverse ? pair.right_field : pair.left_field;
      const targetPage = reverse ? pair.left_page : pair.right_page,
        targetField = reverse ? pair.left_field : pair.right_field;
      const source = databases.get(page),
        target = databases.get(targetPage),
        property = source?.fields.find((f) => f.id === field);
      const key = page + ":" + field;
      if (
        endpoints.has(key) ||
        !target ||
        property?.type !== "relation" ||
        property.relationPage !== targetPage
      )
        throw new HttpError(
          400,
          "Ungültige Rückrelation im Archiv oder in der Vorlage.",
        );
      endpoints.add(key);
      const targets = new Map(target.rows.map((r) => [r.id, r]));
      for (const row of source!.rows)
        for (const rid of ids.parse(row.cells[field] || [])) {
          const other = targets.get(rid);
          if (
            !other ||
            !ids.parse(other.cells[targetField] || []).includes(row.id)
          )
            throw new HttpError(
              400,
              "Unvollständige Rückrelation im Archiv oder in der Vorlage.",
            );
        }
    }
  }
}
