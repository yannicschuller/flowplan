// A new database for a calendar synced both ways (#1752): "Neue Datenbank
// anlegen" in "Kalender verbinden" (modules/calendar/ui/calendar-wizard.tsx) sends
// calendarSync.map with `newDatabase` instead of a database and its view
// (modules/calendar/calendar-mappings.ts). Made in that command's transaction: when the sync
// is refused, there is no database either.
//
// It has what a synced event brings: title, start, end and location (the
// view maps it, #1035). The event's description becomes the record's page
// (modules/calendar/calendar-sync.ts), so it needs no property.
import { z } from "zod";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { one, run } from "@/modules/platform/db";
import { requirePlaintextSpace } from "@/modules/auth/e2ee-server";
import type { Field, Identity, View } from "@/modules/shared/types";
import { requireModuleIn } from "@/modules/feature-modules/workspace-modules";

const createdPage = z.object({ id: z.string() });

export const newCalendarDatabase = z.object({ spaceId: z.uuid(), title: z.string().trim().min(1).max(300) });

export function calendarDatabaseSetup() {
  return {
    fields: [
      { id: "title", name: ct("Titel", "Title"), type: "text" },
      { id: "start", name: ct("Datum", "Date"), type: "date" },
      { id: "end", name: ct("Ende", "End"), type: "date" },
      { id: "location", name: ct("Ort", "Location"), type: "text" },
    ] satisfies Field[],
    views: [
      { id: "calendar", name: ct("Kalender", "Calendar"), type: "calendar", filters: [], sorts: [], dateField: "start", endDateField: "end", eventText: { location: "location" }, default: true },
      { id: "table", name: ct("Tabelle", "Table"), type: "table", filters: [], sorts: [{ field: "start", direction: "asc" }] },
    ] satisfies View[],
  };
}

export async function createCalendarDatabase(user: Identity, input: z.infer<typeof newCalendarDatabase>) {
  const space = await one<{ workspace_id: string }>("SELECT workspace_id FROM spaces WHERE id=? AND deleted_at IS NULL", input.spaceId);
  if (!space) throw new HttpError(404, "Bereich nicht gefunden.");
  await requireModuleIn("calendar", space.workspace_id);
  await requirePlaintextSpace({ id: input.spaceId });
  // page.create checks the right to write in the space.
  const made = createdPage.parse(await registeredCommandRunner()(user, { action: "page.create", workspaceId: space.workspace_id, spaceId: input.spaceId, title: input.title, kind: "database", databaseKind: "empty" }, true));
  const setup = calendarDatabaseSetup();
  await run("UPDATE databases SET fields=?,views=? WHERE page_id=?", JSON.stringify(setup.fields), JSON.stringify(setup.views), made.id);
  await run("UPDATE pages SET icon=? WHERE id=?", "📅", made.id);
  return { pageId: made.id, viewId: setup.views[0].id };
}
