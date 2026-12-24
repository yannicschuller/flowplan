// Names and paths of folder trees (#1660): a folder with its subfolders on
// its way in (the browser before an upload, the server before it creates
// anything) and out (the names inside a ZIP). Pure, for both sides; the
// server cleans and checks again whatever a client sends (modules/folders/folder-tree.ts).
import { sanitizeFileName } from "@/modules/shared/file-name";

export const TREE_LIMITS = {
  // Levels of subfolders below the target.
  depth: 20,
  // One upload: folders and files.
  folders: 2_000,
  files: 20_000,
  // One request: folders to create or look up, files to look up.
  foldersPerCall: 500,
  filesPerCall: 1_000,
};
export const FOLDER_NAME_MAX = 200;

// A folder's name as a page title: one line, no control characters, no path
// separators, not longer than a file's name. null: nothing usable is left.
export function cleanFolderName(name: string): string | null {
  let clean = name
    .toWellFormed()
    .normalize("NFC")
    .replace(/\s+/gu, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069/\\]/g, "")
    .trim();
  if (clean.length > FOLDER_NAME_MAX) clean = clean.slice(0, /[\ud800-\udbff]/.test(clean[FOLDER_NAME_MAX - 1]) ? FOLDER_NAME_MAX - 1 : FOLDER_NAME_MAX).trimEnd();
  return /^\.{0,2}$/.test(clean) ? null : clean;
}
// Two folders of the same name (ignoring case, as for files) are one.
export const folderKey = (name: string) => name.normalize("NFC").toLowerCase();

export type PathProblem = "absolute" | "traversal" | "empty" | "deep";
// "A/B/C" as its cleaned names, or why it is refused: absolute, with ".."
// (or "."), with an empty part, or too many levels.
export function treePath(path: string): { names: string[] } | { problem: PathProblem } {
  if (/^(?:[\\/]|[A-Za-z]:[\\/])/.test(path)) return { problem: "absolute" };
  const names: string[] = [];
  for (const part of path.split("/")) {
    if (/^\s*\.{1,2}\s*$/.test(part)) return { problem: "traversal" };
    const name = cleanFolderName(part);
    if (!name) return { problem: "empty" };
    names.push(name);
  }
  return names.length > TREE_LIMITS.depth ? { problem: "deep" } : { names };
}

// What systems leave in folders and nobody means to upload.
const SYSTEM_FILES = new Set([".ds_store", "thumbs.db", "ehthumbs.db", "ehthumbs_vista.db", "desktop.ini", ".localized", "icon\r"]);
const SYSTEM_FOLDERS = new Set(["__macosx", ".spotlight-v100", ".trashes", ".fseventsd", ".temporaryitems", ".documentrevisions-v100", "$recycle.bin", "system volume information", "@eadir"]);
export const isSystemFile = (name: string) => SYSTEM_FILES.has(name.toLowerCase()) || name.startsWith("._");
export const isSystemFolder = (name: string) => SYSTEM_FOLDERS.has(name.toLowerCase());

// ---- Out: names inside a ZIP ----

const encoder = new TextEncoder();
const NAME_BYTES = 240;
// Names Windows keeps for devices, with any extension.
const DEVICES = /^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i;

// A name every system can write: no separators or characters Windows
// refuses, no device name, no dot or space at the end, no "." or "..", at
// most 240 bytes (the extension stays).
export function zipSafeName(name: string, fallback: string): string {
  let clean = name
    .toWellFormed()
    .normalize("NFC")
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/[\u0000-\u001f\u007f-\u009f<>:"/\\|?*]/g, "_")
    .replace(/^\s+|[\s.]+$/gu, "");
  if (!clean) clean = fallback;
  if (DEVICES.test(clean.replace(/\s+(?=\.|$)/g, ""))) clean = `_${clean}`;
  if (encoder.encode(clean).length <= NAME_BYTES) return clean;
  const extension = /\.[^.\s]{1,16}$/u.exec(clean)?.[0] ?? "";
  const room = NAME_BYTES - encoder.encode(extension).length;
  let base = "",
    bytes = 0;
  for (const char of clean.slice(0, clean.length - extension.length)) {
    bytes += encoder.encode(char).length;
    if (bytes > room) break;
    base += char;
  }
  return base.replace(/[\s.]+$/u, "") + extension;
}
// The names of one folder in a ZIP: none twice, ignoring case (Windows and
// macOS would put one over the other).
export function zipNames() {
  const taken = new Set<string>();
  return (name: string, fallback: string) => {
    const safe = zipSafeName(name, fallback);
    let free = safe;
    const extension = /\.[^.\s]{1,16}$/u.exec(safe)?.[0] ?? "";
    for (let n = 2; taken.has(folderKey(free)); n++) free = `${safe.slice(0, safe.length - extension.length)} (${n})${extension}`;
    taken.add(folderKey(free));
    return free;
  };
}

// The name a file gets in a folder (modules/files/upload-safety.ts) and the key its
// neighbours are compared by.
export const storedNameKey = (name: string) => sanitizeFileName(name).toLowerCase();
