// Writing a ZIP from buffers and files on disk, cut out of
// modules/import-export/archive.ts (which re-exports it) so the study export
// and the other lower writers need not import the archive.
import { ZipFile } from "yazl";
import { Readable } from "node:stream";
import { HttpError } from "@/modules/platform/http-error";

export const ARCHIVE_LIMIT = 100 * 1024 * 1024;
// All entries of a workspace archive together, unpacked.
export const EXPANDED_LIMIT = 4 * 1024 * 1024 * 1024;
// flowplan.json, the archive's manifest: pages, records, comments and
// database versions without the files. Export, import and restore (an
// archive brought back under Sicherungen) check the same limit, and the
// versions that go into an archive share it (modules/import-export/archive.ts
// addDatabaseVersions). It used to be 30 MB.
export const MANIFEST_LIMIT_MB = 64;
export const MANIFEST_LIMIT = MANIFEST_LIMIT_MB * 1024 * 1024;
export const MANIFEST_TOO_LARGE = "Inhaltsarchiv zu groß: flowplan.json (Seiten, Einträge, Kommentare und Versionen ohne Dateien) darf höchstens 64 MB groß sein.";
// A file inside an archive: in memory, or on disk with its checksum.
export type Spooled = { path: string; size: number; sha256: string };
export type ArchiveEntry = Buffer | Spooled;
export function zipFile(entries: Map<string, ArchiveEntry>) {
  const zip = new ZipFile();
  for (const [name, entry] of entries)
    if (Buffer.isBuffer(entry)) zip.addBuffer(entry, name);
    else zip.addFile(entry.path, name);
  zip.end();
  return zip;
}
export async function writeZip(entries: Map<string, ArchiveEntry>) {
  const zip = zipFile(entries);
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    zip.outputStream.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > ARCHIVE_LIMIT) {
        const error = new HttpError(413, "ZIP überschreitet 100 MB.");
        if (zip.outputStream instanceof Readable) zip.outputStream.destroy(error);
        else reject(error);
        return;
      }
      chunks.push(chunk);
    });
    zip.outputStream.once("error", reject);
    zip.once("error", reject);
    zip.outputStream.once("end", () => resolve(Buffer.concat(chunks)));
  });
}
