// The database view "Flowlet" (#1318, modules/shared/flowlet-surfaces.ts) as the
// server stores it: `view.flowlet` in the database's views. Which block it
// shows is a setting of the view (database.update, like every other); its
// state and data sources come through database.flowlet and do not count the
// database's version on – a frame that saves its state must not make
// everybody else's change of the database fail.
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { nowText, one, run } from "@/modules/platform/db";
import { flowletPatchSchema, keepStored } from "@/modules/shared/flowlet-surfaces";
import type { Page, View } from "@/modules/shared/types";

// Before views are stored (database.update): state and bindings as they are.
export function keepFlowletViews(next: View[], stored: readonly View[]) {
  for (const view of next) {
    if (!view.flowlet) continue;
    view.flowlet = keepStored(view.flowlet, stored.find((v) => v.id === view.id)?.flowlet);
  }
}
// database.flowlet {pageId, viewId, data?, bindings?}, inside the command's
// transaction; the caller checked editor rights and locks.
export async function saveFlowletView(page: Page, input: { viewId?: unknown; data?: unknown; bindings?: unknown }) {
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  const viewId = z.string().min(1).max(100).parse(input.viewId);
  const patch = flowletPatchSchema.parse({ data: input.data, bindings: input.bindings });
  const views = JSON.parse((await one<{ views: string }>("SELECT views FROM databases WHERE page_id=?", page.id))?.views || "[]") as View[];
  const view = views.find((v) => v.id === viewId);
  if (!view?.flowlet) throw new HttpError(404, "Ansicht nicht gefunden.");
  view.flowlet = { ...view.flowlet, ...(patch.data !== undefined ? { data: patch.data } : {}), ...(patch.bindings !== undefined ? { bindings: patch.bindings } : {}) };
  await run("UPDATE databases SET views=? WHERE page_id=?", JSON.stringify(views), page.id);
  await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), page.id);
  return { ok: true };
}
