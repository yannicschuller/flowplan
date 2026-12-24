// What the relation picker's filter asks (#1694): which records of the
// linked database match, judged here because the picker only has their
// titles. Read with the person's own rights, like the database itself:
//   - records they may not see are never among the ids (queryDatabaseRows()),
//   - a condition on a property hidden from them is refused with the same
//     answer as one on a property that does not exist – the matching records
//     would tell its values,
//   - formulas and rollups are computed from what they may see.
import { HttpError } from "@/modules/platform/http-error";
import { all } from "@/modules/platform/db";
import type { readJsonLimited } from "@/modules/platform/request-body";
import { toPlain } from "@/modules/shared/inline-markdown";
import { cellText } from "@/modules/shared/cell-text";
import { queryDatabaseRows } from "./database-query";
import { visibleRows } from "@/modules/record-access/row-access";
import { readableDatabase } from "./view-rows";
import { matchingSchema, type MatchingAnswer } from "@/modules/database-model/relation-matching-schema";
import type { FilterNode, Identity, Row } from "@/modules/shared/types";

type RequestBody = Awaited<ReturnType<typeof readJsonLimited>>;

const filteredBy = (node: FilterNode): string[] => (node.kind === "condition" ? [node.field] : node.rules.flatMap(filteredBy));

export async function matchingRecords(user: Identity, pageId: string, input: RequestBody): Promise<MatchingAnswer> {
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
  const title = stored.fields[0]?.id || "title";
  const records = (await all<Row & { cells: string }>("SELECT * FROM rows WHERE page_id=? ORDER BY position", target)).map((r): Row => ({ ...r, cells: JSON.parse(r.cells) }));
  return (await visibleRows(user, page, records)).map((r) => ({ id: r.id, title: toPlain(cellText(r.cells[title])) }));
}
