// Drawings of the Obsidian Excalidraw plugin (*.excalidraw.md, #935):
// Markdown with front matter ("excalidraw-plugin: parsed"), the texts of
// the drawing, an "## Embedded Files" list (`<file id>: [[image.png]]`) and
// the scene in a "## Drawing" section as ```json or ```compressed-json
// (LZ-String's compressToBase64, wrapped over several lines), usually
// inside %% comments. Client-safe and free of Node APIs, like
// lib/whiteboard-import.ts, which turns the scene into board items.
// The file is untrusted: its size, the decompressed size and the number
// of embedded files are limited.
import { BOARD_IMPORT_LIMITS, BoardImportError } from "./whiteboard-import";

export const EXCALIDRAW_MD = /\.excalidraw\.md$/i;
// The title of a drawing file: "Plan.excalidraw.md" → "Plan".
export const drawingTitle = (name: string) => name.replace(/\.(md|markdown)$/i, "").replace(/\.excalidraw$/i, "");
const fail = (message: string): never => {
  throw new BoardImportError(message);
};

/* ---------- LZ-String ---------- */

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";
const VALUES = new Map([...ALPHABET].map((c, i) => [c, i]));

// LZ-String's decompressFromBase64 (lz-string 1.5, MIT), with checks: only
// its alphabet, codes that exist, an end marker, and at most `max`
// characters of output (the dictionary holds at most about as much again).
// Whitespace (the plugin's line wrapping) is ignored.
export function lzDecompressFromBase64(input: string, max: number = BOARD_IMPORT_LIMITS.inflated): string {
  const broken = () => fail("Die komprimierte Zeichnung ist beschädigt.");
  if (input.length > BOARD_IMPORT_LIMITS.bytes) fail("Die Datei ist zu groß (höchstens 20 MB).");
  const data = input.replace(/\s+/g, "");
  if (!data) return broken();
  const codes = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) {
    const value = VALUES.get(data[i]);
    if (value === undefined) return broken();
    codes[i] = value;
  }
  // Six bits per character, the highest first.
  let index = 1,
    value = codes[0],
    position = 32;
  const read = (count: number) => {
    let bits = 0;
    for (let power = 0; power < count; power++) {
      const bit = value & position;
      position >>= 1;
      if (position === 0) {
        position = 32;
        value = index < codes.length ? codes[index] : 0;
        index++;
      }
      if (bit) bits |= 1 << power;
    }
    return bits;
  };
  const dictionary: string[] = ["", "", ""];
  let enlargeIn = 4,
    numBits = 3,
    length = 0;
  const out: string[] = [];
  const emit = (text: string) => {
    length += text.length;
    if (length > max) fail("Die entpackte Zeichnung ist zu groß.");
    out.push(text);
  };
  let first: string;
  switch (read(2)) {
    case 0:
      first = String.fromCharCode(read(8));
      break;
    case 1:
      first = String.fromCharCode(read(16));
      break;
    default:
      return broken();
  }
  dictionary.push(first);
  let w = first;
  emit(first);
  for (;;) {
    if (index > codes.length) return broken();
    let code = read(numBits);
    if (code === 0 || code === 1) {
      dictionary.push(String.fromCharCode(read(code ? 16 : 8)));
      code = dictionary.length - 1;
      if (--enlargeIn === 0) enlargeIn = 2 ** numBits++;
    } else if (code === 2) return out.join("");
    let entry: string;
    if (code < dictionary.length && code > 2) entry = dictionary[code];
    else if (code === dictionary.length) entry = w + w[0];
    else return broken();
    emit(entry);
    dictionary.push(w + entry[0]);
    w = entry;
    if (--enlargeIn === 0) enlargeIn = 2 ** numBits++;
  }
}

/* ---------- the plugin's Markdown ---------- */

// A drawing of the plugin: named *.excalidraw.md, or a note whose front
// matter carries the plugin's "excalidraw-plugin" key.
export function isExcalidrawMarkdown(name: string, text: string) {
  if (EXCALIDRAW_MD.test(name)) return true;
  if (!/\.(md|markdown)$/i.test(name)) return false;
  const head = text.slice(0, 64 * 1024).replace(/^﻿/, "");
  const front = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/.exec(head);
  return !!front && /^excalidraw-plugin[ \t]*:/m.test(front[1]);
}

// A file of the "## Embedded Files" list: a vault file ([[image.png]]) or
// something else (a web address, a LaTeX formula).
export type EmbeddedFile = { id: string; target: string | null; text: string };
export const EMBEDDED_FILES_MAX = 200;

// The scene's JSON and the embedded files, or a BoardImportError.
export function readExcalidrawMarkdown(text: string): { scene: string; files: EmbeddedFile[] } {
  if (text.length > BOARD_IMPORT_LIMITS.bytes) fail("Die Datei ist zu groß (höchstens 20 MB).");
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  const heading = (line: string) => /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line)?.[1].trim().toLowerCase() ?? null;
  // The last "Drawing" heading; older files without one: the whole file.
  let start = 0;
  lines.forEach((line, i) => {
    if (heading(line) === "drawing") start = i + 1;
  });
  let scene: string | null = null;
  for (let i = start; i < lines.length && scene === null; i++) {
    const open = /^\s*```\s*(compressed-json|json)\s*$/i.exec(lines[i]);
    if (!open) continue;
    let end = i + 1;
    // Closed by ``` (the plugin also writes ```%%).
    while (end < lines.length && !/^\s*```/.test(lines[end])) end++;
    if (end >= lines.length) fail("Der Zeichnungsblock der Excalidraw-Notiz ist nicht abgeschlossen.");
    const body = lines.slice(i + 1, end).join("\n");
    scene = open[1].toLowerCase() === "compressed-json" ? lzDecompressFromBase64(body) : body;
  }
  if (scene === null) return fail("Die Excalidraw-Notiz enthält keine Zeichnung.");
  // "<id>: [[file]]" lines of the "Embedded Files" section.
  const files: EmbeddedFile[] = [];
  let inFiles = false;
  for (const line of lines) {
    const name = heading(line);
    if (name !== null) {
      inFiles = name === "embedded files" || name === "embeddable files";
      continue;
    }
    if (!inFiles || /^\s*%%/.test(line)) {
      if (/^\s*%%/.test(line)) inFiles = false;
      continue;
    }
    const entry = /^([A-Za-z0-9_-]{1,128}):\s*(.{1,2000})$/.exec(line.trim());
    if (!entry || files.length >= EMBEDDED_FILES_MAX) continue;
    const wiki = /^!?\[\[([^\]|#\n]+)(?:[|#][^\]\n]*)?\]\]/.exec(entry[2].trim());
    files.push({ id: entry[1], target: wiki ? wiki[1].trim() : null, text: entry[2].trim().slice(0, 200) });
  }
  return { scene, files };
}
