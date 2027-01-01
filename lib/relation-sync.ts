import { z } from "zod";
import { all, one, run, nowText, sql } from "./db";
import { readerThread } from "./db-driver/context";
import { HttpError } from "./auth";
import { requirePage } from "./permissions";
import type { Field, Identity, Page } from "./types";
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
export async function relationPairs(pageId?: string) {
  return pageId
    ? (await all<RelationPair>(
        "SELECT * FROM two_way_relations WHERE left_page=? OR right_page=?",
        pageId,
        pageId,
      ))
    : (await all<RelationPair>("SELECT * FROM two_way_relations"));
}
export async function relationFields(pageId: string): Promise<Field[]> {
  return JSON.parse(
    String(
      (await one("SELECT fields FROM databases WHERE page_id=?", pageId))?.fields ||
        "[]",
    ),
  );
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
      await one(
        "SELECT pair_id FROM relation_endpoints WHERE page_id=? AND field_id=?",
        page,
        field,
      )
    )
      throw new HttpError(
        409,
        "Eigenschaft ist bereits bidirektional verknüpft.",
      );
  await run(
    "INSERT INTO two_way_relations VALUES(?,?,?,?,?)",
    pair.id,
    pair.left_page,
    pair.left_field,
    pair.right_page,
    pair.right_field,
  );
  await run(
    "INSERT INTO relation_endpoints VALUES(?,?,?)",
    pair.left_page,
    pair.left_field,
    pair.id,
  );
  await run(
    "INSERT INTO relation_endpoints VALUES(?,?,?)",
    pair.right_page,
    pair.right_field,
    pair.id,
  );
}
// Initialize from the authoritative forward side. Existing independent relations are untouched.
export async function initializeRelationPair(pair: RelationPair) {
  const stored = (await one<RelationPair>(
    "SELECT * FROM two_way_relations WHERE id=?",
    pair.id,
  ))!;
  await run(
    "INSERT INTO relation_initializations VALUES(?,?) ON CONFLICT(pair_id) DO UPDATE SET reversed=excluded.reversed",
    pair.id,
    stored.left_page === pair.left_page && stored.left_field === pair.left_field
      ? 0
      : 1,
  );
}

export async function restoreRelationPairs(
  actor: Identity,
  pageId: string,
  input: unknown,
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
      await run("DELETE FROM two_way_relations WHERE id=?", pair.id);
  for (const pair of saved) {
    const existing = await one<RelationPair>(
      "SELECT * FROM two_way_relations WHERE id=?",
      pair.id,
    );
    if (
      existing &&
      Object.keys(pair).some(
        (key) =>
          existing[key as keyof RelationPair] !==
          pair[key as keyof RelationPair],
      )
    )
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

export const pairedFields = async (pageId: string, fieldIds: string[]) =>
  (await all<{ field_id: string }>("SELECT field_id FROM relation_endpoints WHERE page_id=?", pageId)).some((e) => fieldIds.includes(e.field_id));

// "Rückgängig" of a relation that was removed or became another type: its
// values are back, and here the two sides follow each other again. `input`:
// the pairs of the version from before, `fieldIds`: the properties that came
// back. Links made on the other side meanwhile join in. Left as two
// independent properties when the other side changed too, or when this person
// may not write there – their own values are back all the same.
export async function reconnectPairs(actor: Identity, pageId: string, input: unknown, fieldIds: ReadonlySet<string>) {
  const saved = z.array(relationPairSchema).max(80).safeParse(input);
  for (const pair of saved.data ?? []) {
    const flipped = !(pair.left_page === pageId && fieldIds.has(pair.left_field));
    const here = flipped ? { page: pair.right_page, field: pair.right_field } : { page: pair.left_page, field: pair.left_field },
      there = flipped ? { page: pair.left_page, field: pair.left_field } : { page: pair.right_page, field: pair.right_field };
    if (here.page !== pageId || !fieldIds.has(here.field)) continue;
    if (await one("SELECT id FROM two_way_relations WHERE id=?", pair.id)) continue;
    if ((await pairedFields(here.page, [here.field])) || (await pairedFields(there.page, [there.field]))) continue;
    const page = await requirePage(actor, there.page, true).catch(() => null);
    if (!page || page.locked) continue;
    const other = (await relationFields(there.page)).find((f) => f.id === there.field),
      own = (await relationFields(pageId)).find((f) => f.id === here.field);
    if (other?.type !== "relation" || other.relationPage !== pageId || own?.type !== "relation" || own.relationPage !== there.page) continue;
    const linked = new Map<string, string[]>();
    const present = new Set<string>();
    for (const row of await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=?", there.page)) {
      present.add(row.id);
      for (const id of ids.safeParse(JSON.parse(row.cells)[there.field] || []).data ?? []) linked.set(id, [...(linked.get(id) ?? []), row.id]);
    }
    for (const row of await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=?", pageId)) {
      const cells = JSON.parse(row.cells);
      const was = ids.safeParse(cells[here.field] || []).data ?? [];
      // Records deleted meanwhile cannot be linked again.
      const now = [...new Set([...was, ...(linked.get(row.id) ?? [])])].filter((id) => present.has(id)).slice(0, 500);
      if (JSON.stringify(now) !== JSON.stringify(was)) await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ ...cells, [here.field]: now }), row.id);
    }
    await insertRelationPair(pair);
    await initializeRelationPair({ ...pair, left_page: here.page, left_field: here.field, right_page: there.page, right_field: there.field });
  }
}
const ids = z.array(z.string().uuid()).max(500);
export async function flushRelationChanges(actor?: Identity) {
  // Every transaction of the instance comes here before its commit, and
  // most changed neither a linked record nor the properties of a paired
  // database (the triggers of relation_changes and relation_schema_changes
  // note both): one look, and nothing of the pairs is read. A worker thread
  // only reads: what it finds noted is for the next writer.
  if (readerThread() || !(await one("SELECT 1 AS noted WHERE EXISTS(SELECT 1 FROM relation_changes) OR EXISTS(SELECT 1 FROM relation_schema_changes) OR EXISTS(SELECT 1 FROM relation_initializations)"))) return;
  const initializations = new Map(
    (await all<{ pair_id: string; reversed: number }>(
      "SELECT * FROM relation_initializations",
    )).map((p) => [p.pair_id, p.reversed]),
  );
  const changes = await all<{
    row_id: string;
    page_id: string;
    old_cells: string | null;
    new_cells: string | null;
    old_version: number | null;
  }>("SELECT * FROM relation_changes");
  const schemas = (await all<{ page_id: string }>("SELECT page_id FROM relation_schema_changes")).map((s) => s.page_id);
  // The pairs of these databases, with the properties of both sides.
  const pages = JSON.stringify([...new Set([...schemas, ...changes.map((c) => c.page_id)])]);
  const pairs = await all<RelationPair>(
    `SELECT * FROM two_way_relations WHERE left_page IN ${sql.jsonValues()} OR right_page IN ${sql.jsonValues()} OR id IN (SELECT pair_id FROM relation_initializations)`,
    pages,
    pages,
  );
  const fieldsOf = new Map(
    (pairs.length
      ? await all<{ page_id: string; fields: string }>(
          `SELECT page_id,fields FROM databases WHERE page_id IN ${sql.jsonValues()}`,
          JSON.stringify([...new Set(pairs.flatMap((p) => [p.left_page, p.right_page]))]),
        )
      : []
    ).map((d) => [d.page_id, JSON.parse(d.fields || "[]") as Field[]]),
  );
  // Removing/changing a relation property disconnects it, preserving the other property and values.
  const invalid = new Set(
    pairs
      .filter((pair) => {
        const left = fieldsOf.get(pair.left_page)?.find((f) => f.id === pair.left_field),
          right = fieldsOf.get(pair.right_page)?.find((f) => f.id === pair.right_field);
        return !(
          left?.type === "relation" &&
          left.relationPage === pair.right_page &&
          right?.type === "relation" &&
          right.relationPage === pair.left_page
        );
      })
      .map((p) => p.id),
  );
  const patches = new Map<
    string,
    { id: string; page_id: string; cells: Record<string, unknown> }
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
  // Loaded on first use: lib/field-access.ts reaches this module through
  // lib/page-templates.ts.
  const resolvers = new Map<string, (row: { id: string; access?: string; created_by?: string | null }) => string | null>();
  const fieldsChecked = new Set<string>();
  async function requireRowWrite(row: { id: string; page_id: string; access?: string; created_by?: string | null }, field: string) {
    const page = await requireWrite(row.page_id);
    const [{ rowRoleResolver }, { assertFieldsWritable }] = await Promise.all([import("./row-access"), import("./field-access")]);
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
      const row = await one<{ id: string; page_id: string; cells: string; access: string; created_by: string | null }>(
        "SELECT id,page_id,cells,access,created_by FROM rows WHERE id=? AND page_id=?",
        rowId,
        pageId,
      );
      if (!row) return undefined;
      patches.set(key, { ...row, cells: JSON.parse(row.cells) });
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
      for (const row of await all<{ id: string; cells: string }>(
        "SELECT id,cells FROM rows WHERE page_id=?",
        inversePage,
      ))
        for (const target of ids.parse(
          JSON.parse(row.cells)[inverseField] || [],
        )) {
          const left = reversed ? row.id : target,
            right = reversed ? target : row.id;
          intents.set(left + ":" + right, { left, right, value: false });
        }
      for (const row of await all<{ id: string; cells: string }>(
        "SELECT id,cells FROM rows WHERE page_id=?",
        authoritativePage,
      ))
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
        row.cells[field] = intent.value
          ? [...new Set([...values, target])]
          : values.filter((v) => v !== target);
        if ((row.cells[field] as string[]).length > 500)
          throw new HttpError(400, "Maximal 500 Verknüpfungen pro Eintrag.");
      }
  }
  if (schemas.length) await run(`DELETE FROM relation_schema_changes WHERE page_id IN ${sql.jsonValues()}`, JSON.stringify(schemas));
  // Nothing to write: no write either. (Toggling the control row each time
  // would make every transaction write the same row – on PostgreSQL a
  // REPEATABLE READ snapshot (lib/db-snapshot.ts) then fails with a
  // serialization error whenever another transaction committed meanwhile,
  // and concurrent transactions queue on that row.)
  if (!patches.size && !changes.length && !invalid.size && !initializations.size) return;
  await run("UPDATE relation_sync_control SET syncing=1 WHERE id=1");
  try {
    for (const row of patches.values()) {
      const cells = JSON.stringify(row.cells);
      if (cells.length > 200000)
        throw new HttpError(413, "Datensatz mit Rückrelationen ist zu groß.");
      await run(
        "UPDATE rows SET cells=?,version=version+1,updated_at=?,updated_by=? WHERE id=? AND cells!=?",
        cells, nowText(),
        actor?.id || null,
        row.id,
        cells,
      );
      await run(
        "UPDATE pages SET updated_at=? WHERE id=?", nowText(),
        row.page_id,
      );
    }
    for (const change of changes)
      if (change.old_version !== null)
        await run(
          `UPDATE rows SET version=${sql.greatest("version", "?")} WHERE id=?`,
          change.old_version + 1,
          change.row_id,
        );
    for (const pairId of invalid)
      await run("DELETE FROM two_way_relations WHERE id=?", pairId);
    await run("DELETE FROM relation_changes");
    await run("DELETE FROM relation_initializations");
  } finally {
    await run("UPDATE relation_sync_control SET syncing=0 WHERE id=1");
  }
}

// Portable archives/templates must contain a complete, symmetric relation graph.
export function validateRelationGraph(
  pairs: RelationPair[],
  databases: Map<
    string,
    { fields: Field[]; rows: { id: string; cells: Record<string, unknown> }[] }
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
