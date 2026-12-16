// The size limit of imports in the browser (#855) and what a refused
// import says – pure, for modules/files/ui/import-client.ts and its callers
// (Settings → Import & Export, the introduction) and the tests.
import { errorMessage } from "@/modules/platform/error-message";
import { z } from "zod";
import type { Bootstrap } from "@/modules/shared/types";

// The bootstrap's limits of the person (as modules/admin/limits-summary.ts names them).
type MyLimits = NonNullable<Bootstrap["myLimits"]>;

type T = (de: string, en: string) => string;

// The largest file an import takes (the bootstrap's myLimits, #855) and
// who can raise it: the page refuses a larger file before uploading it.
// The server refuses it too (modules/import-export/importers/upload.ts), but only once the
// upload started – and behind some reverse proxies the browser never sees
// that early answer: the upload stops at 1 %.
export type ImportLimit = { mb: number; fixed: boolean; admin: boolean; more: boolean };
export const importLimitOf = (limits: MyLimits | null | undefined): ImportLimit | null =>
  limits?.importMb ? { mb: limits.importMb, fixed: !!limits.importMbFixed, admin: !!limits.admin, more: !!limits.moreUrl } : null;

const MB = 1024 * 1024;
// What helps with a file too large: smaller parts, or a higher limit from
// whoever sets it.
function remedy(t: T, limit: ImportLimit | null) {
  const split = t(
    "Teile den Export in mehrere kleinere ZIPs auf – einen Obsidian-Tresor etwa ordnerweise; große Anhänge wie Videos kannst du auch weglassen und später hochladen.",
    "Split the export into several smaller ZIPs – an Obsidian vault folder by folder, for example; you can also leave out large attachments such as videos and upload them later.",
  );
  const ask = t("Oder bitte die Administration um eine höhere Grenze.", "Or ask the administration for a higher limit.");
  const higher = !limit
    ? ask
    : limit.admin
      ? limit.fixed
        ? t("Oder erhöhe FLOWPLAN_IMPORT_MAX_MB.", "Or raise FLOWPLAN_IMPORT_MAX_MB.")
        : t(
            "Oder erhöhe die größte Datei beim Hochladen (Einstellungen → Instanz → Grenzen & Aufbewahrung); die Grenze für Importe folgt ihr bis 1024 MB.",
            "Or raise the largest upload (Settings → Instance → Limits & retention); the import limit follows it up to 1024 MB.",
          )
      : limit.more && !limit.fixed
        ? t("Oder hol dir eine höhere Grenze über „Mehr Speicher oder KI?“ unter Einstellungen → Speicher & KI.", "Or get a higher limit through “More storage or AI?” under Settings → Storage & AI.")
        : ask;
  return `${split} ${higher}`;
}
// The limit next to the file buttons: known before choosing a file.
export const importLimitLine = (t: T, limit: ImportLimit | null) =>
  limit ? t(`Für dich gilt beim Import: höchstens ${limit.mb} MB je Datei.`, `Your import limit: at most ${limit.mb} MB per file.`) : "";
// The refusal before uploading; null when the file fits.
export function importTooLargeText(t: T, file: { size: number }, limit: ImportLimit | null) {
  if (!limit || file.size <= limit.mb * MB) return null;
  const size = Math.ceil(file.size / MB);
  return `${t(`Die Datei ist ${size} MB groß – importieren kannst du höchstens ${limit.mb} MB.`, `The file is ${size} MB – you can import at most ${limit.mb} MB.`)} ${remedy(t, limit)}`;
}

// A refusal that came without the server's text: a reverse proxy's 413 or
// error page (HTML or nothing instead of JSON).
export class ImportRefused extends Error {
  constructor(readonly status: number) {
    super(String(status));
  }
}
// The error of a refused request: the server's text (in the page's
// language through `translate`), else an ImportRefused.
export function importRefusal(status: number, cause: unknown, translate: (message: string) => string = (m) => m) {
  const body: { error?: unknown } | undefined = cause == null ? undefined : Object(cause);
  const error = z.string().safeParse(body?.error);
  const message = error.success ? translate(error.data) : "";
  return message ? new Error(message) : new ImportRefused(status);
}
// What a failed import says: the server's text, else one of our own.
export function importErrorText(t: T, cause: unknown, limit: ImportLimit | null) {
  if (cause instanceof ImportRefused) {
    if (cause.status !== 413) return t(`Import fehlgeschlagen (Fehler ${cause.status}).`, `Import failed (error ${cause.status}).`);
    const tooLarge = limit
      ? t(`Die Datei ist zu groß für den Import (höchstens ${limit.mb} MB).`, `The file is too large for the import (at most ${limit.mb} MB).`)
      : t("Die Datei ist zu groß für den Import.", "The file is too large for the import.");
    return `${tooLarge} ${remedy(t, limit)}`;
  }
  const message = errorMessage(cause);
  if (message === "network") return t("Keine Verbindung zum Server.", "No connection to the server.");
  return message || t("Import fehlgeschlagen.", "Import failed.");
}
