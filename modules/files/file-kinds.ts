// What may become a new version of a file (#1659, modules/file-versions/file-versions.ts): a
// file of the same kind – a PDF for a PDF, any picture for a picture, any
// text document (.docx, .odt …) for a text document. Whatever shows the file
// (an image block, a PDF viewer, a player) goes on working. Pure: the browser
// asks before it offers to replace, the server checks the same.
import { splitFileName } from "./file-rename";

const EXTENSIONS = {
  document: ["doc", "docx", "docm", "dotx", "odt", "ott", "rtf", "pages"],
  sheet: ["xls", "xlsx", "xlsm", "xltx", "ods", "ots", "numbers", "csv", "tsv"],
  slides: ["ppt", "pptx", "pptm", "potx", "odp", "otp", "key"],
  text: ["txt", "md", "markdown", "log"],
  html: ["html", "htm"],
  archive: ["zip", "tar", "gz", "tgz", "7z", "rar"],
} satisfies Record<string, readonly string[]>;
export const extensionOf = (name: string) => splitFileName(name || "").extension.slice(1).toLowerCase();

export function fileFamily(file: { name: string; mime: string }): string {
  const mime = (file.mime || "").toLowerCase();
  if (mime === "application/pdf") return "pdf";
  const kind = /^(image|video|audio|model)\//.exec(mime)?.[1];
  if (kind) return kind;
  const extension = extensionOf(file.name);
  for (const [family, extensions] of Object.entries(EXTENSIONS)) if (extensions.includes(extension)) return family;
  return `.${extension}`;
}
// A download the server could not recognise (a damaged picture) may be
// replaced by a proper file of the same extension, never the other way.
export function sameFileKind(current: { name: string; mime: string }, next: { name: string; mime: string }) {
  const [a, b] = [fileFamily(current), fileFamily(next)];
  return a === b || (a.startsWith(".") && a.length > 1 && extensionOf(current.name) === extensionOf(next.name));
}
// The stored name stays; only when the new content has another extension
// ("Plan.png" replaced by a JPEG) the name follows it. "jpeg" is "jpg".
export function versionName(current: string, uploaded: string) {
  const plain = (extension: string) => (extension === "jpeg" ? "jpg" : extension);
  const next = splitFileName(uploaded).extension;
  if (!next || plain(extensionOf(uploaded)) === plain(extensionOf(current))) return current;
  return splitFileName(current).base.slice(0, 200 - next.length) + next;
}
