// Names of ZIP entries and the names that refer to them (#556).
//
// The ZIP format knows two encodings for a name: UTF-8 when general-purpose
// bit 11 is set (or an Info-ZIP Unicode Path extra field 0x7075 carries it),
// CP437 otherwise. yauzl decodes exactly that – but macOS (Finder, Archive
// Utility, its Info-ZIP `zip`) writes raw UTF-8 without bit 11, so a name
// like "Diárias" came out as "Dia╠ürias". Like Info-ZIP's unzip and 7-Zip,
// a name without bit 11 or Unicode Path field is therefore taken as UTF-8
// when its bytes are valid UTF-8, and as CP437 only otherwise.
//
// macOS also writes names decomposed (NFD: "a" + combining acute) while the
// text of notes is composed (NFC). Every name is normalised to NFC – for
// Flowplan's own archives (ASCII or NFC UTF-8 names) that changes nothing –
// and importers compare the names in links through `nameKey`.
//
// Windows programs may separate folders with backslashes: Anytype's export
// joins its names with Go's filepath.Join (anytype-heart
// core/block/export), so on Windows a snapshot is "objects\<id>.pb.json"
// (#1088). Like Info-ZIP's unzip and 7-Zip, a backslash is taken as a
// folder separator; the checks against absolute paths and ".." come after.
import { getFileNameLowLevel, validateFileName, type Entry } from "yauzl";
import { HttpError } from "./http-error";

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const slashes = (name: string) => name.replaceAll("\\", "/");
// The entry's name as UTF-8/CP437 by the rules above, with "/" for a backslash,
// in NFC. Throws for names yauzl's own check refuses (absolute paths, "..").
export function zipEntryName(entry: Pick<Entry, "fileName" | "fileNameRaw" | "generalPurposeBitFlag">) {
  let name = entry.fileName;
  // yauzl's name came from neither bit 11 nor a Unicode Path field when it
  // equals the plain CP437 reading of the raw bytes.
  if (!(entry.generalPurposeBitFlag & 0x800) && slashes(name) === slashes(getFileNameLowLevel(entry.generalPurposeBitFlag, entry.fileNameRaw, [], true)))
    try {
      name = utf8.decode(entry.fileNameRaw);
    } catch {
      // Not UTF-8: CP437 it is.
    }
  name = slashes(name).normalize("NFC");
  const problem = validateFileName(name);
  if (problem) throw new Error(problem);
  return name;
}

// A name as a lookup key: NFC (links typed as NFC or NFD find the same
// file) and lower case.
export const nameKey = (name: string) => name.normalize("NFC").toLowerCase();
// A percent-encoded path from a link, decoded and in NFC.
export const decodeName = (href: string) => decodeURIComponent(href).normalize("NFC");

// What was wrong with a ZIP, in words (#1088): instead of only "Damaged
// ZIP archive", the reader's (yauzl's) error is told apart – the end of
// the archive missing (an incomplete download), data after its end, ZIP64
// records, split archives, the central directory, an unsupported
// compression method, an entry whose data is not where the directory
// says, is cut off or does not match its checksum. An entry is named by
// its name in the ZIP only (shortened), never a path on the server.

export const ZIP_DAMAGED = "Beschädigtes ZIP-Archiv.";
export const ZIP_INVALID = "Ungültige ZIP-Datei.";
export const ZIP_TRUNCATED =
  "Das ZIP-Archiv ist unvollständig: Sein Ende fehlt. Vielleicht wurde die Datei nicht ganz heruntergeladen oder kopiert.";
export const ZIP_TRAILING = "Beschädigtes ZIP-Archiv: Hinter seinem Ende stehen weitere Daten.";
export const ZIP_ZIP64 = "Beschädigtes ZIP-Archiv: Die ZIP64-Angaben sind nicht lesbar.";
export const ZIP_SPLIT = "Mehrteilige ZIP-Archive lassen sich nicht importieren. Füge die Teile zuerst zu einer Datei zusammen.";
export const ZIP_DIRECTORY = "Beschädigtes ZIP-Archiv: Das Inhaltsverzeichnis ist nicht lesbar.";
export const ZIP_ENCRYPTED = "ZIP enthält unbekannte, doppelte oder verschlüsselte Einträge.";

// An entry's name for a message: short, on one line.
const shown = (name: string) => {
  const flat = name.replace(/\p{Cc}/gu, (char) => char.charCodeAt(0) <= 127 ? "?" : char);
  return flat.length > 120 ? `${flat.slice(0, 117)}…` : flat;
};
export const zipEntryMoved = (name: string) => `Beschädigtes ZIP-Archiv: Der Eintrag „${shown(name)}“ steht nicht dort, wo das Inhaltsverzeichnis ihn angibt.`;
export const zipEntryCut = (name: string) => `Beschädigtes ZIP-Archiv: Der Eintrag „${shown(name)}“ ist unvollständig.`;
export const zipEntryMismatch = (name: string) => `Beschädigtes ZIP-Archiv: Prüfsumme oder Größe des Eintrags „${shown(name)}“ stimmen nicht.`;
export const zipEntryInflate = (name: string) => `Beschädigtes ZIP-Archiv: Der Eintrag „${shown(name)}“ lässt sich nicht entpacken.`;
export const zipEntryPath = (name: string) => `Beschädigtes ZIP-Archiv: Der Eintrag „${shown(name)}“ hat einen unzulässigen Pfad.`;
// Compression methods by number (APPNOTE 4.4.5) for the message.
const METHODS: Readonly<Record<number, string>> = Object.freeze({ 1: "Shrink", 6: "Implode", 9: "Deflate64", 12: "BZIP2", 14: "LZMA", 93: "Zstandard", 95: "XZ", 96: "JPEG", 97: "WavPack", 98: "PPMd", 99: "AES" });
export const zipEntryMethod = (name: string, method: number) =>
  `ZIP-Eintrag „${shown(name)}“: Das Komprimierungsverfahren ${METHODS[method] ? `${method} (${METHODS[method]})` : method} wird nicht unterstützt, nur Stored und Deflate. Packe das Archiv mit einem anderen Programm neu.`;

// yauzl's error (or a Node/zlib error while reading) as a message for
// the person. `entry`: the entry being read, when there is one; `zip`:
// whether the file starts like a ZIP at all ("PK").
export function zipError(cause: unknown, entry?: string, zip = true): HttpError {
  if (cause instanceof HttpError) return cause;
  const message = String(cause instanceof Error ? cause.message : cause);
  const path = /^(?:invalid relative path|absolute path|invalid characters in fileName): ([\s\S]*)$/.exec(message);
  if (path) return new HttpError(400, zipEntryPath(path[1]));
  if (message.startsWith("End of central directory record signature not found")) return new HttpError(400, zip ? ZIP_TRUNCATED : ZIP_INVALID);
  if (message.startsWith("Invalid comment length")) return new HttpError(400, ZIP_TRAILING);
  if (/zip64/i.test(message)) return new HttpError(400, ZIP_ZIP64);
  if (message.startsWith("multi-disk zip files are not supported")) return new HttpError(400, ZIP_SPLIT);
  if (/encrypt/i.test(message)) return new HttpError(400, ZIP_ENCRYPTED);
  const method = /^unsupported compression method: (\d+)/.exec(message);
  if (method) return new HttpError(400, zipEntryMethod(entry ?? "?", Number(method[1])));
  if (/^invalid central directory file header signature|^extra field length exceeds|^compressed\/uncompressed size mismatch/.test(message))
    return new HttpError(400, ZIP_DIRECTORY);
  if (entry !== undefined) {
    if (message.startsWith("invalid local file header signature")) return new HttpError(400, zipEntryMoved(entry));
    if (/^file data overflows file bounds|^unexpected EOF/.test(message)) return new HttpError(400, zipEntryCut(entry));
    if (/too many bytes in the stream|not enough bytes in the stream|expected \d+ bytes/.test(message)) return new HttpError(400, zipEntryMismatch(entry));
    const failure: { code?: string } | undefined = cause == null ? undefined : Object(cause);
    if (failure?.code?.startsWith?.("Z_") || /incorrect header check|invalid (stored )?block|invalid distance|invalid code|unexpected end of file/i.test(message))
      return new HttpError(400, zipEntryInflate(entry));
  } else if (message.startsWith("unexpected EOF")) return new HttpError(400, ZIP_TRUNCATED);
  return new HttpError(400, ZIP_DAMAGED);
}
