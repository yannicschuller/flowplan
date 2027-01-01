// A whole database view that lives in a page without a browser
// (react-page.ts): its effects run, it is drawn again with new records, and
// what it sends waits for the test's answer.
import { registerHooks } from "node:module";
import { createElement } from "react";
import { mount, pass } from "./react-page";
import type { Field, Row, View } from "../../lib/types";

registerHooks({
  resolve: (name, context, next) =>
    name === "next/error" ? { url: "data:text/javascript,export const catchError=()=>({children})=>children;export default ()=>null", shortCircuit: true } : next(name, context),
});
// happy-dom has none; the ids here need no escaping.
(globalThis as { CSS?: unknown }).CSS ??= { escape: String };
// Nor the rows of a table's parts.
for (const tag of ["thead", "tbody", "tfoot"]) {
  const part = Object.getPrototypeOf(document.createElement(tag));
  if (!("rows" in part)) Object.defineProperty(part, "rows", { configurable: true, get: (): Element[] => [] });
}
const { default: DatabaseView } = await import("../../components/database-view");

export const DATABASE_ID = "00000000-0000-4000-8000-0000000000db";
const none: never[] = [];
const nothing = {};
const members = [{ id: "anna", name: "Anna Schmidt" }];

export async function mountDatabase(input: { fields: Field[]; rows: Row[]; view: Partial<View>; version?: number; data?: Record<string, unknown>; props?: Record<string, unknown> }) {
  const page = mount();
  const views = [{ id: "view", name: "Ansicht", type: "table", filters: [], sorts: [], ...input.view }] as View[];
  let now = { rows: input.rows, views, version: input.version ?? 1, data: input.data ?? nothing };
  // A new object around the same parts on every drawing, as its callers do.
  const draw = (next: Partial<typeof now> = {}) => {
    now = { ...now, ...next };
    return page.draw(
      createElement(DatabaseView as never, {
        data: {
          database: { page_id: DATABASE_ID, fields: input.fields, views: now.views, version: now.version, settings: nothing },
          rows: now.rows, comments: none, related: nothing, relatedSchemas: nothing, role: "editor", rowTemplates: none, images: none, files: none, ...now.data,
        },
        page: { id: DATABASE_ID, title: "Datenbank", kind: "database", workspace_id: "w", space_id: "s", locked: 0 },
        userId: "anna", members, pages: none, editable: true, viewEditable: true, mutate: async () => null, onRefresh: async () => {}, onError: () => {},
        ...input.props,
      } as never),
    );
  };
  await draw();
  await pass(60);
  return { ...page, draw };
}
