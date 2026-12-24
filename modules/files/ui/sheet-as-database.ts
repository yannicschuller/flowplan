"use client";
// "As database" (#779): a sheet of an uploaded .csv, .xlsx or .numbers as a
// new database next to the file's page (POST /api/files/<id>/sheet,
// modules/import-export/sheet-database.ts), which then opens; the file stays as it is. From
// the spreadsheet viewer (modules/viewers/ui/sheet-viewer-dialog.tsx, the sheet it
// shows) and the media library's menu (#796, the first sheet).
import { errorText } from "@/modules/platform/error-message";
import { showToast } from "@/modules/ui/ui/toast";
import { api } from "@/modules/ui/ui/ui";
import { viewerEntryLeft } from "@/modules/ui/ui/use-viewer-entry";

type T = (de: string, en: string) => string;

// True once the database is there and opening (`done` runs first); a
// refusal is shown as a toast.
export async function sheetAsDatabase(src: string, t: T, choice = { sheet: 0, header: true }, done?: () => void) {
  try {
    const created = await api<{ id: string; title: string; rows: number; truncated: boolean }>(`${src}/sheet`, choice);
    window.dispatchEvent(new Event("flowplan:pages-changed"));
    done?.();
    // The viewer's step of the history goes first (#1639).
    await viewerEntryLeft();
    window.location.hash = `page=${created.id}`;
    showToast({
      text: t(`Datenbank „${created.title}“ erstellt.`, `Database “${created.title}” created.`),
      detail: created.truncated
        ? t("Übernommen wurden höchstens die ersten 5.000 Zeilen und 200 Spalten des Blatts.", "At most the first 5,000 rows and 200 columns of the sheet were taken over.")
        : t("Die Datei bleibt unverändert.", "The file stays unchanged."),
    });
    return true;
  } catch (e) {
    showToast({ text: errorText(e), tone: "error" });
    return false;
  }
}
