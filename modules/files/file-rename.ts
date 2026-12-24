// Renaming an uploaded file (#1138): the stored name (files.name – the
// name of downloads, file cards, search, the media library and exports)
// changes, the extension stays. Pure: shared by the browser (the rename
// field shows the extension fixed beside the name) and the server
// (modules/databases/file-rename-server.ts checks the same rules).
//
// Names need not be unique: uploads never were (two "Scan.pdf" on one page
// are two files, told apart by their id), so a rename is never refused for
// a name another file already has.
import { sanitizeFileName } from "@/modules/shared/file-name";

// As uploads (modules/files/upload-safety.ts sanitizeFileName): at most 200 characters.
export const FILE_NAME_MAX = 200;
// The extension: a dot and 1–10 letters or digits at the end, after a name
// ("Report.final.pdf" → ".pdf"; ".env" and "README" have none).
const EXTENSION = /(?<=[^.\s])\.[\p{L}\p{N}]{1,10}$/u;

export function splitFileName(name: string) {
  const extension = EXTENSION.exec(name)?.[0] ?? "";
  return { base: extension ? name.slice(0, -extension.length) : name, extension };
}

const isControlOrSlash = (code: number) => code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2f || code === 0x5c;

export type FileNameProblem = "empty" | "characters" | "dot" | "long";

// What is wrong with `base` as the new name before `extension`, or null.
export function fileNameProblem(base: string, extension: string): FileNameProblem | null {
  const clean = base.trim();
  if (!clean) return "empty";
  // Path separators and control characters (C0, DEL and C1), as uploads.
  if (Array.from(clean).some((char) => isControlOrSlash(char.charCodeAt(0)))) return "characters";
  // Not hidden, not "." or "..".
  if (clean.startsWith(".")) return "dot";
  const full = clean + extension;
  if (full.length > FILE_NAME_MAX) return "long";
  // Anything else sanitizeFileName would still change (unpaired surrogates).
  if (sanitizeFileName(full, "") !== full.normalize("NFC")) return "characters";
  return null;
}

// The problem in words, for the rename field and the server's answer.
export function fileNameProblemText(problem: FileNameProblem, t: (de: string, en: string) => string) {
  switch (problem) {
    case "empty":
      return t("Bitte gib einen Namen ein.", "Please enter a name.");
    case "characters":
      return t("Der Name darf keine Schrägstriche (/ oder \\) und keine Steuerzeichen enthalten.", "The name can't contain slashes (/ or \\) or control characters.");
    case "dot":
      return t("Der Name darf nicht mit einem Punkt beginnen.", "The name can't start with a dot.");
    case "long":
      return t(`Der Name darf höchstens ${FILE_NAME_MAX} Zeichen lang sein (mit Endung).`, `The name can be at most ${FILE_NAME_MAX} characters long (with the extension).`);
  }
}

// The new stored name from what was typed: the base name, or the whole
// name when it already ends with the file's extension (an API client may
// send either). The extension is never changed: "Notes.txt" for a PDF
// becomes "Notes.txt.pdf". Null with the problem when it is not allowed.
export function renamedFileName(current: string, typed: string): { name: string } | { problem: FileNameProblem } {
  const { extension } = splitFileName(current);
  let base = typed.trim();
  if (extension && base.toLowerCase().endsWith(extension.toLowerCase()) && base.length > extension.length)
    base = base.slice(0, -extension.length);
  const problem = fileNameProblem(base, extension);
  if (problem) return { problem };
  return { name: (base.trim() + extension).normalize("NFC") };
}
// The whole name, extension and all, from a network drive (#1663): the same
// rules, but a dot at its start stays.
export function wholeFileName(typed: string): { name: string } | { problem: FileNameProblem } {
  const name = typed.normalize("NFC");
  const { base, extension } = splitFileName(/^\.[^.\s]/.test(name) ? name.slice(1) : name);
  const problem = name.length > FILE_NAME_MAX ? "long" : fileNameProblem(base, extension);
  return problem ? { problem } : { name };
}
