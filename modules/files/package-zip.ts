// A package dropped as a folder (#799) – a Pages, Numbers or Keynote
// document or an RTFD text, which the Finder shows as one file – zipped in
// the browser into "Name.pages.zip", exactly what Safari uploads for it, so
// the server takes it as it takes Safari's (modules/files/office-files.ts
// isZippedPages, modules/files/pages-reader.ts). Stored, not compressed: the parts of
// a package are compressed already. Loaded only when a folder is dropped.
import { storedZipParts } from "@/modules/shared/stored-zip";
import { tr } from "@/modules/i18n/locale-tag";
import { UnreadableFile } from "@/modules/ui/unreadable-file";

class TooMuch extends Error {}

// The FileSystemEntry API's parts used here (webkitGetAsEntry()), so the
// tests can hand over a tree of their own.
export type FileEntryLike = { isFile: true; isDirectory: false; name: string; file(done: (file: File) => void, failed?: ErrorCallback): void };
export type DirectoryEntryLike = {
  isFile: false;
  isDirectory: true;
  name: string;
  createReader(): { readEntries(done: (entries: EntryLike[]) => void, failed?: ErrorCallback): void };
};
export type EntryLike = FileEntryLike | DirectoryEntryLike;

// A package is a few hundred files and some MB; more is not a package.
export const PACKAGE_LIMITS = { files: 10_000, bytes: 1024 * 1024 * 1024, depth: 32 };

const fileOf = (entry: FileEntryLike) => new Promise<File>((done, failed) => entry.file(done, failed));
// A folder's entries: readEntries gives them in batches (100 in Chromium)
// until it gives none.
async function entriesOf(folder: DirectoryEntryLike, max: number) {
  const reader = folder.createReader();
  const all: EntryLike[] = [];
  for (;;) {
    const batch = await new Promise<EntryLike[]>((done, failed) => reader.readEntries(done, failed));
    if (!batch.length) return all;
    all.push(...batch);
    if (all.length > max) throw new TooMuch();
  }
}

// The package's files with their paths below it ("Bericht.pages/Index/…").
async function collect(folder: DirectoryEntryLike, limits: typeof PACKAGE_LIMITS) {
  const files: { name: string; data: Uint8Array }[] = [];
  let bytes = 0;
  const walk = async (dir: DirectoryEntryLike, path: string, depth: number): Promise<void> => {
    if (depth > limits.depth) throw new TooMuch();
    for (const entry of await entriesOf(dir, limits.files)) {
      if (entry.name === "." || entry.name === ".." || !entry.name) continue;
      if (entry.isDirectory) {
        await walk(entry, `${path}${entry.name}/`, depth + 1);
        continue;
      }
      if (files.length >= limits.files) throw new TooMuch();
      const file = await fileOf(entry);
      bytes += file.size;
      if (bytes > limits.bytes) throw new TooMuch();
      files.push({ name: `${path}${entry.name}`, data: new Uint8Array(await file.arrayBuffer()) });
    }
  };
  await walk(folder, `${folder.name}/`, 0);
  return files;
}

// The package as "Name.pages.zip"; UnreadableFile (naming the package) when
// it cannot be read or is too large.
export async function zipPackage(folder: DirectoryEntryLike, limits = PACKAGE_LIMITS): Promise<File> {
  let files: { name: string; data: Uint8Array }[];
  try {
    files = await collect(folder, limits);
  } catch (error) {
    if (error instanceof TooMuch)
      throw new Error(
        tr(
          `„${folder.name}“ ist zu groß, um es hier zu verpacken. Komprimiere es bitte vorher als ZIP.`,
          `“${folder.name}” is too large to be packed here. Please compress it to a ZIP first.`,
        ),
      );
    throw new UnreadableFile(folder.name);
  }
  const parts = storedZipParts(files, { paths: true });
  const buffers = parts.map((part) =>
    part.buffer instanceof ArrayBuffer && part.byteLength === part.buffer.byteLength ? part.buffer : part.slice(),
  );
  return new File(buffers, `${folder.name}.zip`, { type: "application/zip" });
}
