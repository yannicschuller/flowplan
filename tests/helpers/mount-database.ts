// A whole database view that lives in a page without a browser
// (react-page.ts): its effects run, it is drawn again with new records, and
// what it sends waits for the test's answer.
import { registerHooks } from "node:module";
import { createElement, useState } from "react";
import { act, mount, pass } from "./react-page";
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

type Now = { rows: Row[]; views: View[]; version: number; data: Record<string, unknown> };
export async function mountDatabase(input: { fields: Field[]; rows: Row[]; view: Partial<View>; version?: number; data?: Record<string, unknown>; props?: Record<string, unknown> }) {
  const page = mount();
  const first: Now = { rows: input.rows, views: [{ id: "view", name: "Ansicht", type: "table", filters: [], sorts: [], ...input.view }] as View[], version: input.version ?? 1, data: input.data ?? nothing };
  let now = first;
  let change: (next: (now: Now) => Now) => void = () => {};
  function Page() {
    const [state, setState] = useState(first);
    now = state;
    change = setState;
    // A new object around the same parts on every drawing, as its callers do.
    return createElement(DatabaseView as never, {
      data: {
        database: { page_id: DATABASE_ID, fields: input.fields, views: state.views, version: state.version, settings: nothing },
        rows: state.rows, comments: none, related: nothing, relatedSchemas: nothing, role: "editor", rowTemplates: none, images: none, files: none, ...state.data,
      },
      page: { id: DATABASE_ID, title: "Datenbank", kind: "database", workspace_id: "w", space_id: "s", locked: 0 },
      userId: "anna", members, pages: none, editable: true, viewEditable: true, mutate: async () => null, onRefresh: async () => {}, onError: () => {},
      // A large database's records as the view loads them
      // (components/workspace-app.tsx setPageRows).
      ...(state.data.rowsPaged
        ? {
            onRows: (update: (rows: Row[], info: unknown) => { rows: Row[]; info: unknown }) =>
              setState((d) => {
                const next = update(d.rows, d.data.rowsWindow);
                return { ...d, rows: next.rows, data: { ...d.data, rowsWindow: next.info } };
              }),
          }
        : {}),
      ...input.props,
    } as never);
  }
  await page.draw(createElement(Page));
  await pass(60);
  return { ...page, now: () => now, draw: (next: Partial<Now> = {}) => act(async () => change((d) => ({ ...d, ...next }))) };
}
