// A drawing of the Obsidian Excalidraw plugin (*.excalidraw.md, #935) as a
// whiteboard, for the Obsidian import (lib/importers/obsidian.ts) and the
// ZIP/Markdown import (lib/zip-import.ts): the scene read and decompressed
// by lib/excalidraw-markdown.ts, turned into board items by the Excalidraw
// importer, the pictures of its "Embedded Files" taken from the files
// beside it. What did not come along is returned for the import report;
// a drawing that cannot be read is an error, and the file stays a page.
import { contentLocale, ct } from "../content-locale";
import { localizedMessage } from "../i18n-errors";
import { readExcalidrawMarkdown } from "../excalidraw-markdown";
import { BOARD_IMPORT_LIMITS, BoardImportError, parseExcalidraw, type ImportedBoard } from "../whiteboard-import";
import type { ReportKind } from "./types";

// A file of the vault or ZIP a drawing names: its path, and its bytes when
// it is not larger than a board picture may be (null otherwise).
export type DrawingFile = (target: string) => { name: string; read: () => Uint8Array | null } | null;
export type DrawingProblem = { kind: ReportKind; detail: string };
const PICTURE = /\.(png|jpe?g|gif|webp)$/i;
const shortName = (value: string) => value.replace(/^.*\//, "").slice(0, 200);

export function excalidrawNoteBoard(text: string, file: DrawingFile): { board: ImportedBoard; problems: DrawingProblem[] } | { error: string } {
  try {
    const { scene, files } = readExcalidrawMarkdown(text);
    const problems: DrawingProblem[] = [];
    const embedded = new Map<string, Uint8Array>();
    let bytes = 0;
    for (const entry of files) {
      if (!entry.target) {
        problems.push({ kind: "file", detail: ct(`Eingebettetes Element „${entry.text}“ der Zeichnung nicht übernommen`, `Embedded element “${entry.text}” of the drawing not carried over`) });
        continue;
      }
      const found = file(entry.target);
      if (!found) {
        problems.push({ kind: "file", detail: ct(`Bild „${shortName(entry.target)}“ der Zeichnung nicht gefunden`, `Image “${shortName(entry.target)}” of the drawing not found`) });
        continue;
      }
      // Pictures only, read while the drawing's pictures stay within the limits.
      const data = PICTURE.test(found.name) && bytes <= BOARD_IMPORT_LIMITS.imagesTotal ? found.read() : null;
      if (!data) {
        problems.push({
          kind: "file",
          detail: ct(
            `Datei „${shortName(found.name)}“ der Zeichnung nicht übernommen (nur PNG, JPEG, GIF und WebP bis 10 MB)`,
            `File “${shortName(found.name)}” of the drawing not carried over (only PNG, JPEG, GIF and WebP up to 10 MB)`,
          ),
        });
        continue;
      }
      bytes += data.length;
      embedded.set(entry.id, data);
    }
    const board = parseExcalidraw(scene, embedded);
    if (board.replaced)
      problems.push({
        kind: "block",
        detail: board.replaced === 1
          ? ct("1 Element der Zeichnung als Notiz übernommen oder ausgelassen", "1 element of the drawing kept as a note or left out")
          : ct(`${board.replaced} Elemente der Zeichnung als Notiz übernommen oder ausgelassen`, `${board.replaced} elements of the drawing kept as a note or left out`),
      });
    return { board, problems };
  } catch (error) {
    if (error instanceof BoardImportError) return { error: localizedMessage(error.message, contentLocale()) };
    throw error;
  }
}
