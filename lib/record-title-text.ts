// A record's title as text, the way the table's first column shows it
// (#529): people by name, a date "23.11.2026", a number with its unit, a
// formula's result. For the views, client-safe; notifications, reminders and
// widgets have the server's own (lib/record-title.ts).
import { cellText } from "./cell-text";
import type { CellLabelContext } from "./cell-label";
import { computedCells } from "./database";
import { titleDisplayText, titleMode } from "./title-input";
import type { Field, Row } from "./types";

// `calculated`: the record comes with the results of its formulas and
// rollups, without the values they are made of (a dashboard's chart).
type Context = Omit<CellLabelContext, "related" | "schemas"> & { related?: Record<string, Row[]>; schemas?: Record<string, Field[]>; calculated?: boolean };

// `schemas`: the properties of related databases a calculated title is
// worked out with, where they are not those of the labels.
export function recordTitleText(row: Row, fields: Field[], context: Context, schemas = context.schemas): string {
  const field = fields[0];
  if (!field) return cellText(row.cells.title);
  const mode = titleMode(field);
  if (mode === "text") return cellText(row.cells[field.id]);
  return titleDisplayText(field, mode === "readonly" && !context.calculated ? computedCells(row, fields, context.related, schemas)[field.id] : row.cells[field.id], context);
}
