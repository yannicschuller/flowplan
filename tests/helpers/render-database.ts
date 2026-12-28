// Draws a whole database view to HTML without a browser, lazy parts
// included, for tests over every view: what a person with certain rights is
// offered, what a value reads like. Effects do not run.
import { registerHooks } from "node:module";
import { createElement } from "react";
import type { Field, Row, View } from "../../modules/shared/types";

registerHooks({
  resolve: (name, context, next) =>
    name === "next/error"
      ? { url: "data:text/javascript,export const catchError=()=>({children})=>children;export default ()=>null", shortCircuit: true }
      : /\/lazy-view$/.test(name)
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
export const makeRow = (n: number, cells: Record<string, unknown>, more: Partial<Row> = {}) =>
  ({ id: rowId(n), page_id: DATABASE_ID, cells, position: n, number: n, version: 1, created_at: "2026-12-01 10:00:00", updated_at: "2026-12-01 10:00:00", created_by: "anna", updated_by: "anna", ...more }) as unknown as Row;

export async function renderDatabase(input: {
  fields: Field[];
  rows: Row[];
  view: Partial<View> & { type: View["type"] };
  data?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  props?: Record<string, unknown>;
}) {
  const view = { id: "view", name: "Ansicht", filters: [], sorts: [], ...input.view };
  const { prelude } = await prerender(
    createElement(QueryClientProvider, { client: new QueryClient() }, createElement(DatabaseView as never, {
      data: {
        database: { page_id: DATABASE_ID, fields: input.fields, views: [view], version: 1, settings: input.settings || {} },
        rows: input.rows, comments: [], related: {}, relatedSchemas: {}, role: "editor", rowTemplates: [], images: [], files: [],
        ...input.data,
      },
      page: { id: DATABASE_ID, title: "Datenbank", kind: "database", workspace_id: "w", space_id: "s", locked: 0 },
      userId: "anna", members: [{ id: "anna", name: "Anna Schmidt" }], pages: [], editable: true,
      mutate: async () => null, onRefresh: async () => {}, onError: () => {},
      ...input.props,
    } as never)),
  );
  return await new Response(prelude as ReadableStream).text();
}
