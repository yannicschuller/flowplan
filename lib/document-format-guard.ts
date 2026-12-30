// The server's side of lib/document-format.ts: an editor that does not know
// a document's newer blocks never gets its text.
import { HttpError } from "./auth";
import { FORMAT_HEADER, knowsFormat, newerLayouts } from "./document-format";

export const OLDER_EDITOR = "Dieses Dokument nutzt Spalten, die dieses Fenster noch nicht kennt. Bitte lade die Seite neu.";

// Scripts and tools with an API token have no editor that could delete anything.
export const olderEditor = (headers: Headers, user?: { apiScope?: unknown }) => !user?.apiScope && !knowsFormat(headers.get(FORMAT_HEADER));

export function requireKnownBlocks(older: boolean, html: string | null | undefined) {
  if (older && newerLayouts(html)) throw new HttpError(409, OLDER_EDITOR);
}
