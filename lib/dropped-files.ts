// Files dropped or pasted on the page, with folders told apart (#799).
// Chromium – and so the desktop app – hands a dropped folder over as a File
// that cannot be read, and its upload failed like a lost connection. A Pages
// document can be such a folder (a package, one file in the Finder): Safari
// zips it on its own ("Bericht.pages.zip"); here a dropped package is zipped
// the same way (lib/package-zip.ts, loaded only then), and any other folder
// gets a message instead of an upload.
//
//   const dropped = takeDropped(event.dataTransfer); // in the event, at once
//   if (!dropped.length) return false;
//   const { files, errors } = await resolveDropped(dropped);
import type { DirectoryEntryLike, EntryLike } from "./package-zip";
import { isPackageName } from "./unreadable-file";
import { tr } from "./locale-tag";

export type Dropped = Array<{ file: File } | { folder: DirectoryEntryLike }>;

type ItemLike = { kind: string; getAsFile(): File | null; webkitGetAsEntry?: () => unknown };
type TransferLike = { items?: ArrayLike<ItemLike> | null; files?: ArrayLike<File> | null };

// What was dropped, in order: files, and folders as their entries. Must run
// while the event is handled – the browser empties the DataTransfer after.
export function takeDropped(data: TransferLike | null | undefined): Dropped {
  if (!data) return [];
  const files = Array.from(data.files ?? []);
  const items = Array.from(data.items ?? []).filter((item) => item.kind === "file");
  // Without entries (no items, or not one per file): the files as they are.
  if (!items.length || items.length !== files.length) return files.map((file) => ({ file }));
  return items.map((item, i) => {
    let entry: EntryLike | null = null;
    try {
      entry = (item.webkitGetAsEntry?.() as EntryLike | null | undefined) ?? null;
    } catch {
      entry = null;
    }
    if (entry?.isDirectory) return { folder: entry };
    return { file: item.getAsFile() ?? files[i] };
  });
}

// The files of a paste into a plain text field – none when the clipboard
// has text as well: cells of a spreadsheet or a paragraph of Word come with
// a picture of themselves, and there the text is meant. A file copied in
// the file manager brings only its name along, that is no text.
export function takePasted(data: (TransferLike & { getData?: (type: string) => string }) | null | undefined): Dropped {
  const taken = takeDropped(data);
  if (!taken.length) return [];
  const names = new Set(taken.map((item) => ("file" in item ? item.file.name : item.folder.name)));
  const lines = (data?.getData?.("text/plain") ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return lines.every((line) => names.has(line) || names.has(line.split(/[\\/]/).pop()!)) ? taken : [];
}

export class FolderNotUploadable extends Error {
  constructor(readonly folder: string) {
    super(
      tr(
        `„${folder}“ ist ein Ordner – Ordner können nicht hochgeladen werden. Komprimiere ihn bitte vorher als ZIP.`,
        `“${folder}” is a folder – folders can't be uploaded. Please compress it to a ZIP first.`,
      ),
    );
    this.name = "FolderNotUploadable";
  }
}

// The files to upload – a package zipped into "Name.pages.zip" – and why
// the rest cannot go up (one error per folder, naming it).
export async function resolveDropped(dropped: Dropped): Promise<{ files: File[]; errors: Error[] }> {
  const files: File[] = [];
  const errors: Error[] = [];
  for (const item of dropped) {
    if ("file" in item) {
      files.push(item.file);
      continue;
    }
    if (!isPackageName(item.folder.name)) {
      errors.push(new FolderNotUploadable(item.folder.name));
      continue;
    }
    try {
      const { zipPackage } = await import("./package-zip");
      files.push(await zipPackage(item.folder));
    } catch (error) {
      errors.push(error as Error);
    }
  }
  return { files, errors };
}

// Both in one: for handlers that need nothing in between.
export const droppedFiles = (data: TransferLike | null | undefined) => resolveDropped(takeDropped(data));

// Folders of a drop that are more than one file: they go up with everything
// in them (#1660, components/folder-tree-uploads.tsx), where the target
// takes folders. A package alone stays one file.
export const hasFolders = (dropped: Dropped) => dropped.some((item) => "folder" in item && !isPackageName(item.folder.name));
