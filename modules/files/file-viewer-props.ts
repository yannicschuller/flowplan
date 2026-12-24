// The attributes that make a click on a file's link open the viewer of its
// kind (PDF, 3D, HTML, spreadsheet, Office): in the media library, in
// folders (#1658) and on shared folders, which render on the server.
import type { MediaItem } from "./media-library";
import { isHtmlName } from "./html-files";
import { isModelName } from "./model-formats";
import { isPreviewableOffice } from "./office-files";
import { isPreviewableSheet } from "./sheet-files";

export const fileViewerProps = (file: Pick<MediaItem, "name" | "kind">) => ({
  "data-pdf": file.kind === "pdf" ? file.name : undefined,
  "data-model": file.kind === "model" || isModelName(file.name) ? file.name : undefined,
  "data-html": isHtmlName(file.name) ? file.name : undefined,
  "data-sheet": isPreviewableSheet(file.name) ? file.name : undefined,
  "data-office": isPreviewableOffice(file.name) ? file.name : undefined,
});
