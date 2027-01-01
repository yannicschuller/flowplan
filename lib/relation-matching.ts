// What the relation picker's filter asks (#1694): which records of the
// linked database match, judged here because the picker only has their
// titles. Read with the person's own rights, like the database itself:
//   - records they may not see are never among the ids (queryDatabaseRows()),
//   - a condition on a property hidden from them is refused with the same
//     answer as one on a property that does not exist – the matching records
//     would tell its values,
//   - formulas and rollups are computed from what they may see.
import { mapAsync } from "./each-async";
import { recordTitle } from "./record-title";
import { HttpError } from "./auth";
import { all } from "./db";
import { toPlain } from "./inline-markdown";
import { queryDatabaseRows } from "./database-query";
import { visibleRows } from "./row-access";
import { readableDatabase } from "./row-window";
import { matchingSchema, type MatchingAnswer } from "./relation-matching-schema";
import type { FilterNode, Identity, Row } from "./types";

const filteredBy = (node: FilterNode): string[] => (node.kind === "condition" ? [node.field] : node.rules.flatMap(filteredBy));

export async function matchingRecords(user: Identity, pageId: string, input: unknown): Promise<MatchingAnswer> {
  const { filter, relation } = matchingSchema.parse(input);
  const { page, role, fields } = await readableDatabase(user, pageId);
  const visible = new Map(fields.map((f) => [f.id, f]));
  const answer: MatchingAnswer = {};
  if (filter) {
    if (filteredBy(filter).some((id) => !visible.has(id))) throw new HttpError(400, "Eigenschaft nicht gefunden.");
    const found = await queryDatabaseRows(user, page, fields, { filters: [], filterGroup: filter, sorts: [] }, { role, cells: [] });
    answer.ids = found.rows.map((r) => r.id);
  }
  if (relation !== undefined) {
    const field = visible.get(relation);
    if (field?.type !== "relation" || !field.relationPage) throw new HttpError(400, "Eigenschaft nicht gefunden.");
    answer.titles = await relationTitles(user, page.workspace_id, field.relationPage);
  }
  return answer;
}

// The records a relation can hold, by the title the app shows; none where
// the person cannot open that database.
async function relationTitles(user: Identity, workspaceId: string, target: string) {
  let database: Awaited<ReturnType<typeof readableDatabase>>;
  try {
    database = await readableDatabase(user, target);
  } catch (e) {
    if (e instanceof HttpError) return [];
    throw e;
  }
  const { page, stored } = database;
  if (page.workspace_id !== workspaceId) return [];
  const names = new Map<string, string>();
  const records = (await all<Row & { cells: string }>("SELECT * FROM rows WHERE page_id=? ORDER BY position", target)).map((r) => ({ ...r, cells: JSON.parse(r.cells) as Row["cells"] }));
  return await mapAsync(await visibleRows(user, page, records), async (r) => ({ id: r.id, title: toPlain(await recordTitle(stored.fields, r.cells, undefined, { reader: user, names })) }));
}
