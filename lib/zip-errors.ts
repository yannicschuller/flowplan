// What was wrong with a ZIP, in words (#1088): instead of only "Damaged
// ZIP archive", the reader's (yauzl's) error is told apart – the end of
// the archive missing (an incomplete download), data after its end, ZIP64
// records, split archives, the central directory, an unsupported
// compression method, an entry whose data is not where the directory
// says, is cut off or does not match its checksum. An entry is named by
// its name in the ZIP only (shortened), never a path on the server.
import { HttpError } from "./auth";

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
  const flat = name.replace(/[\u0000-\u001f\u007f]/g, "?");
  return flat.length > 120 ? `${flat.slice(0, 117)}…` : flat;
};
export const zipEntryMoved = (name: string) => `Beschädigtes ZIP-Archiv: Der Eintrag „${shown(name)}“ steht nicht dort, wo das Inhaltsverzeichnis ihn angibt.`;
export const zipEntryCut = (name: string) => `Beschädigtes ZIP-Archiv: Der Eintrag „${shown(name)}“ ist unvollständig.`;
export const zipEntryMismatch = (name: string) => `Beschädigtes ZIP-Archiv: Prüfsumme oder Größe des Eintrags „${shown(name)}“ stimmen nicht.`;
export const zipEntryInflate = (name: string) => `Beschädigtes ZIP-Archiv: Der Eintrag „${shown(name)}“ lässt sich nicht entpacken.`;
export const zipEntryPath = (name: string) => `Beschädigtes ZIP-Archiv: Der Eintrag „${shown(name)}“ hat einen unzulässigen Pfad.`;
// Compression methods by number (APPNOTE 4.4.5) for the message.
const METHODS: Record<number, string> = { 1: "Shrink", 6: "Implode", 9: "Deflate64", 12: "BZIP2", 14: "LZMA", 93: "Zstandard", 95: "XZ", 96: "JPEG", 97: "WavPack", 98: "PPMd", 99: "AES" };
export const zipEntryMethod = (name: string, method: number) =>
  `ZIP-Eintrag „${shown(name)}“: Das Komprimierungsverfahren ${METHODS[method] ? `${method} (${METHODS[method]})` : method} wird nicht unterstützt, nur Stored und Deflate. Packe das Archiv mit einem anderen Programm neu.`;

// yauzl's error (or a Node/zlib error while reading) as a message for
// the person. `entry`: the entry being read, when there is one; `zip`:
// whether the file starts like a ZIP at all ("PK").
export function zipError(error: unknown, entry?: string, zip = true): HttpError {
  if (error instanceof HttpError) return error;
  const message = error instanceof Error ? error.message : String(error);
  const path = /^(?:invalid relative path|absolute path|invalid characters in fileName): ([\s\S]*)$/.exec(message);
  if (path) return new HttpError(400, zipEntryPath(path[1]));
  if (/^End of central directory record signature not found/.test(message)) return new HttpError(400, zip ? ZIP_TRUNCATED : ZIP_INVALID);
  if (/^Invalid comment length/.test(message)) return new HttpError(400, ZIP_TRAILING);
  if (/zip64/i.test(message)) return new HttpError(400, ZIP_ZIP64);
  if (/^multi-disk zip files are not supported/.test(message)) return new HttpError(400, ZIP_SPLIT);
  if (/encrypt/i.test(message)) return new HttpError(400, ZIP_ENCRYPTED);
  const method = /^unsupported compression method: (\d+)/.exec(message);
  if (method) return new HttpError(400, zipEntryMethod(entry ?? "?", Number(method[1])));
  if (/^invalid central directory file header signature|^extra field length exceeds|^compressed\/uncompressed size mismatch/.test(message))
    return new HttpError(400, ZIP_DIRECTORY);
  if (entry !== undefined) {
    if (/^invalid local file header signature/.test(message)) return new HttpError(400, zipEntryMoved(entry));
    if (/^file data overflows file bounds|^unexpected EOF/.test(message)) return new HttpError(400, zipEntryCut(entry));
    if (/too many bytes in the stream|not enough bytes in the stream|expected \d+ bytes/.test(message)) return new HttpError(400, zipEntryMismatch(entry));
    if ((error as { code?: string })?.code?.startsWith?.("Z_") || /incorrect header check|invalid (stored )?block|invalid distance|invalid code|unexpected end of file/i.test(message))
      return new HttpError(400, zipEntryInflate(entry));
  } else if (/^unexpected EOF/.test(message)) return new HttpError(400, ZIP_TRUNCATED);
  return new HttpError(400, ZIP_DAMAGED);
}
