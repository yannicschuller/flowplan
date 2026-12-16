// A file the browser cannot read (#799): moved or deleted since it was
// chosen, or a folder handed over as a file – Chromium (and so the desktop
// app) gives a dropped folder, such as a Pages package, as a File whose
// reading fails (NotReadableError, NotFoundError …), and an upload of it
// fails like a lost connection. Such a file gets its own message, naming
// it, never "No connection".
import { z } from "zod";
import { tr } from "@/modules/i18n/locale-tag";

// Pages, Numbers and Keynote documents and RTFD texts can be packages:
// folders that the Finder shows as one file.
export const PACKAGE_NAME = /\.(pages|numbers|key|rtfd)$/i;
export const isPackageName = (name: string) => PACKAGE_NAME.test(name.trim());

export class UnreadableFile extends Error {
  constructor(readonly fileName: string) {
    super(
      isPackageName(fileName)
        ? tr(
            `„${fileName}“ ist ein Paket (auf dem Mac ein Ordner) und lässt sich so nicht hochladen. Zieh es direkt aus dem Finder hierher oder komprimiere es vorher als ZIP.`,
            `“${fileName}” is a package (a folder on the Mac) and can't be uploaded this way. Drag it straight from the Finder or compress it to a ZIP first.`,
          )
        : tr(
            `„${fileName}“ lässt sich nicht lesen – vielleicht wurde die Datei verschoben oder gelöscht. Wähle sie bitte noch einmal aus.`,
            `“${fileName}” can't be read – the file may have been moved or deleted. Please choose it again.`,
          ),
    );
    this.name = "UnreadableFile";
  }
}

// Whether the file's bytes can be read: its first byte (all of an empty
// file). Cheap, and done before an upload or after one failed.
export async function isReadable(file: Blob) {
  try {
    await (file.size ? file.slice(0, 1) : file).arrayBuffer();
    return true;
  } catch {
    return false;
  }
}
const nameOf = (file: Blob) => "name" in file ? z.string().safeParse(file.name).data ?? "" : "";

// Throws UnreadableFile when the file cannot be read.
export async function ensureReadable(file: Blob) {
  if (!(await isReadable(file))) throw new UnreadableFile(nameOf(file));
}

// An upload failed like a lost connection: when its file cannot be read,
// that is the reason; otherwise the error stays as it was.
export async function explainFailure(cause: unknown, file: Blob | string | null | undefined) {
  if (file instanceof Blob && !(await isReadable(file))) return new UnreadableFile(nameOf(file));
  return cause;
}
