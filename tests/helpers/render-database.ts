// Draws a whole database view to HTML without a browser, lazy parts
// included, for tests over every view: what a person with certain rights is
// offered, what a value reads like. Effects do not run.
import { registerHooks } from "node:module";
import { createElement, type ComponentProps } from "react";
import type { DatabaseData } from "../../modules/database-model/database-data";
import type { Database, Field, Page, Row, View } from "../../modules/shared/types";

registerHooks({
  resolve: (name, context, next) =>
    name === "next/error"
      ? { url: "data:text/javascript,export const catchError=()=>({children})=>children;export default ()=>null", shortCircuit: true }
      : name.endsWith("/lazy-view")
        ? { url: new URL("./next-dynamic.ts", import.meta.url).href, shortCircuit: true }
        : next(name, context),
  load: (url, context, next) => (/\.css(\?|$)/.test(url) ? { format: "module", source: "export default {}", shortCircuit: true } : next(url, context)),
});
const { prerender } = await import("react-dom/static");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
// The fork's hosts take their parts from slots.
await import("../../modules/app-shell/ui/host-registration");
const { default: DatabaseView } = await import("../../modules/screens/ui/database-view");

export const DATABASE_ID = "00000000-0000-4000-8000-0000000000db";
export const rowId = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
export const makeRow = (n: number, cells: Row["cells"], more: Partial<Row> = {}): Row =>
  ({ id: rowId(n), page_id: DATABASE_ID, cells, position: n, number: n, version: 1, created_at: "2026-12-01 10:00:00", updated_at: "2026-12-01 10:00:00", created_by: "anna", updated_by: "anna", ...more });
export const makePage = (more: Partial<Page> = {}): Page =>
  ({ id: DATABASE_ID, workspace_id: "w", space_id: "s", parent_id: null, title: "Datenbank", icon: "", cover: "", kind: "database", position: 0, deleted_at: null, created_by: "anna", updated_at: "2026-12-01 10:00:00", locked: 0, public_token: null, full_width: 0, font: "", ...more });

export async function renderDatabase(input: {
  fields: Field[];
  rows: Row[];
  view: Partial<View> & { type: View["type"] };
  data?: Partial<DatabaseData>;
  settings?: Database["settings"];
  props?: Partial<ComponentProps<typeof DatabaseView>>;
}) {
  const view: View = { id: "view", name: "Ansicht", filters: [], sorts: [], ...input.view };
  const { prelude } = await prerender(
    createElement(QueryClientProvider, { client: new QueryClient() }, createElement(DatabaseView, {
      data: {
        database: { page_id: DATABASE_ID, fields: input.fields, views: [view], version: 1, settings: input.settings || {} },
        rows: input.rows, comments: [], related: {}, relatedSchemas: {}, role: "editor", rowTemplates: [], images: [], files: [], form: null,
        ...input.data,
      },
      page: makePage(),
      userId: "anna", members: [{ id: "anna", name: "Anna Schmidt", email: "anna@example.org", disabled: 0 }], pages: [], editable: true,
      mutate: async () => null, onRefresh: async () => {}, onError: () => {},
      ...input.props,
    })),
  );
  return await new Response(prelude).text();
}
